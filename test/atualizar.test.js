import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { update } from '../ferramentas/atualizar.js';

/** A small bot-hosting.net: two deployments, and only the second one follows this repository. */
async function host({ autoPull = true, logs = ['Ligado em "UNMAPPED" como bot.'], state = 'running' }, run) {
  const asked = [], server = createServer(async (request, answer) => {
    let body = ''; for await (const part of request) body += part; asked.push(`${request.method} ${request.url} ${body}`);
    const send = (data, status = 200) => { answer.writeHead(status, { 'Content-Type': 'application/json' }); answer.end(JSON.stringify(data)); };
    if (request.headers.authorization !== 'Bearer bhk_teste') return send({ error: { code: 'unauthorized', message: 'chave inválida' } }, 401);
    if (request.url === '/deployments?brief=true') return send({ deployments: [{ id: 'dep_1', name: 'outro' }, { id: 'dep_2', name: 'unmapped-bot' }] });
    if (request.url === '/deployments/dep_1/git') return send({ linked: false });
    if (request.url === '/deployments/dep_2/git') return send({ linked: true, repo: 'Dono/Bot', branch: 'main', autoPull });
    return send({ ok: true, state, logs });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  try { return await run(`http://127.0.0.1:${server.address().port}`, asked); } finally { server.closeAllConnections(); server.close(); }
}
const go = (api, more = {}) => { const said = []; return update({ key: 'bhk_teste', repo: 'dono/bot', api, say: (text) => said.push(text), ...more }).then(() => said.join('\n')); };

test('atualizar: reinicia só o bot deste repositório', () => host({}, async (api, asked) => {
  assert.match(await go(api), /Pronto: "unmapped-bot"/);
  assert.deepEqual(asked.filter((line) => line.startsWith('POST')), ['POST /deployments/dep_2/power {"action":"restart","waitSeconds":60}']);
}));
test('atualizar: sem a chave, não faz nada', () => host({}, async (api, asked) => { assert.match(await go(api, { key: '' }), /sem a chave/); assert.deepEqual(asked, []); }));
test('atualizar: diz o que está errado', async () => {
  await host({}, (api) => assert.rejects(go(api, { key: 'x' }), /401: chave inválida/));
  await host({}, (api) => assert.rejects(go(api, { repo: 'dono/x' }), /Nenhum bot/));
  await host({ autoPull: false }, async (api, asked) => { await assert.rejects(go(api), /Auto-pull/); assert.ok(!asked.some((line) => line.startsWith('POST'))); });
  await host({ logs: ['Falta o token.'] }, (api) => assert.rejects(go(api), /não confirmou/));
  await host({ state: 'offline' }, (api) => assert.rejects(go(api), /offline/));
});
