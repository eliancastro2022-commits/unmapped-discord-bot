import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ChannelType, escapeMarkdown, LabelBuilder, ModalBuilder, OverwriteType, PermissionFlagsBits as P, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { card, isStaff, quiet, record, Refusal } from '../common.js';
import { config, fill, texts } from '../settings.js';
import { usable } from './roles.js';

const MAX_IN_TRANSCRIPT = 2000;
const button = (action, id, label, style) => new ButtonBuilder().setCustomId(`ticket:${action}:${id}`).setLabel(label).setStyle(style);
const row = (...items) => new ActionRowBuilder().addComponents(...items);
export const ticketName = (id, prefix = 'ticket') => `${prefix}-${String(id).padStart(4, '0')}`;

export const ticketsPanel = () => ({
  embeds: [card(texts.tickets.titulo, texts.tickets.texto)],
  components: [row(new ButtonBuilder().setCustomId('ticket:open').setLabel(texts.tickets.botao).setStyle(ButtonStyle.Primary), new ButtonBuilder().setCustomId('ticket:support').setLabel(texts.apoio.botao).setStyle(ButtonStyle.Success), new ButtonBuilder().setCustomId('test:ask').setLabel(texts.testes.botao).setStyle(ButtonStyle.Secondary))],
});

/** Refuses who already has enough open tickets. One whose channel was deleted by hand does not count. */
function checkRoom(app, userId) {
  const open = app.store.openTickets(userId).filter((ticket) => {
    if (!ticket.channelId || app.guild.channels.cache.has(ticket.channelId)) return true;
    app.store.closeTicket(ticket.id);
    return false;
  });
  if (open.length >= config.tickets.maximoAbertosPorPessoa) throw new Refusal(`Você já tem um ticket aberto: ${open.map((ticket) => ticket.channelId ? `<#${ticket.channelId}>` : 'está sendo criado agora').join(', ')}`);
}

async function ask(app, interaction) {
  checkRoom(app, interaction.user.id);
  const subject = new TextInputBuilder().setCustomId('subject').setStyle(TextInputStyle.Short).setMinLength(3).setMaxLength(80).setRequired(true);
  const details = new TextInputBuilder().setCustomId('details').setStyle(TextInputStyle.Paragraph).setMinLength(10).setMaxLength(1500).setRequired(true);
  await interaction.showModal(new ModalBuilder().setCustomId('ticket:new').setTitle(texts.tickets.titulo).addLabelComponents(
    new LabelBuilder().setLabel('Assunto').setTextInputComponent(subject),
    new LabelBuilder().setLabel('O que aconteceu?').setDescription('Não escreva senhas. A equipe nunca pede a sua.').setTextInputComponent(details)));
}

async function askSupport(app, interaction) {
  checkRoom(app, interaction.user.id);
  const area = new StringSelectMenuBuilder().setCustomId('area').setPlaceholder('Escolha uma opção').setRequired(true).addOptions(texts.apoio.opcoes.map((label) => ({ label, value: label })));
  const details = new TextInputBuilder().setCustomId('details').setStyle(TextInputStyle.Paragraph).setMinLength(10).setMaxLength(1500).setRequired(true);
  const link = new TextInputBuilder().setCustomId('link').setStyle(TextInputStyle.Short).setMaxLength(300).setRequired(false);
  await interaction.showModal(new ModalBuilder().setCustomId('ticket:offer').setTitle(texts.apoio.titulo).addLabelComponents(
    new LabelBuilder().setLabel('Como você quer apoiar?').setStringSelectMenuComponent(area),
    new LabelBuilder().setLabel('Conte sobre você e a sua ideia').setDescription('Não escreva senhas nem dados de cartão.').setTextInputComponent(details),
    new LabelBuilder().setLabel('Link do seu trabalho ou canal, se tiver').setTextInputComponent(link)));
}

const create = (app, interaction) => open(app, interaction, { subject: interaction.fields.getTextInputValue('subject'), details: interaction.fields.getTextInputValue('details'), hello: texts.tickets.aberto });

function createSupport(app, interaction) {
  const [area] = interaction.fields.getStringSelectValues('area'), link = interaction.fields.getTextInputValue('link').trim();
  return open(app, interaction, { subject: `Apoio ao projeto: ${area}`, details: `${interaction.fields.getTextInputValue('details')}${link ? `\n\n**Link:** ${link}` : ''}`, hello: texts.apoio.aberto, prefix: 'apoio' });
}

async function open(app, interaction, { subject, details, hello, prefix = 'ticket' }) {
  const { guild, store } = app, { user } = interaction;
  checkRoom(app, user.id);
  // Written down before the first wait: a second click finds it and is refused.
  const id = store.addTicket(user.id, subject);
  let channel;
  try {
    await interaction.deferReply({ flags: 64 });
    const staff = store.get('staff_role');
    const inside = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles, P.EmbedLinks];
    channel = await guild.channels.create({
      name: ticketName(id, prefix), type: ChannelType.GuildText, parent: store.get('ticket_category'), topic: `${user.username} | ${subject}`, reason: `Ticket de ${user.username}`,
      permissionOverwrites: [
        { id: guild.id, type: OverwriteType.Role, deny: [P.ViewChannel] },
        { id: user.id, type: OverwriteType.Member, allow: inside },
        ...(staff ? [{ id: staff, type: OverwriteType.Role, allow: inside }] : []),
        { id: app.client.user.id, type: OverwriteType.Member, allow: [...inside, P.ManageChannels, P.ManageMessages] },
      ],
    });
    store.setTicketChannel(id, channel.id);
    await channel.send({
      content: `${fill(hello, { pessoa: `${user}` })}${staff ? ` <@&${staff}>` : ''}`,
      embeds: [card(subject, details)], components: [row(button('claim', id, 'Assumir (equipe)', ButtonStyle.Primary), button('close', id, 'Fechar', ButtonStyle.Secondary), ...(prefix === 'apoio' ? [button('supporter', id, 'Tornar apoiador (equipe)', ButtonStyle.Success)] : []))],
      allowedMentions: { users: [user.id], roles: staff ? [staff] : [] },
    });
  } catch (error) {
    store.dropTicket(id);
    await channel?.delete('Não deu para montar o ticket').catch(() => {});
    if (error.code === 30013 || error.code === 50035) { console.error('O canal do ticket não pôde ser criado:', error.message); throw new Refusal('Há tickets demais abertos agora. Tente de novo mais tarde ou avise a equipe.'); }
    throw error;
  }
  await interaction.editReply(`Ticket aberto: ${channel}`);
  await record(app, card('Ticket aberto', `${channel} por ${user} (${escapeMarkdown(user.username)})\n**Assunto:** ${subject}`));
}

