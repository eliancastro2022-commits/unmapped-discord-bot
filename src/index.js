import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { createBot } from './bot.js';
import { Store } from './db.js';
import { Translator } from './translator.js';

const at = (name) => fileURLToPath(new URL(`../${name}`, import.meta.url));
/** bot-hosting.net sets this in every deployment. */
const HOSTED = Boolean(process.env.P_SERVER_UUID);
/** Only this computer sees it. Two bots at the same time would answer everything twice. */
const ONLY_ONE_PORT = 47613;

/**
 * Says why the bot cannot go on. The host turns a program that ends back on at once, and Discord blocks a bot that knocks
 * without rest: there, wait for the person to fix it, or half a minute when trying again (retry) may be enough.
 */
function stop(message, retry = false) {
  console.error(`\n${message}\n`);
  if (!HOSTED) process.exit(1);
  if (retry) setTimeout(() => process.exit(1), 30_000);
  else { console.error('Esperando a correção. Depois de corrigir, clique em Restart.\n'); setInterval(() => {}, 3_600_000); }
  return new Promise(() => {});
}

let bot, store;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, async () => { await bot?.client.destroy(); store?.close(); process.exit(0); });

if (existsSync(at('.env'))) process.loadEnvFile(at('.env'));
const token = process.env.DISCORD_TOKEN?.trim();
if (!token) await stop(HOSTED ? 'Falta o token. Na aba Environment, crie a variável DISCORD_TOKEN, cole o token do bot e marque Secret.'
  : 'Falta o token. Copie o arquivo .env.example com o nome .env e cole o token do bot depois de DISCORD_TOKEN=');
await new Promise((done) => createServer().once('error', () => stop('O bot já está ligado em outra janela.')).listen(ONLY_ONE_PORT, '127.0.0.1', done));

store = new Store(at('dados/bot.db'));
const key = process.env.DEEPL_KEY?.trim();
if (!key) console.log('Tradução dos tickets desligada: falta a variável DEEPL_KEY.');
bot = createBot({ store, translator: key ? new Translator({ key }) : null, serverId: process.env.SERVIDOR_ID?.trim(), stop, hint: HOSTED ? '' : ' Deixe esta janela aberta; para desligar, feche-a ou aperte Ctrl+C.' });
await bot.connect(token);
