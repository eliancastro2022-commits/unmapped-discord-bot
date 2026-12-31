import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import { card, isStaff, quiet, record } from '../common.js';
import { flagOf, HOME, langHere, say, textsOf } from '../languages.js';

/** Which translation belongs to which message, for when somebody corrects or deletes it. */
const posted = new Map();
const REMEMBERED = 1000, REMINDERS = 6, LONGEST = 1900, HOUR = 3_600_000;
/** Channels already told that it is not working. */
const failing = new Set();
let lastAlarm = 0;

/** First, small, that it is a translation and from what; then the text. In pieces that fit in a message. */
export function translationText({ text, from }, lang) {
  const idioma = textsOf(lang).idioma.nomes[from], pieces = [];
  let rest = `-# ${flagOf(lang)} ${idioma ? say(lang, 'traducaoDe', { idioma }) : say(lang, 'traducao')}\n${text}`;
  while (rest.length > LONGEST) {
    const cut = [rest.lastIndexOf('\n', LONGEST), rest.lastIndexOf(' ', LONGEST)].find((at) => at > LONGEST / 2) ?? LONGEST;
    pieces.push(rest.slice(0, cut)); rest = rest.slice(cut).trimStart();
  }
  return [...pieces, rest];
}

/** Null: nothing to translate, or no translator. Undefined: it failed, and the team knows, once an hour. */
async function translate(app, text, lang, earlier) {
  if (!app.translator) return null;
  try { return await app.translator.translate(text, lang, earlier); } catch (error) {
    console.error('Tradução:', error.message);
    if (Date.now() - lastAlarm > HOUR) { lastAlarm = Date.now(); await record(app, card('Tradução parada', `Não consegui traduzir: ${error.message}. O texto original continua chegando.`)); }
    return undefined;
  }
}

/** What the team wrote, for somebody who reads another language: the translation, and the original below. */
export async function forReader(app, text, lang) {
  const other = lang === HOME || !text ? null : await translate(app, text, lang);
  return other ? `${other.text}\n-# ${say(lang, 'traducaoDe', { idioma: textsOf(lang).idioma.nomes[other.from] ?? other.from })}: ${text.replaceAll('\n', ' ')}` : text;
}

/** For the team: what somebody filled in a form in another language. It never stops what was being done. */
export async function postTranslation(app, channel, text) {
  try {
    const other = await translate(app, text, HOME);
    if (other) for (const content of translationText(other, HOME)) await channel.send({ content, flags: MessageFlags.SuppressEmbeds });
  } catch (error) { console.error('Tradução:', error.message); }
}

/** The last things said before a message, so that a short answer makes sense. Only what people wrote. */
const saidBefore = (message, ticket) => [...message.channel.messages.cache.values()]
  .filter(({ id, author, system, content }) => BigInt(id) < BigInt(message.id) && !author.bot && !system && content).sort((a, b) => a.createdTimestamp - b.createdTimestamp)
  .slice(-REMINDERS).map(({ author, content }) => `${author.id === ticket.userId ? 'player' : 'team'}: ${content.slice(0, 300)}`);

export async function onTicketMessage(app, message, edited = false) {
  if (!app.translator || message.author.bot || message.system || !message.member || !message.content) return;
  const ticket = app.store.ticketIn(message.channelId);
  if (!ticket?.translate || ticket.lang === HOME) return;
  const { channel } = message, own = message.author.id === ticket.userId, staff = isStaff(message.member, app.store), before = posted.get(message.id) ?? [], earlier = saidBefore(message, ticket);
  let lang = staff && !own ? ticket.lang : HOME, other = await translate(app, message.content, lang, earlier);
  // Somebody of the team trying it alone, in a ticket of their own: what they write in the language of the team goes the other way.
  if (other === null && own && staff) { lang = ticket.lang; other = await translate(app, message.content, lang, earlier); }
  if (other === undefined) {
    if (!failing.has(channel.id)) { failing.add(channel.id); await channel.send(`-# ${say(ticket.lang, 'traducaoFalhou')}`); }
    return;
  }
  failing.delete(channel.id);
  const ids = [];
  for (const [index, content] of (other ? translationText(other, lang) : []).entries()) {
    if (before[index]) { await channel.messages.edit(before[index], { content }); ids.push(before[index]); continue; }
    // Right below when nobody wrote in the meantime; otherwise it points at what it translates.
    const reply = index === 0 && channel.lastMessageId !== message.id ? { reply: { messageReference: message.id, failIfNotExists: false } } : {};
    ids.push((await channel.send({ content, flags: MessageFlags.SuppressEmbeds, ...reply })).id);
  }
  for (const id of before.slice(ids.length)) await channel.messages.delete(id).catch(() => {});
  posted.delete(message.id);
  if (ids.length) posted.set(message.id, ids);
  if (posted.size > REMEMBERED) posted.delete(posted.keys().next().value);
}

/** What somebody took back does not stay in the translation. */
export async function onMessageDelete(app, message) {
  const ids = posted.get(message.id) ?? [];
  posted.delete(message.id);
  for (const id of ids) await message.channel.messages.delete(id).catch(() => {});
}

const note = (lang, on) => ({
  content: `-# ${flagOf(lang)} ${say(lang, on ? 'traducaoLigada' : 'traducaoDesligada')}`,
  components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`translate:${on ? 'off' : 'on'}`).setLabel(say(lang, on ? 'traducaoDesligar' : 'traducaoLigar')).setStyle(ButtonStyle.Secondary))],
});
/** Below the first message of a ticket in another language. Null: nothing will be translated. */
export const translationNote = (app, lang) => app.translator && lang !== HOME ? note(lang, true) : null;

const turn = (on) => async (app, interaction) => {
  const ticket = app.store.ticketIn(interaction.channelId);
  if (!ticket) return interaction.reply(quiet(say(langHere(app, interaction), 'naoTicket')));
  if (ticket.userId !== interaction.user.id && !isStaff(interaction.member, app.store)) return interaction.reply(quiet(say(langHere(app, interaction), 'soEquipe')));
  app.store.setTicketTranslation(ticket.id, on);
  return interaction.update(note(ticket.lang, on));
};
export const buttons = { 'translate:on': turn(true), 'translate:off': turn(false) };
