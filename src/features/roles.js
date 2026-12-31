import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { card, quiet, Refusal, roleProblem } from '../common.js';
import { texts } from '../settings.js';

/** Five rows of five: what fits in one message. */
export const MAX_ROLES = 25;

export function rolesPanel(store) {
  const roles = store.selfRoles();
  const rows = [];
  for (let first = 0; first < roles.length; first += 5) {
    rows.push(new ActionRowBuilder().addComponents(roles.slice(first, first + 5).map(({ roleId, label, emoji }) => {
      const button = new ButtonBuilder().setCustomId(`role:toggle:${roleId}`).setLabel(label).setStyle(ButtonStyle.Secondary);
      return emoji ? button.setEmoji(emoji) : button;
    })));
  }
  return { embeds: [card(texts.cargos.titulo, texts.cargos.texto)], components: rows };
}

export function rulesPanel() {
  const { titulo, itens, rodape, botao } = texts.regras;
  const list = itens.map((item, index) => `**${index + 1}.** ${item}`).join('\n\n');
  return {
    embeds: [card(titulo, list).setFooter({ text: rodape })],
    components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('role:rules').setLabel(botao).setStyle(ButtonStyle.Success))],
  };
}

/** Brings the panel already posted up to date. False: there is none. */
export async function refreshRolesPanel(app) {
  const [channelId, messageId] = (app.store.get('roles_panel') ?? '').split('/');
  if (!messageId) return false;
  try {
    const channel = await app.guild.channels.fetch(channelId);
    await channel.messages.edit(messageId, rolesPanel(app.store));
    return true;
  } catch { return false; }
}

export function usable(app, roleId) {
  const role = app.guild.roles.cache.get(roleId);
  if (!role) throw new Refusal('Esse cargo não existe mais. Avise a equipe.');
  // Checked at every click: the role may have gained powers since it was put on the panel.
  const problem = roleProblem(role, app.guild.members.me);
  if (problem) throw new Refusal(`Não posso entregar esse cargo: ${problem}.`);
  return role;
}

async function toggle(app, interaction, roleId) {
  if (!app.store.selfRoles().some((entry) => entry.roleId === roleId)) throw new Refusal('Esse cargo não está mais disponível.');
  const role = usable(app, roleId);
  const has = interaction.member.roles.cache.has(roleId);
  await (has ? interaction.member.roles.remove(role, 'Escolha no painel') : interaction.member.roles.add(role, 'Escolha no painel'));
  await interaction.reply(quiet(has ? `Tirei o cargo ${role}.` : `Pronto, você agora tem o cargo ${role}.`));
}

async function acceptRules(app, interaction) {
  const roleId = app.store.get('entry_role');
  if (!roleId) return interaction.reply(quiet('Obrigado! Bom jogo.'));
  if (interaction.member.roles.cache.has(roleId)) return interaction.reply(quiet('Você já aceitou as regras.'));
  await interaction.member.roles.add(usable(app, roleId), 'Aceitou as regras');
  return interaction.reply(quiet('Regras aceitas. O servidor está liberado para você.'));
}

export const buttons = { 'role:toggle': toggle, 'role:rules': acceptRules };
