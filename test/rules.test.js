import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { commands } from '../src/app.js';
import { minutesText, targetProblem } from '../src/common.js';
import { Store } from '../src/db.js';
import { Filter, printOf } from '../src/features/filter.js';
import { punishmentFor } from '../src/features/moderation.js';
import { translationText } from '../src/features/translation.js';
import { config, fill, readTexts, texts } from '../src/settings.js';
import { pack, unpack } from '../src/translator.js';

const rules = { ...config.filtro, palavrasProibidas: ['trapaça', 'cheat grátis'], convitesPermitidos: ['unmapped'] };
const text = (content, more = {}) => new Filter(rules).checkText({ content, mentions: 0, hoursHere: 1000, ...more })?.reason ?? null;

test('o filtro deixa passar conversa comum', () => {
  for (const content of ['bom dia', 'olha https://exemplo.com/print', 'discord é bom', 'entra em discord.gg/unmapped', 'trapaceiro', 'vale 3:1?', '@everyone oi']) assert.equal(text(content), null, content);
});
test('o filtro pega convites, golpes, marcações demais e palavras proibidas', () => {
  for (const content of ['discord.gg/abc', 'https://discord.com/invite/abc', 'DISCORD.GG/ABC', 'discord.gg/unmapped e discord.gg/outro']) assert.match(text(content), /Convite/, content);
  assert.match(text('@everyone nitro grátis https://golpe.com'), /todo mundo/);
  assert.match(text('oi', { mentions: 6 }), /pessoas demais/); assert.equal(text('oi', { mentions: 5 }), null);
  for (const content of ['TRAPACA', 'usa trapaça!', 'cheat   gratis aqui']) assert.match(text(content), /proibida/, content);
});
test('quem acabou de entrar só manda links dos sites permitidos', () => {
  const novice = { hoursHere: 2 };
  for (const content of ['https://youtu.be/x', 'https://www.youtube.com/watch?v=1', 'https://store.steampowered.com/app/1', 'sem link']) assert.equal(text(content, novice), null, content);
  for (const content of ['https://golpe.com', 'https://youtube.com@golpe.com/x', 'https://youtube.com.golpe.com', 'https://naoyoutube.com', '[clique](https://golpe.com)', 'https://youtu.be/x https://golpe.com']) assert.match(text(content, novice), /primeiras/, content);
});
test('mensagens rápidas e repetidas, até em canais diferentes', () => {
  const pace = (filter, id, print, now, channelId = 'a', userId = 'u') => filter.checkPace({ userId, id, channelId, print, now });
  let filter = new Filter(rules);
  for (let i = 0; i < 5; i++) assert.equal(pace(filter, i, `m${i}`, i * 500), null);
  assert.equal(pace(filter, 5, 'm5', 2500).messages.length, 6);
  filter = new Filter(rules);
  for (let i = 0; i < 12; i++) assert.equal(pace(filter, i, `m${i}`, i * 1100), null, 'uma por segundo é conversa');
  filter = new Filter(rules);
  pace(filter, 1, 'golpe', 0, 'a'); pace(filter, 2, 'golpe', 9000, 'b');
  assert.equal(pace(filter, 9, 'golpe', 10_000, 'c', 'outra pessoa'), null);
  assert.deepEqual(pace(filter, 3, 'golpe', 20_000, 'c').messages.map((entry) => entry.channelId), ['a', 'b', 'c']);
  filter.sweep(1e9); assert.equal(filter.recent.size, 0);
  assert.equal(printOf({ content: '', attachments: new Map() }), ''); assert.notEqual(printOf({ content: '', attachments: new Map([[1, { name: 'a.png', size: 5 }]]) }), '');
});
test('punições sobem com os avisos', () => {
  const steps = [{ avisos: 3, silenciarMinutos: 60 }, { avisos: 5, silenciarMinutos: 1440 }];
  assert.deepEqual([1, 2, 3, 4, 5, 6, 9].map((count) => punishmentFor(count, steps)?.silenciarMinutos ?? 0), [0, 0, 60, 0, 1440, 1440, 1440]);
  assert.equal(punishmentFor(9, []), null);
});
test('ninguém pune quem tem cargo igual ou maior', () => {
  const guild = { ownerId: 'dona', members: { me: { id: 'bot', roles: { highest: { position: 5 } } } } }, who = (id, position) => ({ id, guild, roles: { highest: { position } } });
  assert.equal(targetProblem(who('mod', 4), who('x', 0)), null); assert.equal(targetProblem(who('dona', 0), who('mod', 4)), null);
  for (const [actor, target] of [[who('mod', 4), who('mod2', 4)], [who('mod', 4), who('mod', 4)], [who('mod', 4), who('bot', 5)], [who('mod', 4), who('dona', 0)], [who('dona', 0), who('alto', 6)]]) assert.ok(targetProblem(actor, target));
});
test('a memória guarda avisos e tickets', () => {
  const store = new Store(':memory:'), old = Date.now() - 40 * 86_400_000;
  store.addWarning('u', 'm', 'antigo', old); const id = store.addWarning('u', 'm', 'novo');
  assert.equal(store.warnings('u').length, 2); assert.equal(store.warnings('u', Date.now() - 30 * 86_400_000).length, 1);
  assert.ok(store.removeWarning(id)); assert.ok(!store.removeWarning(id));
  const ticket = store.addTicket('u', 'ajuda', 'en'); store.setTicketChannel(ticket, 'c');
  assert.equal(store.ticketIn('c').lang, 'en'); assert.ok(store.claimTicket(ticket, 'a')); assert.ok(!store.claimTicket(ticket, 'b')); assert.equal(store.ticketIn('c').claimedBy, 'a');
  assert.ok(store.closeTicket(ticket)); assert.ok(!store.closeTicket(ticket)); assert.equal(store.openTickets('u').length, 0); assert.ok(store.reopenTicket(ticket));
  store.set('a', '1'); store.set('a', '2'); assert.equal(store.get('a'), '2'); assert.equal(store.get('b'), null); store.close();
});
test('textos e comandos', () => {
  assert.equal(fill('{a} e {b}', { a: 1 }), '1 e {b}'); assert.equal(minutesText(1440), '1 dia'); assert.equal(minutesText(90), '90 minutos'); assert.equal(minutesText(60), '1 hora');
  assert.ok(texts.regras.itens.length > 0);
  // What Discord takes in a form.
  assert.ok(texts.testes.perguntas.length <= 5); assert.ok(texts.testes.titulo.length <= 45);
  for (const { tipo, pergunta, ajuda = '', opcoes = ['x'] } of texts.testes.perguntas) { assert.ok(['texto', 'longo', 'lista'].includes(tipo), pergunta); assert.ok(pergunta.length <= 45 && ajuda.length <= 100 && opcoes.length > 0 && opcoes.length <= 25, pergunta); }
  const names = commands.map((command) => command.data.toJSON());
  assert.equal(new Set(names.map((command) => command.name)).size, names.length);
  // Nothing here is for everybody: people use the buttons.
  for (const command of names) assert.ok(BigInt(command.default_member_permissions) > 0n, command.name);
});