function ticketHere(app, interaction, staffOnly) {
  const ticket = app.store.ticketIn(interaction.channelId);
  if (!ticket) throw new Refusal('Este canal não é um ticket.');
  if (!isStaff(interaction.member, app.store) && (staffOnly || ticket.userId !== interaction.user.id)) throw new Refusal('Só a equipe pode fazer isso.');
  return ticket;
}

async function claim(app, interaction) {
  const ticket = ticketHere(app, interaction, true);
  if (!app.store.claimTicket(ticket.id, interaction.user.id)) throw new Refusal(ticket.claimedBy ? `<@${ticket.claimedBy}> já assumiu este ticket.` : 'Este ticket já foi fechado.');
  await interaction.reply({ embeds: [card(null, `${interaction.user} vai cuidar deste ticket.`)] });
}

async function makeSupporter(app, interaction) {
  const ticket = ticketHere(app, interaction, true), roleId = app.store.get('supporter_role');
  if (!roleId) throw new Refusal('Falta o cargo de apoiador. Use `/montar` para criar.');
  const role = usable(app, roleId);
  await interaction.deferReply();
  const member = await app.guild.members.fetch(ticket.userId).catch(() => null);
  if (!member) return interaction.editReply('Essa pessoa não está mais no servidor.');
  if (member.roles.cache.has(roleId)) return interaction.editReply('Essa pessoa já é apoiadora.');
  await member.roles.add(role, `Tornou-se apoiador com ${interaction.user.username}`);
  const [panel] = (app.store.get('tickets_panel') ?? '').split('/');
  await interaction.editReply({ content: fill(texts.apoio.aceito, { pessoa: `${member}`, suporte: panel ? `<#${panel}>` : 'suporte' }), allowedMentions: { users: [member.id] } });
  await record(app, card('Novo apoiador', `${member}, por ${interaction.user}`));
}

