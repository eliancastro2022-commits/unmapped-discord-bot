import { card, isStaff, minutesText, record, tell } from '../common.js';
import { duration, langOf, say, textsOf } from '../languages.js';
import { config } from '../settings.js';
import { warn } from './moderation.js';

const INVITE = /(?:discord(?:app)?\.com\/invite|discord\.(?:gg|io|me|li))\/([\w-]+)/gi;
const LINK = /https?:\/\/[^\s<>)\]]+/gi;
/** One warning for a burst, not one for each of its messages. */
const ONE_WARNING_EVERY = 60_000;

const simple = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const words = (text) => ` ${simple(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ')} `;

function hostOf(link) {
  // new URL reads what comes after an @ as the site, as browsers do: https://youtube.com@golpe.com is golpe.com.
  try { return new URL(link).hostname.replace(/^www\./, ''); } catch { return null; }
}

/** Decides what is not allowed. Knows nothing of Discord: it receives plain values and only answers. */
export class Filter {
  constructor(rules = config.filtro) { this.rules = rules; this.recent = new Map(); }

  /** What is wrong with the text. Null: nothing. */
  checkText({ content, mentions, hoursHere }) {
    const { maximoDeMencoes, bloquearConvites, convitesPermitidos, linksDeNovatos, palavrasProibidas } = this.rules;
    const links = content.match(LINK) ?? [];
    const invites = [...content.matchAll(INVITE)].map((match) => match[1]);
    if (/@(everyone|here)/.test(content) && (links.length || invites.length)) return { reason: 'Marcar todo mundo com um link', minutes: this.rules.mensagemRepetida.silenciarMinutos };
    if (bloquearConvites && invites.some((code) => !convitesPermitidos.includes(code))) return { reason: 'Convite para outro servidor' };
    if (mentions > maximoDeMencoes) return { reason: 'Marcar pessoas demais' };
    const text = words(content);
    if (palavrasProibidas.some((word) => text.includes(words(word)))) return { reason: 'Palavra proibida' };
    if (hoursHere < linksDeNovatos.horasNoServidor && links.some((link) => !this.isKnownSite(hostOf(link)))) return { reason: `Link nas primeiras ${linksDeNovatos.horasNoServidor} horas no servidor`, gentle: true };
    return null;
  }

  isKnownSite(host) { return host !== null && this.rules.linksDeNovatos.sitesPermitidos.some((site) => host === site || host.endsWith(`.${site}`)); }

  /** The same for how often somebody writes. The answer brings all the messages of the burst. */
  checkPace({ userId, id, channelId, print, now }) {
    const { muitasMensagens: many, mensagemRepetida: same } = this.rules;
    const longest = Math.max(many.segundos, same.segundos) * 1000;
    const list = (this.recent.get(userId) ?? []).filter((entry) => now - entry.now < longest);
    list.push({ id, channelId, print, now });
    this.recent.set(userId, list);
    const burst = list.filter((entry) => now - entry.now < many.segundos * 1000);
    const copies = print ? list.filter((entry) => entry.print === print && now - entry.now < same.segundos * 1000) : [];
    const [found, rule, reason] = copies.length >= same.quantidade ? [copies, same, 'Mensagem repetida'] : burst.length >= many.quantidade ? [burst, many, 'Mensagens rápidas demais'] : [null];
    if (!found) return null;
    this.recent.delete(userId);
    return { reason, minutes: rule.silenciarMinutos, messages: found };
  }

  /** Forgets who stopped writing. */
  sweep(now = Date.now()) {
    const longest = Math.max(this.rules.muitasMensagens.segundos, this.rules.mensagemRepetida.segundos) * 1000;
    for (const [userId, list] of this.recent) if (now - list.at(-1).now >= longest) this.recent.delete(userId);
  }
}

/** Text and files: a stolen account often sends the same pictures everywhere, without a word. */
export function printOf(message) {
  const files = [...message.attachments.values()].map((file) => `${file.name}:${file.size}`).sort().join('|');
  return `${simple(message.content).replace(/\s+/g, ' ').trim()}|${files}`.replace(/^\|$/, '');
}

const lastWarning = new Map();

export async function onMessage(app, filter, message, edited = false) {
  if (!config.filtro.ligado || message.author.bot || message.system || message.webhookId || !message.member || isStaff(message.member, app.store)) return;
  const { member, channel } = message;
  const hoursHere = (Date.now() - member.joinedTimestamp) / 3_600_000;
  const pace = edited ? null : filter.checkPace({ userId: member.id, id: message.id, channelId: channel.id, print: printOf(message), now: Date.now() });
  const found = pace ?? filter.checkText({ content: message.content, mentions: message.mentions.users.size + message.mentions.roles.size, hoursHere });
  // In a ticket people send links and many pictures to the staff.
  if (!found || app.store.ticketIn(channel.id)) return;

  const byChannel = new Map();
  for (const entry of found.messages ?? [{ id: message.id, channelId: channel.id }]) byChannel.set(entry.channelId, [...(byChannel.get(entry.channelId) ?? []), entry.id]);
  await Promise.all([...byChannel].map(([channelId, ids]) => app.guild.channels.resolve(channelId)?.bulkDelete(ids, true).catch((error) => console.error('Não consegui apagar:', error.message))
    ?? message.delete().catch(() => {})));

  if (Date.now() - (lastWarning.get(member.id) ?? 0) < ONE_WARNING_EVERY) return;
  lastWarning.set(member.id, Date.now());
  setTimeout(() => lastWarning.delete(member.id), ONE_WARNING_EVERY).unref();

  const lang = langOf(app, member), servidor = app.guild.name;
  if (found.gentle) {
    // Not a fault of somebody who just arrived: they are told, not warned.
    await tell(member.user, say(lang, 'filtroNovato', { servidor }));
    await record(app, card('Filtro: mensagem apagada', `${member} em ${channel}\n**Motivo:** ${found.reason}`));
    return;
  }
  let minutes = 0;
  if (found.minutes && member.moderatable) { await member.timeout(found.minutes * 60_000, found.reason); minutes = found.minutes; }
  const { count, silenced } = await warn(app, member, app.client.user.id, `Filtro: ${found.reason}`);
  minutes = Math.max(minutes, silenced);
  await tell(member.user, `${say(lang, 'filtroApagada', { servidor, motivo: textsOf(lang).motivos[found.reason] ?? found.reason })}${minutes ? `\n${say(lang, 'filtroSilenciado', { tempo: duration(minutes, lang) })}` : ''}`);
  await record(app, card('Filtro: aviso automático', `${member} em ${channel}\n**Motivo:** ${found.reason}\n**Avisos válidos:** ${count}${minutes ? `\n**Silenciado por:** ${minutesText(minutes)}` : ''}\n**Texto:** ${message.content.slice(0, 600).replaceAll('`', "'") || '(só arquivos)'}`));
}
