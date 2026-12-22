import { languageFrom, speaking, translator } from '../shared/i18n.js';
import { NL } from '../shared/words/nl.js';

// What the server says reaches people in their own language. The code writes it in English; on the way out it is
// translated as a whole, with what was filled in: see translator() in src/shared/i18n.js.

const DUTCH = translator(NL);
const english = (text) => text;

/** The language of whoever made this request: the one their account chose, or else the one their browser asks for. */
export const languageOf = (req) => req.user?.language ?? languageFrom(req.headers?.['accept-language']);

/** Says an English text in a language. */
export const sayIn = (language) => (language === 'nl' ? DUTCH : english);

/** Says an English text in the language of whoever made this request. */
export const sayTo = (req) => sayIn(languageOf(req));

/** Makes a page in the language of whoever asked for it: its texts are in tr`...`, and the work does not wait. */
export const pageIn = (req, work) => speaking(languageOf(req), NL, work);
