import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PermissionFlagsBits as P } from 'discord.js';
import { createBot } from '../src/bot.js';
import { Store } from '../src/db.js';
import { timing } from '../src/features/names.js';
import { texts } from '../src/settings.js';
import { newId, official } from './fake-discord.js';

const bits = (...flags) => String(flags.reduce((all, flag) => all | flag, 0n));

const administrator = (world, on) => {
  const { bot } = world.roles; bot.permissions = String(on ? BigInt(bot.permissions) | P.Administrator : BigInt(bot.permissions) & ~P.Administrator);
  world.dispatch('GUILD_ROLE_UPDATE', { guild_id: world.guildId, role: bot }); return world.quiet();
};
const shown = (result) => result.answers.map(({ body }) => body?.data ?? body).filter((body) => body?.embeds?.length).at(-1);
const textOf = (result) => shown(result).embeds[0].description;
const state = (world) => Object.fromEntries(Object.values(world.channels).map((entry) => [entry.name, structuredClone(entry.permission_overwrites).sort((a, b) => a.id.localeCompare(b.id))]));

const world = official(), store = new Store(':memory:'), owner = world.members.get(world.ownerId);
let bot, original;
before(async () => {
  await world.listen(); original = state(world);
  bot = createBot({ store, stop: (reason) => { throw new Error(reason); }, options: world.options });
  await bot.connect('MTIz.fake.token'); await world.quiet(150);
});
after(async () => { await bot.client.destroy(); await world.close(); store.close(); });
/** Waits for the last answer: the work takes many requests, with pauses in between. */
async function finished(start) {
  const first = world.requests.length, answers = () => world.requests.slice(first).filter(({ method, path }) => method === 'PATCH' && path.startsWith('/webhooks/')), limit = Date.now() + 20_000;
  await start();
  while (!answers().length) { assert.ok(Date.now() < limit, 'o bot não terminou'); await new Promise((done) => setTimeout(done, 50)); }
  await world.quiet(300); return { answers: answers(), said: answers().map(({ body }) => body.content ?? '').join('\n') };
}
const build = () => finished(() => world.click(owner, 'build:apply'));
const changes = () => world.requests.filter(({ method, path }) => method !== 'GET' && !/interactions|webhooks|commands/.test(path));

test('sem acesso aos canais com cadeado: explica o que ligar e não muda nada', async () => {
  const result = await world.command(owner, 'montar'), text = textOf(result);
  for (const name of ['chat', 'prints-clips', 'sala geral', 'feedback', 'avisos-de-teste', 'sala-de-teste']) assert.ok(text.includes(name), name);
  assert.match(text, /ligue \*\*Administrador\*\*/); assert.equal(shown(result).components?.length ?? 0, 0);
  // A button left over from before does not get around it.
  await world.click(owner, 'build:apply'); assert.equal(changes().length, 0);
});

test('só administrador usa, pelo comando ou pelo botão', async () => {
  const person = world.person('curioso');
  assert.match((await world.command(person, 'montar')).said, /administrador/); assert.match((await world.click(person, 'build:apply')).said, /administrador/);
  assert.match((await world.command(person, 'montar', [['acao', 'string', 'desfazer']])).said, /administrador/); assert.equal(changes().length, 0);
});

test('mostra o plano, e cancelar não muda nada', async () => {
  await administrator(world, true);
  const result = await world.command(owner, 'montar'), text = textOf(result);
  for (const part of ['Equipe', 'Sobrevivente', 'Testador', 'Apoiador', '#pedidos-de-teste', '#cargos', '#suporte', 'categoria Tickets', '#registro']) assert.ok(text.includes(part), part);
  assert.doesNotMatch(text, /Não achei/); assert.deepEqual(shown(result).components[0].components.map((button) => button.custom_id), ['build:apply', 'build:cancel']);
  await world.click(owner, 'build:cancel'); assert.equal(changes().length, 0);
});

