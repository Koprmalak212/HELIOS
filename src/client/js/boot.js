import { speak } from '../../shared/i18n.js';
import { chosenLanguage } from './language.js';

// The first thing that runs: the language comes before everything else, because parts of the page are made with their
// words as soon as their code is loaded.
const language = chosenLanguage();
if (language !== 'en') {
  try {
    speak(language, (await import('../../shared/words/nl.js')).NL);
  } catch {
    // Without the words, for instance offline before they were ever kept, the page is in English.
  }
}
document.documentElement.lang = language;
await import('./main.js');
