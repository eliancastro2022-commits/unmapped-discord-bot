import { ChannelType as T, FileUploadBuilder, LabelBuilder, ModalBuilder, PermissionFlagsBits as P, SlashCommandBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { card, record, Refusal } from '../common.js';
import { config } from '../settings.js';

const PLACES = [T.GuildText, T.GuildAnnouncement, T.GuildVoice, T.PublicThread, T.PrivateThread, T.AnnouncementThread];
/** What Discord takes from a bot in a server without boosts. */
const MAX_FILE = 10 * 1024 * 1024;
const COLORS = [['UNMAPPED', config.cor], ['Vermelho', '#C0392B'], ['Amarelo', '#D9A521'], ['Verde', '#4F8A4B'], ['Azul', '#3B7DB5'], ['Cinza', '#7A7F85']];

function onlyManager(interaction) {
  if (!interaction.memberPermissions?.has(P.ManageGuild)) throw new Refusal('Só quem pode gerenciar o servidor fala pelo bot.');
}

/** Speaking through the bot opens no door: both the bot and the person must be able to write there. */
function checkPlace(app, interaction, channel, more = []) {
  if (!channel || !PLACES.includes(channel.type)) throw new Refusal('Aqui não dá para escrever. Escolha um canal de texto em `canal`.');
  const needed = [P.ViewChannel, channel.isThread() ? P.SendMessagesInThreads : P.SendMessages];
  if (!channel.permissionsFor(interaction.member)?.has(needed)) throw new Refusal(`Você não pode escrever em ${channel}.`);
  if (!channel.permissionsFor(app.guild.members.me)?.has([...needed, ...more])) throw new Refusal(`Não tenho permissão para escrever em ${channel}.`);
}

/** Who the text may notify, and what to tell the person when nobody will be. */
function mentions(app, interaction, channel, content) {
  const roles = [...content.matchAll(/<@&(\d+)>/g)].map(([, id]) => app.guild.roles.cache.get(id)).filter(Boolean), wide = /@(everyone|here)\b/.test(content);
  const allowed = channel.permissionsFor(interaction.member).has(P.MentionEveryone), able = channel.permissionsFor(app.guild.members.me).has(P.MentionEveryone), closed = wide || roles.some((role) => !role.mentionable);
  const note = !closed || (allowed && able) ? '' : allowed
    ? '\n⚠️ A marcação saiu, mas ninguém recebeu o aviso. Em **Configurações do servidor > Cargos**, ligue **Mencionar @everyone, @here e todos os cargos** no meu cargo.'
    : '\n⚠️ Você não tem permissão para marcar cargos, então ninguém recebeu o aviso.';
  return { note, allowedMentions: { parse: ['users', ...(allowed ? ['roles', 'everyone'] : [])] } };
}

function fileOf(attachment) {
  if (!attachment) return null;
  if (attachment.size > MAX_FILE) throw new Refusal('O arquivo passa de 10 MB, o limite do Discord para bots.');
  const name = `arquivo${/\.\w{1,5}$/.exec(attachment.name ?? '')?.[0] ?? ''}`;
  return { attachment: attachment.url, name, image: attachment.contentType?.startsWith('image/') ?? false };
}

async function deliver(app, interaction, channel, content, body) {
  const { note, allowedMentions } = mentions(app, interaction, channel, content);
  const message = await channel.send({ ...(content ? { content } : {}), ...body, allowedMentions });
  await interaction.editReply(`Enviado em ${channel}: ${message.url}${note}`);
  await record(app, card('Mensagem enviada pelo bot', `Por ${interaction.user} em ${channel}: ${message.url}`));
}

async function say(app, interaction) {
  onlyManager(interaction);
  const channel = interaction.options.getChannel('canal') ?? interaction.channel, file = fileOf(interaction.options.getAttachment('arquivo'));
  checkPlace(app, interaction, channel, file ? [P.AttachFiles] : []);
  // A command has a single line: \n is how to ask for another.
  const content = interaction.options.getString('mensagem').replaceAll('\\n', '\n').trim();
  if (!content) throw new Refusal('A mensagem está vazia.');
  await interaction.deferReply({ flags: 64 });
  await deliver(app, interaction, channel, content, file ? { files: [{ attachment: file.attachment, name: file.name }] } : {});
}

async function askCard(app, interaction) {
  onlyManager(interaction);
  const channel = interaction.options.getChannel('canal') ?? interaction.channel, role = interaction.options.getRole('marcar');
  checkPlace(app, interaction, channel, [P.EmbedLinks]);
  const text = (id, style, max, required) => new TextInputBuilder().setCustomId(id).setStyle(style).setMaxLength(max).setRequired(required);
  await interaction.showModal(new ModalBuilder().setCustomId(`say:send:${channel.id}-${role?.id ?? ''}`).setTitle('Mensagem do bot').addLabelComponents(
    new LabelBuilder().setLabel('Título').setTextInputComponent(text('title', TextInputStyle.Short, 256, false)),
    new LabelBuilder().setLabel('Texto').setDescription('Aceita **negrito**, listas e [links](https://playunmapped.com)').setTextInputComponent(text('text', TextInputStyle.Paragraph, 4000, true)),
    new LabelBuilder().setLabel('Imagem ou vídeo').setDescription('Até 10 MB').setFileUploadComponent(new FileUploadBuilder().setCustomId('file').setMinValues(0).setMaxValues(1).setRequired(false)),
    new LabelBuilder().setLabel('Cor da faixa').setStringSelectMenuComponent(new StringSelectMenuBuilder().setCustomId('color').setMinValues(0).setRequired(false).addOptions(COLORS.map(([label, value], index) => ({ label, value, default: index === 0 })))),
    new LabelBuilder().setLabel('Rodapé').setTextInputComponent(text('footer', TextInputStyle.Short, 200, false))));
}

async function sendCard(app, interaction, argument) {
  onlyManager(interaction);
  const [channelId, roleId] = argument.split('-'), channel = app.guild.channels.cache.get(channelId) ?? await app.guild.channels.fetch(channelId).catch(() => null);
  const file = fileOf(interaction.fields.getUploadedFiles('file')?.first());
  checkPlace(app, interaction, channel, [P.EmbedLinks, ...(file ? [P.AttachFiles] : [])]);
  const title = interaction.fields.getTextInputValue('title').trim(), text = interaction.fields.getTextInputValue('text').trim(), footer = interaction.fields.getTextInputValue('footer').trim();
  if (!text) throw new Refusal('O texto está vazio.');
  await interaction.deferReply({ flags: 64 });
  const embed = card(title || null, text), [color] = interaction.fields.getStringSelectValues('color') ?? [];
  if (COLORS.some(([, value]) => value === color)) embed.setColor(color);
  if (footer) embed.setFooter({ text: footer });
  if (file?.image) embed.setImage(`attachment://${file.name}`);
  // Inside the card a mention notifies nobody, so the role goes above it.
  const content = !roleId ? '' : roleId === app.guild.id ? '@everyone' : `<@&${roleId}>`;
  await deliver(app, interaction, channel, content, { embeds: [embed], ...(file ? { files: [{ attachment: file.attachment, name: file.name }] } : {}) });
}

const command = (name, description) => new SlashCommandBuilder().setName(name).setDescription(description).setDefaultMemberPermissions(P.ManageGuild);
const place = (option) => option.setName('canal').setDescription('Onde enviar (vazio: neste canal)').addChannelTypes(...PLACES);

export const commands = [
  { data: command('say', 'O bot envia a sua mensagem').addStringOption((option) => option.setName('mensagem').setDescription('O texto. Para pular linha, escreva \\n').setRequired(true).setMaxLength(2000)).addChannelOption(place)
    .addAttachmentOption((option) => option.setName('arquivo').setDescription('Imagem, vídeo ou outro arquivo, até 10 MB')), run: say },
  { data: command('say2', 'O bot envia uma mensagem com título, texto, imagem, cor e rodapé').addChannelOption(place).addRoleOption((option) => option.setName('marcar').setDescription('Cargo que recebe o aviso')), run: askCard },
];
export const modals = { 'say:send': sendCard };
