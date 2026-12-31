import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType as T, OverwriteType, PermissionFlagsBits as P, SlashCommandBuilder } from 'discord.js';
import { card, NEEDED, quiet, record, Refusal, roleProblem } from '../common.js';
import { chatKey, chosen, flagButtons, flagCalls, HOME, LANGS, languageRole, MANY, roleKey, rows, textsOf } from '../languages.js';
import { fill, texts } from '../settings.js';
import { rolesPanel, rulesPanel } from './roles.js';
import { ticketsPanel } from './tickets.js';
import { tidyWelcome } from './welcome.js';

const TEXT = [T.GuildText, T.GuildAnnouncement], VOICE = [T.GuildVoice, T.GuildStageVoice], FORUM = [T.GuildForum, T.GuildMedia], CATEGORY = [T.GuildCategory];
const READ = ['ViewChannel', 'ReadMessageHistory'], WRITE = ['SendMessages', 'SendMessagesInThreads'], THREADS = ['CreatePublicThreads', 'CreatePrivateThreads'], TALK = ['Connect', 'Speak'];
/** The only permissions this command touches. Any other one, and any role it does not know, stays as it was. */
const SCOPE = [...READ, ...WRITE, ...THREADS, ...TALK];

/** "📌 INÍCIO" and "inicio" are the same name. */
export const plain = (name) => name.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g, '');
const PRETTY = new Map([...texts.nomes.categorias, ...texts.nomes.canais].map((name) => [plain(name), name]));

const ROLES = [
  { key: 'staff', name: 'Equipe', keep: 'staff_role', known: /^(equipe|staff|moderador|moderadora|moderadores|moderacao|mod|mods)$/, about: 'cuida dos tickets, apaga mensagens e silencia', more: { hoist: true, permissions: [P.ManageMessages, P.ManageThreads, P.ModerateMembers] } },
  { key: 'member', name: 'Sobrevivente', keep: 'entry_role', known: /^(sobreviventes?|membros?|jogador|jogadores|players?|verificados?)$/, about: 'quem aceita as regras recebe', given: true },
  { key: 'tester', name: 'Testador', keep: 'tester_role', known: /^(testador|testadora|testadores|testers?|playtesters?)$/, about: 'recebe quem tiver o pedido de teste aprovado', given: true },
  { key: 'supporter', name: 'Apoiador', keep: 'supporter_role', known: /^(apoiador|apoiadora|apoiadores|supporters?)$/, about: 'a equipe dá a quem apoia o projeto; só ele pode pedir para testar', more: { hoist: true, permissions: [] }, given: true },
  { key: 'news', name: 'Avisos de novidades', known: /^avisosdenovidades$/, about: 'cada pessoa escolhe', emoji: '🔔', given: true },
  ...(MANY ? LANGS.map(({ codigo, nome, bandeira, chat }) => ({ key: codigo, name: `${bandeira} ${nome}`, keep: roleKey(codigo), known: new RegExp(`^${plain(nome)}$`), about: `quem clica na bandeira recebe; abre o #${chat}`, given: true, lang: codigo })) : []),
];

/** Roles that people could choose before and that now have another way. They leave the panel; nobody deletes them. */
const RETIRED = /^querotestar$/;
const retired = (app) => app.store.selfRoles().filter(({ label }) => RETIRED.test(plain(label)));

/** What each group may do. Who is not written there gets nothing of its own and follows @everyone. */
const MODES = {
  board: { title: '📢 Todos leem, só a equipe escreve', everyone: [READ, [...WRITE, ...THREADS]], staff: [[...READ, ...WRITE]] },
  forum: { title: '💡 Todos leem, só quem aceitou as regras escreve', everyone: [READ, WRITE], member: [WRITE], staff: [[...READ, ...WRITE]] },
  members: { title: '💬 Só quem aceitou as regras', everyone: [[], ['ViewChannel']], member: [[...READ, ...WRITE, ...TALK]], staff: [[...READ, ...WRITE, ...TALK]] },
  language: { title: '🌎 Quem aceitou as regras, cada um no chat do seu idioma', everyone: [[], ['ViewChannel']], language: [[...READ, ...WRITE, ...TALK]], staff: [[...READ, ...WRITE, ...TALK]] },
  testers: { title: '🧪 Só testadores', everyone: [[], ['ViewChannel']], tester: [[...READ, ...WRITE, ...TALK]], staff: [[...READ, ...WRITE, ...TALK]] },
  testersBoard: { title: '🧪 Só testadores, e só a equipe escreve', everyone: [[], ['ViewChannel']], tester: [READ, [...WRITE, ...THREADS]], staff: [[...READ, ...WRITE]] },
  staff: { title: '🔒 Só a equipe', everyone: [[], ['ViewChannel']], staff: [[...READ, ...WRITE, ...TALK]] },
};

