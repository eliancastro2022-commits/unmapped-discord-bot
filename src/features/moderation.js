import { escapeMarkdown, PermissionFlagsBits as P, SlashCommandBuilder } from 'discord.js';
import { card, minutesText, plural, quiet, record, Refusal, targetProblem, tell } from '../common.js';
import { duration, langOf, say } from '../languages.js';
import { config } from '../settings.js';
import { forReader } from './translation.js';

const DAY = 86_400_000;
const LONGEST_TIMEOUT = 28 * 1440;

/** What a number of warnings brings. Null: nothing yet. Past the last step, each new warning repeats it. */
export function punishmentFor(count, steps = config.avisos.punicoes) {
  const reached = steps.filter((step) => step.avisos <= count).sort((a, b) => b.avisos - a.avisos)[0];
  if (!reached) return null;
  const last = Math.max(...steps.map((step) => step.avisos));
  return count === reached.avisos || count > last ? reached : null;
}

/** Warns somebody, and silences them when the warnings add up. Used by /avisar and by the filter. */
export async function warn(app, member, byId, reason) {
  app.store.addWarning(member.id, byId, reason);
  const count = app.store.warnings(member.id, Date.now() - config.avisos.validadeDias * DAY).length;
  const step = punishmentFor(count);
  let silenced = 0;
  if (step && member.moderatable && !(member.communicationDisabledUntilTimestamp > Date.now() + step.silenciarMinutos * 60_000)) {
    await member.timeout(step.silenciarMinutos * 60_000, `${count} avisos`);
    silenced = step.silenciarMinutos;
  }
  return { count, silenced };
}

async function memberFrom(interaction) {
  const member = interaction.options.getMember('pessoa');
  if (!member) throw new Refusal('Essa pessoa não está no servidor.');
  const problem = targetProblem(interaction.member, member);
  if (problem) throw new Refusal(problem);
  return member;
}
const reasonFrom = (interaction) => interaction.options.getString('motivo') ?? 'Sem motivo informado';
const named = (user) => `${user} (${escapeMarkdown(user.username)})`;

/** Tells the person in their language. values: what the text needs, by language. False: they do not accept messages. */
async function letter(app, member, key, reason, more = () => ({})) {
  const lang = langOf(app, member);
  return tell(member.user, say(lang, key, { servidor: app.guild.name, motivo: await forReader(app, reason, lang), ...more(lang) }));
}

async function finish(app, interaction, title, user, reason, more = '') {
  await record(app, card(title, `**Pessoa:** ${named(user)}\n**Por:** ${interaction.user}\n**Motivo:** ${reason}${more ? `\n${more}` : ''}`));
}

const reason = (required) => (option) => option.setName('motivo').setDescription('Por quê').setMaxLength(400).setRequired(required);
const person = (option) => option.setName('pessoa').setDescription('Quem').setRequired(true);
const command = (name, description, permission) => new SlashCommandBuilder().setName(name).setDescription(description).setDefaultMemberPermissions(permission);

