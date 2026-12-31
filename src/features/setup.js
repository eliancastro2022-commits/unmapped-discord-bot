import { ChannelType, parseEmoji, PermissionFlagsBits as P, SlashCommandBuilder } from 'discord.js';
import { card, NEEDED, quiet, Refusal, roleProblem } from '../common.js';
import { chatKey, LANGS, MANY, roleKey } from '../languages.js';
import { publish, welcomePanel } from './build.js';
import { MAX_ROLES, refreshRolesPanel, rolesPanel, rulesPanel } from './roles.js';
import { ticketsPanel } from './tickets.js';

const TEXT = [ChannelType.GuildText, ChannelType.GuildAnnouncement];
/** Option of the command, key where it is kept, and what it is for. */
const CHANNELS = [
  ['boas_vindas', 'welcome_channel', 'Onde o bot recebe quem entra', TEXT],
  ['regras', 'rules_channel', 'Canal das regras', TEXT],
  ['registro', 'log_channel', 'Canal só da equipe, com tudo o que o bot fez', TEXT],
  ['sugestoes', 'suggestions_forum', 'O fórum de sugestões que já existe', [ChannelType.GuildForum]],
  ['pedidos_teste', 'applications_channel', 'Canal só da equipe, onde chegam os pedidos de teste', TEXT],
  ['tickets', 'ticket_category', 'Categoria onde os tickets são criados', [ChannelType.GuildCategory]],
  ...(MANY ? LANGS.map(({ codigo, nome }) => [`chat_${codigo}`, chatKey(codigo), `Chat em ${nome}`, TEXT]) : []),
];
const ROLES = [['equipe', 'staff_role', 'Cargo de quem atende os tickets'], ['entrada', 'entry_role', 'Cargo que a pessoa recebe ao aceitar as regras'], ['apoiador', 'supporter_role', 'Cargo de quem apoia o projeto e pode pedir para testar'], ['testador', 'tester_role', 'Cargo de quem teve o pedido de teste aprovado'],
  ...(MANY ? LANGS.map(({ codigo, nome }) => [`idioma_${codigo}`, roleKey(codigo), `Cargo de quem conversa em ${nome}`]) : [])];
/** The bot gives these to people: they must be harmless. */
const GIVEN = ['entry_role', 'supporter_role', 'tester_role', ...LANGS.map(({ codigo }) => roleKey(codigo))];

function validEmoji(text) {
  if (/^<a?:\w{2,32}:\d{17,20}>$/.test(text)) return parseEmoji(text) !== null;
  return /^(\p{RGI_Emoji})$/v.test(text);
}

async function setAll(app, interaction, list, kind) {
  const chosen = list.filter(([option]) => interaction.options.get(option));
  if (!chosen.length) throw new Refusal('Escolha pelo menos uma opção.');
  const done = chosen.map(([option, key]) => {
    const value = kind === 'channel' ? interaction.options.getChannel(option) : interaction.options.getRole(option);
    if (GIVEN.includes(key)) { const problem = roleProblem(value, app.guild.members.me); if (problem) throw new Refusal(`Não posso entregar ${value}: ${problem}.`); }
    if (key === 'staff_role' && value.id === app.guild.id) throw new Refusal('O @everyone não pode ser a equipe: todos veriam os tickets.');
    return [key, value];
  });
  for (const [key, value] of done) app.store.set(key, value.id);
  await interaction.reply(quiet(`Guardado: ${done.map(([, value]) => `${value}`).join(', ')}. Use \`/configurar ver\` para conferir.`));
}