/** The server. create: made when it is missing; the others are only adjusted when they exist. */
const LAYOUT = [
  { name: 'INÍCIO', types: CATEGORY, mode: 'board' },
  { name: 'boas-vindas', types: TEXT, mode: 'board', keep: 'welcome_channel' },
  { name: 'regras', types: TEXT, mode: 'board', keep: 'rules_channel' },
  { name: 'novidades', types: TEXT, mode: 'board' },
  { name: 'cargos', types: TEXT, mode: 'board', create: true, under: 'INÍCIO' },
  { name: 'suporte', types: TEXT, mode: 'board', create: true, under: 'INÍCIO' },
  { name: 'sugestões', types: FORUM, mode: 'forum', keep: 'suggestions_forum' },
  { name: 'bugs', types: FORUM, mode: 'forum' },
  { name: 'bastidores', types: TEXT, mode: 'board' },
  { name: 'Comunidade', types: CATEGORY, mode: 'members' },
  ...(MANY ? LANGS.map(({ codigo, chat }, index) => ({ name: chat, types: TEXT, mode: 'language', lang: codigo, keep: chatKey(codigo), ...(index ? { create: true, under: 'Comunidade', after: LANGS[index - 1].chat } : {}) })) : [{ name: 'chat', types: TEXT, mode: 'members' }]),
  { name: 'prints-clips', types: TEXT, mode: 'members' },
  { name: 'sala geral', types: VOICE, mode: 'members' },
  { name: 'Testes', types: CATEGORY, mode: 'testers' },
  { name: 'feedback', types: FORUM, mode: 'testers' },
  { name: 'avisos-de-teste', types: TEXT, mode: 'testersBoard' },
  { name: 'sala-de-teste', types: VOICE, mode: 'testers' },
  { name: 'Equipe', types: CATEGORY, mode: 'staff', create: true },
  { name: 'registro', types: TEXT, mode: 'staff', keep: 'log_channel', create: true, under: 'Equipe' },
  { name: 'pedidos-de-teste', types: TEXT, mode: 'staff', keep: 'applications_channel', create: true, under: 'Equipe' },
  { name: 'Tickets', types: CATEGORY, mode: 'staff', keep: 'ticket_category', create: true },
];

function findChannel(app, { name, types, keep }) {
  const { cache } = app.guild.channels, kept = keep && cache.get(app.store.get(keep));
  return kept && types.includes(kept.type) ? kept : cache.find((channel) => types.includes(channel.type) && plain(channel.name) === plain(name));
}

/** What stays in the welcome channel, with the flags. lang: for one person, in that language. A line about a channel that does not exist is left out. */
export function welcomePanel(app, lang) {
  const { titulo, texto, itens, botao, endereco } = textsOf(lang).inicio, site = new ButtonBuilder().setLabel(botao).setStyle(ButtonStyle.Link).setURL(endereco);
  const places = Object.fromEntries(LAYOUT.map((spec) => [plain(spec.name), findChannel(app, spec)]).filter(([, channel]) => channel).map(([name, channel]) => [name, `${channel}`]));
  const lines = itens.map((item) => fill(item, places)).filter((line) => !/\{\w+\}/.test(line));
  const embeds = [card(titulo, [texto, ...lines].join('\n\n'))];
  return lang || !MANY ? { embeds, components: rows([site]) } : { content: flagCalls(), embeds, components: rows([...flagButtons(), site]) };
}

