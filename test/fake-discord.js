import { createServer } from 'node:http';
import { PermissionFlagsBits as P } from 'discord.js';
import { WebSocketServer } from 'ws';
import { NEEDED } from '../src/common.js';

let last = (BigInt(Date.now()) - 1420070400000n) << 22n;
/** Ids that Discord could have given just now. */
export const newId = () => String(++last);
const bits = (...flags) => String(flags.reduce((all, flag) => all | flag, 0n));

const EVERYTHING = Object.values(P).reduce((all, flag) => all | flag, 0n), FORBIDDEN = { status: 403, body: { code: 50013, message: 'Missing Permissions' } };

/** The part of Discord that the bot uses, on this computer: it receives the requests of the real library and says what happens. */
export class FakeDiscord {
  constructor() {
    this.requests = []; this.locales = new Map(); this.messages = new Map(); this.sequence = 0; this.refuse = null;
    this.guildId = newId(); this.botId = newId(); this.ownerId = newId();
    const role = (name, position, permissions = '0', managed = false) => ({ id: newId(), name, position, permissions, managed, color: 0, colors: { primary_color: 0 }, hoist: false, mentionable: false, flags: 0 });
    this.roles = {
      everyone: { ...role('@everyone', 0, bits(P.ViewChannel, P.SendMessages, P.ReadMessageHistory)), id: this.guildId },
      news: role('Notícias', 1), player: role('Sobrevivente', 2), staff: role('Equipe', 3), mod: role('Moderador', 4, bits(P.ManageMessages, P.ModerateMembers, P.KickMembers, P.BanMembers)),
      bot: role('Bot', 5, bits(...Object.keys(NEEDED).map((name) => P[name])), true), high: role('Acima do bot', 6),
    };
    const channel = (name, type, more = {}) => ({ id: newId(), guild_id: this.guildId, name, type, position: 0, permission_overwrites: [], parent_id: null, ...more });
    this.channels = {
      hello: channel('boas-vindas', 0), rules: channel('regras', 0), general: channel('geral', 0), log: channel('registro', 0, { permission_overwrites: [{ id: this.guildId, type: 0, allow: '0', deny: bits(P.ViewChannel) }, { id: this.botId, type: 1, allow: bits(P.ViewChannel), deny: '0' }] }),
      tickets: channel('Tickets', 4), forum: channel('sugestões', 15, { available_tags: [{ id: newId(), name: 'Em análise', moderated: true }, { id: newId(), name: 'Aprovada', moderated: true }] }),
    };
    this.members = new Map();
    this.person('unmapped-bot', [this.roles.bot], { id: this.botId, bot: true }); this.person('dona', [], { id: this.ownerId });
  }

  person(username, roles = [], { id = newId(), bot = false, hours = 1000, locale = 'pt-BR' } = {}) {
    this.locales.set(id, locale);
    const member = { user: { id, username, discriminator: '0', global_name: username, avatar: null, bot }, roles: roles.map((role) => role.id), joined_at: new Date(Date.now() - hours * 3_600_000).toISOString(), deaf: false, mute: false, flags: 0, nick: null };
    this.members.set(id, member); return member;
  }

