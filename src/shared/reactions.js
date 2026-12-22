import { tr } from './i18n.js';
// The reactions to a comment: a fixed few, so a reaction is quick to give and quick to read. The database keeps the key.

export const REACTIONS = [
  { key: 'thumbs-up', emoji: '👍', name: tr`Thumbs up` },
  { key: 'heart', emoji: '❤️', name: tr`Heart` },
  { key: 'party', emoji: '🎉', name: tr`Party` },
  { key: 'laugh', emoji: '😄', name: tr`Laugh` },
  { key: 'thinking', emoji: '🤔', name: tr`Thinking` },
  { key: 'eyes', emoji: '👀', name: tr`Looking` },
];

export const REACTION_KEYS = REACTIONS.map((reaction) => reaction.key);
export const REACTION = Object.fromEntries(REACTIONS.map((reaction) => [reaction.key, reaction]));