function findRole(app, { key, keep, known }, chat) {
  const { cache } = app.guild.roles, kept = keep && cache.get(app.store.get(keep));
  if (kept) return kept;
  const free = cache.filter((role) => role.id !== app.guild.id && !role.managed), named = free.filter((role) => known.test(plain(role.name))).sort((a, b) => b.position - a.position).first();
  if (named || key !== 'member' || !chat) return named;
  // The chat was already closed: the one role that opens it is the one of the members, whatever its name.
  const languages = ROLES.filter(({ lang }) => lang), opens = free.filter((role) => !languages.some((spec) => app.store.get(spec.keep) === role.id || spec.known.test(plain(role.name))) && chat.permissionOverwrites.cache.get(role.id)?.allow.has(P.ViewChannel) && !roleProblem(role, app.guild.members.me));
  return opens.size === 1 ? opens.first() : undefined;
}

/** What exists, what is missing and what stops the bot. Changes nothing. */
function look(app) {
  const me = app.guild.members.me, channels = LAYOUT.map((spec) => ({ spec, channel: findChannel(app, spec) }));
  const chat = channels.find(({ spec }) => spec.name === LANGS[0].chat).channel, roles = ROLES.map((spec) => ({ spec, role: findRole(app, spec, chat) }));
  const problems = [], missing = Object.entries(NEEDED).filter(([flag]) => flag !== 'MentionEveryone' && !me.permissions.has(P[flag])).map(([, name]) => name);
  if (missing.length) problems.push(`Faltam permissões no meu cargo: ${missing.join(', ')}.`);
  for (const { spec, role } of roles) {
    const problem = role && spec.given && roleProblem(role, me);
    if (problem) problems.push(`Não posso entregar o cargo ${role}: ${problem}.`);
  }
  const closed = channels.filter(({ channel }) => channel && !channel.permissionsFor(me).has([P.ViewChannel, P.ManageRoles, ...(VOICE.includes(channel.type) ? [P.Connect] : [])])).map(({ channel }) => channel.name);
  if (closed.length) problems.push(`Não tenho acesso a: ${closed.join(', ')}. Em **Configurações do servidor > Cargos > ${me.roles.botRole?.name ?? me.displayName} > Permissões**, ligue **Administrador**, salve e use \`/montar\` de novo. Depois de montar, desligue: não preciso mais dele.`);
  return { channels, roles, problems, leaving: retired(app) };
}

