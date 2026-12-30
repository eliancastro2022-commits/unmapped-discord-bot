import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Store } from '../src/db.js';
import { transcript } from '../src/features/tickets.js';

/** Turns on the real program with no token, so it never talks to Discord. A blank one also wins over the .env of this folder. */
function turnOn(more) {
  const child = spawn(process.execPath, ['index.js'], { cwd: join(import.meta.dirname, '..'), env: { ...process.env, DISCORD_TOKEN: ' ', P_SERVER_UUID: '', ...more } });
  const seen = { child, text: '', code: null }; child.stderr.on('data', (part) => { seen.text += part; }); child.on('exit', (code) => { seen.code = code; }); return seen;
}
test('sem token: no PC termina, na hospedagem explica e espera em vez de religar sem parar', { timeout: 20_000 }, async () => {
  const pc = turnOn({}), host = turnOn({ P_SERVER_UUID: 'teste' }), end = Date.now() + 10_000;
  while ((pc.code === null || !host.text.includes('Restart')) && Date.now() < end) await new Promise((done) => setTimeout(done, 50));
  await new Promise((done) => setTimeout(done, 1000)); const waiting = host.code === null; host.child.kill();
  assert.equal(pc.code, 1); assert.match(pc.text, /\.env\.example/);
  assert.ok(waiting, 'continua ligado'); assert.match(host.text, /Environment[\s\S]*DISCORD_TOKEN/);
});
test('o banco é um arquivo só, com tudo dentro, mesmo com o bot ligado', () => {
  const folder = mkdtempSync(join(tmpdir(), 'unmapped-')), store = new Store(join(folder, 'dados', 'bot.db'));
  try {
    store.set('log', '123'); assert.deepEqual(readdirSync(join(folder, 'dados')), ['bot.db']);
    const other = new Store(join(folder, 'dados', 'bot.db')); assert.equal(other.get('log'), '123'); other.close();
  } finally { store.close(); rmSync(folder, { recursive: true }); }
});
test('a conversa do ticket sai no horário de Brasília, onde quer que o bot rode', () => {
  const zone = process.env.TZ; process.env.TZ = 'UTC';
  try {
    const text = transcript({ id: 1, subject: 'x', userId: '9' }, [{ attachments: new Map(), embeds: [], content: 'oi', author: { username: 'ana' }, createdTimestamp: Date.UTC(2026, 11, 31, 1, 30) }]);
    assert.match(text, /30\/12\/2026, 22:30:00/);
  } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
});
