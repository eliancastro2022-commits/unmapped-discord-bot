import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PermissionFlagsBits as P } from 'discord.js';
import { createBot } from '../src/bot.js';
import { Store } from '../src/db.js';
import { FakeDiscord, newId } from './fake-discord.js';

const world = new FakeDiscord(), { channels, roles } = world, store = new Store(':memory:');
const owner = world.members.get(world.ownerId), mod = world.person('moderador', [roles.mod]), helper = world.person('ajudante', [roles.staff]);
let bot;
before(async () => {
  await world.listen();
  bot = createBot({ store, stop: (reason) => { throw new Error(reason); }, options: world.options });
  await bot.connect('MTIz.fake.token'); await world.quiet(150);
  assert.ok(bot.app.guild, 'o bot achou o servidor sozinho');
});
after(async () => { await bot.client.destroy(); await world.close(); store.close(); });
const overwrite = (channel, id) => channel.permission_overwrites.find((entry) => entry.id === id);

test('registra os comandos no servidor', () => {
  const [request] = world.did('PUT', /\/commands$/);
  assert.match(request.path, new RegExp(`/guilds/${world.guildId}/commands`)); assert.equal(request.body.length, 16);
});

test('configurar: guarda canais e cargos e recusa o que é perigoso', async () => {
  const { said } = await world.command(owner, 'configurar', [['canais', 'sub', [['boas_vindas', 'channel', channels.hello], ['regras', 'channel', channels.rules], ['registro', 'channel', channels.log], ['sugestoes', 'channel', channels.forum], ['tickets', 'channel', channels.tickets], ['pedidos_teste', 'channel', channels.log]]]]);
  assert.match(said, /Guardado/); assert.equal(store.get('suggestions_forum'), channels.forum.id);
  const roleSet = (name, role) => world.command(owner, 'configurar', [['cargos', 'sub', [[name, 'role', role]]]]);
  assert.match((await roleSet('entrada', roles.mod)).said, /poderes de equipe/); assert.match((await roleSet('entrada', roles.high)).said, /acima do cargo do bot/); assert.equal(store.get('entry_role'), null);
  assert.match((await roleSet('equipe', roles.everyone)).said, /@everyone/); assert.equal(store.get('staff_role'), null);
  assert.match((await roleSet('testador', roles.mod)).said, /poderes de equipe/); await roleSet('apoiador', roles.news); await roleSet('testador', roles.news);
  await roleSet('entrada', roles.player); await roleSet('equipe', roles.staff);
  assert.equal(store.get('entry_role'), roles.player.id); assert.equal(store.get('staff_role'), roles.staff.id);
  const view = await world.command(owner, 'configurar', [['ver', 'sub', []]]), card = view.answers.at(-1).body.embeds[0].description;
  assert.match(card, /Tudo certo com as permissões/); assert.deepEqual(card.split('\n').filter((line) => line.includes('não escolhido')).map((line) => /(Chat|conversa) em (Português|English): /.test(line)), [true, true, true, true], 'só falta o que o /montar cria'); assert.match(card, /Tradução dos tickets: desligada/);
});

test('painel de cargos: dá, tira e não entrega cargo de equipe', async () => {
  const person = world.person('ana'); world.dispatch('GUILD_MEMBER_ADD', { ...person, guild_id: world.guildId }); await world.quiet();
  const add = (role, more = []) => world.command(owner, 'configurar', [['cargo-adicionar', 'sub', [['cargo', 'role', role], ...more]]]);
  assert.match((await add(roles.mod)).said, /poderes de equipe/); assert.match((await add(roles.news, [['emoji', 'string', 'xx']])).said, /não é um emoji/);
  assert.match((await add(roles.news, [['emoji', 'string', '📰']])).said, /está na lista/);
  await world.command(owner, 'painel', [['tipo', 'string', 'cargos']]);
  const [button] = world.sent(channels.general).at(-1).components[0].components; assert.equal(button.custom_id, `role:toggle:${roles.news.id}`);
  assert.match((await world.click(person, button.custom_id)).said, /agora tem o cargo/); assert.equal(world.did('PUT', new RegExp(`/members/${person.user.id}/roles/${roles.news.id}`)).length, 1);
  person.roles = [roles.news.id]; assert.match((await world.click(person, button.custom_id)).said, /Tirei/); assert.equal(world.did('DELETE', new RegExp(`/members/${person.user.id}/roles/`)).length, 1);
  assert.match((await world.click(person, `role:toggle:${roles.mod.id}`)).said, /não está mais disponível/);
  // The role gains powers after it is on the panel.
  world.dispatch('GUILD_ROLE_UPDATE', { guild_id: world.guildId, role: { ...roles.news, permissions: String(P.BanMembers) } }); person.roles = [];
  assert.match((await world.click(person, button.custom_id)).said, /poderes de equipe/); world.dispatch('GUILD_ROLE_UPDATE', { guild_id: world.guildId, role: roles.news });
});

