import { escapeMarkdown } from 'discord.js';
import { card, record } from '../common.js';
import { fill, texts } from '../settings.js';

export async function onJoin(app, member) {
  if (member.user.bot) return;
  const id = app.store.get('welcome_channel');
  const rules = app.store.get('rules_channel');
  if (id) {
    const channel = await app.guild.channels.fetch(id);
    const values = { pessoa: `${member}`, nome: escapeMarkdown(member.displayName), total: app.guild.memberCount, regras: rules ? `Comece pelas regras em <#${rules}>.` : '' };
    const { titulo, texto, rodape } = texts.boasVindas;
    const embed = card(titulo, fill(texto, values)).setThumbnail(member.displayAvatarURL({ size: 256 })).setFooter({ text: fill(rodape, values) });
    // The mention goes outside the card, or the person would not be notified.
    await channel.send({ content: `${member}`, embeds: [embed], allowedMentions: { users: [member.id] } });
  }
  const days = Math.floor((Date.now() - member.user.createdTimestamp) / 86_400_000);
  await record(app, card('Entrou', `${member} (${escapeMarkdown(member.user.username)})\nConta criada há ${days === 0 ? '**menos de um dia**' : days < 7 ? `**${days} dia(s)**` : `${days} dias`}.`));
}

export async function onLeave(app, member) {
  if (member.user.bot) return;
  await record(app, card('Saiu', `${member} (${escapeMarkdown(member.user.username)})`));
  for (const ticket of app.store.openTickets(member.id)) {
    const channel = ticket.channelId && app.guild.channels.cache.get(ticket.channelId);
    if (channel) await channel.send('A pessoa que abriu este ticket saiu do servidor.');
  }
}
