import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PermissionFlagsBits as P } from 'discord.js';
import { createBot } from '../src/bot.js';
import { Store } from '../src/db.js';
import { config } from '../src/settings.js';
import { FakeDiscord } from './fake-discord.js';

const world = new FakeDiscord(), { channels, roles } = world, store = new Store(':memory:'), owner = world.members.get(world.ownerId);
let bot;
before(async () => {
  await world.listen(); store.set('log_channel', channels.log.id);
  bot = createBot({ store, stop: (reason) => { throw new Error(reason); }, options: world.options });
  await bot.connect('MTIz.fake.token'); await world.quiet(150);
});
after(async () => { await bot.client.destroy(); await world.close(); store.close(); });
const say = (member, text, more = [], where) => world.command(member, 'say', [['mensagem', 'string', text], ...more], where);
const card = (more = {}) => ({ title: 'Versão nova', text: 'Linha 1\nLinha 2', file: null, color: ['#4F8A4B'], footer: 'Equipe', ...more });
const last = (channel) => world.sent(channel).at(-1);

test('/say: escreve pelo bot no canal escolhido, e o registro diz quem foi', async () => {
  const { said, answers } = await say(owner, 'Oi\\nTudo bem?', [['canal', 'channel', channels.hello]]); assert.match(said, /Enviado em/); assert.equal(answers[0].body.data.flags, 64, 'só quem usou vê a resposta');
  assert.equal(last(channels.hello).content, 'Oi\nTudo bem?'); assert.match(last(channels.log).embeds[0].description, new RegExp(`<@${owner.user.id}>`));
  await say(owner, 'aqui mesmo'); assert.equal(last(channels.general).content, 'aqui mesmo');
});

test('/say e /say2: só quem gerencia o servidor, e nunca onde não se pode escrever', async () => {
  const person = world.person('curiosa', [roles.staff]), count = world.sent(channels.general).length;
  assert.match((await say(person, 'oi')).said, /gerenciar o servidor/); assert.match((await world.command(person, 'say2')).said, /gerenciar o servidor/);
  assert.match((await world.submit(person, `say:send:${channels.general.id}-`, card())).said, /gerenciar o servidor/, 'nem mandando o formulário direto');
  const manager = { id: '1587000000000000001', name: 'Gestão', position: 1, permissions: String(P.ManageGuild), managed: false, color: 0, colors: { primary_color: 0 }, hoist: false, mentionable: false, flags: 0 };
  roles.manager = manager; world.dispatch('GUILD_ROLE_CREATE', { guild_id: world.guildId, role: manager }); const boss = world.person('gestora', [manager]);
  assert.match((await say(boss, 'oi', [['canal', 'channel', channels.log]])).said, /Você não pode escrever/); assert.match((await say(owner, 'oi', [['canal', 'channel', channels.tickets]])).said, /não dá para escrever/);
  assert.equal(world.sent(channels.general).length, count);
  // Without the right to notify everybody, the bot does not do it for them either.
  assert.match((await say(boss, '@everyone oi')).said, /não tem permissão para marcar/); assert.deepEqual(last(channels.general).allowed_mentions.parse, ['users']);
});

test('/say2: formulário com título, texto, arquivo, cor e rodapé', async () => {
  const form = (await world.command(owner, 'say2', [['canal', 'channel', channels.hello], ['marcar', 'role', roles.news]])).answers[0].body; assert.equal(form.type, 9);
  assert.deepEqual(form.data.components.map((entry) => entry.component.custom_id), ['title', 'text', 'file', 'color', 'footer']); assert.equal(form.data.custom_id, `say:send:${channels.hello.id}-${roles.news.id}`);
  const { said } = await world.submit(owner, form.data.custom_id, card({ file: world.file('foto do jogo.png', 'image/png') })); assert.match(said, /Enviado em/); assert.doesNotMatch(said, /⚠️/);
  const sent = last(channels.hello), [embed] = sent.embeds; assert.equal(sent.content, `<@&${roles.news.id}>`); assert.ok(sent.allowed_mentions.parse.includes('roles'));
  assert.equal(embed.title, 'Versão nova'); assert.equal(embed.description, 'Linha 1\nLinha 2'); assert.equal(embed.footer.text, 'Equipe'); assert.equal(embed.color, 0x4F8A4B); assert.equal(embed.image.url, 'attachment://arquivo.png'); assert.match(sent.raw, /filename="arquivo\.png"/);
});

test('/say2: só o texto já basta, e arquivo grande demais é recusado', async () => {
  await world.submit(owner, `say:send:${channels.general.id}-`, card({ title: '', color: [], footer: '' }));
  const sent = last(channels.general), [embed] = sent.embeds; assert.ok(!sent.content); assert.ok(!embed.title); assert.ok(!embed.footer); assert.equal(embed.color, parseInt(config.cor.slice(1), 16)); assert.ok(!embed.image);
  const count = world.sent(channels.general).length; assert.match((await world.submit(owner, `say:send:${channels.general.id}-`, card({ file: world.file('a.mp4', 'video/mp4', 11 * 1024 * 1024) }))).said, /10 MB/); assert.equal(world.sent(channels.general).length, count);
});

test('avisa quando a marcação não chega a ninguém, e o /configurar ver diz o que ligar', async () => {
  roles.bot.permissions = String(BigInt(roles.bot.permissions) & ~P.MentionEveryone); world.dispatch('GUILD_ROLE_UPDATE', { guild_id: world.guildId, role: roles.bot }); await world.quiet();
  assert.match((await say(owner, `<@&${roles.news.id}> saiu`)).said, /ninguém recebeu o aviso/); assert.doesNotMatch((await say(owner, 'sem marcar')).said, /⚠️/);
  assert.match((await world.command(owner, 'configurar', [['ver', 'sub', []]])).answers[0].body.data.embeds[0].description, /Mencionar @everyone/);
});
