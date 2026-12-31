import { ButtonBuilder, ButtonStyle } from 'discord.js';
import { card, quiet, Refusal, roleProblem } from '../common.js';
import { HOME, langHere, readButtons, rows, say, textsOf } from '../languages.js';

/** Five rows of five: what fits in one message. */
export const MAX_ROLES = 25;

/** lang: for one person, in that language. Without it: the public panel, with the buttons that open it in the others. */
export function rolesPanel(store, lang) {
  const { titulo, texto, nomes } = textsOf(lang).cargos, roles = rows(store.selfRoles().map(({ roleId, label, emoji }) => {
    const button = new ButtonBuilder().setCustomId(`role:toggle:${roleId}${lang ? `-${lang}` : ''}`).setLabel(nomes[label] ?? label).setStyle(ButtonStyle.Secondary);
    return emoji ? button.setEmoji(emoji) : button;
  }));
  return { embeds: [card(titulo, texto)], components: lang || roles.length === 5 ? roles : [...roles, ...rows(readButtons('roles'))] };
}

/** The same two ways. */
export function rulesPanel(lang) {
  const { titulo, itens, rodape, botao } = textsOf(lang).regras;
  const list = itens.map((item, index) => `**${index + 1}.** ${item}`).join('\n\n');
  return {
    embeds: [card(titulo, list).setFooter({ text: rodape })],
    components: rows([new ButtonBuilder().setCustomId(lang ? `role:rules:${lang}` : 'role:rules').setLabel(botao).setStyle(ButtonStyle.Success), ...(lang ? [] : readButtons('rules'))]),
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

export function usable(app, roleId, lang = HOME) {
  const role = app.guild.roles.cache.get(roleId);
  if (!role) throw new Refusal(say(lang, 'cargoSumiu'));
  // Checked at every click: the role may have gained powers since it was put on the panel.
  const problem = roleProblem(role, app.guild.members.me);
  if (problem) throw new Refusal(lang === HOME ? `Não posso entregar esse cargo: ${problem}.` : say(lang, 'cargoNegado'));
  return role;
}

async function toggle(app, interaction, argument) {
  const [roleId, asked] = argument.split('-'), lang = langHere(app, interaction, asked);
  if (!app.store.selfRoles().some((entry) => entry.roleId === roleId)) throw new Refusal(say(lang, 'cargoFora'));
  const role = usable(app, roleId, lang);
  const has = interaction.member.roles.cache.has(roleId);
  await (has ? interaction.member.roles.remove(role, 'Escolha no painel') : interaction.member.roles.add(role, 'Escolha no painel'));
  await interaction.reply(quiet(say(lang, has ? 'cargoTirado' : 'cargoDado', { cargo: `${role}` })));
}

export const buttons = { 'role:toggle': toggle };
