import { escapeMarkdown } from 'discord.js';
import { card, record } from '../common.js';
import { chatKey, flagButtons, flagCalls, rows, say } from '../languages.js';
import { texts } from '../settings.js';

/** How long the call for who just arrived stays in the welcome channel. */
export const timing = { call: 120_000 };

/** The welcome channel is for the panel: who arrives is called to it, and the call goes away by itself. */
export async function onJoin(app, member) {
  if (member.user.bot) return;
  const id = app.store.get('welcome_channel');
  if (id) {
    const channel = await app.guild.channels.fetch(id), flags = flagButtons();
    const call = await channel.send({ content: `${member}\n${flags.length ? flagCalls() : texts.inicio.titulo}`, components: rows(flags), allowedMentions: { users: [member.id] } });
    setTimeout(() => call.delete().catch(() => {}), timing.call).unref();
  }
  const days = Math.floor((Date.now() - member.user.createdTimestamp) / 86_400_000);
  await record(app, card('Entrou', `${member} (${escapeMarkdown(member.user.username)})\nConta criada há ${days === 0 ? '**menos de um dia**' : days < 7 ? `**${days} dia(s)**` : `${days} dias`}.`));
}

/** One line in the chat of their language, where others can answer: only when somebody accepts the rules. */
export async function greet(app, member, lang) {
  const channel = app.guild.channels.cache.get(app.store.get(chatKey(lang)));
  await channel?.send({ content: say(lang, 'chegou', { pessoa: `${member}`, total: app.guild.memberCount }), allowedMentions: { users: [member.id] } }).catch((error) => console.error('Chegada no chat:', error.message));
}

/** The title of the card that the bot used to post for each person. */
const OLD_CARD = 'Mais um sobrevivente chegou';
/** Takes away those cards and the calls that stayed. What anybody else wrote, and what was said with /say, stays. */
export async function tidyWelcome(app, channel) {
  const panel = app.store.get('welcome_panel')?.split('/')[1], recent = await channel.messages.fetch({ limit: 100 });
  const old = recent.filter((message) => message.author.id === app.client.user.id && message.id !== panel && /^<@!?\d+>/.test(message.content) && (message.embeds[0]?.title === OLD_CARD || JSON.stringify(message.components).includes('lang:set:')));
  if (old.size) await channel.bulkDelete(old, true);
}

export async function onLeave(app, member) {
  if (member.user.bot) return;
  await record(app, card('Saiu', `${member} (${escapeMarkdown(member.user.username)})`));
  for (const ticket of app.store.openTickets(member.id)) {
    const channel = ticket.channelId && app.guild.channels.cache.get(ticket.channelId);
    if (channel) await channel.send('A pessoa que abriu este ticket saiu do servidor.');
  }
}
