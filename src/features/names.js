import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType as T, PermissionFlagsBits as P, SlashCommandBuilder } from 'discord.js';
import { card, plural, record, Refusal } from '../common.js';
import { texts } from '../settings.js';
import { alone, onlyAdmin, plain } from './build.js';

/** Discord takes two changes of name per channel every 10 minutes. After this long the answer goes out, and the change waits its turn. */
export const timing = { patience: 15_000 };
const names = (list) => new Map(list.map((name) => [plain(name), name]));
const CATEGORIES = names(texts.nomes.categorias), CHANNELS = names(texts.nomes.canais);

/** As the list of channels shows them: each category followed by its own, voice last. */
function inOrder(guild) {
  const key = (channel) => { const top = channel.type === T.GuildCategory ? channel : channel.parent; return [top?.rawPosition ?? -1, BigInt(top?.id ?? 0), channel === top ? 0 : 1, channel.isVoiceBased() ? 1 : 0, channel.rawPosition, BigInt(channel.id)]; };
  const compare = (a, b) => { const index = a.findIndex((value, at) => value !== b[at]); return index < 0 ? 0 : a[index] < b[index] ? -1 : 1; };
  return [...guild.channels.cache.filter((channel) => !channel.isThread()).values()].map((channel) => [key(channel), channel]).sort(([a], [b]) => compare(a, b)).map(([, channel]) => channel);
}

/** What changes, what the bot cannot reach and what is not on the list. Changes nothing. */
function look(app) {
  const found = { changes: [], lines: [], closed: [], unknown: [], ready: 0 }, tickets = app.store.get('ticket_category');
  for (const channel of inOrder(app.guild)) {
    const category = channel.type === T.GuildCategory, name = (category ? CATEGORIES : CHANNELS).get(plain(channel.name));
    if (!name) { if (!tickets || channel.parentId !== tickets) found.unknown.push(channel); } else if (channel.name === name) { found.ready++; if (category) found.lines.push(`\n**${name}** (já está)`); }
    else if (!channel.manageable) found.closed.push(channel);
    else { found.changes.push({ channel, name }); found.lines.push(category ? `\n**${channel.name}** → **${name}**` : `${channel.name} → ${name}`); }
  }
  return found;
}

function describe({ changes, lines: shown, closed, unknown, ready }) {
  const lines = changes.length ? [...shown] : [];
  if (!changes.length) lines.push(ready ? 'Os nomes já estão com emoji. Não há nada para mudar.' : 'Não achei nenhum canal da lista.');
  if (closed.length) lines.push('', `⚠️ Não tenho acesso a: ${closed.map((channel) => channel.name).join(', ')}. Use \`/montar\` antes, ou dê ao meu cargo acesso a eles.`);
  if (unknown.length) lines.push('', `Fora da lista, ficam como estão: ${unknown.map((channel) => channel.name).join(', ')}.`);
  if (changes.length) lines.push('', 'Só os nomes mudam. `/emojis acao:Desfazer` traz os de antes de volta.');
  return lines.join('\n').trim().slice(0, 4000);
}

const backup = (app) => JSON.parse(app.store.get('names_before') ?? '{}');

/** Changes all the names at the same time: each channel has its own limit. */
async function rename(list) {
  const failed = [], late = [];
  await Promise.all(list.map(async ({ channel, name }) => {
    const old = channel.name; let timer;
    const work = channel.setName(name, 'Comando /emojis').then(() => null, (error) => { console.error(`/emojis, ${old}:`, error.message); return failed; });
    const place = await Promise.race([work, new Promise((done) => { timer = setTimeout(done, timing.patience, late); })]);
    clearTimeout(timer); place?.push(old);
  }));
  return { failed, note: `${late.length ? `\n⏳ O Discord só aceita 2 trocas de nome por canal a cada 10 minutos. Vão mudar sozinhos daqui a pouco: ${late.join(', ')}.` : ''}${failed.length ? `\n⚠️ O Discord não me deixou mudar: ${failed.join(', ')}.` : ''}` };
}

async function apply(app, interaction) {
  onlyAdmin(interaction);
  await alone(async () => {
    const { changes } = look(app);
    if (!changes.length) return interaction.update({ embeds: [card('Emojis nos canais', describe(look(app)))], components: [] });
    await interaction.update({ embeds: [card('Mudando os nomes...', 'Leva alguns segundos.')], components: [] });
    // The first name of each channel is the one that counts: using the command twice does not lose it.
    const state = backup(app);
    for (const { channel, name } of changes) state[channel.id] = { old: state[channel.id]?.old ?? channel.name, new: name };
    app.store.set('names_before', JSON.stringify(state));
    const { failed, note } = await rename(changes), done = changes.length - failed.length;
    await interaction.editReply({ embeds: [card(note ? 'Quase pronto' : 'Nomes prontos', `${plural(done, 'nome com emoji', 'nomes com emoji')}.${note}\n\nPara voltar atrás: \`/emojis acao:Desfazer\`.`)] });
    await record(app, card('Emojis nos canais', `Por ${interaction.user}, com \`/emojis\`.`));
  });
}

async function undo(app, interaction) {
  const state = backup(app);
  if (!Object.keys(state).length) throw new Refusal('Não há nada para desfazer.');
  await interaction.deferReply({ flags: 64 });
  await alone(async () => {
    // A name that somebody changed by hand afterwards stays.
    const list = Object.entries(state).map(([id, entry]) => ({ channel: app.guild.channels.cache.get(id), ...entry })).filter((entry) => entry.channel?.name === entry.new).map(({ channel, old }) => ({ channel, name: old }));
    const { failed, note } = await rename(list);
    app.store.set('names_before', JSON.stringify(failed.length ? state : {}));
    await interaction.editReply(`${plural(list.length - failed.length, 'nome voltou', 'nomes voltaram')} a ser como antes.${note}`);
  });
}

export const commands = [{
  data: new SlashCommandBuilder().setName('emojis').setDescription('Põe emojis nos nomes dos canais e das categorias. Mostra tudo antes de mudar').setDefaultMemberPermissions(P.Administrator)
    .addStringOption((option) => option.setName('acao').setDescription('Vazio: pôr os emojis').addChoices({ name: 'Desfazer', value: 'desfazer' })),
  async run(app, interaction) {
    onlyAdmin(interaction);
    if (interaction.options.getString('acao')) return undo(app, interaction);
    const found = look(app), buttons = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('names:apply').setLabel('Mudar os nomes').setStyle(ButtonStyle.Success), new ButtonBuilder().setCustomId('names:cancel').setLabel('Cancelar').setStyle(ButtonStyle.Secondary));
    await interaction.reply({ embeds: [card('Emojis nos canais', describe(found))], components: found.changes.length ? [buttons] : [], flags: 64 });
  },
}];

export const buttons = {
  'names:apply': apply,
  'names:cancel': (app, interaction) => interaction.update({ content: 'Cancelado. Nada mudou.', embeds: [], components: [] }),
};