  async listen() {
    this.http = createServer((request, response) => {
      const parts = []; request.on('data', (part) => parts.push(part)).on('end', () => {
        const raw = Buffer.concat(parts), form = /boundary=(.+)$/.exec(request.headers['content-type'] ?? ''); let body = null;
        if (form) { const text = raw.toString('utf8'); body = JSON.parse(/name="payload_json"\r\n\r\n([\s\S]*?)\r\n--/.exec(text)[1]); body.raw = text; }
        else if (raw.length) body = JSON.parse(raw);
        const path = decodeURIComponent(request.url.split('?')[0].replace(/^\/api\/v\d+/, '')), found = { method: request.method, path, body, query: new URLSearchParams(request.url.split('?')[1]) };
        this.requests.push(found);
        const answer = this.refuse?.(found) ?? this.answer(found);
        const send = () => response.writeHead(answer.status ?? (answer.body === undefined ? 204 : 200), answer.body === undefined ? {} : { 'content-type': 'application/json' }).end(answer.body === undefined ? undefined : JSON.stringify(answer.body));
        // hold: Discord makes the bot wait.
        if (answer.hold) setTimeout(send, answer.hold); else send();
      });
    });
    await new Promise((done) => this.http.listen(0, '127.0.0.1', done));
    this.port = this.http.address().port; this.ws = new WebSocketServer({ server: this.http });
    this.ws.on('connection', (socket) => {
      this.socket = socket; socket.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 45_000 } }));
      socket.on('message', (data) => {
        const { op } = JSON.parse(data);
        if (op === 1) socket.send(JSON.stringify({ op: 11 }));
        if (op === 8) this.dispatch('GUILD_MEMBERS_CHUNK', { guild_id: this.guildId, members: [...this.members.values()], chunk_index: 0, chunk_count: 1, nonce: JSON.parse(data).d.nonce });
        if (op !== 2) return;
        if (this.noIntents) return socket.close(4014);
        this.dispatch('READY', { v: 10, user: this.members.get(this.botId).user, guilds: this.outside ? [] : [{ id: this.guildId, unavailable: true }], session_id: 's', resume_gateway_url: `ws://127.0.0.1:${this.port}`, application: { id: this.botId, flags: 0 } });
        if (!this.outside) this.join();
      });
    });
  }
  /** The bot is in the server. */
  join() {
    this.dispatch('GUILD_CREATE', { id: this.guildId, name: 'UNMAPPED', owner_id: this.ownerId, roles: Object.values(this.roles), channels: Object.values(this.channels), threads: [], members: [...this.members.values()], member_count: this.members.size, emojis: [], stickers: [], features: [], voice_states: [], presences: [], stage_instances: [], guild_scheduled_events: [], soundboard_sounds: [], premium_tier: 0, system_channel_flags: 0, preferred_locale: 'pt-BR', joined_at: new Date().toISOString() });
  }
  get options() { return { rest: { api: `http://127.0.0.1:${this.port}/api`, retries: 0 } }; }
  async close() { for (const socket of this.ws.clients) socket.terminate(); this.ws.close(); this.http.closeAllConnections(); await new Promise((done) => this.http.close(done)); }

  dispatch(t, d) { this.socket.send(JSON.stringify({ op: 0, s: ++this.sequence, t, d })); }

  answer({ method, path, body, query }) {
    if (path.startsWith('/arquivos/')) return { body: 'dados' };
    if (path === '/gateway/bot') return { body: { url: `ws://127.0.0.1:${this.port}`, shards: 1, session_start_limit: { total: 1000, remaining: 1000, reset_after: 0, max_concurrency: 1 } } };
    if (path === '/users/@me/channels') return { body: { id: newId(), type: 1, recipients: [this.members.get(body.recipient_id)?.user ?? { id: body.recipient_id, username: 'x', discriminator: '0' }] } };
    let match;
    if ((match = /^\/channels\/(\d+)\/messages(?:\/(\d+))?$/.exec(path))) {
      const list = this.messages.get(match[1]) ?? [];
      if (method === 'POST') { const made = this.message(match[1], this.botId, body.content, body); return { body: made }; }
      if (method === 'PATCH') return { body: { ...this.message(match[1], this.botId, body.content, body), id: match[2] } };
      if (method === 'GET' && match[2]) { const one = list.find((entry) => entry.id === match[2]); return one ? { body: one } : { status: 404, body: { code: 10008, message: 'Unknown Message' } }; }
      if (method === 'GET') { const before = query.get('before'); return { body: [...list].reverse().filter((entry) => !before || BigInt(entry.id) < BigInt(before)).slice(0, Number(query.get('limit') ?? 50)) }; }
    }
    if (path === `/guilds/${this.guildId}/channels` && method === 'POST') { const made = { id: newId(), guild_id: this.guildId, position: 0, permission_overwrites: [], ...body }; if (this.strict) this.channels[made.name] = made; this.dispatch('CHANNEL_CREATE', made); return { body: made }; }
    if (this.strict && path === `/guilds/${this.guildId}/roles` && method === 'POST') {
      if (BigInt(body.permissions ?? 0) & ~this.base(this.members.get(this.botId))) return FORBIDDEN;
      const made = { id: newId(), position: 1, managed: false, mentionable: false, flags: 0, color: 0, colors: { primary_color: 0 }, hoist: false, ...body }; this.roles[made.name] = made; this.dispatch('GUILD_ROLE_CREATE', { guild_id: this.guildId, role: made }); return { body: made };
    }
    if (this.strict && (match = /^\/channels\/(\d+)\/permissions\/(\d+)$/.exec(path)) && method === 'PUT') return this.overwrite(match[1], (list) => [...list.filter((entry) => entry.id !== match[2]), { allow: '0', deny: '0', ...body, id: match[2] }]) ?? {};
    if (this.strict && (match = /^\/channels\/(\d+)$/.exec(path)) && method === 'PATCH' && body.permission_overwrites) return this.overwrite(match[1], () => body.permission_overwrites) ?? { body: this.channelOf(match[1]) };
    if (this.strict && (match = /^\/channels\/(\d+)$/.exec(path)) && method === 'PATCH' && body.name && this.channelOf(match[1])) {
      const channel = this.channelOf(match[1]), needed = P.ViewChannel | P.ManageChannels | (channel.type === 2 ? P.Connect : 0n); if ((this.may(this.members.get(this.botId), channel) & needed) !== needed) return FORBIDDEN;
      channel.name = body.name; this.dispatch('CHANNEL_UPDATE', channel); return { body: channel };
    }
    if ((match = /^\/channels\/(\d+)$/.exec(path)) && method === 'PATCH') return { body: { ...this.threads?.get(match[1]), ...body, id: match[1] } };
    if ((match = /^\/channels\/(\d+)$/.exec(path)) && method === 'DELETE') return { body: { id: match[1], type: 0, guild_id: this.guildId, name: 'x' } };
    if ((match = /^\/guilds\/\d+\/members\/(\d+)$/.exec(path)) && method !== 'DELETE') { const id = match[1] === '@me' ? this.botId : match[1], member = this.members.get(id); return member ? { body: { ...member, ...body } } : { status: 404, body: { code: 10007, message: 'Unknown Member' } }; }
    if (this.strict && (match = /^\/guilds\/\d+\/members\/(\d+)\/roles\/(\d+)$/.exec(path)) && this.members.has(match[1])) {
      const member = this.members.get(match[1]); member.roles = [...member.roles.filter((id) => id !== match[2]), ...(method === 'PUT' ? [match[2]] : [])]; this.dispatch('GUILD_MEMBER_UPDATE', { ...member, guild_id: this.guildId }); return {};
    }
    if (this.strict && path === `/guilds/${this.guildId}/channels` && method === 'PATCH') { for (const { id, position } of body) this.channelOf(id).position = position; return {}; }
    if (path.endsWith('/commands') && method === 'PUT') return { body: body.map((command) => ({ ...command, id: newId(), application_id: this.botId, version: newId(), guild_id: this.guildId })) };
    if (path.startsWith('/webhooks/')) return { body: this.message(this.channels.general.id, this.botId, body?.content ?? '', body ?? {}, false) };
    if (path.includes('/bans/') && method === 'GET') return { status: 404, body: { code: 10026, message: 'Unknown Ban' } };
    return {};
  }

  channelOf(id) { return Object.values(this.channels).find((channel) => channel.id === id); }
  base(member) {
    if (member.user.id === this.ownerId) return EVERYTHING;
    const all = Object.values(this.roles).filter((role) => role.id === this.guildId || member.roles.includes(role.id)).reduce((sum, role) => sum | BigInt(role.permissions), 0n);
    return all & P.Administrator ? EVERYTHING : all;
  }
  /** What somebody may do in a channel, by the rules that Discord publishes. */
  may(member, channel) {
    let all = this.base(member); if (all === EVERYTHING) return all;
    const list = channel.permission_overwrites, put = (entries) => { const sum = (key) => entries.reduce((bitsOf, entry) => bitsOf | BigInt(entry[key]), 0n); all = (all & ~sum('deny')) | sum('allow'); };
    put(list.filter((entry) => entry.id === this.guildId)); put(list.filter((entry) => entry.id !== this.guildId && member.roles.includes(entry.id))); put(list.filter((entry) => entry.id === member.user.id));
    return all & P.ViewChannel ? all : 0n;
  }
  /** Changes the permissions of a channel, refusing what Discord refuses to a bot. The channels in step with their category follow it. */
  overwrite(id, change) {
    const channel = this.channelOf(id), bot = this.members.get(this.botId), before = channel.permission_overwrites, after = change(before), needed = P.ViewChannel | P.ManageRoles | (channel.type === 2 ? P.Connect : 0n);
    if ((this.may(bot, channel) & needed) !== needed) return FORBIDDEN;
    const own = this.base(bot), bitsIn = (entry) => BigInt(entry.allow) | BigInt(entry.deny), old = new Map(before.map((entry) => [entry.id, bitsIn(entry)]));
    if (after.some((entry) => bitsIn(entry) & ~(old.get(entry.id) ?? 0n) & ~own)) return FORBIDDEN;
    const same = JSON.stringify(before), followers = channel.type === 4 ? Object.values(this.channels).filter((entry) => entry.parent_id === id && JSON.stringify(entry.permission_overwrites) === same) : [];
    for (const one of [channel, ...followers]) { one.permission_overwrites = structuredClone(after); this.dispatch('CHANNEL_UPDATE', one); }
    return null;
  }

  message(channelId, authorId, content = '', more = {}, keep = true) {
    const made = { id: newId(), channel_id: channelId, author: this.members.get(authorId).user, content: content ?? '', timestamp: new Date().toISOString(), edited_timestamp: null, tts: false, mention_everyone: false, mentions: [], mention_roles: [], attachments: [], embeds: more.embeds ?? [], pinned: false, type: 0, components: more.components ?? [] };
    if (keep) this.messages.set(channelId, [...(this.messages.get(channelId) ?? []), made]);
    return made;
  }
  /** A file that somebody sent, served from here. */
  file(filename, content_type, size = 5) { return { id: newId(), filename, content_type, size, url: `http://127.0.0.1:${this.port}/arquivos/${filename}`, proxy_url: '' }; }
  /** Somebody writes. */
  write(member, content, { channel = this.channels.general, ...more } = {}) {
    const made = { ...this.message(channel.id, member.user.id, content), ...more }, { user, ...rest } = member;
    this.dispatch('MESSAGE_CREATE', { ...made, guild_id: this.guildId, member: rest }); return made;
  }

  permissionsOf(member) { return member.user.id === this.ownerId ? bits(P.Administrator) : String([this.roles.everyone, ...Object.values(this.roles).filter((role) => member.roles.includes(role.id))].reduce((all, role) => all | BigInt(role.permissions), 0n)); }
  /** Somebody uses a command, a button or a form. The answer of the bot is what the promise gives. */
  async interact(member, type, data, { channel = this.channels.general, message } = {}) {
    const id = newId(), first = this.requests.length;
    this.dispatch('INTERACTION_CREATE', { id, application_id: this.botId, type, data, guild_id: this.guildId, guild: { id: this.guildId, locale: 'pt-BR', features: [] }, channel_id: channel.id, channel, member: { ...member, permissions: this.permissionsOf(member) }, token: `t${id}`, version: 1, message, app_permissions: '0', locale: this.locales.get(member.user.id), entitlements: [], authorizing_integration_owners: {}, attachment_size_limit: 10_000_000 });
    await this.quiet();
    const mine = this.requests.slice(first).filter((request) => request.path.includes(`t${id}`));
    return { said: mine.map((request) => request.body?.data?.content ?? request.body?.content ?? '').filter(Boolean).join('\n'), answers: mine, requests: this.requests.slice(first) };
  }
  command(member, name, options = [], where) {
    const users = {}, members = {}, roles = {}, channels = {}, attachments = {}, kinds = { attachment: 11, user: 6, channel: 7, role: 8, string: 3, integer: 4, boolean: 5 };
    const convert = ([key, kind, value]) => {
      if (kind === 'sub') return { name: key, type: 1, options: value.map(convert) };
      if (kind === 'user') { users[value.user.id] = value.user; if (this.members.has(value.user.id)) { const { user, ...rest } = value; members[value.user.id] = { ...rest, permissions: this.permissionsOf(value) }; } }
      if (kind === 'attachment') attachments[value.id] = value;
      if (kind === 'role') roles[value.id] = value;
      if (kind === 'channel') channels[value.id] = { ...value, permissions: '0' };
      return { name: key, type: kinds[kind], value: value.user?.id ?? value.id ?? value };
    };
    return this.interact(member, 2, { id: newId(), name, type: 1, options: options.map(convert), resolved: { users, members, roles, channels, attachments } }, where);
  }
  click(member, customId, where = {}) { const channel = where.channel ?? this.channels.general; return this.interact(member, 3, { custom_id: customId, component_type: 2 }, { message: this.message(channel.id, this.botId, '', {}, false), ...where }); }
  submit(member, customId, fields, where) { return this.interact(member, 5, { custom_id: customId, components: Object.entries(fields).map(([key, value], index) => ({ type: 18, id: index * 2 + 1, component: { id: index * 2 + 2, custom_id: key, ...(Array.isArray(value) ? { type: 3, values: value } : value?.url ? { type: 19, values: [value.id] } : value === null ? { type: 19, values: [] } : { type: 4, value }) } })), resolved: { attachments: Object.fromEntries(Object.values(fields).filter((value) => value?.url).map((value) => [value.id, value])) } }, where); }

  /** Waits until the bot asks for nothing more. */
  async quiet(silence = 60) {
    for (let count = -1; count !== this.requests.length;) { count = this.requests.length; await new Promise((done) => setTimeout(done, silence)); }
  }
  sent(channel) { return this.requests.filter((request) => request.method === 'POST' && request.path === `/channels/${channel.id}/messages`).map((request) => request.body); }
  did(method, pattern) { return this.requests.filter((request) => request.method === method && pattern.test(request.path)); }
}