export const commands = [
  {
    data: command('avisar', 'Dá um aviso a alguém', P.ModerateMembers).addUserOption(person).addStringOption(reason(true)),
    async run(app, interaction) {
      const member = await memberFrom(interaction);
      if (member.user.bot) throw new Refusal('Bots não recebem avisos.');
      await interaction.deferReply({ flags: 64 });
      const why = reasonFrom(interaction);
      const { count, silenced } = await warn(app, member, interaction.user.id, why);
      const told = await letter(app, member, 'dmAviso', why, (lang) => ({ soma: silenced ? `\n${say(lang, 'dmAvisoSoma', { avisos: count, tempo: duration(silenced, lang) })}` : '' }));
      const more = `**Avisos válidos:** ${count}${silenced ? `\n**Silenciado por:** ${minutesText(silenced)}` : ''}`;
      await finish(app, interaction, 'Aviso', member.user, why, more);
      await interaction.editReply(`Aviso registrado. ${member} tem ${plural(count, 'aviso válido', 'avisos válidos')}.${silenced ? ` Silenciei por ${minutesText(silenced)}.` : ''}${told ? '' : ' Não consegui avisar por mensagem privada.'}`);
    },
  },
  {
    data: command('avisos', 'Mostra os avisos de alguém', P.ModerateMembers).addUserOption(person),
    async run(app, interaction) {
      const user = interaction.options.getUser('pessoa');
      const since = Date.now() - config.avisos.validadeDias * DAY;
      const list = app.store.warnings(user.id).slice(-15).reverse();
      const lines = list.map((entry) => `\`${entry.id}\` <t:${Math.floor(entry.at / 1000)}:d> ${entry.at < since ? '(vencido) ' : ''}por <@${entry.byId}>: ${entry.reason.slice(0, 180)}`);
      await interaction.reply({ embeds: [card(`Avisos de ${user.displayName}`, lines.join('\n') || 'Nenhum aviso.')], flags: 64 });
    },
  },
  {
    data: command('remover-aviso', 'Apaga um aviso pelo número que aparece em /avisos', P.ModerateMembers).addIntegerOption((option) => option.setName('numero').setDescription('Número do aviso').setMinValue(1).setRequired(true)),
    async run(app, interaction) {
      const id = interaction.options.getInteger('numero');
      if (!app.store.removeWarning(id)) throw new Refusal('Não existe aviso com esse número.');
      await record(app, card('Aviso removido', `Aviso ${id}, por ${interaction.user}`));
      await interaction.reply(quiet(`Aviso ${id} removido.`));
    },
  },
  {
    data: command('silenciar', 'Impede alguém de falar por um tempo', P.ModerateMembers).addUserOption(person)
      .addIntegerOption((option) => option.setName('minutos').setDescription('Por quantos minutos (1440 = 1 dia)').setMinValue(1).setMaxValue(LONGEST_TIMEOUT).setRequired(true)).addStringOption(reason(false)),
    async run(app, interaction) {
      const member = await memberFrom(interaction);
      if (!member.moderatable) throw new Refusal('Não consigo silenciar essa pessoa: ela é administradora ou está acima de mim.');
      await interaction.deferReply({ flags: 64 });
      const minutes = interaction.options.getInteger('minutos'), why = reasonFrom(interaction);
      await member.timeout(minutes * 60_000, `${interaction.user.username}: ${why}`);
      await letter(app, member, 'dmSilenciado', why, (lang) => ({ tempo: duration(minutes, lang) }));
      await finish(app, interaction, 'Silenciado', member.user, why, `**Por quanto tempo:** ${minutesText(minutes)}`);
      await interaction.editReply(`${member} ficará sem falar por ${minutesText(minutes)}.`);
    },
  },
  {
    data: command('liberar', 'Deixa falar de novo alguém que foi silenciado', P.ModerateMembers).addUserOption(person),
    async run(app, interaction) {
      const member = await memberFrom(interaction);
      if (!member.isCommunicationDisabled()) throw new Refusal('Essa pessoa não está silenciada.');
      await member.timeout(null, interaction.user.username);
      await finish(app, interaction, 'Pode falar de novo', member.user, 'Liberado pela equipe');
      await interaction.reply(quiet(`${member} pode falar de novo.`));
    },
  },
  {
    data: command('expulsar', 'Tira alguém do servidor; a pessoa pode voltar com um convite', P.KickMembers).addUserOption(person).addStringOption(reason(true)),
    async run(app, interaction) {
      const member = await memberFrom(interaction);
      if (!member.kickable) throw new Refusal('Não consigo expulsar essa pessoa.');
      await interaction.deferReply({ flags: 64 });
      const why = reasonFrom(interaction);
      // Before: afterwards there may be no server in common to write to them.
      await letter(app, member, 'dmExpulso', why);
      await member.kick(`${interaction.user.username}: ${why}`);
      await finish(app, interaction, 'Expulso', member.user, why);
      await interaction.editReply(`${member.user.username} foi expulso.`);
    },
  },
  {
    data: command('banir', 'Bane alguém, mesmo que já tenha saído (aceita o ID)', P.BanMembers).addUserOption(person).addStringOption(reason(true))
      .addIntegerOption((option) => option.setName('apagar_mensagens').setDescription('Apagar as mensagens recentes da pessoa').addChoices({ name: 'Não apagar', value: 0 }, { name: 'Última hora', value: 3600 }, { name: 'Último dia', value: 86_400 }, { name: 'Última semana', value: 604_800 })),
    async run(app, interaction) {
      const user = interaction.options.getUser('pessoa'), member = interaction.options.getMember('pessoa');
      if (member) await memberFrom(interaction);
      if (user.id === interaction.user.id || user.id === app.client.user.id) throw new Refusal('Não dá para banir essa conta.');
      if (member && !member.bannable) throw new Refusal('Não consigo banir essa pessoa.');
      await interaction.deferReply({ flags: 64 });
      const why = reasonFrom(interaction);
      if (member) await letter(app, member, 'dmBanido', why);
      await app.guild.members.ban(user.id, { reason: `${interaction.user.username}: ${why}`, deleteMessageSeconds: interaction.options.getInteger('apagar_mensagens') ?? 0 });
      await finish(app, interaction, 'Banido', user, why);
      await interaction.editReply(`${user.username} foi banido.`);
    },
  },
  {
    data: command('desbanir', 'Tira o banimento de alguém (cole o ID da pessoa)', P.BanMembers).addUserOption(person),
    async run(app, interaction) {
      const user = interaction.options.getUser('pessoa');
      const ban = await app.guild.bans.fetch(user.id).catch(() => null);
      if (!ban) throw new Refusal('Essa conta não está banida.');
      await app.guild.members.unban(user.id, interaction.user.username);
      await finish(app, interaction, 'Banimento retirado', user, 'Decisão da equipe');
      await interaction.reply(quiet(`${user.username} pode voltar ao servidor.`));
    },
  },
  {
    data: command('limpar', 'Apaga as últimas mensagens deste canal', P.ManageMessages)
      .addIntegerOption((option) => option.setName('quantidade').setDescription('Quantas (até 100)').setMinValue(1).setMaxValue(100).setRequired(true))
      .addUserOption((option) => option.setName('pessoa').setDescription('Só as mensagens desta pessoa')),
    async run(app, interaction) {
      await interaction.deferReply({ flags: 64 });
      const wanted = interaction.options.getInteger('quantidade'), only = interaction.options.getUser('pessoa');
      const recent = await interaction.channel.messages.fetch({ limit: 100 });
      const chosen = [...recent.values()].filter((message) => !message.pinned && (!only || message.author.id === only.id)).slice(0, wanted);
      // Discord refuses to delete many at once when they are older than two weeks: those stay.
      const gone = chosen.length ? await interaction.channel.bulkDelete(chosen, true) : { size: 0 };
      await record(app, card('Mensagens apagadas', `${plural(gone.size, 'mensagem', 'mensagens')} em ${interaction.channel}, por ${interaction.user}${only ? `, só de ${only}` : ''}`));
      await interaction.editReply(`Apaguei ${plural(gone.size, 'mensagem', 'mensagens')}.${gone.size < chosen.length ? ' As outras têm mais de duas semanas, e o Discord não deixa apagar em grupo.' : ''}`);
    },
  },
];
