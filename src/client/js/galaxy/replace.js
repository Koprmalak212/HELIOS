import { api } from '../api.js';
import { h } from '../dom.js';
import { plural } from '../format.js';
import { emptyPage, field, form, icon } from '../ui.js';
import { tr } from '../../../shared/i18n.js';

const times = (count) => plural(count, 'time', 'times');

/**
 * Find and replace in all stars of a galaxy, for editors and owners. First a list of where the text is, with a few lines
 * around each place, then the replacing in the stars that stay chosen. The server makes a backup of the galaxy first.
 */
export function replaceView(space, { query }) {
  if (!space.mayEdit) {
    return {
      title: tr`Find and replace`,
      content: h('div', { class: 'narrow' }, emptyPage(tr`Find and replace is for editors`,
        tr`Only editors and owners can change the text of the stars in this galaxy.`,
        h('a', { class: 'button', href: `${space.base}/search` }, tr`Search instead`))),
    };
  }
  const findInput = h('input', { name: 'find', value: query.get('q') ?? '', maxlength: 200, autocomplete: 'off', spellcheck: 'false', autofocus: true });
  const withInput = h('input', { name: 'with', maxlength: 200, autocomplete: 'off', spellcheck: 'false' });
  const option = (name, label) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name, value: '1' }), label);
  const results = h('div', { class: 'replace-results' });
  const status = h('div', { class: 'replace-done', role: 'status' });
  let asked = null; // what the list is for
  let isLeft = false;
  const inserts = []; // the new text in each place of the list

  const queryOf = (ask) => new URLSearchParams({ find: ask.find, ...(ask.matchCase && { matchCase: '1' }), ...(ask.wholeWord && { wholeWord: '1' }) });

  async function look(ask) {
    const found = await api.get(`${space.path}/replace?${queryOf(ask)}`);
    if (isLeft) return;
    asked = ask;
    draw(found);
  }

  function draw({ stars, times: total, starCount, inLinks, hasMore }) {
    inserts.length = 0;
    if (!stars.length) {
      results.replaceChildren(h('p', { class: 'replace-summary' }, inLinks
        ? tr`“${asked.find}” is only inside links or the names of pictures, which stay as they are. Renaming a star changes the links to it.`
        : tr`“${asked.find}” is in none of the stars of ${space.galaxy.name}.`));
      return;
    }
    const replaceButton = h('button', { type: 'button', class: 'button primary' });
    const actions = h('div', { class: 'form-actions' });
    const boxes = [];
    const chosen = () => stars.filter((_, i) => boxes[i].checked);
    function count() {
      const now = chosen();
      replaceButton.textContent = tr`Replace in ${plural(now.length, 'star', 'stars')}`;
      replaceButton.disabled = !now.length;
    }
    function ask() {
      const now = chosen();
      const yes = h('button', { type: 'button', class: 'button primary', onclick: () => replace(now, yes) }, tr`Replace`);
      const no = h('button', { type: 'button', class: 'button text', onclick: () => { actions.replaceChildren(replaceButton); replaceButton.focus(); } }, tr`Keep`);
      const sum = now.reduce((all, star) => all + star.times, 0);
      actions.replaceChildren(h('p', { class: 'replace-ask' },
        tr`Replace ${times(sum)} in ${plural(now.length, 'star', 'stars')}? HELIOS makes a backup of the galaxy first.`), yes, no);
      yes.focus();
    }
    replaceButton.onclick = ask;
    actions.append(replaceButton);

    const rows = stars.map((star, i) => {
      const box = h('input', { type: 'checkbox', checked: true, 'aria-label': tr`Replace in ${star.title}`, onchange: count });
      boxes.push(box);
      const place = space.star(star.id)?.path ?? [];
      return h('li', { class: 'replace-star' },
        box,
        h('div', { class: 'replace-text' },
          h('p', { class: 'replace-title' },
            h('a', { href: space.starPath(star.id) }, star.title),
            place.length > 0 && h('span', { class: 'quiet' }, place.join(' / ')),
            h('span', { class: 'quiet' }, times(star.times))),
          star.excerpts.map(({ before, found, after }) => {
            const insert = h('ins', {}, asked.with);
            inserts.push(insert);
            return h('p', { class: 'replace-line' }, before, h('del', {}, found), insert, after);
          }),
          star.times > star.excerpts.length && h('p', { class: 'quiet replace-more' }, tr`And ${times(star.times - star.excerpts.length)} more.`)));
    });
    const all = h('button', { type: 'button', class: 'button text', onclick: () => { boxes.forEach((box) => { box.checked = true; }); count(); } }, tr`Choose all`);
    const none = h('button', { type: 'button', class: 'button text', onclick: () => { boxes.forEach((box) => { box.checked = false; }); count(); } }, tr`Choose none`);
    results.replaceChildren(
      h('div', { class: 'replace-head' },
        h('p', { class: 'replace-summary' }, tr`“${asked.find}” is ${times(total)} in ${plural(starCount, 'star', 'stars')}`,
          inLinks ? tr`, and ${times(inLinks)} inside links or the names of pictures, which stay as they are. Renaming a star changes the links to it.` : '.',
          hasMore && tr` The first ${stars.length} are here: replace in these, then find again for the rest.`),
        h('div', { class: 'replace-choose' }, all, none)),
      h('ul', { class: 'replace-list' }, rows),
      actions);
    count();
  }

  async function replace(stars, button) {
    button.disabled = true;
    button.textContent = tr`Replacing…`;
    try {
      const done = await api.post(`${space.path}/replace`, { ...asked, stars: stars.map(({ id }) => id) });
      if (isLeft) return;
      status.replaceChildren(...[
        h('p', {}, done.changed.length
          ? tr`Replaced ${times(done.times)} in ${plural(done.changed.length, 'star', 'stars')}.`
          : tr`Nothing was replaced: the text is no longer in those stars.`),
        done.tooLong.length > 0 && h('p', {}, tr`Too long after replacing, so left as they were: ${done.tooLong.map(({ title }) => title).join(', ')}.`),
        done.backup && h('p', { class: 'quiet' }, tr`The galaxy as it was is in `, h('a', { href: `${space.base}/backups/${done.backup}` }, tr`Backups`), tr`, to put back one star or all of them.`),
      ].filter(Boolean));
      status.scrollIntoView({ block: 'nearest' });
      await look(asked);
    } catch (error) {
      button.disabled = false;
      button.textContent = tr`Replace`;
      results.querySelector('.replace-ask')?.after(h('p', { class: 'form-error' }, error.message));
    }
  }

  const stale = () => {
    if (!asked) return;
    asked = null;
    results.replaceChildren(h('p', { class: 'quiet' }, tr`Press Find to see where it is now.`));
  };
  const finder = form({
    class: 'replace-form',
    action: tr`Find`,
    busy: tr`Finding…`,
    primary: false,
    submit: async (values) => {
      status.replaceChildren();
      await look({ find: values.find ?? '', with: values.with ?? '', matchCase: Boolean(values.matchCase), wholeWord: Boolean(values.wholeWord) });
    },
  },
  h('div', { class: 'replace-fields' },
    field(tr`Find`, findInput),
    field(tr`Replace with`, withInput, { hint: tr`Leave it empty to remove the text.` })),
  h('div', { class: 'replace-options' }, option('matchCase', tr`Match case`), option('wholeWord', tr`Whole words only`)));
  // What replaces the text can change without finding again; anything else makes the list out of date.
  finder.addEventListener('input', (event) => {
    if (event.target !== withInput) return stale();
    if (!asked) return;
    asked = { ...asked, with: withInput.value };
    for (const insert of inserts) insert.textContent = withInput.value;
  });

  return {
    title: tr`Find and replace`,
    content: h('div', { class: 'page' },
      h('div', { class: 'page-head' }, h('h1', {}, tr`Find and replace`),
        h('a', { class: 'button text', href: `${space.base}/search` }, icon('search', 18), tr`Search`)),
      h('p', { class: 'page-intro' }, tr`In the text of every star of ${space.galaxy.name}, not in titles or links. You choose the stars before anything changes.`),
      finder, status, results),
    shown: () => { if (findInput.value) finder.requestSubmit(); },
    leave: () => { isLeft = true; },
  };
}
