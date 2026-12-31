import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PermissionFlagsBits as P } from 'discord.js';
import { createBot } from '../src/bot.js';
import { Store } from '../src/db.js';
import { timing } from '../src/features/welcome.js';
import { newId, official } from './fake-discord.js';

// The official server as it is before the languages: people inside, and a card for each of them in the welcome channel.
const world = official(), store = new Store(':memory:'), owner = world.members.get(world.ownerId), welcome = world.channels['boas-vindas'];
const survivor = { ...world.roles.bot, id: newId(), name: 'Sobrevivente', position: 1, permissions: '0', managed: false }; world.roles.Sobrevivente = survivor;
world.roles.bot.permissions = String(BigInt(world.roles.bot.permissions) | P.Administrator);
const old = world.person('antiga', [survivor]), foreigner = world.person('old friend', [survivor], { locale: 'en-US' }), outside = world.person('sem regras');
let bot;
const roleOf = (lang) => store.get(`lang_role_${lang}`), sees = (member, name) => Boolean(world.may(member, world.channels[name]) & P.ViewChannel);
const answer = (result) => result.answers.map(({ body }) => body?.data ?? body).filter((body) => body && (body.embeds?.length || body.content || body.components?.length)).at(-1);
const ids = (message) => message.components.flatMap((row) => row.components.map((entry) => entry.custom_id ?? entry.url));
const letters = (made) => made.filter(({ method, path }) => method === 'POST' && /^\/channels\/\d+\/messages$/.test(path)).map(({ body }) => body.content ?? '');
const join = (member) => { world.dispatch('GUILD_MEMBER_ADD', { ...member, guild_id: world.guildId }); return world.quiet(); };
before(async () => {
  store.set('entry_role', survivor.id); store.addLanguage(foreigner.user.id, 'en'); await world.listen();
  bot = createBot({ store, stop: (reason) => { throw new Error(reason); }, options: world.options });
  await bot.connect('MTIz.fake.token'); await world.quiet(150);
});
after(async () => { await bot.client.destroy(); await world.close(); store.close(); });

test('montar: quem já estava não perde o chat, e o boas-vindas fica só com o painel', async () => {
  const cards = [old, foreigner].map((member) => world.message(welcome.id, world.botId, `<@${member.user.id}>`, { embeds: [{ title: 'Mais um sobrevivente chegou', type: 'rich' }] }));
  world.message(welcome.id, owner.user.id, `<@${old.user.id}> valeu por entrar`); world.message(welcome.id, world.botId, `<@${old.user.id}> recado do /say`);
  const plan = answer(await world.command(owner, 'montar')).embeds[0].description;
  for (const part of ['➕ 🇧🇷 Português', '➕ 🇺🇸 English', '#chat-en 🇺🇸', 'continua no #chat', 'fica só o painel']) assert.ok(plan.includes(part), part);
  const first = world.requests.length; await world.click(owner, 'build:apply');
  const limit = Date.now() + 20_000; while (!world.requests.slice(first).some(({ method, path }) => method === 'PATCH' && path.startsWith('/webhooks/'))) { assert.ok(Date.now() < limit); await new Promise((done) => setTimeout(done, 50)); } await world.quiet(300);
  const made = world.requests.slice(first), at = (test) => made.findIndex(test);
  assert.deepEqual([old, foreigner, outside].map(({ roles }) => roles.filter((id) => id !== survivor.id)), [[roleOf('pt')], [roleOf('en')], []]);
  assert.ok(at(({ method, path }) => method === 'PUT' && path.endsWith(`/roles/${roleOf('pt')}`)) < at(({ method, path }) => method === 'PUT' && path.startsWith(`/channels/${world.channels.chat.id}/permissions/`)), 'o cargo vem antes de fechar o chat');
  assert.deepEqual([sees(old, 'chat'), sees(old, 'chat-en'), sees(foreigner, 'chat'), sees(foreigner, 'chat-en')], [true, false, false, true]);
  const bulk = made.find(({ path }) => path === `/channels/${welcome.id}/messages/bulk-delete`); assert.deepEqual([...bulk.body.messages].sort(), cards.map((card) => card.id).sort(), 'só os cartões antigos do bot');
  const [, panelId] = store.get('welcome_panel').split('/'), panel = world.messages.get(welcome.id).find((message) => message.id === panelId); assert.match(panel.content, /🇧🇷 Bem-vindo!.*\n🇺🇸 Welcome!/); assert.deepEqual(ids(panel), ['lang:set:pt', 'lang:set:en', 'https://playunmapped.com']);
  assert.ok(world.channels['chat-en'].position < world.channels['prints-clips'].position && world.channels['chat-en'].position > world.channels.chat.position, 'logo abaixo do chat');
});

