import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PermissionFlagsBits as P } from 'discord.js';
import { createBot } from '../src/bot.js';
import { Store } from '../src/db.js';
import { FakeDiscord } from './fake-discord.js';

async function starting(change, serverId) {
  const world = new FakeDiscord(); change(world); await world.listen(); let reason = null, retry = null;
  const { client, connect } = createBot({ store: new Store(':memory:'), serverId, stop: (text, again = false) => { reason ??= text; retry ??= again; }, options: world.options });
  const connecting = connect('MTIz.fake.token'); await Promise.race([connecting, new Promise((done) => setTimeout(done, 3000))]); await world.quiet(100);
  await client.destroy().catch(() => {}); await world.close(); return [reason, retry];
}
test('diz o que fazer quando o Discord não deixa entrar', { timeout: 20_000 }, async () => {
  const [[token, again1], [intents, again2], [server, again3], [down, again4]] = await Promise.all([
    starting((world) => { world.refuse = () => ({ status: 401, body: { code: 0, message: '401: Unauthorized' } }); }), starting((world) => { world.noIntents = true; }), starting(() => {}, '123'),
    starting((world) => { world.refuse = () => ({ status: 403, body: { code: 0, message: 'fora do ar' } }); })]);
  assert.match(token, /não aceitou o token/); assert.match(intents, /Message Content Intent/); assert.match(server, /SERVIDOR_ID[\s\S]*UNMAPPED/); assert.match(down, /Não consegui entrar/);
  assert.deepEqual([again1, again2, again3, again4], [false, false, false, true], 'só tenta de novo o que pode se resolver sozinho');
});
test('fora de qualquer servidor, mostra o convite e começa quando é adicionado', async () => {
  const world = new FakeDiscord(); world.outside = true; await world.listen(); const said = [], log = console.log; console.log = (text) => said.push(text);
  const { app, client, connect } = createBot({ store: new Store(':memory:'), stop: assert.fail, options: world.options });
  try {
    await connect('MTIz.fake.token'); await world.quiet(100);
    const invite = new URL(/https?:\S+/.exec(said.join('\n'))[0]), permissions = BigInt(invite.searchParams.get('permissions'));
    assert.equal(invite.searchParams.get('client_id'), world.botId); assert.ok(permissions & P.ManageRoles); assert.ok(!(permissions & P.Administrator)); assert.equal(app.guild, null);
    world.join(); await world.quiet(150); assert.equal(app.guild?.id, world.guildId);
  } finally { console.log = log; await client.destroy(); await world.close(); }
});
