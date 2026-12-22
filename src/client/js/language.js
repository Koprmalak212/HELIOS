import { languageFrom, LANGUAGES } from '../../shared/i18n.js';

// The language of the interface: the one chosen in Settings, which this device remembers so that the page can start
// in it before it knows who is signed in, or else the one of the browser.

const KEY = 'helios-language';

export function chosenLanguage() {
  const kept = localStorage.getItem(KEY);
  return kept in LANGUAGES ? kept : languageFrom(navigator.languages?.join(',') || navigator.language);
}

/** What the account chose: a language, or null for that of the browser. True when the page has to start again for it. */
export function keepLanguage(choice, now) {
  if (choice in LANGUAGES) localStorage.setItem(KEY, choice);
  else localStorage.removeItem(KEY);
  return chosenLanguage() !== now;
}
