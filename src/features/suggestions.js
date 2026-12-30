import { PermissionFlagsBits as P, SlashCommandBuilder } from 'discord.js';
import { setTimeout as wait } from 'node:timers/promises';
import { card, quiet, Refusal } from '../common.js';
import { config } from '../settings.js';

/** Discord's own limit. */
const MAX_TAGS = 5;

/** A new post in the forum of suggestions gets the two votes. */
export async function onThread(app, thread, isNew) {
  if (!isNew || thread.parentId !== app.store.get('suggestions_forum')) return;
  // The post may be announced before its first message exists.
  for (let attempt = 0; attempt < 4; attempt++) {
    const first = await thread.fetchStarterMessage().catch(() => null);
    if (first) {
      for (const vote of config.sugestoes.votos) await first.react(vote);
      return;
    }
    await wait(1000 * (attempt + 1));
  }
}

function postOf(app, interaction) {
  const { channel } = interaction;
  if (!channel?.isThread() || channel.parentId !== app.store.get('suggestions_forum')) throw new Refusal('Use este comando dentro de uma sugestão do fórum.');
  return channel;
}

export const commands = [{
  data: new SlashCommandBuilder().setName('sugestao').setDescription('Responde a uma sugestão do fórum em nome da equipe').setDefaultMemberPermissions(P.ManageMessages)
    .addStringOption((option) => option.setName('resposta').setDescription('O que a equipe decidiu').setMaxLength(1500).setRequired(true))
    .addStringOption((option) => option.setName('colocar_etiqueta').setDescription('Etiqueta do fórum a colocar').setAutocomplete(true))
    .addStringOption((option) => option.setName('tirar_etiqueta').setDescription('Etiqueta do fórum a tirar').setAutocomplete(true))
    .addBooleanOption((option) => option.setName('encerrar').setDescription('Tranca a sugestão depois da resposta')),

  async autocomplete(app, interaction) {
    const forum = app.guild.channels.cache.get(app.store.get('suggestions_forum'));
    const typed = interaction.options.getFocused().toLowerCase();
    await interaction.respond((forum?.availableTags ?? []).filter((tag) => tag.name.toLowerCase().includes(typed)).slice(0, 25).map((tag) => ({ name: tag.name, value: tag.id })));
  },

  async run(app, interaction) {
    const post = postOf(app, interaction);
    const add = interaction.options.getString('colocar_etiqueta'), remove = interaction.options.getString('tirar_etiqueta');
    const known = new Set(post.parent.availableTags.map((tag) => tag.id));
    if ([add, remove].some((tag) => tag && !known.has(tag))) throw new Refusal('Escolha a etiqueta na lista que aparece ao digitar.');
    const tags = [...new Set([...post.appliedTags.filter((tag) => tag !== remove), ...(add ? [add] : [])])];
    if (tags.length > MAX_TAGS) throw new Refusal(`Uma sugestão só pode ter ${MAX_TAGS} etiquetas. Tire uma antes.`);
    await interaction.deferReply({ flags: 64 });
    if (add || remove) await post.setAppliedTags(tags, `Resposta de ${interaction.user.username}`);
    await post.send({ embeds: [card('Resposta da equipe', interaction.options.getString('resposta')).setFooter({ text: interaction.member.displayName })] });
    if (interaction.options.getBoolean('encerrar')) {
      await post.setLocked(true, `Encerrada por ${interaction.user.username}`);
      // Last: writing in it would open it again.
      await interaction.editReply('Resposta publicada e sugestão encerrada.');
      await post.setArchived(true);
      return;
    }
    await interaction.editReply('Resposta publicada.');
  },
}];