function describe({ channels, roles, problems, leaving }) {
  const lines = ['**Cargos**', ...roles.map(({ spec, role }) => `${role ? `✅ ${role} (já existe)` : `➕ ${spec.name}`}: ${spec.about}`)];
  const fresh = channels.filter(({ spec, channel }) => spec.create && !channel).map(({ spec }) => `${spec.types === CATEGORY ? 'categoria ' : '#'}${spec.name}`);
  if (fresh.length) lines.push('', `**Vou criar:** ${fresh.join(', ')}`);
  for (const { roleId } of leaving) lines.push(`➖ <@&${roleId}> sai do painel de cargos: testar agora é um pedido com perguntas, no suporte. O cargo continua existindo; apague se quiser.`);
  if (roles.some(({ role }) => role)) lines.push('Não mudo os poderes dos cargos que já existem.');
  lines.push('', '**Quem vê e quem escreve**');
  for (const [mode, { title }] of Object.entries(MODES)) {
    const names = channels.filter(({ spec, channel }) => spec.mode === mode && spec.types !== CATEGORY && (channel || spec.create)).map(({ spec, channel }) => `${channel ?? `#${spec.name}`}${spec.lang ? ` ${LANGS.find(({ codigo }) => codigo === spec.lang).bandeira}` : ''}`);
    if (mode === 'staff') names.push('os tickets');
    if (names.length) lines.push(`${title}: ${names.join(', ')}`);
  }
  lines.push('', '**Mensagens fixas:** boas-vindas, regras, cargos e suporte (tickets, apoio e pedido de teste), cada uma no seu canal, com botões de idioma.', `**Limpeza:** no boas-vindas fica só o painel. Apago as mensagens antigas que eu mandei para quem entrou; agora quem chega aparece em uma linha no chat do seu idioma.`);
  if (roles.some(({ spec, role }) => spec.lang && !role)) lines.push(`Quem já aceitou as regras recebe o cargo ${LANGS[0].bandeira} ${LANGS[0].nome} e continua no #${LANGS[0].chat}. Para trocar, é só clicar na outra bandeira.`);
  const absent = channels.filter(({ spec, channel }) => !channel && !spec.create).map(({ spec }) => spec.name);
  if (absent.length) lines.push('', `Não achei e vou pular: ${absent.join(', ')}.`);
  if (problems.length) lines.push('', '**Antes de continuar**', ...problems.map((problem) => `⚠️ ${problem}`));
  else lines.push('', 'Quem já está no servidor também precisa aceitar as regras para escrever. Guardo as permissões de agora: `/montar acao:Desfazer` traz de volta.');
  return lines.join('\n').slice(0, 4000);
}

/** Puts on a channel only what is different. The bot comes first and @everyone last, so that the bot never closes the door on itself. */
async function adjust(app, channel, { mode, lang }, all) {
  const voice = VOICE.includes(channel.type) || channel.type === T.GuildCategory, mine = app.guild.members.me.permissions, rules = { bot: [[...READ, ...WRITE, 'Connect']], ...MODES[mode] }, ids = { ...all, language: all[lang] };
  let changes = 0;
  for (const group of ['bot', 'staff', ...(lang ? ['language'] : []), 'member', 'tester', 'everyone']) {
    // Discord refuses, from a bot, permissions that the bot itself does not have.
    const [allow = [], deny = []] = (rules[group] ?? []).map((list) => list.filter((flag) => mine.has(P[flag]) && (voice || !TALK.includes(flag))));
    const now = channel.permissionOverwrites.cache.get(ids[group]), want = Object.fromEntries(SCOPE.map((flag) => [flag, allow.includes(flag) ? true : deny.includes(flag) ? false : null]));
    if (SCOPE.every((flag) => want[flag] === (now?.allow.has(P[flag], false) ? true : now?.deny.has(P[flag], false) ? false : null))) continue;
    await channel.permissionOverwrites.edit(ids[group], want, { type: group === 'bot' ? OverwriteType.Member : OverwriteType.Role, reason: 'Comando /montar' });
    changes++;
  }
  return changes;
}

const backup = (app) => JSON.parse(app.store.get('before_build') ?? '{}');
/** The first state of each channel is the one that counts: using the command twice does not lose it. */
function keepState(app, list) {
  const state = backup(app);
  for (const { channel } of list) state[channel.id] ??= channel.permissionOverwrites.cache.map(({ id, type, allow, deny }) => ({ id, type, allow: String(allow.bitfield), deny: String(deny.bitfield) }));
  app.store.set('before_build', JSON.stringify(state));
}

/** Who accepted the rules before there were languages gets the one they chose, or the one of the team: otherwise the chat would close on them. */
async function giveFirstLanguage(app, entryRole) {
  const members = await app.guild.members.fetch();
  for (const member of members.values()) {
    if (member.user.bot || !member.roles.cache.has(entryRole) || LANGS.some(({ codigo }) => member.roles.cache.has(app.store.get(roleKey(codigo))))) continue;
    for (const lang of chosen(app, member).length ? chosen(app, member) : [HOME]) await member.roles.add(languageRole(app, lang), 'Comando /montar: já tinha aceitado as regras');
  }
  return true;
}

/** The name with an emoji, when /emojis was already used. Undoing it takes this one back too. */
const nameFor = (app, name) => Object.keys(JSON.parse(app.store.get('names_before') ?? '{}')).length ? PRETTY.get(plain(name)) ?? name : name;
function keepName(app, channel, name) {
  if (channel.name === name) return;
  app.store.set('names_before', JSON.stringify({ ...JSON.parse(app.store.get('names_before')), [channel.id]: { old: name, new: channel.name } }));
}

/** Posts a panel, or brings up to date the one already there. */
export async function publish(app, key, channel, content) {
  const [channelId, messageId] = (app.store.get(key) ?? '').split('/');
  if (channelId === channel.id && await channel.messages.edit(messageId, content).then(() => true, () => false)) return;
  const message = await channel.send(content);
  app.store.set(key, `${channel.id}/${message.id}`);
}

export function onlyAdmin(interaction) {
  if (!interaction.memberPermissions?.has(P.Administrator)) throw new Refusal('Só quem é administrador do servidor pode usar este comando.');
}
let busy = false;
/** One at a time: two of them would create everything twice. */
export async function alone(run) {
  if (busy) throw new Refusal('Já estou mexendo no servidor. Espere terminar.');
  busy = true; try { return await run(); } finally { busy = false; }
}

async function apply(app, interaction) {
  onlyAdmin(interaction);
  await alone(async () => {
    const { guild, store } = app, found = look(app);
    if (found.problems.length) return interaction.update({ embeds: [card('Montar o servidor', describe(found))], components: [] });
    await interaction.update({ embeds: [card('Montando...', 'Leva até um minuto. Não precisa fazer nada.')], components: [] });
    const failed = [], reason = 'Comando /montar', ids = { bot: app.client.user.id, everyone: guild.id };
    const attempt = async (what, run) => { try { return await run(); } catch (error) { console.error(`/montar, ${what}:`, error.message); failed.push(what); return null; } };

    keepState(app, found.channels.filter(({ channel }) => channel));
    for (const entry of found.roles) {
      const { spec } = entry;
      entry.role ??= await attempt(`cargo ${spec.name}`, () => guild.roles.create({ name: spec.name, permissions: [], ...spec.more, reason }));
      if (!entry.role) continue;
      ids[spec.key] = entry.role.id;
      if (spec.keep) store.set(spec.keep, entry.role.id);
      if (spec.emoji && !store.selfRoles().some(({ roleId }) => roleId === entry.role.id)) store.addSelfRole(entry.role.id, spec.name, spec.emoji);
    }
    for (const { roleId } of found.leaving) store.removeSelfRole(roleId);
    // Without them a door would be closed with nobody holding the key.
    if (['staff', 'member', 'tester', ...(MANY ? LANGS.map(({ codigo }) => codigo) : [])].some((key) => !ids[key])) return interaction.editReply({ embeds: [card('Não deu para montar', `O Discord não me deixou criar: ${failed.join(', ')}. Não mexi nos canais.`)] });

    const moved = !MANY || await attempt('cargo de idioma de quem já estava aqui', () => giveFirstLanguage(app, ids.member));

    const at = {};
    for (const { spec, channel } of found.channels) {
      const place = channel ?? (spec.create ? await attempt(`canal ${spec.name}`, () => guild.channels.create({
        name: nameFor(app, spec.name), type: spec.types[0], parent: at[spec.under]?.id, reason,
        // Born closed when it is not for everybody: nobody sees it before its permissions are ready.
        permissionOverwrites: MODES[spec.mode].everyone[1]?.includes('ViewChannel') ? [{ id: guild.id, type: OverwriteType.Role, deny: [P.ViewChannel] }, { id: ids.bot, type: OverwriteType.Member, allow: [P.ViewChannel, P.SendMessages] }] : [],
      })) : null);
      if (!place) continue;
      at[spec.name] = place;
      if (spec.keep) store.set(spec.keep, place.id);
      if (!channel) {
        keepName(app, place, spec.name);
        // Below the one it belongs with. Only looks: it does not matter if Discord refuses.
        if (at[spec.after]) await place.setPosition(at[spec.after].position + 1).catch(() => {});
      }
      // Somebody did not get the role: this door stays as it is, or they would be left outside.
      if (spec.lang && !moved) { failed.push(`permissões de ${place.name}`); continue; }
      await attempt(`permissões de ${place.name}`, () => adjust(app, place, spec, ids));
    }
    for (const [name, key, content] of [['boas-vindas', 'welcome_panel', welcomePanel(app)], ['regras', 'rules_panel', rulesPanel()], ['cargos', 'roles_panel', rolesPanel(store)], ['suporte', 'tickets_panel', ticketsPanel()]]) {
      if (at[name]) await attempt(`painel de ${name}`, () => publish(app, key, at[name], content));
    }
    if (at['boas-vindas']) await attempt('limpeza do boas-vindas', () => tidyWelcome(app, at['boas-vindas']));

    const admin = guild.members.me.permissions.has(P.Administrator);
    const notifies = guild.members.me.roles.cache.some((role) => role.permissions.has(P.MentionEveryone, false));
    const change = [...(admin ? ['desligue **Administrador**, que não preciso mais'] : []), ...(notifies ? [] : ['ligue **Mencionar @everyone, @here e todos os cargos**, senão a equipe não recebe o aviso de ticket novo'])];
    const next = failed.length ? ['Depois que tudo terminar, desligue o **Administrador**.'] : [`Dê o cargo <@&${ids.staff}> a quem modera. Os pedidos de teste chegam em ${at['pedidos-de-teste'] ?? 'pedidos-de-teste'}, com os botões de aprovar e recusar.`, ...(change.length ? [`Nas permissões do meu cargo: ${change.join('; ')}.`] : []), 'Confira com `/configurar ver`. Se algo ficou estranho, `/montar acao:Desfazer` devolve as permissões de antes.'];
    const text = `${failed.length ? `⚠️ O Discord não me deixou fazer: ${failed.join(', ')}. O resto está pronto. Ligue o **Administrador** no meu cargo e use \`/montar\` de novo: só faço o que falta.` : 'Cargos, canais, permissões e painéis prontos.'}\n\n**Agora**\n${next.map((line, index) => `${index + 1}. ${line}`).join('\n')}`;
    await interaction.editReply({ embeds: [card(failed.length ? 'Quase pronto' : 'Servidor montado', text)] });
    await record(app, card('Servidor montado', `Por ${interaction.user}, com \`/montar\`.${failed.length ? ` Faltou: ${failed.join(', ')}.` : ''}`));
  });
}

