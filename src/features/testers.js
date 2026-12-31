import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, LabelBuilder, ModalBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { card, isStaff, plural, quiet, record, Refusal, tell } from '../common.js';
import { duration, HOME, labelOf, langHere, say, textsOf } from '../languages.js';
import { config, fill } from '../settings.js';
import { usable } from './roles.js';
import { forReader, postTranslation } from './translation.js';

const DAY = 86_400_000, GREEN = '#4F8A4B', GREY = '#7A7F85';
const textOf = (lang) => textsOf(lang).testes, field = (index) => `q${index}`;
const button = (action, id, label, style) => new ButtonBuilder().setCustomId(`test:${action}:${id}`).setLabel(label).setStyle(style);

/** Refuses who may not ask for a place now, and says why. */
function checkMay(app, member, lang) {
  const { store } = app, tester = store.get('tester_role'), supporter = store.get('supporter_role');
  if (!store.get('applications_channel') || !tester || !supporter) throw new Refusal(say(lang, 'testeFechado'));
  if (member.roles.cache.has(tester)) throw new Refusal(textOf(lang).jaTesta);
  if (!member.roles.cache.has(supporter)) throw new Refusal(textOf(lang).soApoiadores);
  const last = store.lastApplication(member.id);
  if (last?.status === 'open') throw new Refusal(say(lang, 'testePendente'));
  const again = last?.status === 'refused' ? last.decidedAt + config.testes.diasParaPedirDeNovo * DAY : 0;
  if (again > Date.now()) throw new Refusal(say(lang, 'testeEspere', { data: `<t:${Math.ceil(again / 1000)}:D>` }));
}

function input({ tipo, opcoes }, index, lang) {
  if (tipo === 'lista') return ['setStringSelectMenuComponent', new StringSelectMenuBuilder().setCustomId(field(index)).setPlaceholder(say(lang, 'escolha')).setRequired(true).addOptions(opcoes.map((label, option) => ({ label, value: String(option) })))];
  return ['setTextInputComponent', new TextInputBuilder().setCustomId(field(index)).setStyle(tipo === 'longo' ? TextInputStyle.Paragraph : TextInputStyle.Short).setMinLength(5).setMaxLength(tipo === 'longo' ? 900 : 200).setRequired(true)];
}

async function ask(app, interaction, asked) {
  const lang = langHere(app, interaction, asked);
  checkMay(app, interaction.member, lang);
  await interaction.showModal(new ModalBuilder().setCustomId(`test:new:${lang}`).setTitle(textOf(lang).titulo).addLabelComponents(textOf(lang).perguntas.map((question, index) => {
    const label = new LabelBuilder().setLabel(question.pergunta), [set, component] = input(question, index, lang);
    if (question.ajuda) label.setDescription(question.ajuda);
    return label[set](component);
  })));
}

async function create(app, interaction, asked) {
  const { store, guild } = app, { member, user } = interaction, lang = langHere(app, interaction, asked);
  checkMay(app, member, lang);
  // The team reads the questions and the choices in its own language, and what was written as it came.
  const answers = textOf(HOME).perguntas.map((question, index) => ({ name: question.pergunta, value: (question.tipo === 'lista' ? interaction.fields.getStringSelectValues(field(index)).map((option) => question.opcoes[option] ?? option).join(', ') : interaction.fields.getTextInputValue(field(index)).trim()) || '-' }));
  // Written down before the first wait: a second one finds it and is refused.
  const id = store.addApplication(user.id, lang);
  let channel;
  try {
    await interaction.deferReply({ flags: 64 });
    channel = await guild.channels.fetch(store.get('applications_channel')); const staff = store.get('staff_role'), days = Math.max(0, Math.floor((Date.now() - member.joinedTimestamp) / DAY));
    await channel.send({
      content: staff ? `<@&${staff}>` : undefined, allowedMentions: { roles: staff ? [staff] : [] },
      embeds: [card(`Pedido de teste ${id}`, `${user}, no servidor há ${plural(days, 'dia', 'dias')}${lang === HOME ? '' : `\n**Idioma:** ${labelOf(lang)}`}`).addFields(answers).setThumbnail(member.displayAvatarURL({ size: 128 }))],
      components: [new ActionRowBuilder().addComponents(button('approve', id, 'Aprovar', ButtonStyle.Success), button('refuse', id, 'Recusar', ButtonStyle.Danger))],
    });
  } catch (error) { store.dropApplication(id); throw error; }
  await interaction.editReply(textOf(lang).enviado);
  if (lang !== HOME) await postTranslation(app, channel, `**Pedido de teste ${id}**\n${answers.filter((_, index) => textOf(HOME).perguntas[index].tipo !== 'lista').map(({ value }, index) => `${index + 1}. ${value}`).join('\n')}`);
}

