import { MAX_NAME, nameKey, nameProblem } from '../../../shared/syntax.js';
import { api, ApiError } from '../api.js';
import { bookmarklet, clippedText, markdownOf, pageAddress, readClip, titleOf } from '../clip.js';
import { h } from '../dom.js';
import { todayIn } from '../format.js';
import { copy, emptyPage, field, form, toast } from '../ui.js';
import { tr } from '../../../shared/i18n.js';

const LAST = 'helios.clip-galaxy';
const HOME = tr`Clippings`; // the sector that clippings go to until you choose another
const MADE = 'new';
/** Above this a text does not fit in one request with the title. It goes after it, on its own. */
const IN_ONE = 60_000;

/** A title that can be the name of a star: without what would break a [[link]], and not longer than a title may be. */
function starTitle(title) {
  const cleaned = title.replace(/\s*[:|]\s+|\s+\|\s*/g, ' - ').replace(/[\\/:*?"<>|#^[\]]+/g, ' ').replace(/\s+/g, ' ').slice(0, MAX_NAME).replace(/^[\s.-]+|[\s.-]+$/g, '');
  return cleaned && !nameProblem(cleaned) ? cleaned : '';
}

/** Keeps a part of a web page as a star. Opened by the bookmark, by sharing to the installed app, or by hand. */
export async function clipView(app) {
  const clip = readClip(location);
  const { galaxies } = await api.get('/galaxies');
  const mine = galaxies.filter(({ role }) => role !== 'viewer');
  if (!mine.length) {
    return {
      title: tr`Clip a web page`,
      content: h('div', { class: 'narrow' }, emptyPage(tr`There is no galaxy to clip to`, tr`A clipping becomes a star in a galaxy where you can write. Make one first, and use the bookmark again.`, h('a', { class: 'button primary', href: '/' }, tr`Go to your galaxies`))),
    };
  }
  let body = clip.text;
  // Read by the browser as a page that is never shown: nothing in it runs or loads.
  let { title } = clip;
  if (clip.html) {
    const page = new DOMParser().parseFromString(clip.html, 'text/html').body;
    body = markdownOf(page, clip.url ?? undefined, title);
    title = titleOf(title, page.querySelector('h1')?.textContent);
  }
  const isFilled = Boolean(clip.url || clip.title || body);

  const last = Number(localStorage.getItem(LAST));
  const galaxy = h('select', { name: 'galaxy', value: String(mine.find(({ id }) => id === last)?.id ?? mine[0].id), onchange: () => loadSectors() },
    mine.map((one) => h('option', { value: one.id }, one.name)));
  const sector = h('select', { name: 'sector' });
  let tree = null;
  async function loadSectors() {
    const id = Number(galaxy.value);
    sector.disabled = true;
    try {
      const found = await api.get(`/galaxies/${id}`);
      if (id !== Number(galaxy.value)) return;
      tree = found;
      const byId = new Map(found.sectors.map((one) => [one.id, one]));
      const pathOf = (one) => (one ? [...pathOf(byId.get(one.parentId)), one.name] : []);
      const home = found.sectors.find((one) => one.parentId === null && nameKey(one.name) === nameKey(HOME));
      sector.replaceChildren(...[
        !home && h('option', { value: MADE }, tr`${HOME} (a new sector)`),
        h('option', { value: '' }, tr`No sector`),
        ...found.sectors.map((one) => [one.id, pathOf(one).join(' / ')]).sort((a, b) => a[1].localeCompare(b[1])).map(([value, name]) => h('option', { value }, name)),
      ].filter(Boolean));
      sector.value = home ? String(home.id) : MADE;
      sector.disabled = false;
    } catch (error) {
      toast(error.message);
    }
  }
  const loading = loadSectors();

  /** The title, or "Title 2" when there is a star with it in that sector. */
  function freeTitle(title, sectorId) {
    const taken = new Set(tree.stars.filter((star) => star.sectorId === sectorId).map((star) => nameKey(star.title)));
    let free = title;
    for (let n = 2; taken.has(nameKey(free)); n += 1) free = `${title.slice(0, MAX_NAME - 5).trim()} ${n}`;
    return free;
  }

  async function save(values) {
    await loading;
    const path = `/galaxies/${galaxy.value}`;
    const title = values.title.trim().replace(/\s+/g, ' ');
    const wrong = !title ? { title: tr`Give the star a title.` } : nameProblem(title) ? { title: nameProblem(title) }
      : values.url.trim() && !pageAddress(values.url) ? { url: tr`Enter an address like https://example.com/page, or leave it empty.` } : null;
    if (wrong) throw new ApiError(400, tr`Please check the marked field.`, wrong);
    let sectorId = Number(sector.value) || null;
    if (sector.value === MADE) {
      sectorId = (await api.post(`${path}/sectors`, { name: HOME, parentId: null })).id;
      // When something goes wrong below, the sector is there on the next try.
      await loadSectors();
    }
    const text = clippedText({ url: pageAddress(values.url), text: values.text, date: todayIn(app.user.timezone) });
    const isShort = text.length <= IN_ONE;
    const { id } = await api.post(`${path}/stars`, { title: freeTitle(title, sectorId), sectorId, ...isShort && { text } });
    if (!isShort) await api.post(`${path}/stars/${id}/text`, text, 'text/plain');
    localStorage.setItem(LAST, galaxy.value);
    // What was clipped does not stay in the address, nor in the history of the browser.
    history.replaceState(null, '', '/clip');
    const name = mine.find((one) => String(one.id) === galaxy.value).name;
    const heading = h('h1', { tabindex: -1 }, tr`Clipped`);
    content.replaceChildren(
      h('div', { class: 'page-head' }, heading),
      h('p', {}, '“', title, tr`” is a star in `, name, sectorId ? tr`, in ${sector.selectedOptions[0].textContent}` : '', '.'),
      h('div', { class: 'form-actions' },
        h('a', { class: 'button primary', href: `/g/${galaxy.value}/star/${id}` }, tr`Open the star`),
        // Only a window that the bookmark opened can be closed from here.
        window.opener && h('button', { type: 'button', class: 'button text', onclick: () => window.close() }, tr`Close this window`)));
    heading.focus();
  }

  const content = h('div', { class: 'narrow clip-page' },
    h('div', { class: 'page-head' }, h('h1', {}, tr`Clip a web page`)),
    !isFilled && h('p', { class: 'page-intro' }, tr`Paste what you want to keep. With the bookmark from `, h('a', { href: '/settings#web-clipper' }, tr`Settings`), tr` this fills itself in.`),
    clip.isCut && h('p', { class: 'page-intro' }, tr`This page is very long, so only its first part came along. Select a part of it to clip just that.`),
    form({ action: tr`Clip`, busy: tr`Clipping…`, guard: true, submit: save },
      field(tr`Title`, h('input', { name: 'title', value: starTitle(title), maxlength: MAX_NAME, autocomplete: 'off', autofocus: !isFilled })),
      field(tr`Address`, h('input', { name: 'url', type: 'url', value: clip.url ?? '', autocomplete: 'off', placeholder: 'https://' })),
      h('div', { class: 'pair' }, field(tr`Galaxy`, galaxy), field(tr`Sector`, sector)),
      field(tr`Text`, h('textarea', { name: 'text', rows: 14 }, body), { hint: tr`In markdown. Change it before you clip, or later in the star.` })));
  return { title: tr`Clip a web page`, content };
}

/** Where you get the bookmark, on the Settings page. */
export function clipperCard() {
  const code = bookmarklet(location.origin);
  return h('section', { class: 'card', 'aria-labelledby': 'web-clipper' },
    h('h2', { id: 'web-clipper' }, tr`Web clipper`),
    h('p', {}, tr`Drag this button to your bookmarks bar. Click it there on any web page to keep the text you selected, or else the whole article, as a star.`),
    h('div', { class: 'form-actions' },
      h('a', { class: 'button clip-bookmark', href: code, onclick: (event) => { event.preventDefault(); toast(tr`Drag it to your bookmarks bar. It works from there.`); } }, tr`Clip to HELIOS`),
      h('button', { type: 'button', class: 'button text', onclick: () => copy(code, tr`Copied. Make a bookmark and paste this as its address.`) }, tr`Copy its code`)),
    h('p', { class: 'hint' }, tr`It works while you are signed in here, and keeps nothing before you press Clip. Without it, you can `, h('a', { href: '/clip' }, tr`clip a page by hand`), '.'));
}
