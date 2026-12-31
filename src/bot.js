import { Client, Events, GatewayIntentBits as I, OAuth2Scopes, PermissionFlagsBits as P } from 'discord.js';
import { commands, onInteraction } from './app.js';
import { NEEDED } from './common.js';
import { Filter, onMessage } from './features/filter.js';
import { onThread } from './features/suggestions.js';
import { onChannelDelete } from './features/tickets.js';
import { onMessageDelete, onTicketMessage } from './features/translation.js';
import { onJoin, onLeave } from './features/welcome.js';

const INTENTS_OFF = 'O Discord recusou a conexão: ligue "Server Members Intent" e "Message Content Intent" na página do bot, em Bot > Privileged Gateway Intents.';

/** The bot, not connected yet. stop: called with the reason when it cannot go on, and with true if trying again later may work. hint: added to the line that says it is on. options: for the tests, which bring a Discord of their own. translator: without it the tickets are not translated. */
export function createBot({ store, serverId, stop, hint = '', translator = null, options = {} }) {
  const client = new Client({
    intents: [I.Guilds, I.GuildMembers, I.GuildMessages, I.MessageContent],
    // Nobody is notified by what the bot writes, unless the message asks for it.
    allowedMentions: { parse: [], repliedUser: false },
    ...options,
  });
  const app = { client, guild: null, store, translator };
  const filter = new Filter();
  setInterval(() => filter.sweep(), 60_000).unref();

  async function start(guild) {
    await guild.members.fetchMe();
    await guild.commands.set(commands.map((command) => command.data.toJSON()));
    app.guild = guild;
    console.log(`Ligado em "${guild.name}" como ${client.user.tag}.${hint}`);
  }

  client.once(Events.ClientReady, async () => {
    const wanted = serverId, guilds = client.guilds.cache;
    const guild = wanted ? guilds.get(wanted) : guilds.size === 1 ? guilds.first() : null;
    if (guild) return start(guild).catch((error) => stop(`Não consegui começar: ${error.message}`, true));
    if (guilds.size > 1 || wanted) return stop(`Escreva em SERVIDOR_ID (no arquivo .env ou, na hospedagem, na aba Environment) o ID de um destes servidores:\n${guilds.map((entry) => `  ${entry.id}  ${entry.name}`).join('\n') || '  (o bot não está em nenhum)'}`);
    const invite = client.generateInvite({ scopes: [OAuth2Scopes.Bot, OAuth2Scopes.ApplicationsCommands], permissions: Object.keys(NEEDED).map((name) => P[name]) });
    console.log(`\nO bot ainda não está em nenhum servidor. Abra este endereço e escolha o do UNMAPPED:\n\n${invite}\n\nEsperando...`);
    client.once(Events.GuildCreate, (joined) => start(joined).catch((error) => stop(`Não consegui começar: ${error.message}`, true)));
  });

  /** One thing that goes wrong is written down and does not stop the bot. */
  const on = (event, run, guildOf) => client.on(event, async (...args) => {
    if (!app.guild || guildOf(...args)?.id !== app.guild.id) return;
    try { await run(...args); } catch (error) { console.error(`Erro em ${event}:`, error.message); }
  });
  const ofFirst = (first) => first.guild;
  on(Events.GuildMemberAdd, (member) => onJoin(app, member), ofFirst);
  on(Events.GuildMemberRemove, (member) => onLeave(app, member), ofFirst);
  on(Events.ThreadCreate, (thread, isNew) => onThread(app, thread, isNew), ofFirst);
  on(Events.ChannelDelete, (channel) => onChannelDelete(app, channel), ofFirst);
  on(Events.MessageCreate, (message) => onMessage(app, filter, message), ofFirst);
  on(Events.MessageCreate, (message) => onTicketMessage(app, message), ofFirst);
  on(Events.MessageDelete, (message) => onMessageDelete(app, message), ofFirst);
  on(Events.MessageUpdate, (before, after) => before.content !== after.content && onTicketMessage(app, after, true), (before, after) => after.guild);
  on(Events.MessageUpdate, (before, after) => before.content !== after.content && onMessage(app, filter, after, true), (before, after) => after.guild);
  on(Events.InteractionCreate, (interaction) => onInteraction(app, interaction), ofFirst);

  client.on(Events.Error, (error) => console.error('Erro de conexão:', error.message));

  async function connect(token) {
    try {
      await client.login(token);
    } catch (error) {
      const refused = error.code === 'TokenInvalid' || error.status === 401, intents = /disallowed intents/i.test(error.message);
      stop(refused ? 'O Discord não aceitou o token. Gere outro em Bot > Reset Token e troque o DISCORD_TOKEN (no arquivo .env ou, na hospedagem, na aba Environment).' : intents ? INTENTS_OFF : `Não consegui entrar no Discord: ${error.message}`, !refused && !intents);
    }
  }
  return { app, client, connect };
}