const OPEN = ['boas-vindas', 'regras', 'novidades', 'cargos', 'suporte', 'bastidores'], FORUMS = ['sugestões', 'bugs'], MEMBERS = ['prints-clips', 'sala geral'], CHATS = ['chat', 'chat-en'], TESTS = ['feedback', 'sala-de-teste'];
function rights(member) {
  const has = (name, flag) => (world.may(member, world.channels[name]) & flag) === flag, names = Object.values(world.channels).filter((entry) => entry.type !== 4).map((entry) => entry.name);
  return { sees: [...new Set(names.filter((name) => has(name, P.ViewChannel)))].sort(), writes: [...new Set(names.filter((name) => has(name, P.SendMessages)))].sort() };
}
function checkRights() {
  const role = (name) => Object.values(world.roles).find((entry) => entry.name === name), sorted = (...lists) => lists.flat().sort();
  const everything = sorted(OPEN, FORUMS, MEMBERS, CHATS, TESTS, 'avisos-de-teste', 'registro', 'pedidos-de-teste');
  assert.deepEqual(rights(world.person('novo')), { sees: sorted(OPEN, FORUMS), writes: [] });
  assert.deepEqual(rights(world.person('membro', [role('Sobrevivente')])), { sees: sorted(OPEN, FORUMS, MEMBERS), writes: sorted(FORUMS, MEMBERS) });
  for (const [language, chat] of [['🇧🇷 Português', 'chat'], ['🇺🇸 English', 'chat-en']]) assert.deepEqual(rights(world.person(`membro de ${chat}`, [role('Sobrevivente'), role(language)])), { sees: sorted(OPEN, FORUMS, MEMBERS, chat), writes: sorted(FORUMS, MEMBERS, chat) });
  assert.deepEqual(rights(world.person('testador', [role('Sobrevivente'), role('Testador')])), { sees: sorted(OPEN, FORUMS, MEMBERS, TESTS, 'avisos-de-teste'), writes: sorted(FORUMS, MEMBERS, TESTS) });
  assert.deepEqual(rights(world.person('equipe', [role('Equipe')])), { sees: everything, writes: everything });
}

