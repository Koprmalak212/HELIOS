// The grammar of [[links]] and #tags. The server imports this file too, so what the
// page shows as a link is exactly what the server stored as one.

const TOKEN = /\[\[([^[\]\n]{1,120})\]\]|(?<![\p{L}\p{N}_/&#])#((?=[\p{N}_-]*\p{L})[\p{L}\p{N}\p{M}_-]{1,40})/gu;

/** 'See [[Garden]] #home' becomes text, link and tag parts, in order. */
export function parseNote(text) {
  const parts = [];
  let end = 0;
  for (const match of (text ?? '').matchAll(TOKEN)) {
    const [raw, link, tag] = match;
    if (link !== undefined && !link.trim()) continue;
    if (match.index > end) parts.push({ type: 'text', text: text.slice(end, match.index) });
    parts.push(link !== undefined
      ? { type: 'link', text: link.trim(), target: normalTarget(link) }
      : { type: 'tag', text: raw, name: normalTag(tag) });
    end = match.index + raw.length;
  }
  if (text && end < text.length) parts.push({ type: 'text', text: text.slice(end) });
  return parts;
}

export const normalTag = (name) => name.normalize('NFC').toLowerCase();

/** Titles match whatever their capitals and spacing. */
export const normalTarget = (target) => target.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

/** '2026-12-10' or '2026-12-10 morning', else null. */
export function dateTarget(target) {
  const match = /^(\d{4}-\d\d-\d\d)(?: (morning|evening))?$/.exec(normalTarget(target));
  return match && { date: match[1], kind: match[2] ?? null };
}
