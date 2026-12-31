import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { createBot } from '../src/bot.js';
import { Store } from '../src/db.js';
import { Translator } from '../src/translator.js';
import { FakeDiscord, newId } from './fake-discord.js';

/** A DeepL that knows which of the two languages it is reading, and marks what it "translated". */
const deepl = { asked: [], status: 200, server: null };
deepl.server = createServer((request, response) => {
  const parts = []; request.on('data', (part) => parts.push(part)).on('end', () => {
    const body = parts.length ? JSON.parse(Buffer.concat(parts)) : null; deepl.asked.push({ path: request.url, key: request.headers.authorization, body });
    if (deepl.status !== 200) return response.writeHead(deepl.status).end();
    const answer = request.url === '/v2/usage' ? { character_count: 1234, character_limit: 500000 } : { translations: body.text.map((text) => ({ detected_source_language: /\b(the|hello|my|cannot|need|is|you)\b/i.test(text) ? 'EN' : 'PT', text: `[${body.target_lang}] ${text}` })) };
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answer));
  });
});
const world = new FakeDiscord(), { channels, roles } = world, store = new Store(':memory:'), owner = world.members.get(world.ownerId), helper = world.person('ajudante', [roles.staff]);
const john = world.person('john', [], { locale: 'en-US' }); let bot, channel;
before(async () => {
  await world.listen(); await new Promise((done) => deepl.server.listen(0, '127.0.0.1', done));
  store.set('staff_role', roles.staff.id); store.set('ticket_category', channels.tickets.id); store.set('log_channel', channels.log.id);
  bot = createBot({ store, translator: new Translator({ key: 'chave:fx', url: `http://127.0.0.1:${deepl.server.address().port}`, pause: 10 }), stop: (reason) => { throw new Error(reason); }, options: world.options });
  await bot.connect('MTIz.fake.token'); await world.quiet(150);
});
after(async () => { await bot.client.destroy(); await world.close(); deepl.server.closeAllConnections(); deepl.server.close(); store.close(); });
const contents = () => world.sent(channel).map((message) => message.content);
async function says(member, text) { const first = world.sent(channel).length, message = world.write(member, text, { channel }); await world.quiet(); return { message, answers: world.sent(channel).slice(first) }; }

test('a chave gratuita e a paga têm endereços diferentes', () => { assert.equal(new Translator({ key: 'a:fx' }).url, 'https://api-free.deepl.com'); assert.equal(new Translator({ key: 'a' }).url, 'https://api.deepl.com'); });