test('montar: cria o que falta e cada grupo vê e escreve só onde deve', async () => {
  const result = await build(); assert.match(shown(result).embeds[0].title, /Servidor montado/, textOf(result));
  checkRights();
  const by = (name) => world.channels[name].id, roleId = (name) => Object.values(world.roles).find((entry) => entry.name === name).id;
  assert.equal(store.get('welcome_channel'), by('boas-vindas')); assert.equal(store.get('rules_channel'), by('regras')); assert.equal(store.get('log_channel'), by('registro')); assert.equal(store.get('suggestions_forum'), by('sugestões')); assert.equal(store.get('ticket_category'), by('Tickets'));
  assert.equal(store.get('applications_channel'), by('pedidos-de-teste')); assert.equal(store.get('supporter_role'), roleId('Apoiador')); assert.equal(store.get('tester_role'), roleId('Testador')); assert.equal(world.roles['Quero testar'], undefined);
  assert.equal(store.get('entry_role'), roleId('Sobrevivente')); assert.equal(store.get('staff_role'), roleId('Equipe'));
  assert.deepEqual(store.selfRoles().map((entry) => entry.roleId).sort(), [roleId('Avisos de novidades')]);
  for (const name of ['Sobrevivente', 'Testador', 'Apoiador', 'Avisos de novidades', '🇧🇷 Português', '🇺🇸 English']) assert.equal(BigInt(Object.values(world.roles).find((entry) => entry.name === name).permissions), 0n, name);
  const [welcome] = world.sent(world.channels['boas-vindas']); assert.match(welcome.embeds[0].title, /Bem-vindo/); for (const name of ['regras', 'cargos', 'novidades', 'bastidores', 'sugestões', 'bugs', 'suporte']) assert.ok(welcome.embeds[0].description.includes(`<#${by(name)}>`), name); assert.doesNotMatch(welcome.embeds[0].description, /\{/);
  for (const [name, id] of [['regras', 'role:rules'], ['cargos', `role:toggle:${roleId('Avisos de novidades')}`], ['suporte', 'ticket:open'], ['suporte', 'ticket:support']]) assert.ok(JSON.stringify(world.sent(world.channels[name])).includes(id), name);
  for (const name of ['registro', 'Tickets', 'Equipe']) {
    const made = world.requests.filter(({ method, path }) => method === 'POST' && path.endsWith('/channels')).find(({ body }) => body.name === name);
    assert.ok(BigInt(made.body.permission_overwrites.find((entry) => entry.id === world.guildId).deny) & P.ViewChannel, `${name} nasce fechado`);
  }
});

test('sem o Administrador, o bot continua com acesso a tudo e não há o que corrigir', async () => {
  await administrator(world, false);
  const view = await world.command(owner, 'configurar', [['ver', 'sub', []]]); assert.match(textOf(view), /Tudo certo com as permissões/); assert.doesNotMatch(textOf(view), /não escolhido/);
  const person = world.person('novata'); world.dispatch('GUILD_MEMBER_ADD', { ...person, guild_id: world.guildId }); await world.quiet();
  assert.match((await world.click(person, 'role:rules')).said, /Regras aceitas/);
});

test('quem já tinha aceitado as regras recebe o cargo do idioma da equipe, uma vez só', async () => {
  const without = [...world.members.values()].filter(({ roles }) => roles.includes(store.get('entry_role')) && ![store.get('lang_role_pt'), store.get('lang_role_en')].some((id) => roles.includes(id))), first = world.requests.length; assert.ok(without.length > 1);
  await build(); const given = world.requests.slice(first).filter(({ path }) => /\/members\/\d+\/roles\//.test(path)); assert.deepEqual(given.map(({ method, path }) => `${method} ${path}`).sort(), without.map((member) => `PUT /guilds/${world.guildId}/members/${member.user.id}/roles/${store.get('lang_role_pt')}`).sort());
});

test('usar de novo não duplica nem muda nada', async () => {
  const first = world.requests.length, result = await build(); assert.match(shown(result).embeds[0].title, /Servidor montado/);
  const again = world.requests.slice(first).filter(({ method, path }) => method !== 'GET' && !/interactions|webhooks/.test(path)).filter(({ method, path }) => !path.startsWith(`/channels/${world.channels.registro.id}/messages`) && !(method === 'DELETE' && path.startsWith(`/channels/${world.channels['boas-vindas'].id}/messages/`)));
  assert.ok(again.every(({ method, path }) => method === 'PATCH' && path.includes('/messages/')), JSON.stringify(again.map(({ method, path }) => `${method} ${path}`))); assert.equal(again.length, 4); checkRights();
});

test('quem já tinha o cargo Quero testar no painel: ele sai do painel, mas não é apagado', async () => {
  const old = { ...world.roles['Avisos de novidades'], id: newId(), name: 'Quero testar' }; world.roles['Quero testar'] = old; world.dispatch('GUILD_ROLE_CREATE', { guild_id: world.guildId, role: old }); store.addSelfRole(old.id, 'Quero testar', '🧪');
  assert.match(textOf(await world.command(owner, 'montar')), /➖ <@&\d+> sai do painel/); const first = world.requests.length; await build();
  assert.ok(!store.selfRoles().some((entry) => entry.roleId === old.id)); const [roleChannel] = store.get('roles_panel').split('/'), panel = world.requests.slice(first).find(({ method, path }) => method === 'PATCH' && path.startsWith(`/channels/${roleChannel}/messages/`));
  assert.ok(!JSON.stringify(panel.body).includes(old.id)); assert.equal(world.did('DELETE', /\/roles\//).length, 0); assert.doesNotMatch(textOf(await world.command(owner, 'montar')), /➖/);
});

test('desfazer devolve as permissões de antes', async () => {
  await administrator(world, true);
  assert.match((await finished(() => world.command(owner, 'montar', [['acao', 'string', 'desfazer']]))).said, /voltaram a ser as de antes/);
  const now = state(world); for (const name of Object.keys(original)) assert.deepEqual(now[name].map(({ id, allow, deny }) => ({ id, allow, deny })), original[name].map(({ id, allow, deny }) => ({ id, allow, deny })), name);
  assert.match((await world.command(owner, 'montar', [['acao', 'string', 'desfazer']])).said, /Não há nada para desfazer/);
});

test('um canal que o Discord recusa é avisado, e o resto fica pronto', async () => {
  world.refuse = ({ method, path }) => method === 'PUT' && path.startsWith(`/channels/${world.channels.chat.id}/permissions/`) ? { status: 403, body: { code: 50013, message: 'Missing Permissions' } } : null;
  const result = await build(); world.refuse = null;
  assert.match(textOf(result), /não me deixou fazer: permissões de chat\./); assert.ok(rights(world.person('x')).sees.includes('regras'));
  const again = await build(); assert.match(shown(again).embeds[0].title, /Servidor montado/); checkRights();
});

// ---- /emojis, in the same server, already set up
const real = () => Object.values(world.channels).filter((entry, index, all) => all.indexOf(entry) === index), named = () => real().map((entry) => entry.name).sort();
const renames = (first = 0) => world.requests.slice(first).filter(({ method, path, body }) => method === 'PATCH' && /^\/channels\/\d+$/.test(path) && body.name);
let plainNames;

test('emojis: mostra o antes e o depois, só para administrador, e cancelar não muda nada', async () => {
  for (const [name, parent] of [['cmd', 'Equipe'], ['parceiros', 'Comunidade']]) { const made = { ...structuredClone(world.channels[name === 'cmd' ? 'registro' : 'chat']), id: newId(), name, parent_id: world.channels[parent].id }; world.channels[name] = made; world.dispatch('CHANNEL_CREATE', made); }
  await world.quiet(); plainNames = named();
  assert.match((await world.command(world.person('xereta'), 'emojis')).said, /administrador/); assert.match((await world.click(world.person('xereta2'), 'names:apply')).said, /administrador/);
  const result = await world.command(owner, 'emojis'), text = textOf(result); assert.match(text, /^\*\*📌 INÍCIO\*\* \(já está\)\nboas-vindas → 👋・boas-vindas/); assert.match(text, /\*\*Comunidade\*\* → \*\*🔥 COMUNIDADE\*\*\nchat → 💬・chat/); assert.match(text, /cmd → 🤖・cmd/); assert.match(text, /ficam como estão: parceiros\./);
  assert.equal(text.match(/→/g).length, real().length - 2, 'menos o que já está pronto e o que não está na lista'); await world.click(owner, 'names:cancel'); assert.equal(renames().length, 0);
});

test('emojis: muda todos de uma vez, uma troca por canal, e o /montar continua reconhecendo', async () => {
  const result = await finished(() => world.click(owner, 'names:apply')); assert.match(shown(result).embeds[0].title, /Nomes prontos/, textOf(result));
  assert.deepEqual(named(), [...texts.nomes.categorias, ...texts.nomes.canais, 'parceiros'].filter((name) => name !== '💬・chat-es').sort()); assert.equal(renames().length, real().length - 2);
  assert.match(textOf(await world.command(owner, 'emojis')), /já estão com emoji/);
  const first = world.requests.length, again = await build(); assert.match(shown(again).embeds[0].title, /Servidor montado/); assert.equal(world.requests.slice(first).filter(({ method, path }) => method === 'POST' && path.endsWith('/channels')).length, 0, 'nada duplicado');
});

test('emojis, desfazer: voltam os nomes de antes, menos o que alguém mudou à mão', async () => {
  world.channels.chat.name = 'papo'; world.dispatch('CHANNEL_UPDATE', world.channels.chat); await world.quiet();
  assert.match((await finished(() => world.command(owner, 'emojis', [['acao', 'string', 'desfazer']]))).said, /nomes voltaram/); assert.deepEqual(named(), plainNames.map((name) => name === 'chat' ? 'papo' : name).sort());
  assert.match((await world.command(owner, 'emojis', [['acao', 'string', 'desfazer']])).said, /Não há nada para desfazer/);
});

test('emojis: diz o que o Discord recusou e o que ainda espera a vez', async () => {
  timing.patience = 400; const { regras, bugs } = world.channels, silent = console.error; console.error = () => {};
  world.refuse = ({ method, path, body }) => method !== 'PATCH' || !body?.name ? null : path === `/channels/${regras.id}` ? { status: 403, body: { code: 50013, message: 'Missing Permissions' } } : path === `/channels/${bugs.id}` ? { hold: 1500, body: { ...bugs, name: body.name } } : null;
  const text = textOf(await finished(() => world.click(owner, 'names:apply'))); world.refuse = null; console.error = silent;
  assert.match(text, /não me deixou mudar: regras\./); assert.match(text, /mudar sozinhos daqui a pouco: bugs\./); assert.equal(world.channels.suporte.name, '🎫・suporte');
  const mine = () => bot.app.guild.channels.cache.get(bugs.id).name; for (let left = 60; mine() !== '🐞・bugs' && left > 0; left--) await new Promise((done) => setTimeout(done, 50)); assert.equal(mine(), '🐞・bugs', 'muda sozinho quando chega a vez');
});

test('canal criado depois do /emojis já nasce com o seu, e desfazer tira', async () => {
  const gone = world.channels['chat-en'], id = gone.id; delete world.channels['chat-en']; world.dispatch('CHANNEL_DELETE', gone); await world.quiet(); assert.equal(gone.name, '💬・chat-en');
  await administrator(world, true); assert.match(shown(await build()).embeds[0].title, /Servidor montado/); const made = world.channels['💬・chat-en']; assert.ok(made && made.id !== id); assert.equal(store.get('lang_chat_en'), made.id); assert.equal(renames().filter(({ path }) => path.endsWith(made.id)).length, 0);
  await finished(() => world.command(owner, 'emojis', [['acao', 'string', 'desfazer']])); assert.equal(made.name, 'chat-en');
});
