import { quiet, Refusal } from './common.js';
import * as build from './features/build.js';
import * as language from './features/language.js';
import * as moderation from './features/moderation.js';
import * as roles from './features/roles.js';
import * as names from './features/names.js';
import * as say from './features/say.js';
import * as setup from './features/setup.js';
import * as suggestions from './features/suggestions.js';
import * as testers from './features/testers.js';
import * as tickets from './features/tickets.js';
import * as translation from './features/translation.js';
import { langHere, say as sayIn } from './languages.js';

export const commands = [...build.commands, ...names.commands, ...setup.commands, ...say.commands, ...moderation.commands, ...suggestions.commands];
const byName = new Map(commands.map((command) => [command.data.name, command]));
const buttons = { ...build.buttons, ...language.buttons, ...names.buttons, ...roles.buttons, ...testers.buttons, ...tickets.buttons, ...translation.buttons };
const modals = { ...say.modals, ...testers.modals, ...tickets.modals };

/** "area:action:argument" -> what to do and with what. */
function route(table, customId) {
  const [area, action, argument] = customId.split(':');
  return [table[`${area}:${action}`], argument];
}

async function handle(app, interaction) {
  if (interaction.isAutocomplete()) return byName.get(interaction.commandName)?.autocomplete?.(app, interaction);
  if (interaction.isChatInputCommand()) return byName.get(interaction.commandName)?.run(app, interaction);
  const table = interaction.isButton() ? buttons : interaction.isModalSubmit() ? modals : {};
  const [run, argument] = interaction.customId ? route(table, interaction.customId) : [];
  return run?.(app, interaction, argument);
}

/** Everything somebody asks of the bot comes through here, and always gets an answer. */
export async function onInteraction(app, interaction) {
  if (interaction.guildId !== app.guild.id) return;
  try {
    await handle(app, interaction);
  } catch (error) {
    if (interaction.isAutocomplete()) return;
    const known = error instanceof Refusal;
    if (!known) console.error(`Erro em ${interaction.commandName ?? interaction.customId}:`, error);
    const text = known ? error.message : sayIn(langHere(app, interaction), error.code === 50013 || error.code === 50001 ? 'erroPermissao' : 'erroGeral');
    await (interaction.deferred || interaction.replied ? interaction.followUp(quiet(text)) : interaction.reply(quiet(text))).catch(() => {});
  }
}