/** The official server as it was on 30/12/2026: the channels with a padlock are closed to everybody, the bot included. */
export function official() {
  const world = new FakeDiscord(); world.strict = true;
  const { everyone, bot } = world.roles;
  everyone.permissions = bits(P.ViewChannel, P.SendMessages, P.SendMessagesInThreads, P.ReadMessageHistory, P.CreatePublicThreads, P.CreatePrivateThreads, P.Connect, P.Speak, P.AddReactions, P.AttachFiles, P.EmbedLinks);
  world.roles = { everyone, bot: { ...bot, position: 3 } };
  const lock = () => [{ id: world.guildId, type: 0, allow: '0', deny: bits(P.ViewChannel) }];
  const channel = (name, type, parent, closed) => ({ id: newId(), guild_id: world.guildId, name, type, position: 0, parent_id: parent?.id ?? null, permission_overwrites: closed ? lock() : [], ...(type === 15 ? { available_tags: [] } : {}) });
  const start = channel('📌 INÍCIO', 4), work = channel('Desenvolvimento', 4), people = channel('Comunidade', 4, null, true), tests = channel('Testes', 4, null, true);
  const list = [start, work, people, tests, channel('boas-vindas', 0, start), channel('regras', 0, start), channel('novidades', 0, start), channel('sugestões', 15, work), channel('bugs', 15, work), channel('bastidores', 0, work),
    channel('chat', 0, people, true), channel('prints-clips', 0, people, true), channel('sala geral', 2, people, true), channel('feedback', 15, tests, true), channel('avisos-de-teste', 0, tests, true), channel('sala-de-teste', 2, tests, true)];
  world.channels = Object.fromEntries(list.map((entry) => [entry.name, entry])); world.channels.general = world.channels.bastidores;
  return world;
}