test('boas-vindas: chama só quem entrou, sem cartão no canal; aceitar as regras dá o cargo', async () => {
  const person = world.person('bruno'), before = world.sent(channels.hello).length;
  world.dispatch('GUILD_MEMBER_ADD', { ...person, guild_id: world.guildId }); await world.quiet();
  const [hello] = world.sent(channels.hello).slice(before);
  assert.match(hello.content, new RegExp(`^<@${person.user.id}>\\n🇧🇷 Bem-vindo![^\\n]+\\n🇺🇸 Welcome!`)); assert.deepEqual(hello.components[0].components.map((entry) => entry.custom_id), ['lang:set:pt', 'lang:set:en']); assert.deepEqual(hello.allowed_mentions.users, [person.user.id]); assert.equal(hello.embeds?.length ?? 0, 0); assert.doesNotMatch(JSON.stringify(hello), /\{\w+\}/);
  assert.match((await world.click(person, 'role:rules')).said, /Regras aceitas/); assert.equal(world.did('PUT', new RegExp(`/members/${person.user.id}/roles/${roles.player.id}`)).length, 1);
});

test('avisos somam e silenciam; cargo maior fica protegido', async () => {
  const person = world.person('caio'), warnOnce = () => world.command(mod, 'avisar', [['pessoa', 'user', person], ['motivo', 'string', 'Ofensa']]);
  await warnOnce(); assert.match((await warnOnce()).said, /2 avisos válidos/); assert.equal(world.did('PATCH', new RegExp(`/members/${person.user.id}`)).length, 0);
  assert.match((await warnOnce()).said, /Silenciei por 1 hora/); assert.ok(world.did('PATCH', new RegExp(`/members/${person.user.id}`))[0].body.communication_disabled_until);
  assert.match(world.sent(channels.log).at(-1).embeds[0].description, /Ofensa/);
  const [first] = store.warnings(person.user.id); assert.match((await world.command(mod, 'remover-aviso', [['numero', 'integer', first.id]])).said, /removido/); assert.equal(store.warnings(person.user.id).length, 2);
  for (const target of [owner, mod, world.members.get(world.botId)]) for (const name of ['avisar', 'expulsar', 'banir']) await world.command(mod, name, [['pessoa', 'user', target], ['motivo', 'string', 'x']]);
  assert.equal(world.did('DELETE', /\/members\/\d+$/).length, 0); assert.equal(world.did('PUT', /\/bans\//).length, 0); assert.equal(store.warnings(owner.user.id).length, 0);
  const gone = { user: { id: newId(), username: 'saiu', discriminator: '0', avatar: null } }; assert.match((await world.command(mod, 'banir', [['pessoa', 'user', gone], ['motivo', 'string', 'golpe'], ['apagar_mensagens', 'integer', 3600]])).said, /foi banido/);
  assert.equal(world.did('PUT', new RegExp(`/bans/${gone.user.id}`))[0].body.delete_message_seconds, 3600);
  await world.command(mod, 'expulsar', [['pessoa', 'user', person], ['motivo', 'string', 'x']]); assert.equal(world.did('DELETE', new RegExp(`/members/${person.user.id}$`)).length, 1);
});

test('filtro: apaga a mesma mensagem em vários canais com um aviso só; a equipe e os tickets ficam livres', async () => {
  const thief = world.person('conta-roubada');
  for (const channel of [channels.general, channels.hello, channels.rules]) world.write(thief, 'ganhe skins agora', { channel });
  await world.quiet();
  for (const channel of [channels.general, channels.hello, channels.rules]) assert.equal(world.did('DELETE', new RegExp(`/channels/${channel.id}/messages/`)).length, 1);
  assert.equal(store.warnings(thief.user.id).length, 1); assert.ok(world.did('PATCH', new RegExp(`/members/${thief.user.id}`))[0].body.communication_disabled_until);
  const novice = world.person('novata', [], { hours: 1 }); world.write(novice, 'https://site-qualquer.com'); await world.quiet();
  assert.equal(store.warnings(novice.user.id).length, 0, 'link de novato é apagado sem aviso'); const count = world.did('DELETE', /\/messages\//).length; assert.equal(count, 4);
  for (const member of [helper, mod]) world.write(member, 'discord.gg/parceiro'); await world.quiet(); assert.equal(world.did('DELETE', /\/messages\//).length, count);
  const sly = world.person('esperta'), message = world.write(sly, 'oi'); await world.quiet(); const { user, ...rest } = sly;
  world.dispatch('MESSAGE_UPDATE', { ...message, content: 'discord.gg/outro', edited_timestamp: new Date().toISOString(), guild_id: world.guildId, member: rest }); await world.quiet();
  assert.equal(world.did('DELETE', new RegExp(`/messages/${message.id}`)).length, 1, 'editar depois também é visto');
});

test('ticket: privado, um por pessoa, conversa guardada, e só a equipe apaga', async () => {
  const person = world.person('duda'), other = world.person('elis'), fields = { subject: 'Perdi meu cargo', details: '@everyone preciso de ajuda' };
  assert.equal((await world.click(person, 'ticket:open')).answers[0].body.type, 9, 'abre o formulário');
  // Twice at the same time, as with two windows.
  const [a, b] = await Promise.all([world.submit(person, 'ticket:new', fields), world.submit(person, 'ticket:new', fields)]);
  const made = world.did('POST', new RegExp(`/guilds/${world.guildId}/channels`)); assert.equal(made.length, 1); assert.match(a.said + b.said, /já tem um ticket/);
  const { body } = made[0]; assert.equal(body.name, 'ticket-0001'); assert.equal(body.parent_id, channels.tickets.id); assert.ok(BigInt(overwrite(body, world.guildId).deny) & P.ViewChannel);
  for (const id of [person.user.id, roles.staff.id, world.botId]) assert.ok(BigInt(overwrite(body, id).allow) & P.ViewChannel); assert.equal(body.permission_overwrites.length, 4);
  const channel = { id: store.openTickets(person.user.id)[0].channelId, type: 0, guild_id: world.guildId, name: body.name }, [first] = world.sent(channel);
  // Without a list in parse, the @everyone somebody writes in the form notifies nobody.
  assert.deepEqual([first.allowed_mentions.parse ?? [], first.allowed_mentions.users, first.allowed_mentions.roles], [[], [person.user.id], [roles.staff.id]]);
  assert.match((await world.click(person, 'ticket:open')).said, /já tem um ticket aberto/);
  assert.match((await world.click(person, 'ticket:claim:1', { channel })).said, /Só a equipe/); assert.match((await world.click(other, 'ticket:close:1', { channel })).said, /Só a equipe/);
  await world.click(helper, 'ticket:claim:1', { channel }); assert.match((await world.click(mod, 'ticket:claim:1', { channel })).said, /já assumiu/);
  world.write(person, 'https://site-qualquer.com/print discord.gg/x', { channel }); await world.quiet(); assert.equal(world.did('DELETE', new RegExp(`/channels/${channel.id}/messages/`)).length, 0);
  assert.match((await world.click(helper, 'ticket:delete:1', { channel })).said, /Feche o ticket antes/);
  await world.click(person, 'ticket:close:1', { channel });
  const kept = world.sent(channels.log).at(-1); assert.match(kept.raw, /filename="ticket-0001.txt"/); assert.match(kept.raw, /duda: https:\/\/site-qualquer\.com\/print/); assert.match(kept.raw, /Perdi meu cargo/);
  assert.ok(BigInt(world.did('PUT', new RegExp(`/channels/${channel.id}/permissions/${person.user.id}`))[0].body.deny) & P.SendMessages);
  assert.match((await world.click(person, 'ticket:erase:1', { channel })).said, /Só a equipe/); await world.click(helper, 'ticket:reopen:1', { channel }); assert.match((await world.click(helper, 'ticket:erase:1', { channel })).said, /reaberto/);
  assert.equal(world.did('DELETE', new RegExp(`/channels/${channel.id}$`)).length, 0);
  await world.click(helper, 'ticket:close:1', { channel }); await world.click(helper, 'ticket:erase:1', { channel }); assert.equal(world.did('DELETE', new RegExp(`/channels/${channel.id}$`)).length, 1);
  assert.equal((await world.click(person, 'ticket:open')).answers[0].body.type, 9, 'pode abrir outro');
});

test('apoiar o projeto: botão próprio, com as suas perguntas e o seu canal', async () => {
  await world.command(owner, 'painel', [['tipo', 'string', 'tickets']]);
  assert.deepEqual(world.sent(channels.general).at(-1).components[0].components.map((entry) => entry.custom_id), ['ticket:open', 'ticket:support', 'test:ask']);
  const person = world.person('hugo'), form = (await world.click(person, 'ticket:support')).answers[0].body; assert.equal(form.type, 9); assert.equal(form.data.custom_id, 'ticket:offer:pt');
  const [area] = form.data.components[0].component.options, first = world.requests.length;
  assert.match((await world.submit(person, 'ticket:offer', { area: [area.value], details: 'Modelo armas no Blender', link: 'https://exemplo.com/obra' })).said, /Ticket aberto/);
  const made = world.requests.slice(first).find(({ method, path }) => method === 'POST' && path.endsWith('/channels')).body; assert.match(made.name, /^apoio-\d{4}$/); assert.ok(BigInt(overwrite(made, world.guildId).deny) & P.ViewChannel);
  const [hello] = world.sent({ id: store.openTickets(person.user.id)[0].channelId }); assert.match(hello.content, /obrigado por querer apoiar/); assert.equal(hello.embeds[0].title, `Apoio ao projeto: ${area.label}`); assert.match(hello.embeds[0].description, /armas no Blender[\s\S]*exemplo\.com\/obra/); assert.deepEqual(hello.allowed_mentions.roles, [roles.staff.id]);
  assert.match((await world.click(person, 'ticket:support')).said, /já tem um ticket aberto/);
});

test('ticket: se o Discord recusar o canal, a pessoa é avisada e pode tentar de novo', async () => {
  const person = world.person('fabi'), fields = { subject: 'Ajuda', details: 'não consigo entrar' };
  world.refuse = ({ method, path }) => method === 'POST' && path.endsWith('/channels') && path.startsWith('/guilds') ? { status: 403, body: { code: 50013, message: 'Missing Permissions' } } : null;
  const silent = console.error; console.error = () => {}; assert.match((await world.submit(person, 'ticket:new', fields)).said, /falta permissão/); console.error = silent; world.refuse = null;
  assert.equal(store.openTickets(person.user.id).length, 0); assert.match((await world.submit(person, 'ticket:new', fields)).said, /Ticket aberto/);
});

test('sugestões: votos no fórum e resposta da equipe', async () => {
  const person = world.person('gui'), [analysis, approved] = channels.forum.available_tags;
  const post = { id: newId(), type: 11, guild_id: world.guildId, parent_id: channels.forum.id, owner_id: person.user.id, name: 'Barraca', applied_tags: [analysis.id], message_count: 1, member_count: 1, thread_metadata: { archived: false, locked: false, auto_archive_duration: 1440, archive_timestamp: new Date().toISOString() } };
  world.threads = new Map([[post.id, post]]); world.messages.set(post.id, [{ ...world.message(post.id, person.user.id, 'uma barraca', {}, false), id: post.id }]);
  world.dispatch('THREAD_CREATE', { ...post, newly_created: true }); await world.quiet();
  assert.deepEqual(world.did('PUT', new RegExp(`/channels/${post.id}/messages/${post.id}/reactions/`)).map((request) => /reactions\/(.+?)\//.exec(request.path)[1]), ['👍', '👎']);
  const answer = (options, where) => world.command(mod, 'sugestao', [['resposta', 'string', 'Entra na próxima versão'], ...options], where);
  assert.match((await answer([])).said, /dentro de uma sugestão/); assert.match((await answer([['colocar_etiqueta', 'string', 'inventada']], { channel: post })).said, /Escolha a etiqueta/);
  assert.match((await answer([['colocar_etiqueta', 'string', approved.id], ['tirar_etiqueta', 'string', analysis.id], ['encerrar', 'boolean', true]], { channel: post })).said, /encerrada/);
  const changes = world.did('PATCH', new RegExp(`/channels/${post.id}$`)).map((request) => request.body); assert.deepEqual(changes.find((change) => change.applied_tags).applied_tags, [approved.id]); assert.ok(changes.some((change) => change.locked)); assert.equal(changes.at(-1).archived, true);
  assert.match(world.sent(post).at(-1).embeds[0].description, /próxima versão/);
});