async function addRole(app, interaction) {
  const role = interaction.options.getRole('cargo'), label = interaction.options.getString('nome') ?? role.name, emoji = interaction.options.getString('emoji')?.trim() || null;
  const problem = roleProblem(role, app.guild.members.me);
  if (problem) throw new Refusal(`Não posso entregar esse cargo: ${problem}.`);
  if (emoji && !validEmoji(emoji)) throw new Refusal('Isso não é um emoji. Use um só, escolhido na lista do Discord.');
  const roles = app.store.selfRoles();
  if (roles.length >= MAX_ROLES && !roles.some((entry) => entry.roleId === role.id)) throw new Refusal(`O painel comporta ${MAX_ROLES} cargos.`);
  app.store.addSelfRole(role.id, label.slice(0, 80), emoji);
  await interaction.reply(quiet(`${role} está na lista. ${await refreshRolesPanel(app) ? 'O painel foi atualizado.' : 'Publique com `/painel tipo:Cargos`.'}`));
}

async function removeRole(app, interaction) {
  const role = interaction.options.getRole('cargo');
  if (!app.store.removeSelfRole(role.id)) throw new Refusal('Esse cargo não está na lista.');
  await interaction.reply(quiet(`${role} saiu da lista.${await refreshRolesPanel(app) ? ' O painel foi atualizado.' : ''}`));
}

/** What is chosen and what is still wrong, in words. */
export function check(app) {
  const { guild, store } = app, me = guild.members.me, problems = [];
  const missing = Object.entries(NEEDED).filter(([flag]) => !me.permissions.has(P[flag])).map(([, name]) => name);
  if (missing.length) problems.push(`Faltam permissões no cargo do bot: ${missing.join(', ')}.`);
  const lines = CHANNELS.map(([, key, description]) => {
    const id = store.get(key), channel = id && guild.channels.cache.get(id);
    if (id && !channel) problems.push(`O canal de "${description}" foi apagado. Escolha outro.`);
    else if (channel && TEXT.includes(channel.type) && !channel.permissionsFor(me).has([P.ViewChannel, P.SendMessages, P.EmbedLinks])) problems.push(`Não consigo escrever em ${channel}.`);
    if (['log_channel', 'applications_channel'].includes(key) && channel?.permissionsFor(guild.id)?.has(P.ViewChannel)) problems.push(`Todo mundo consegue ver ${channel}. Deixe só para a equipe.`);
    return `${channel ? '✅' : '▫️'} ${description}: ${channel ?? 'não escolhido'}`;
  });
  for (const [, key, description] of ROLES) {
    const id = store.get(key), role = id && guild.roles.cache.get(id);
    if (id && !role) problems.push(`O cargo de "${description}" foi apagado. Escolha outro.`);
    if (role && GIVEN.includes(key)) { const problem = roleProblem(role, me); if (problem) problems.push(`${role}: ${problem}.`); }
    lines.push(`${role ? '✅' : '▫️'} ${description}: ${role ?? 'não escolhido'}`);
  }
  for (const { roleId, label } of store.selfRoles()) {
    const role = guild.roles.cache.get(roleId), problem = role ? roleProblem(role, me) : 'o cargo foi apagado';
    if (problem) problems.push(`Cargo "${label}" do painel: ${problem}.`);
  }
  lines.push(`Cargos no painel: ${store.selfRoles().map((entry) => `<@&${entry.roleId}>`).join(', ') || 'nenhum'}`);
  return { lines, problems };
}

const KINDS = { inicio: ['welcome_panel', (app) => welcomePanel(app)], regras: ['rules_panel', () => rulesPanel()], cargos: ['roles_panel', (app) => rolesPanel(app.store)], tickets: ['tickets_panel', () => ticketsPanel()] };

