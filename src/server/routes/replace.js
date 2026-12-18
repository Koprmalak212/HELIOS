import { Router } from 'express';
import { needs } from '../access.js';
import { galaxyReplace, MAX_FIND, MAX_LISTED } from '../replace.js';
import { check, HttpError } from '../validate.js';

const CONTROL = /[\u0000-\u001f\u007f]/;

/** What is looked for, or what replaces it, exactly as typed: spaces count too. One line. */
const exact = ({ required }) => (value) => {
  if (value === undefined || value === null || value === '') {
    if (required) throw new HttpError(400, required, { find: required });
    return '';
  }
  if (typeof value !== 'string') throw new HttpError(400, 'This should be text.');
  if (CONTROL.test(value)) throw new HttpError(400, 'Find and replace work on one line at a time, without tabs.');
  if (value.length > MAX_FIND) throw new HttpError(400, `Keep this under ${MAX_FIND} characters.`);
  return value;
};
const flag = (value) => value === true || value === 'true' || value === '1';
const starIds = (value) => {
  if (!Array.isArray(value) || !value.length) throw new HttpError(400, 'Choose at least one star.');
  if (value.length > MAX_LISTED) throw new HttpError(400, `Replace in at most ${MAX_LISTED} stars at a time.`);
  if (!value.every((one) => Number.isSafeInteger(one) && one > 0)) throw new HttpError(400, 'That is not a list of stars.');
  return value;
};
const ASK = { find: exact({ required: 'Type what to look for.' }), matchCase: flag, wholeWord: flag };

/** Find and replace in all stars of a galaxy: see replace.js. */
export function replaceRoutes({ db, docs, backups }) {
  const router = Router({ mergeParams: true });
  const replacing = galaxyReplace({ db, docs, backups });

  router.get('/replace', needs('editor'), (req, res) => {
    res.json(replacing.find(req.galaxy.id, check(req.query, ASK)));
  });

  router.post('/replace', needs('editor'), async (req, res) => {
    const ask = check(req.body, { ...ASK, with: exact({}), stars: starIds });
    if (ask.with === ask.find) throw new HttpError(400, 'That is the same text.', { with: 'That is the same text.' });
    res.json(await replacing.replace(req.galaxy.id, req.user.id, ask, ask.stars));
  });

  return router;
}