/** Oldest first. */
export function transcript(ticket, messages) {
  const lines = messages.map((message) => {
    const files = [...message.attachments.values()].map((file) => `[arquivo: ${file.name}]`);
    const cards = message.embeds.map((embed) => [embed.title, embed.description].filter(Boolean).join(': '));
    return `[${new Date(message.createdTimestamp).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}] ${message.author.username}: ${[message.content, ...cards, ...files].filter(Boolean).join(' ')}`;
  });
  return `Ticket ${ticket.id} - ${ticket.subject}\nAberto por ${ticket.userId}\n\n${lines.join('\n')}\n`;
}

async function history(channel) {
  const all = [];
  for (let before; all.length < MAX_IN_TRANSCRIPT;) {
    const page = [...(await channel.messages.fetch({ limit: 100, before })).values()];
    all.push(...page);
    if (page.length < 100) break;
    before = page.at(-1).id;
  }
  return all.reverse();
}

async function close(app, interaction) {
  const ticket = ticketHere(app, interaction, false);
  if (!app.store.closeTicket(ticket.id)) throw new Refusal('Este ticket já foi fechado.');
  await interaction.deferReply();
  const { channel } = interaction;
  // Still sees the conversation, but writes no more. Fails if the person left the server, and then there is nobody to stop.
  await channel.permissionOverwrites.edit(ticket.userId, { SendMessages: false }, { type: OverwriteType.Member }).catch(() => {});
  const text = transcript(ticket, await history(channel));
  const kept = await record(app, card('Ticket fechado', `${ticketName(ticket.id)} de <@${ticket.userId}>, fechado por ${interaction.user}\n**Assunto:** ${ticket.subject}`), [new AttachmentBuilder(Buffer.from(text, 'utf8'), { name: `${ticketName(ticket.id)}.txt` })]);
  await interaction.editReply({
    embeds: [card('Ticket fechado', `Fechado por ${interaction.user}.\n${kept ? 'A conversa foi guardada no canal de registro.' : '**A conversa não foi guardada:** não há canal de registro, ou não consigo escrever nele.'}`)],
    components: [row(button('reopen', ticket.id, 'Reabrir', ButtonStyle.Secondary), button('delete', ticket.id, 'Apagar canal', ButtonStyle.Danger))],
  });
}

async function reopen(app, interaction) {
  const ticket = ticketHere(app, interaction, true);
  if (!app.store.reopenTicket(ticket.id)) throw new Refusal('Este ticket já está aberto.');
  await interaction.deferUpdate();
  await interaction.channel.permissionOverwrites.edit(ticket.userId, { SendMessages: true }, { type: OverwriteType.Member }).catch(() => {});
  await interaction.message.edit({ components: [] });
  await interaction.channel.send({ content: `<@${ticket.userId}>, o ticket foi reaberto.`, components: [row(button('close', ticket.id, 'Fechar', ButtonStyle.Secondary))], allowedMentions: { users: [ticket.userId] } });
}

async function askDelete(app, interaction) {
  const ticket = ticketHere(app, interaction, true);
  if (ticket.status !== 'closed') throw new Refusal('Feche o ticket antes de apagar o canal.');
  await interaction.reply({ ...quiet('Apagar este canal? Não dá para desfazer. Os arquivos enviados aqui somem; a conversa em texto fica no canal de registro, se ele estiver configurado.'), components: [row(button('erase', ticket.id, 'Sim, apagar', ButtonStyle.Danger))] });
}

async function erase(app, interaction) {
  const ticket = ticketHere(app, interaction, true);
  if (ticket.status !== 'closed') throw new Refusal('Este ticket foi reaberto.');
  await interaction.deferUpdate();
  await interaction.channel.delete(`Ticket fechado, apagado por ${interaction.user.username}`);
}

/** The channel was deleted by hand: whoever opened it may open another. */
export function onChannelDelete(app, channel) {
  const ticket = app.store.ticketIn(channel.id);
  if (ticket) app.store.closeTicket(ticket.id);
}

export const buttons = { 'ticket:open': ask, 'ticket:support': askSupport, 'ticket:claim': claim, 'ticket:close': close, 'ticket:supporter': makeSupporter, 'ticket:reopen': reopen, 'ticket:delete': askDelete, 'ticket:erase': erase };
export const modals = { 'ticket:new': create, 'ticket:offer': createSupport };
