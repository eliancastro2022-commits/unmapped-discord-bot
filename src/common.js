import { EmbedBuilder, MessageFlags, PermissionFlagsBits as P } from 'discord.js';
import { config } from './settings.js';

/** Something the person did that cannot be done: the message is shown to them as it is. */
export class Refusal extends Error {}

export const card = (title, text) => new EmbedBuilder().setColor(config.cor).setTitle(title).setDescription(text || null);
/** An answer that only the person sees. */
export const quiet = (content) => ({ content, flags: MessageFlags.Ephemeral });
export const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
export const minutesText = (minutes) => minutes % 1440 === 0 ? plural(minutes / 1440, 'dia', 'dias') : minutes % 60 === 0 ? plural(minutes / 60, 'hora', 'horas') : plural(minutes, 'minuto', 'minutos');

/** Everything the bot asks for when it is invited. Not Administrator: what it cannot do, nobody can do through it. */
export const NEEDED = {
  ViewChannel: 'Ver canais', SendMessages: 'Enviar mensagens', SendMessagesInThreads: 'Enviar mensagens em tópicos', EmbedLinks: 'Inserir links', AttachFiles: 'Anexar arquivos',
  ReadMessageHistory: 'Ver histórico de mensagens', AddReactions: 'Adicionar reações', ManageMessages: 'Gerenciar mensagens', ManageThreads: 'Gerenciar tópicos',
  ManageChannels: 'Gerenciar canais', ManageRoles: 'Gerenciar cargos', KickMembers: 'Expulsar membros', BanMembers: 'Banir membros', ModerateMembers: 'Colocar membros de castigo', MentionEveryone: 'Mencionar @everyone, @here e todos os cargos',
};

const POWER = [P.Administrator, P.ManageGuild, P.ManageRoles, P.ManageChannels, P.ManageWebhooks, P.ManageMessages, P.ManageThreads, P.KickMembers, P.BanMembers, P.ModerateMembers, P.MentionEveryone, P.ManageNicknames, P.ManageEvents, P.ManageGuildExpressions, P.ViewAuditLog];

/** Why the bot must not hand out a role to anybody who clicks. Null: it may. */
export function roleProblem(role, me) {
  if (role.id === role.guild.id) return 'não dá para usar o @everyone';
  if (role.managed) return 'esse cargo é controlado por uma integração';
  if (POWER.some((permission) => role.permissions.has(permission))) return 'esse cargo tem poderes de equipe, e qualquer pessoa poderia pegá-lo';
  if (role.position >= me.roles.highest.position) return 'esse cargo está acima do cargo do bot; em Configurações do servidor > Cargos, arraste o do bot para cima dele';
  return null;
}

export function isStaff(member, store) {
  const staff = store.get('staff_role');
  return member.permissions.has(P.ManageMessages) || (staff !== null && member.roles.cache.has(staff));
}

/** Why somebody may not punish somebody else. Null: they may. */
export function targetProblem(actor, target) {
  const { guild } = target;
  if (target.id === actor.id) return 'Você não pode fazer isso com você mesmo.';
  if (target.id === guild.members.me.id) return 'Comigo não funciona.';
  if (target.id === guild.ownerId) return 'Essa pessoa é a dona do servidor.';
  if (actor.id !== guild.ownerId && target.roles.highest.position >= actor.roles.highest.position) return 'O cargo dessa pessoa é igual ou maior que o seu.';
  if (target.roles.highest.position >= guild.members.me.roles.highest.position) return 'O cargo dessa pessoa está acima do meu. Arraste o cargo do bot para cima em Configurações do servidor > Cargos.';
  return null;
}

/** Writes in the channel of the staff, if one was chosen. Never stops what was being done. */
export async function record(app, embed, files = []) {
  const id = app.store.get('log_channel');
  if (!id) return false;
  try {
    const channel = await app.guild.channels.fetch(id);
    await channel.send({ embeds: [embed.setTimestamp()], files });
    return true;
  } catch (error) {
    console.error('Não consegui escrever no canal de registro:', error.message);
    return false;
  }
}

/** Tells somebody in private. False: they do not accept messages. */
export async function tell(user, content) {
  try { await user.send({ content }); return true; } catch { return false; }
}
