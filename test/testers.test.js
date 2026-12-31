import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createBot } from '../src/bot.js';
import { Store } from '../src/db.js';
import { texts } from '../src/settings.js';
import { FakeDiscord, newId } from './fake-discord.js';

const world = new FakeDiscord(), { channels, roles } = world, store = new Store(':memory:');
const role = (name) => ({ ...structuredClone(roles.news), id: newId(), name });
roles.supporter = role('Apoiador'); roles.tester = role('Testador');
const helper = world.person('ajudante', [roles.staff]);
let bot;
before(async () => {
  await world.listen();
  bot = createBot({ store, stop: (reason) => { throw new Error(reason); }, options: world.options });
  await bot.connect('MTIz.fake.token'); await world.quiet(150);
});
after(async () => { await bot.client.destroy(); await world.close(); store.close(); });

const answers = { q0: 'Ryzen 5, RTX 3060, 16 GB', q1: ['De 2 a 5 horas'], q2: 'DayZ e SCUM, gosto do clima', q3: 'Caí do mapa ao abrir uma porta', q4: ['Sim, combinado'] };
const requests = () => world.sent(channels.log).filter((message) => message.components?.length);
/** The team clicks on the card of a request. */
const decide = (member, customId, message) => world.click(member, customId, { channel: channels.log, message: { ...world.message(channels.log.id, world.botId, '', { embeds: message.embeds, components: message.components }, false) } });
const given = (person, wanted) => world.did('PUT', new RegExp(`/members/${person.user.id}/roles/${wanted.id}`)).length;
const privately = (person) => { const room = world.requests.filter(({ path, body }) => path === '/users/@me/channels' && body.recipient_id === person.user.id); return room.length; };

test('antes de montar, os pedidos estão fechados', async () => {
  assert.match((await world.click(world.person('a1', [roles.supporter]), 'test:ask')).said, /ainda não estão abertos/);
  store.set('applications_channel', channels.log.id); store.set('staff_role', roles.staff.id); store.set('tester_role', roles.tester.id); store.set('supporter_role', roles.supporter.id); store.set('ticket_category', channels.tickets.id);
});

test('só apoiador pede, nem mandando o formulário direto', async () => {
  const person = world.person('apressada', [roles.player]);
  assert.match((await world.click(person, 'test:ask')).said, /para quem apoia o projeto/); assert.match((await world.submit(person, 'test:new', answers)).said, /para quem apoia o projeto/); assert.equal(requests().length, 0);
  assert.match((await world.click(world.person('veterano', [roles.supporter, roles.tester]), 'test:ask')).said, /já é testador/);
});

test('apoio: só a equipe transforma em apoiador', async () => {
  const person = world.person('ivo'); await world.submit(person, 'ticket:offer', { area: ['Programação'], details: 'Programo em C++ há anos', link: '' });
  const [{ id, channelId }] = store.openTickets(person.user.id), channel = { id: channelId, type: 0, guild_id: world.guildId, name: 'apoio' };
  assert.ok(world.sent(channel)[0].components[0].components.some((entry) => entry.custom_id === `ticket:supporter:${id}`));
  assert.match((await world.click(person, `ticket:supporter:${id}`, { channel })).said, /Só a equipe/); assert.equal(given(person, roles.supporter), 0);
  assert.match((await world.click(helper, `ticket:supporter:${id}`, { channel })).said, /agora você é apoiador/); assert.equal(given(person, roles.supporter), 1);
  // Discord tells the bot when the roles of somebody change.
  person.roles = [roles.supporter.id]; world.dispatch('GUILD_MEMBER_UPDATE', { ...person, guild_id: world.guildId }); await world.quiet(); assert.match((await world.click(helper, `ticket:supporter:${id}`, { channel })).said, /já é apoiadora/);
});