function openOne(app, interaction, id) {
  if (!isStaff(interaction.member, app.store)) throw new Refusal('Só a equipe pode fazer isso.');
  const application = app.store.application(Number(id));
  if (application?.status !== 'open') throw new Refusal('Este pedido já foi respondido.');
  return application;
}
const memberOf = (app, userId) => app.guild.members.fetch(userId).catch((error) => { if (error.code === 10007) return null; throw error; });

/** Closes the card of the request and tells the person in private. */
async function finish(app, interaction, { id, userId }, { color, result, message }) {
  const [before] = interaction.message.embeds, embed = before ? EmbedBuilder.from(before) : card(`Pedido de teste ${id}`, `<@${userId}>`);
  await interaction.editReply({ content: '', embeds: [embed.setColor(color).setFooter({ text: `${result} por ${interaction.member.displayName}` })], components: [] });
  const user = message && await app.client.users.fetch(userId).catch(() => null);
  if (message && !(user && await tell(user, message))) await interaction.followUp(quiet(`Pedido respondido, mas <@${userId}> não recebe mensagens no privado. Avise por aqui.`));
  await record(app, card(`Pedido de teste ${result.toLowerCase()}`, `<@${userId}>, por ${interaction.user}`));
}

async function approve(app, interaction, id) {
  const application = openOne(app, interaction, id), { store } = app, role = usable(app, store.get('tester_role'));
  await interaction.deferUpdate();
  const member = await memberOf(app, application.userId);
  if (!store.decideApplication(application.id, member ? 'approved' : 'refused', interaction.user.id)) throw new Refusal('Este pedido já foi respondido.');
  if (!member) return finish(app, interaction, application, { color: GREY, result: 'Encerrado porque a pessoa saiu,' });
  try { await member.roles.add(role, `Pedido de teste aprovado por ${interaction.user.username}`); } catch (error) { store.undecideApplication(application.id); throw error; }
  await finish(app, interaction, application, { color: GREEN, result: 'Aprovado', message: textOf(application.lang).aprovado });
}

async function askReason(app, interaction, id) {
  const application = openOne(app, interaction, id);
  const reason = new TextInputBuilder().setCustomId('reason').setStyle(TextInputStyle.Paragraph).setMaxLength(500).setRequired(false);
  await interaction.showModal(new ModalBuilder().setCustomId(`test:reason:${application.id}`).setTitle('Recusar o pedido').addLabelComponents(
    new LabelBuilder().setLabel('Motivo, se quiser contar').setDescription('A pessoa recebe este texto no privado.').setTextInputComponent(reason)));
}

async function refuse(app, interaction, id) {
  const application = openOne(app, interaction, id), reason = interaction.fields.getTextInputValue('reason').trim();
  if (!app.store.decideApplication(application.id, 'refused', interaction.user.id)) throw new Refusal('Este pedido já foi respondido.');
  await interaction.deferUpdate();
  const { lang } = application, why = reason && `\n\n${say(lang, 'motivo', { motivo: await forReader(app, reason, lang) })}`;
  await finish(app, interaction, application, { color: GREY, result: 'Recusado', message: `${fill(textOf(lang).recusado, { dias: duration(config.testes.diasParaPedirDeNovo * 1440, lang) })}${why}` });
}

export const buttons = { 'test:ask': ask, 'test:approve': approve, 'test:refuse': askReason };
export const modals = { 'test:new': create, 'test:reason': refuse };
