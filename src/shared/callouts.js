// Callouts, "> [!note] Title", as Obsidian has them. The app and the read-only page draw them with the same marks.

const KINDS = {
  note: ['note', 'info', 'todo', 'abstract', 'summary', 'tldr', 'example'],
  tip: ['tip', 'hint', 'important', 'success', 'check', 'done'],
  warning: ['warning', 'caution', 'attention', 'question', 'help', 'faq'],
  danger: ['danger', 'error', 'bug', 'failure', 'fail', 'missing'],
  quote: ['quote', 'cite'],
};
const toneByKind = new Map(Object.entries(KINDS).flatMap(([tone, kinds]) => kinds.map((kind) => [kind, tone])));

/** What a callout looks like: one of five tones. A kind HELIOS does not know is a note. */
export const toneOf = (kind) => toneByKind.get(kind.toLowerCase()) ?? 'note';

/** The mark of each tone, as paths on a 24px grid. */
export const CALLOUT_ICONS = {
  note: ['M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17z', 'M12 11.2v5', 'M12 7.8h.01'],
  tip: ['M9.2 16.5a6 6 0 1 1 5.6 0v1.7H9.2z', 'M10 21h4'],
  warning: ['M12 4 21 19.5H3z', 'M12 10v4.2', 'M12 16.9h.01'],
  danger: ['M8.5 3.5h7l5 5v7l-5 5h-7l-5-5v-7z', 'M9.3 9.3l5.4 5.4', 'M14.7 9.3l-5.4 5.4'],
  quote: ['M5 17.5c2.6-.6 4-2.5 4-5.5V7H4.5v5H9', 'M14.5 17.5c2.6-.6 4-2.5 4-5.5V7H14v5h4.5'],
};

/** The first line of a callout: its kind, whether it folds, and where its title starts. Null for a plain quote. */
export function calloutHead(text) {
  const match = /^\[!([\p{L}\p{N}][\p{L}\p{N}_ -]{0,30})(?:\|[^\]\n]*)?\]([+-]?)(?:[ \t]+|$)/u.exec(text);
  return match && { kind: match[1].trim(), fold: { '+': 'open', '-': 'closed' }[match[2]] ?? null, length: match[0].length };
}

/** The title of a callout that has none: "warning" is Warning. */
export const calloutName = (kind) => kind.charAt(0).toUpperCase() + kind.slice(1).toLowerCase();