test('pedido: chega à equipe com as respostas, um de cada vez, e aprovar dá o cargo', async () => {
  const person = world.person('julia', [roles.supporter]), form = (await world.click(person, 'test:ask')).answers[0].body;
  assert.equal(form.type, 9); assert.deepEqual(form.data.components.map((entry) => entry.label), texts.testes.perguntas.map((question) => question.pergunta));
  const [a, b] = await Promise.all([world.submit(person, 'test:new', answers), world.submit(person, 'test:new', answers)]); assert.match(a.said + b.said, /Pedido enviado/); assert.match(a.said + b.said, /já está com a equipe/); assert.equal(requests().length, 1);
  const [card] = requests(); assert.deepEqual(card.allowed_mentions.roles, [roles.staff.id]); assert.deepEqual(card.embeds[0].fields.map((entry) => entry.value), Object.values(answers).map(String)); assert.match((await world.click(person, 'test:ask')).said, /já está com a equipe/);
  const { id } = store.lastApplication(person.user.id); assert.match((await decide(person, `test:approve:${id}`, card)).said, /Só a equipe/); assert.equal(given(person, roles.tester), 0);
  const result = await decide(helper, `test:approve:${id}`, card), [edited] = result.answers.map(({ body }) => body).filter((body) => body?.embeds); assert.equal(given(person, roles.tester), 1); assert.match(edited.embeds[0].footer.text, /Aprovado por/); assert.deepEqual(edited.components, []); assert.equal(privately(person), 1);
  assert.match((await decide(helper, `test:approve:${id}`, card)).said, /já foi respondido/); assert.match((await decide(helper, `test:refuse:${id}`, card)).said, /já foi respondido/); assert.equal(given(person, roles.tester), 1);
});

test('recusar: conta o motivo no privado e só deixa pedir de novo depois do prazo', async () => {
  const person = world.person('kaio', [roles.supporter]); await world.submit(person, 'test:new', answers); const { id } = store.lastApplication(person.user.id), card = requests().at(-1);
  assert.equal((await decide(helper, `test:refuse:${id}`, card)).answers[0].body.type, 9); assert.match((await world.submit(person, `test:reason:${id}`, { reason: 'x' })).said, /Só a equipe/);
  const { requests: made } = await world.submit(helper, `test:reason:${id}`, { reason: 'Faltou memória no PC' }, { channel: channels.log, message: world.message(channels.log.id, world.botId, '', { embeds: card.embeds }, false) });
  const letter = made.filter(({ method, path }) => method === 'POST' && /^\/channels\/\d+\/messages$/.test(path)).map(({ body }) => body.content ?? '').find((content) => content.includes('Motivo')); assert.match(letter, /Faltou memória no PC/); assert.match(letter, /14 dias/); assert.equal(given(person, roles.tester), 0);
  assert.match((await world.click(person, 'test:ask')).said, /pedir de novo em <t:\d+:D>/);
  store.db.prepare('UPDATE applications SET decided_at = ? WHERE id = ?').run(Date.now() - 15 * 86_400_000, id); assert.equal((await world.click(person, 'test:ask')).answers[0].body.type, 9);
});

test('se algo falha, o pedido não se perde', async () => {
  const person = world.person('lia', [roles.supporter]), silent = console.error; console.error = () => {};
  const refused = { status: 403, body: { code: 50013, message: 'Missing Permissions' } };
  world.refuse = ({ method, path }) => method === 'POST' && path === `/channels/${channels.log.id}/messages` ? refused : null; assert.match((await world.submit(person, 'test:new', answers)).said, /falta permissão/); assert.equal(store.lastApplication(person.user.id), null);
  world.refuse = null; assert.match((await world.submit(person, 'test:new', answers)).said, /Pedido enviado/); const { id } = store.lastApplication(person.user.id), card = requests().at(-1);
  world.refuse = ({ method, path }) => method === 'PUT' && path.includes('/roles/') ? refused : null; assert.match((await decide(helper, `test:approve:${id}`, card)).said, /falta permissão/); assert.equal(store.lastApplication(person.user.id).status, 'open');
  // Does not take messages in private: the team is told.
  world.refuse = ({ path }) => path === '/users/@me/channels' ? { status: 403, body: { code: 50007, message: 'Cannot send messages to this user' } } : null; assert.match((await decide(helper, `test:approve:${id}`, card)).said, /não recebe mensagens no privado/); assert.equal(store.lastApplication(person.user.id).status, 'approved');
  world.refuse = null; console.error = silent;
});

test('quem saiu do servidor: o pedido é encerrado', async () => {
  const person = world.person('miguel', [roles.supporter]); await world.submit(person, 'test:new', answers); const { id } = store.lastApplication(person.user.id), card = requests().at(-1);
  bot.app.guild.members.cache.delete(person.user.id); world.members.delete(person.user.id);
  const result = await decide(helper, `test:approve:${id}`, card); assert.match(JSON.stringify(result.answers.map(({ body }) => body)), /a pessoa saiu/); assert.equal(given(person, roles.tester), 0);
});