async function undo(app, interaction) {
  const state = backup(app);
  if (!Object.keys(state).length) throw new Refusal('Não há nada para desfazer.');
  await interaction.deferReply({ flags: 64 });
  await alone(async () => {
    const failed = [];
    for (const [id, overwrites] of Object.entries(state)) {
      const channel = app.guild.channels.cache.get(id);
      try { await channel?.permissionOverwrites.set(overwrites.map((entry) => ({ ...entry, allow: BigInt(entry.allow), deny: BigInt(entry.deny) })), 'Comando /montar, desfazer'); delete state[id]; } catch (error) { console.error(`/montar desfazer, ${channel.name}:`, error.message); failed.push(`${channel}`); }
    }
    app.store.set('before_build', JSON.stringify(state));
    await interaction.editReply(failed.length ? `Voltei as permissões, menos em ${failed.join(', ')}. Ligue o Administrador no meu cargo e tente de novo.` : 'As permissões dos canais voltaram a ser as de antes. Os cargos, os canais novos e os painéis continuam aí; apague os que não quiser.');
  });
}

export const commands = [{
  data: new SlashCommandBuilder().setName('montar').setDescription('Cria cargos, acerta permissões e publica os painéis. Mostra tudo antes de mudar').setDefaultMemberPermissions(P.Administrator)
    .addStringOption((option) => option.setName('acao').setDescription('Vazio: montar').addChoices({ name: 'Desfazer', value: 'desfazer' })),
  async run(app, interaction) {
    onlyAdmin(interaction);
    if (interaction.options.getString('acao')) return undo(app, interaction);
    const found = look(app), buttons = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('build:apply').setLabel('Montar').setStyle(ButtonStyle.Success), new ButtonBuilder().setCustomId('build:cancel').setLabel('Cancelar').setStyle(ButtonStyle.Secondary));
    await interaction.reply({ embeds: [card('Montar o servidor', describe(found))], components: found.problems.length ? [] : [buttons], flags: 64 });
  },
}];

export const buttons = {
  'build:apply': apply,
  'build:cancel': (app, interaction) => interaction.update({ content: 'Cancelado. Nada mudou.', embeds: [], components: [] }),
};
