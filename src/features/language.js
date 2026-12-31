import { ButtonBuilder, ButtonStyle } from 'discord.js';
import { quiet, Refusal, roleProblem } from '../common.js';
import { chatKey, chosen, flagButtons, HOME, isLang, LANGS, langHere, langOfClient, languageRole, MANY, ready, remember, rows, say, textsOf } from '../languages.js';
import { fill } from '../settings.js';
import { welcomePanel } from './build.js';
import { rolesPanel, rulesPanel, usable } from './roles.js';
import { ticketsPanel } from './tickets.js';
import { greet } from './welcome.js';

const chatOf = (app, lang) => { const channel = MANY && app.guild.channels.cache.get(app.store.get(chatKey(lang))); return channel ? `${channel}` : null; };

/** The roles of the languages somebody chose. They come with the rules accepted, because they are what opens each chat. */
async function giveLanguages(app, member) {
  for (const lang of chosen(app, member)) {
    const role = languageRole(app, lang);
    if (role && !member.roles.cache.has(role.id) && !roleProblem(role, app.guild.members.me)) await member.roles.add(role, 'Escolheu o idioma');
  }
}

/** Has nothing left to accept: there is no role for it, or they have it. */
const accepted = (app, member) => { const role = app.store.get('entry_role'); return !role || member.roles.cache.has(role); };

async function choose(app, interaction, lang) {
  if (!isLang(lang)) throw new Refusal(say(langHere(app, interaction), 'erroGeral'));
  const { member } = interaction, { idioma } = textsOf(lang), inside = accepted(app, member), already = member.roles.cache.has(languageRole(app, lang)?.id);
  remember(app, member, lang);
  await interaction.deferReply({ flags: 64 });
  if (inside) await giveLanguages(app, member);
  const chat = chatOf(app, lang), panel = welcomePanel(app, lang);
  const next = !inside ? [new ButtonBuilder().setCustomId(`lang:rules:${lang}`).setLabel(idioma.verRegras).setStyle(ButtonStyle.Success)]
    : already && chosen(app, member).length > 1 ? [new ButtonBuilder().setCustomId(`lang:leave:${lang}`).setLabel(idioma.sair).setStyle(ButtonStyle.Secondary)] : [];
  await interaction.editReply({ ...panel, content: !inside ? idioma.falta : chat ? fill(idioma.pronto, { chat }) : '', components: rows([...next, ...panel.components[0].components]) });
}

async function leave(app, interaction, lang) {
  const { member } = interaction, role = languageRole(app, lang);
  if (!chosen(app, member).some((entry) => entry !== lang)) throw new Refusal(textsOf(lang).idioma.unico);
  remember(app, member);
  app.store.removeLanguage(member.id, lang);
  await interaction.deferUpdate();
  if (role && member.roles.cache.has(role.id)) await member.roles.remove(role, 'Saiu do idioma');
  await interaction.editReply({ content: textsOf(lang).idioma.saiu, embeds: [], components: [] });
}

/** A public panel, for one person, in another language. */
const show = (panel) => (app, interaction, lang) => interaction.reply({ ...panel(app, isLang(lang) ? lang : HOME), flags: 64 });

async function acceptRules(app, interaction, asked) {
  const { member } = interaction, { store } = app, kept = chosen(app, member), roleId = store.get('entry_role');
  // Many people use Discord in English without speaking it: who reads the panel of the team's language and chose nothing is asked.
  if (roleId && ready(app) && !isLang(asked) && !kept.length && langOfClient(interaction.locale) !== HOME) {
    return interaction.reply({ ...quiet(LANGS.map(({ codigo }) => textsOf(codigo).idioma.pergunta).join('\n')), components: rows(flagButtons('role:rules')) });
  }
  const lang = langHere(app, interaction, asked);
  if (!roleId) return interaction.reply(quiet(say(lang, 'regrasObrigado')));
  const had = member.roles.cache.has(roleId), role = had ? null : usable(app, roleId, lang);
  if (isLang(asked) || (!kept.length && ready(app))) remember(app, member, lang);
  await interaction.deferReply({ flags: 64 });
  if (role) await member.roles.add(role, 'Aceitou as regras');
  await giveLanguages(app, member);
  const chat = chatOf(app, lang);
  await interaction.editReply(`${say(lang, had ? 'regrasJa' : 'regrasAceitas')}${chat ? ` ${say(lang, 'seuChat', { chat })}` : ''}`);
  if (!had) await greet(app, member, lang);
}

export const buttons = {
  'role:rules': acceptRules, 'lang:set': choose, 'lang:leave': leave,
  'lang:rules': show((app, lang) => rulesPanel(lang)), 'lang:roles': show((app, lang) => rolesPanel(app.store, lang)), 'lang:tickets': show((app, lang) => ticketsPanel(lang)),
};
