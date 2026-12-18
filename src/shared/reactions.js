// The reactions to a comment: a fixed few, so a reaction is quick to give and quick to read. The database keeps the key.

export const REACTIONS = [
  { key: 'thumbs-up', emoji: '👍', name: 'Thumbs up' },
  { key: 'heart', emoji: '❤️', name: 'Heart' },
  { key: 'party', emoji: '🎉', name: 'Party' },
  { key: 'laugh', emoji: '😄', name: 'Laugh' },
  { key: 'thinking', emoji: '🤔', name: 'Thinking' },
  { key: 'eyes', emoji: '👀', name: 'Looking' },
];

export const REACTION_KEYS = REACTIONS.map((reaction) => reaction.key);
export const REACTION = Object.fromEntries(REACTIONS.map((reaction) => [reaction.key, reaction]));
