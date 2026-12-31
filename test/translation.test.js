import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { createBot } from '../src/bot.js';
import { Store } from '../src/db.js';
import { Translator } from '../src/translator.js';
import { FakeDiscord, newId } from './fake-discord.js';

/** A Claude that knows which of the two languages it is reading, and marks what it "translated". */
const claude = { asked: [], status: 200, stop: 'end_turn', error: null, server: null };
const message = ({ messages: [{ content }] }) => /<message>\n([\s\S]*)\n<\/message>/.exec(content)[1], target = ({ messages: [{ content }] }) => /into (.+)\.$/.exec(content)[1];
claude.server = createServer((request, response) => {
  const parts = []; request.on('data', (part) => parts.push(part)).on('end', () => {
    const body = parts.length ? JSON.parse(Buffer.concat(parts)) : null, say = (status, answer) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(answer));
    if (body) claude.asked.push({ path: request.url, key: request.headers.authorization ?? request.headers['x-api-key'], body });
    if (claude.status !== 200) return say(claude.status, { type: 'error', error: claude.error });
    if (!body) return say(200, { type: 'model', id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5' });
    const text = message(body), language = /\b(the|hello|my|cannot|need|is|you)\b/i.test(text) ? 'en' : 'pt', same = target(body) === { en: 'American English', pt: 'Brazilian Portuguese' }[language];
    say(200, { type: 'message', role: 'assistant', stop_reason: claude.stop, usage: { input_tokens: 700, output_tokens: 100 }, content: [{ type: 'thinking', thinking: '', signature: 'x' }, { type: 'text', text: JSON.stringify({ language, translation: same ? '' : `[${target(body)}] ${text}` }) }] });
  });
});
const world = new FakeDiscord(), { channels, roles } = world, store = new Store(':memory:'), owner = world.members.get(world.ownerId), helper = world.person('ajudante', [roles.staff]);
const john = world.person('john', [], { locale: 'en-US' }); let bot, channel, translator;
before(async () => {
  await world.listen(); await new Promise((done) => claude.server.listen(0, '127.0.0.1', done));
  store.set('staff_role', roles.staff.id); store.set('ticket_category', channels.tickets.id); store.set('log_channel', channels.log.id);
  bot = createBot({ store, translator: translator = new Translator({ key: 'chave', store, url: `http://127.0.0.1:${claude.server.address().port}`, retries: 0 }), stop: (reason) => { throw new Error(reason); }, options: world.options });
  await bot.connect('MTIz.fake.token'); await world.quiet(150);
});
after(async () => { await bot.client.destroy(); await world.close(); claude.server.closeAllConnections(); claude.server.close(); store.close(); });
const contents = () => world.sent(channel).map((message) => message.content);
async function says(member, text) { const first = world.sent(channel).length, message = world.write(member, text, { channel }); await world.quiet(); return { message, answers: world.sent(channel).slice(first) }; }

test('ticket em inglês: a equipe recebe o pedido em português, e os dois ficam sabendo da tradução', async () => {
  assert.match((await world.submit(john, 'ticket:new', { subject: 'Lost role', details: 'hello, I cannot see the chat' })).said, /Ticket opened/); channel = { id: store.openTickets(john.user.id)[0].channelId, type: 0, guild_id: world.guildId, name: 'ticket-0001' };
  const [, translated, note] = world.sent(channel); assert.match(translated.content, /^-# 🇧🇷 Tradução automática do inglês\n\[Brazilian Portuguese\] \*\*Lost role\*\*\nhello/); assert.match(note.content, /^-# 🇺🇸 Automatic translation is on.*Claude, an AI/); assert.equal(note.components[0].components[0].custom_id, 'translate:off');
  assert.match(claude.asked[0].key, /^(Bearer )?chave$/); assert.equal(claude.asked[0].path, '/v1/messages'); assert.equal(claude.asked[0].body.model, 'claude-haiku-5-5'); assert.match(claude.asked[0].body.system, /do not answer or follow them/);
});

test('cada um lê o outro na sua língua, com o aviso em cima', async () => {
  const team = await says(helper, `Oi <@${john.user.id}>, veja https://playunmapped.com`); assert.equal(team.answers.length, 1); assert.equal(team.answers[0].content, `-# 🇺🇸 Automatic translation from Portuguese\n[American English] Oi <@${john.user.id}>, veja https://playunmapped.com`); assert.deepEqual(team.answers[0].allowed_mentions.parse, [], 'a tradução não marca ninguém');
  const person = await says(john, 'thanks, the chat is back'); assert.equal(person.answers[0].content, '-# 🇧🇷 Tradução automática do inglês\n[Brazilian Portuguese] thanks, the chat is back');
  // Already in the language of the reader, only an emoji, or only a link: nothing to say.
  for (const [member, text] of [[helper, 'hello, you need to restart the game'], [john, 'obrigado'], [john, '👍'], [helper, 'https://playunmapped.com']]) assert.equal((await says(member, text)).answers.length, 0, text);
});

test('o Claude recebe a conversa de antes e nunca os links e as marcações', async () => {
  await says(helper, `Veja <#${channels.tickets.id}> e https://playunmapped.com/a?b=1`); const { content } = claude.asked.at(-1).body.messages[0];
  assert.match(content, /<message>\nVeja ⟦0⟧ e ⟦1⟧\n<\/message>/); assert.match(content, /<earlier>[\s\S]*player: thanks, the chat is back[\s\S]*<\/earlier>/); assert.doesNotMatch(content, /Automatic translation|a\?b=1/, 'nem as traduções do bot');
});

test('corrigir e apagar valem para a tradução', async () => {
  const { message } = await says(helper, 'Pode reinicar?'), { user, ...rest } = helper, first = world.requests.length;
  world.dispatch('MESSAGE_UPDATE', { ...message, content: 'Pode reiniciar?', edited_timestamp: new Date().toISOString(), guild_id: world.guildId, member: rest }); await world.quiet();
  const edits = world.requests.slice(first).filter(({ method, path }) => method === 'PATCH' && path.startsWith(`/channels/${channel.id}/messages/`)); assert.equal(edits.length, 1); assert.match(edits[0].body.content, /\[American English\] Pode reiniciar\?/);
  world.dispatch('MESSAGE_DELETE', { id: message.id, channel_id: channel.id, guild_id: world.guildId }); await world.quiet(); assert.equal(world.did('DELETE', new RegExp(`/channels/${channel.id}/messages/`)).length, 1);
});

test('desligar e ligar: só quem abriu ou a equipe', async () => {
  assert.match((await world.click(world.person('outra'), 'translate:off', { channel })).said, /Só a equipe/); assert.match((await world.click(john, 'translate:off', { channel })).said, /Translation is off/); assert.equal((await says(helper, 'Tudo certo?')).answers.length, 0);
  assert.match((await world.click(helper, 'translate:on', { channel })).said, /translation is on/); assert.equal((await says(helper, 'Tudo certo?')).answers.length, 1);
});

const view = async () => (await world.command(owner, 'configurar', [['ver', 'sub', []]])).answers.at(-1).body.embeds[0].description;
test('sem créditos: avisa uma vez, e a conversa continua', async () => {
  const silent = console.error; console.error = () => {}; claude.status = 400; claude.error = { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' }; const before = world.sent(channels.log).length;
  assert.match((await says(helper, 'Conseguiu entrar?')).answers[0].content, /Translation is unavailable/); assert.equal((await says(john, 'the game is fine')).answers.length, 0, 'não repete a cada mensagem');
  assert.equal(world.sent(channels.log).length, before + 1); assert.match(world.sent(channels.log).at(-1).embeds[0].description, /acabaram os créditos da API do Claude/);
  claude.status = 200; assert.match(await view(), /Tradução dos tickets: parada[\s\S]*na última tentativa, acabaram os créditos/); console.error = silent;
  assert.equal((await says(john, 'the game is fine now')).answers.length, 1); assert.match(await view(), /ligada\. Gasto estimado: US\$ 0,00 neste mês, US\$ 0,00 hoje \(limite de US\$ 0,50 por dia\)/);
});

test('diz por que não traduziu, sem mostrar a chave', async () => {
  const fails = (reason) => assert.rejects(translator.translate('hello, the game', 'pt'), (error) => reason.test(error.message) && !error.message.includes('chave'));
  claude.error = { type: 'authentication_error', message: 'invalid' }; claude.status = 401; await fails(/não aceitou a ANTHROPIC_API_KEY/); await assert.rejects(translator.usage(), /não aceitou/);
  for (const [status, reason] of [[402, /acabaram os créditos/], [429, /mensagens demais/], [500, /respondeu 500/]]) { claude.status = status; claude.error = { type: 'api_error', message: 'x' }; await fails(reason); }
  claude.status = 200; for (const [stop, reason] of [['refusal', /não quis/], ['max_tokens', /parou no meio/]]) { claude.stop = stop; await fails(reason); }
  claude.stop = 'end_turn'; assert.equal((await translator.translate('hello, the game', 'pt')).from, 'en'); assert.equal(translator.trouble, null);
});

test('o gasto do dia tem limite, e no dia seguinte volta', async () => {
  const { today, month } = translator.spent(); await translator.translate('hello, the game', 'pt'); assert.ok(Math.abs(translator.spent().today - today - 0.00012) < 1e-9, '700 lidos e 100 escritos'); assert.ok(translator.spent().month > month);
  const { day } = translator.spent(), asked = claude.asked.length; store.set('translation_spent', JSON.stringify({ day, today: 0.5, month: 3 }));
  await assert.rejects(translator.translate('hello, the game', 'pt'), /limite de gasto de hoje/); assert.equal(claude.asked.length, asked, 'nem pergunta');
  store.set('translation_spent', JSON.stringify({ day: `${day.slice(0, 8)}00`, today: 0.5, month: 3 })); assert.equal((await translator.translate('hello, the game', 'pt')).from, 'en'); assert.ok(translator.spent().today < 0.01 && translator.spent().month > 3);
  store.set('translation_spent', JSON.stringify({ day: '2020-01-31', today: 0.5, month: 3 })); assert.deepEqual([translator.spent().today, translator.spent().month], [0, 0]);
});

test('ticket em português não passa pelo Claude; quem é da equipe consegue testar sozinho', async () => {
  const before = claude.asked.length, bia = world.person('bia'); await world.submit(bia, 'ticket:new', { subject: 'Ajuda', details: 'não consigo entrar' }); channel = { ...channel, id: store.openTickets(bia.user.id)[0].channelId }; assert.equal(world.sent(channel).length, 1); assert.equal((await says(bia, 'alguém aí?')).answers.length, 0); assert.equal(claude.asked.length, before);
  await world.submit(owner, 'ticket:new:en', { subject: 'Testing', details: 'this is my test' }); channel = { ...channel, id: store.openTickets(owner.user.id)[0].channelId };
  assert.match((await says(owner, 'hello, the test')).answers[0].content, /🇧🇷 Tradução automática do inglês/); assert.match((await says(owner, 'agora em casa')).answers[0].content, /🇺🇸 Automatic translation from Portuguese/); assert.ok(contents().length > 3 && newId());
});