/** Whether the tickets are translated, and what it is costing. */
async function translation(app) {
  if (!MANY) return { line: null };
  if (!app.translator) return { line: '▫️ Tradução dos tickets: desligada. Para ligar, crie a variável ANTHROPIC_API_KEY na hospedagem' };
  try {
    const { today, month, limit } = await app.translator.usage(), dollars = (value) => `US$ ${value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    return { line: `✅ Tradução dos tickets: ligada. Gasto estimado: ${dollars(month)} neste mês, ${dollars(today)} hoje (limite de ${dollars(limit)} por dia)` };
  } catch (error) { return { line: '▫️ Tradução dos tickets: parada', problem: `Tradução dos tickets: ${error.message}.` }; }
}

async function panel(app, interaction) {
  const kind = interaction.options.getString('tipo'), channel = interaction.options.getChannel('canal') ?? interaction.channel;
  if (kind === 'cargos' && !app.store.selfRoles().length) throw new Refusal('Adicione os cargos antes, com `/configurar cargo-adicionar`.');
  if (kind === 'tickets' && !(app.store.get('ticket_category') && app.store.get('staff_role'))) throw new Refusal('Escolha antes a categoria dos tickets (`/configurar canais`) e o cargo da equipe (`/configurar cargos`).');
  if (!TEXT.includes(channel.type)) throw new Refusal('Escolha um canal de texto.');
  if (!channel.permissionsFor(app.guild.members.me).has([P.ViewChannel, P.SendMessages, P.EmbedLinks])) throw new Refusal(`Não tenho permissão para escrever em ${channel}.`);
  await interaction.deferReply({ flags: 64 });
  const [key, content] = KINDS[kind];
  await publish(app, key, channel, content(app));
  await interaction.editReply(`Painel publicado em ${channel}.`);
}

const setup = new SlashCommandBuilder().setName('configurar').setDescription('Diz ao bot quais canais e cargos usar').setDefaultMemberPermissions(P.ManageGuild)
  .addSubcommand((sub) => CHANNELS.reduce((all, [name, , description, types]) => all.addChannelOption((option) => option.setName(name).setDescription(description).addChannelTypes(...types)), sub.setName('canais').setDescription('Escolhe os canais')))
  .addSubcommand((sub) => ROLES.reduce((all, [name, , description]) => all.addRoleOption((option) => option.setName(name).setDescription(description)), sub.setName('cargos').setDescription('Escolhe o cargo da equipe e o de entrada')))
  .addSubcommand((sub) => sub.setName('cargo-adicionar').setDescription('Põe um cargo no painel em que as pessoas escolhem').addRoleOption((option) => option.setName('cargo').setDescription('O cargo').setRequired(true))
    .addStringOption((option) => option.setName('nome').setDescription('O que aparece no botão').setMaxLength(80)).addStringOption((option) => option.setName('emoji').setDescription('Emoji do botão')))
  .addSubcommand((sub) => sub.setName('cargo-remover').setDescription('Tira um cargo do painel').addRoleOption((option) => option.setName('cargo').setDescription('O cargo').setRequired(true)))
  .addSubcommand((sub) => sub.setName('ver').setDescription('Mostra o que está escolhido e o que falta'));

export const commands = [
  {
    data: setup,
    async run(app, interaction) {
      switch (interaction.options.getSubcommand()) {
        case 'canais': return setAll(app, interaction, CHANNELS, 'channel');
        case 'cargos': return setAll(app, interaction, ROLES, 'role');
        case 'cargo-adicionar': return addRole(app, interaction);
        case 'cargo-remover': return removeRole(app, interaction);
        default: {
          await interaction.deferReply({ flags: 64 });
          const { lines, problems } = check(app), { line, problem } = await translation(app);
          if (line) lines.push(line);
          if (problem) problems.push(problem);
          return interaction.editReply({ embeds: [card('Configuração do bot', `${lines.join('\n')}\n\n${problems.length ? `**Para corrigir**\n${problems.map((problem) => `⚠️ ${problem}`).join('\n')}` : 'Tudo certo com as permissões.'}`.slice(0, 4000))] });
        }
      }
    },
  },
  {
    data: new SlashCommandBuilder().setName('painel').setDescription('Publica um painel com botões').setDefaultMemberPermissions(P.ManageGuild)
      .addStringOption((option) => option.setName('tipo').setDescription('Qual painel').setRequired(true).addChoices({ name: 'Boas-vindas', value: 'inicio' }, { name: 'Regras', value: 'regras' }, { name: 'Cargos', value: 'cargos' }, { name: 'Tickets', value: 'tickets' }))
      .addChannelOption((option) => option.setName('canal').setDescription('Onde publicar (vazio: neste canal)').addChannelTypes(...TEXT)),
    run: panel,
  },
];
