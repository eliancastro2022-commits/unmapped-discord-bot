import { LANGS } from './languages.js';

/** What is not text: code, links, mentions and emojis of the server. It goes and comes back as it is. */
const FIXED = /(```[\s\S]*?```|`[^`\n]+`|https?:\/\/[^\s<>]+|<a?:\w+:\d+>|<(?:@[!&]?|#)\d+>|<t:\d+(?::\w)?>|@everyone|@here)/;
const escape = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const NAMES = { lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", amp: '&' };
const same = (a, b) => a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase();

const hasWords = (text) => /\p{L}{2}/u.test(text.split(FIXED).filter((_, index) => index % 2 === 0).join(' '));
export const pack = (text) => text.split(FIXED).map((part, index) => index % 2 ? `<x>${escape(part)}</x>` : escape(part)).join('');
export const unpack = (text) => text.replace(/<\/?x>/g, '').replace(/&(lt|gt|quot|#39|apos|amp);/g, (_, name) => NAMES[name]);

/** DeepL. Whoever owns the bot creates the key; without it the bot does not translate. */
export class Translator {
  /** The keys of the free plan end in :fx and have an address of their own. */
  constructor({ key, url = key.endsWith(':fx') ? 'https://api-free.deepl.com' : 'https://api.deepl.com', pause = 1500 }) { this.key = key; this.url = url; this.pause = pause; }

  async ask(path, body) {
    const send = () => fetch(`${this.url}${path}`, { method: body ? 'POST' : 'GET', headers: { authorization: `DeepL-Auth-Key ${this.key}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(10_000) });
    let response = await send();
    if (response.status === 429 || response.status >= 500) { await new Promise((done) => setTimeout(done, this.pause)); response = await send(); }
    if (!response.ok) throw new Error(response.status === 456 ? 'acabaram as letras deste mês no DeepL' : response.status === 403 ? 'o DeepL não aceitou a DEEPL_KEY' : `o DeepL respondeu ${response.status}`);
    return response.json();
  }

  /** The text in another language, and the one it was in. Null: there is nothing to translate, or it is already in it. */
  async translate(text, lang) {
    if (!hasWords(text)) return null;
    const { deepl } = LANGS.find(({ codigo }) => codigo === lang);
    const { translations: [{ detected_source_language: found, text: raw }] } = await this.ask('/v2/translate', { text: [pack(text)], target_lang: deepl, tag_handling: 'xml', ignore_tags: ['x'] });
    const from = found.slice(0, 2).toLowerCase(), other = unpack(raw);
    return from === deepl.slice(0, 2).toLowerCase() || same(other, text) ? null : { text: other, from };
  }

  /** Letters used this month and the limit of the plan. */
  async usage() { const { character_count: used, character_limit: limit } = await this.ask('/v2/usage'); return { used, limit }; }
}
