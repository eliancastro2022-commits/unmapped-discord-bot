import { readFileSync } from 'node:fs';

const read = (name) => JSON.parse(readFileSync(new URL(`../${name}`, import.meta.url), 'utf8'));

/** Limits and colours. */
export const config = read('config.json');
/** Everything the bot says on its panels. */
export const texts = read('textos.json');
/** The same in another language. */
export const readTexts = (lang) => read(`textos.${lang}.json`);

/** Replaces {name} by its value. A name without a value stays as it is, so that the mistake can be seen. */
export function fill(text, values) {
  return text.replace(/\{(\w+)\}/g, (whole, name) => values[name] ?? whole);
}