test('ticket em inglês: a equipe recebe o pedido em português, e os dois ficam sabendo da tradução', async () => {
  assert.match((await world.submit(john, 'ticket:new', { subject: 'Lost role', details: 'hello, I cannot see the chat' })).said, /Ticket opened/); channel = { id: store.openTickets(john.user.id)[0].channelId, type: 0, guild_id: world.guildId, name: 'ticket-0001' };
  const [, translated, note] = world.sent(channel); assert.match(translated.content, /^-# 🇧🇷 Tradução automática do inglês\n\[PT-BR\] \*\*Lost role\*\*\nhello/); assert.match(note.content, /^-# 🇺🇸 Automatic translation is on.*DeepL/); assert.equal(note.components[0].components[0].custom_id, 'translate:off');
  assert.equal(deepl.asked[0].key, 'DeepL-Auth-Key chave:fx'); assert.equal(deepl.asked[0].path, '/v2/translate');
});

test('cada um lê o outro na sua língua, com o aviso em cima', async () => {
  const team = await says(helper, `Oi <@${john.user.id}>, veja https://playunmapped.com`); assert.equal(team.answers.length, 1); assert.equal(team.answers[0].content, `-# 🇺🇸 Automatic translation from Portuguese\n[EN-US] Oi <@${john.user.id}>, veja https://playunmapped.com`); assert.deepEqual(team.answers[0].allowed_mentions.parse, [], 'a tradução não marca ninguém');
  const person = await says(john, 'thanks, the chat is back'); assert.equal(person.answers[0].content, '-# 🇧🇷 Tradução automática do inglês\n[PT-BR] thanks, the chat is back');
  // Already in the language of the reader, only an emoji, or only a link: nothing to say.
  for (const [member, text] of [[helper, 'hello, you need to restart the game'], [john, 'obrigado'], [john, '👍'], [helper, 'https://playunmapped.com']]) assert.equal((await says(member, text)).answers.length, 0, text);
});

test('corrigir e apagar valem para a tradução', async () => {
  const { message } = await says(helper, 'Pode reinicar?'), { user, ...rest } = helper, first = world.requests.length;
  world.dispatch('MESSAGE_UPDATE', { ...message, content: 'Pode reiniciar?', edited_timestamp: new Date().toISOString(), guild_id: world.guildId, member: rest }); await world.quiet();
  const edits = world.requests.slice(first).filter(({ method, path }) => method === 'PATCH' && path.startsWith(`/channels/${channel.id}/messages/`)); assert.equal(edits.length, 1); assert.match(edits[0].body.content, /\[EN-US\] Pode reiniciar\?/);
  world.dispatch('MESSAGE_DELETE', { id: message.id, channel_id: channel.id, guild_id: world.guildId }); await world.quiet(); assert.equal(world.did('DELETE', new RegExp(`/channels/${channel.id}/messages/`)).length, 1);
});

test('desligar e ligar: só quem abriu ou a equipe', async () => {
  assert.match((await world.click(world.person('outra'), 'translate:off', { channel })).said, /Só a equipe/); assert.match((await world.click(john, 'translate:off', { channel })).said, /Translation is off/); assert.equal((await says(helper, 'Tudo certo?')).answers.length, 0);
  assert.match((await world.click(helper, 'translate:on', { channel })).said, /translation is on/); assert.equal((await says(helper, 'Tudo certo?')).answers.length, 1);
});

test('sem letras no mês: avisa uma vez, e a conversa continua', async () => {
  const silent = console.error; console.error = () => {}; deepl.status = 456; const before = world.sent(channels.log).length;
  assert.match((await says(helper, 'Conseguiu entrar?')).answers[0].content, /Translation is unavailable/); assert.equal((await says(john, 'the game is fine')).answers.length, 0, 'não repete a cada mensagem');
  assert.equal(world.sent(channels.log).length, before + 1); assert.match(world.sent(channels.log).at(-1).embeds[0].description, /acabaram as letras deste mês/);
  const view = await world.command(owner, 'configurar', [['ver', 'sub', []]]); assert.match(view.answers.at(-1).body.embeds[0].description, /Tradução dos tickets: parada[\s\S]*acabaram as letras/); deepl.status = 200; console.error = silent;
  assert.equal((await says(john, 'the game is fine now')).answers.length, 1); assert.match((await world.command(owner, 'configurar', [['ver', 'sub', []]])).answers.at(-1).body.embeds[0].description, /ligada, 1\.234 de 500\.000 letras/);
});

test('ticket em português não gasta letras; quem é da equipe consegue testar sozinho', async () => {
  const before = deepl.asked.length, bia = world.person('bia'); await world.submit(bia, 'ticket:new', { subject: 'Ajuda', details: 'não consigo entrar' }); channel = { ...channel, id: store.openTickets(bia.user.id)[0].channelId }; assert.equal(world.sent(channel).length, 1); assert.equal((await says(bia, 'alguém aí?')).answers.length, 0); assert.equal(deepl.asked.length, before);
  await world.submit(owner, 'ticket:new:en', { subject: 'Testing', details: 'this is my test' }); channel = { ...channel, id: store.openTickets(owner.user.id)[0].channelId };
  assert.match((await says(owner, 'hello, the test')).answers[0].content, /🇧🇷 Tradução automática do inglês/); assert.match((await says(owner, 'agora em casa')).answers[0].content, /🇺🇸 Automatic translation from Portuguese/); assert.ok(contents().length > 3 && newId());
});