test('idiomas: os arquivos dizem as mesmas coisas e cabem no Discord', () => {
  const languages = ['pt', 'en', 'es'].map((lang) => lang === 'pt' ? texts : readTexts(lang)), gaps = (text) => (text.match(/\{\w+\}/g) ?? []).sort();
  const compare = (a, b, where) => {
    assert.equal(typeof a, typeof b, where); if (typeof a === 'string') { if (!where.endsWith('tipo')) assert.deepEqual(gaps(a), gaps(b), where); assert.ok(b.trim(), where); return; }
    if (!Array.isArray(a) && /cargos\.nomes$|motivos$/.test(where)) return;
    assert.deepEqual(Object.keys(a), Object.keys(b), where); for (const key of Object.keys(a)) compare(a[key], b[key], `${where}.${key}`);
  };
  const { nomes, ...shared } = texts; for (const other of languages.slice(1)) compare(shared, other, '');
  for (const { tickets, apoio, testes, regras, inicio, idioma, respostas: said, cargos } of languages) {
    for (const title of [tickets.titulo, apoio.titulo, testes.titulo, said.assunto, said.oQue, said.apoioComo, said.apoioConte, said.apoioLink]) assert.ok(title.length <= 45, title);
    for (const help of [said.oQueAjuda, said.apoioConteAjuda, ...apoio.opcoes]) assert.ok(help.length <= 100, help);
    for (const button of [tickets.botao, apoio.botao, testes.botao, regras.botao, inicio.botao, idioma.ler, idioma.sair, idioma.verRegras, said.traducaoLigar, said.traducaoDesligar, ...Object.values(cargos.nomes)]) assert.ok(button.length <= 80, button);
    for (const { tipo, pergunta, ajuda = '', opcoes = ['x'] } of testes.perguntas) { assert.ok(['texto', 'longo', 'lista'].includes(tipo)); assert.ok(pergunta.length <= 45 && ajuda.length <= 100 && opcoes.length > 0 && opcoes.length <= 25, pergunta); }
  }
  // Every reason of the filter has its words in the other languages.
  const reasons = [...readFileSync(new URL('../src/features/filter.js', import.meta.url), 'utf8').matchAll(/reason: '([^']+)'|same, '([^']+)'|many, '([^']+)'/g)].map((match) => match[1] ?? match[2] ?? match[3]); assert.equal(reasons.length, 6);
  for (const other of languages.slice(1)) for (const reason of reasons) assert.ok(other.motivos[reason], reason);
});

