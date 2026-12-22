// HELIOS in more languages than English. The code is written in English, with each text in tr`...`, and that English is
// the key in the dictionary of another language (src/shared/words/nl.js): {0}, {1} stand for what is filled in, so a
// language can put them where its grammar wants. A text that has no translation stays English. test/words.test.js
// checks that every text has one.

/** The languages, each named in itself. */
export const LANGUAGES = { en: 'English', nl: 'Nederlands' };

let current = 'en';
let words = null;

/** The key of a template: its parts, with {0}, {1} where something is filled in. */
export const keyOf = (parts) => parts.reduce((key, part, i) => (i ? `${key}{${i - 1}}${part}` : part), '');

const fill = (text, values) => text.replace(/\{(\d+)\}/g, (all, n) => (n < values.length ? String(values[n]) : all));

/** A text in the language of the page: tr`Delete ${name}?`, or tr('Delete') for one that is not a template. */
export function tr(parts, ...values) {
  if (typeof parts === 'string') return words?.[parts] ?? parts;
  const said = words?.[keyOf(parts)];
  if (said === undefined) return parts.reduce((text, part, i) => (i ? text + String(values[i - 1]) + part : part), '');
  return fill(said, values);
}

/** Speaks this language from now on. Texts that were made before stay as they were, so it comes before the rest. */
export function speak(language, dictionary = null) {
  current = language in LANGUAGES ? language : 'en';
  words = current === 'en' ? null : dictionary;
}

/**
 * Does work in a language, and then speaks as before: for the server, which makes a page for each visitor in theirs.
 * The work must not wait for anything, so that nothing else is said in the meantime.
 */
export function speaking(language, dictionary, work) {
  const before = [current, words];
  speak(language, dictionary);
  try {
    const done = work();
    if (done instanceof Promise) throw new Error('speaking() does work that does not wait.');
    return done;
  } finally {
    [current, words] = before;
  }
}

export const language = () => current;
/** For dates and numbers. */
export const locale = () => (current === 'nl' ? 'nl-NL' : 'en-GB');

/** The first of the languages that an Accept-Language header (or navigator.languages, joined) asks for, or English. */
export function languageFrom(header) {
  const asked = String(header ?? '').split(',').map((part, i) => {
    const [tag, ...options] = part.trim().toLowerCase().split(';');
    const q = Number(options.find((option) => option.trim().startsWith('q='))?.trim().slice(2) ?? 1);
    return { language: tag.split('-')[0], q: Number.isFinite(q) ? q : 0, i };
  }).filter(({ language, q }) => language in LANGUAGES && q > 0);
  asked.sort((a, b) => b.q - a.q || a.i - b.i);
  return asked[0]?.language ?? 'en';
}

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * For the server, which speaks to each person in their own language: translates a whole English text, such as the
 * message of an error, also when something was filled in. A filled-in part that is a whole sentence of its own is
 * translated too; a single word is not, as it may be a name somebody chose.
 */
export function translator(dictionary) {
  const patterns = Object.keys(dictionary)
    .filter((key) => /\{\d+\}/.test(key) && key.replace(/\{\d+\}/g, '').replace(/[^\p{L}]/gu, '').length >= 4)
    .sort((a, b) => b.length - a.length)
    .map((key) => ({
      key,
      test: new RegExp(`^${key.split(/\{\d+\}/).map(escape).join('([\\s\\S]*?)')}$`),
      order: [...key.matchAll(/\{(\d+)\}/g)].map((found) => Number(found[1])),
    }));
  const translate = (text) => {
    if (typeof text !== 'string' || !text) return text;
    if (dictionary[text] !== undefined) return dictionary[text];
    for (const { key, test, order } of patterns) {
      const found = text.match(test);
      if (!found) continue;
      const values = [];
      order.forEach((n, i) => { values[n] = /\S\s+\S+\s+\S/.test(found[i + 1]) ? translate(found[i + 1]) : found[i + 1]; });
      return fill(dictionary[key], values);
    }
    return text;
  };
  return translate;
}