test('gringo: escolhe a bandeira, lê e aceita em inglês e entra só no chat em inglês', async () => {
  timing.call = 40; const person = world.person('john', [], { locale: 'en-US' }), before = world.sent(welcome).length; await join(person); await new Promise((done) => setTimeout(done, 60)); await world.quiet();
  assert.equal(world.sent(welcome).length, before + 1); assert.equal(world.did('DELETE', new RegExp(`/channels/${welcome.id}/messages/`)).length, 1, 'a chamada some sozinha');
  const hello = answer(await world.click(person, 'lang:set:en')); assert.match(hello.content, /One step left/); assert.match(hello.embeds[0].title, /Welcome to UNMAPPED/); assert.doesNotMatch(hello.embeds[0].description, /\{/); assert.deepEqual(ids(hello), ['lang:rules:en', 'https://playunmapped.com']); assert.deepEqual(person.roles, [], 'sem aceitar as regras não abre nada');
  const rules = answer(await world.click(person, 'lang:rules:en')); assert.match(rules.embeds[0].title, /Server rules/); assert.deepEqual(ids(rules), ['role:rules:en']);
  const { said, requests } = await world.click(person, 'role:rules:en'); assert.match(said, /Rules accepted\..*Your chat is <#\d+>/); assert.deepEqual(person.roles.sort(), [survivor.id, roleOf('en')].sort());
  assert.deepEqual([sees(person, 'chat'), sees(person, 'chat-en'), sees(person, 'prints-clips')], [false, true, true]);
  assert.equal(world.sent(world.channels['chat-en']).length, 1); assert.match(world.sent(world.channels['chat-en'])[0].content, /just joined/); assert.equal(world.sent(world.channels.chat).length, 0);
  const again = await world.click(person, 'role:rules:en'); assert.match(again.said, /already accepted/); assert.equal(world.sent(world.channels['chat-en']).length, 1, 'a chegada sai uma vez só'); assert.ok(requests.length);
});

test('brasileiro: com o Discord em português é direto; em inglês, o bot pergunta', async () => {
  const ana = world.person('ana'); await join(ana); assert.match((await world.click(ana, 'role:rules')).said, /Regras aceitas\..*Seu chat é/); assert.ok(sees(ana, 'chat') && !sees(ana, 'chat-en')); assert.match(world.sent(world.channels.chat).at(-1).content, /chegou ao servidor/);
  const beto = world.person('beto', [], { locale: 'en-US' }); await join(beto); const question = answer(await world.click(beto, 'role:rules'));
  assert.match(question.content, /Em qual idioma.*\nWhich language/); assert.deepEqual(ids(question), ['role:rules:pt', 'role:rules:en']); assert.deepEqual(beto.roles, []);
  assert.match((await world.click(beto, 'role:rules:pt')).said, /Regras aceitas/); assert.ok(sees(beto, 'chat') && !sees(beto, 'chat-en')); assert.match((await world.click(beto, 'ticket:open')).answers[0].body.data.title, /Falar com a equipe/, 'depois de escolher, vale a escolha');
});

test('dois idiomas ao mesmo tempo, e sair de um deles', async () => {
  const both = answer(await world.click(old, 'lang:set:en')); assert.match(both.content, /Your chat is/); assert.ok(sees(old, 'chat') && sees(old, 'chat-en'));
  assert.ok(ids(answer(await world.click(old, 'lang:set:en'))).includes('lang:leave:en')); assert.match((await world.click(old, 'lang:leave:en')).said, /you left the English chat/); assert.ok(sees(old, 'chat') && !sees(old, 'chat-en'));
  assert.match((await world.click(old, 'lang:leave:pt')).said, /único idioma/); assert.ok(sees(old, 'chat')); assert.match((await world.click(outside, 'lang:set:xx')).said, /deu errado/);
});

test('painéis e formulários em inglês; a equipe continua lendo em português', async () => {
  const person = world.person('mary', [survivor], { locale: 'en-GB' }), log = world.channels.registro, staff = world.person('equipe', [world.roles.Equipe]);
  assert.ok(ids(world.sent(world.channels.suporte)[0]).includes('lang:tickets:en')); const panel = answer(await world.click(person, 'lang:tickets:en')); assert.match(panel.embeds[0].title, /Talk to the team/); assert.deepEqual(ids(panel), ['ticket:open:en', 'ticket:support:en', 'test:ask:en']);
  const roles = answer(await world.click(person, 'lang:roles:en')), news = ids(roles)[0]; assert.equal(roles.components[0].components[0].label, 'News alerts'); assert.match((await world.click(person, news)).said, /you now have the role/);
  assert.match((await world.click(person, 'test:ask:en')).said, /for people who support the project/);
  const form = (await world.click(person, 'ticket:support:en')).answers[0].body.data; assert.equal(form.custom_id, 'ticket:offer:en'); assert.equal(form.components[0].component.options[1].label, 'Programming');
  assert.match((await world.submit(person, form.custom_id, { area: ['1'], details: 'I write C++ tools', link: '' })).said, /Ticket opened/);
  const channel = { id: store.openTickets(person.user.id)[0].channelId, type: 0, guild_id: world.guildId, name: 'apoio' }, [hello] = world.sent(channel); assert.match(hello.content, /thank you for wanting[\s\S]*Idioma da pessoa: 🇺🇸 English/); assert.equal(hello.embeds[0].title, 'Project support: Programming'); assert.ok(hello.components[0].components.some((entry) => entry.label === 'Close / Fechar')); assert.equal(world.sent(channel).length, 1, 'sem a chave não promete tradução');
  assert.match(world.sent(log).at(-1).embeds[0].description, /Apoio ao projeto: Programação[\s\S]*🇺🇸 English/); assert.match((await world.click(person, 'ticket:open:en')).said, /already have an open ticket/);
  await world.click(staff, 'ticket:supporter:1', { channel }); assert.match(answer(await world.click(staff, 'ticket:claim:1', { channel })).embeds[0].description, /will take care of this ticket\.\n-# .*vai cuidar/);
  const answers = { q0: 'Ryzen 5, RTX 3060', q1: ['1'], q2: 'DayZ, I like the mood', q3: 'I fell through the map', q4: ['0'] }; assert.match((await world.submit(person, 'test:new:en', answers)).said, /Request sent!/);
  const [request] = world.sent(world.channels['pedidos-de-teste']); assert.match(request.embeds[0].description, /🇺🇸 English/); assert.equal(request.embeds[0].fields[0].name, 'Como é o seu PC?'); assert.deepEqual(request.embeds[0].fields.map((entry) => entry.value), ['Ryzen 5, RTX 3060', 'De 2 a 5 horas', 'DayZ, I like the mood', 'I fell through the map', 'Sim, combinado']);
  const { id } = store.lastApplication(person.user.id), { requests } = await world.submit(staff, `test:reason:${id}`, { reason: 'Pouca memória' }, { channel: world.channels['pedidos-de-teste'], message: world.message(world.channels['pedidos-de-teste'].id, world.botId, '', { embeds: request.embeds }, false) });
  assert.match(letters(requests).find((text) => text.includes('Reason')), /not accepted this time\. You can apply again in 14 days\.\n\n\*\*Reason:\*\* Pouca memória/);
});

test('avisos no privado saem no idioma da pessoa', async () => {
  const mod = world.person('moderacao', [world.roles.Equipe]), person = world.person('spammer', [survivor, world.roles['🇺🇸 English']]);
  assert.match(letters((await world.command(owner, 'avisar', [['pessoa', 'user', person], ['motivo', 'string', 'Ofensa']])).requests).join('\n'), /You received a warning[\s\S]*Reason: Ofensa/);
  const first = world.requests.length; world.write(person, 'discord.gg/other', { channel: world.channels['chat-en'] }); await world.quiet(); assert.match(letters(world.requests.slice(first)).join('\n'), /was deleted\.\nReason: Invite to another server\./); assert.match(world.sent(world.channels.registro).at(-1).embeds[0].description, /Convite para outro servidor/);
  assert.ok(mod);
});
