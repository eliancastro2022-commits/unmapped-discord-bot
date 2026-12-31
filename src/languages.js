import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { config, fill, readTexts, texts } from './settings.js';

/** The languages in use, the one of the team first. Another one: its line in config.json and its textos.xx.json. */
export const LANGS = config.idiomas;
export const HOME = LANGS[0].codigo;
/** With one language there is nothing to choose: no flags, no roles, one chat. */
export const MANY = LANGS.length > 1;
const all = new Map(LANGS.map(({ codigo }, index) => [codigo, index === 0 ? texts : readTexts(codigo)]));

export const textsOf = (lang) => all.get(lang) ?? texts;
export const isLang = (lang) => all.has(lang);
const infoOf = (lang) => LANGS.find(({ codigo }) => codigo === lang) ?? LANGS[0];
export const flagOf = (lang) => infoOf(lang).bandeira;
/** "🇺🇸 English" */
export const labelOf = (lang) => `${infoOf(lang).bandeira} ${infoOf(lang).nome}`;
/** One of the short answers, in a language. */
export const say = (lang, key, values = {}) => fill(textsOf(lang).respostas[key], values);
/** What the person and the team read at the same time: small, in the language of the team, below. */
export const sayBoth = (lang, key, values) => lang === HOME ? say(lang, key, values) : `${say(lang, key, values)}\n-# ${say(HOME, key, values)}`;

/** "pt-BR" -> "pt". A language that is not in use reads in English. Null: Discord did not say. */
export function langOfClient(locale) {
  if (!locale) return null;
  const code = locale.slice(0, 2);
  return isLang(code) ? code : isLang('en') ? 'en' : HOME;
}

export const roleKey = (lang) => `lang_role_${lang}`;
export const chatKey = (lang) => `lang_chat_${lang}`;
export const languageRole = (app, lang) => app.guild.roles.cache.get(app.store.get(roleKey(lang)));
/** The server already has the roles of the languages: from then on they are what opens each chat. */
export const ready = (app) => MANY && LANGS.some(({ codigo }) => languageRole(app, codigo));
/** What somebody chose, the latest first; for who chose nothing, the roles they have. */
export function chosen(app, member) {
  const kept = app.store.languages(member.id).filter(isLang);
  return kept.length ? kept : LANGS.map(({ codigo }) => codigo).filter((lang) => member.roles?.cache.has(app.store.get(roleKey(lang))));
}
/** Writes down a choice, and what the person already had, so that one does not hide the other. */
export function remember(app, member, lang) {
  for (const other of chosen(app, member).reverse()) app.store.addLanguage(member.id, other);
  if (lang) app.store.addLanguage(member.id, lang);
}
/** The language to use with somebody. locale: the one of their Discord, when they are clicking something now. */
export const langOf = (app, member, locale) => (member && chosen(app, member)[0]) ?? langOfClient(locale) ?? HOME;
/** The same for a click. asked: the language of the panel they are reading. */
export const langHere = (app, interaction, asked) => isLang(asked) ? asked : langOf(app, interaction.member, interaction.locale);

/** "2 horas", "2 hours". */
export function duration(minutes, lang = HOME) {
  const [count, unit] = minutes % 1440 === 0 ? [minutes / 1440, 'dia'] : minutes % 60 === 0 ? [minutes / 60, 'hora'] : [minutes, 'minuto'], [one, many] = textsOf(lang).tempo[unit];
  return `${count} ${count === 1 ? one : many}`;
}

/** Discord takes five buttons in each row. */
export function rows(buttons) {
  const all = [];
  for (let first = 0; first < buttons.length; first += 5) all.push(new ActionRowBuilder().addComponents(buttons.slice(first, first + 5)));
  return all;
}
/** The buttons under a public panel that open it in the other languages. */
export const readButtons = (panel) => LANGS.slice(1).map(({ codigo, bandeira }) => new ButtonBuilder().setCustomId(`lang:${panel}:${codigo}`).setLabel(textsOf(codigo).idioma.ler).setEmoji(bandeira).setStyle(ButtonStyle.Secondary));
/** One flag for each language. */
export const flagButtons = (action = 'lang:set') => MANY ? LANGS.map(({ codigo, nome, bandeira }) => new ButtonBuilder().setCustomId(`${action}:${codigo}`).setLabel(nome).setEmoji(bandeira).setStyle(ButtonStyle.Secondary)) : [];
/** "Click the flag", once in each language. */
export const flagCalls = (langs = LANGS) => langs.map(({ codigo }) => textsOf(codigo).idioma.chamada).join('\n');
