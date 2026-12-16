// Finds the blocks of a note that are drawn, and the lines they are on. The text goes through the same reader as the page,
// so the editor draws what the page shows.
import { render } from '../../../shared/markdown.js';

const DRAWN = new Set(['math', 'mermaid', 'graph', 'chart', 'query']);
/** The line that opens a block between ``` or $$, also in a quote or a list. */
export const OPENS = /^[\s>]*(?:(?:[-*+]|\d+[.)])\s+)*(`{3,}|~{3,}|\$\$)/;
const CLOSES = { '`': /`{3,}\s*$/, '~': /~{3,}\s*$/, $: /\$\$\s*$/ };

/**
 * What is drawn in a text: `blocks` as [{ kind, node, line, end, canHide }] and `answers` as [{ line, node }]. The lines
 * are counted from 0, and `canHide` says that the drawing can be there in place of its source.
 */
export function drawnIn(text) {
  const found = { blocks: [], answers: [] };
  if (!/[$=]|```|~~~/.test(text)) return found;
  const lines = text.split('\n');
  const look = (nodes) => {
    for (const node of nodes) {
      const { tag, attrs, children } = node;
      if (tag === 'answer') found.answers.push({ line: attrs.line, node });
      else if (DRAWN.has(tag) && attrs.line !== undefined) {
        const [, mark] = OPENS.exec(lines[attrs.line]) ?? [];
        const isClosed = mark && (attrs.end > attrs.line || mark === '$$') && CLOSES[mark[0]].test(lines[attrs.end]);
        found.blocks.push({ kind: tag, node, line: attrs.line, end: attrs.end, canHide: Boolean(isClosed) });
      } else if (children) look(children);
    }
  };
  look(render(text));
  return found;
}