test('um arquivo de memória de antes dos idiomas continua valendo', () => {
  const folder = mkdtempSync(join(tmpdir(), 'bot-')), file = join(folder, 'bot.db'), old = new DatabaseSync(file);
  old.exec(`CREATE TABLE tickets (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, channel_id TEXT UNIQUE, subject TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', claimed_by TEXT, opened_at INTEGER NOT NULL, closed_at INTEGER);
    CREATE TABLE applications (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', at INTEGER NOT NULL, decided_by TEXT, decided_at INTEGER);
    INSERT INTO tickets (user_id, channel_id, subject, opened_at) VALUES ('u', 'c', 'antigo', 1); INSERT INTO applications (user_id, at) VALUES ('u', 1);`); old.close();
  for (let time = 0; time < 2; time++) { const store = new Store(file); assert.deepEqual({ ...store.ticketIn('c') }, { id: 1, userId: 'u', channelId: 'c', subject: 'antigo', status: 'open', claimedBy: null, lang: 'pt', translate: 1 }); assert.equal(store.application(1).lang, 'pt'); store.close(); }
  const store = new Store(file); for (const lang of ['pt', 'en', 'pt']) store.addLanguage('u', lang); assert.deepEqual(store.languages('u'), ['pt', 'en']); store.removeLanguage('u', 'pt'); assert.deepEqual(store.languages('u'), ['en']); assert.deepEqual(store.languages('x'), []); store.close();
  rmSync(folder, { recursive: true });
});

test('tradução: links, marcações e código não são traduzidos e voltam iguais', () => {
  const text = 'Olá <@123>, veja https://a.com/?x=1&y=2 em <#9> & rode `npm <i>`\n<:ok:55> 1 < 2 ⟦7⟧', { text: packed, fixed } = pack(text); assert.equal(unpack(packed, fixed), text);
  assert.equal(packed, 'Olá ⟦0⟧, veja ⟦1⟧ em ⟦2⟧ & rode ⟦3⟧\n⟦4⟧ 1 < 2 ⟦5⟧'); assert.equal(unpack('Hi ⟦0⟧⟦9⟧', ['<@1>', 'https://a.com']), 'Hi <@1> https://a.com', 'inventada some, esquecida vai para o fim');
  const [one] = translationText({ text: 'Hi', from: 'pt' }, 'en'); assert.equal(one, '-# 🇺🇸 Automatic translation from Portuguese\nHi'); assert.match(translationText({ text: 'Oi', from: 'ja' }, 'pt')[0], /^-# 🇧🇷 Tradução automática\nOi$/);
  const long = translationText({ text: 'palavra '.repeat(480), from: 'en' }, 'pt'); assert.ok(long.length > 1 && long.every((part) => part.length <= 2000)); assert.equal(long.join(' ').match(/palavra/g).length, 480);
});
