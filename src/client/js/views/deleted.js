import { api } from '../api.js';
import { h } from '../dom.js';
import { goneIn, plural, when } from '../format.js';
import { progressBar } from '../progress.js';
import { confirmButton, icon, toast } from '../ui.js';
import { locale, tr } from '../../../shared/i18n.js';

const MAX_FILE = 1024 ** 3;
const megabytes = (bytes) => (bytes / 1024 / 1024).toLocaleString(locale(), { maximumFractionDigits: bytes < 100 * 1024 * 1024 ? 1 : 0 });
const names = new Intl.ListFormat(locale());

/** The galaxies that were deleted and that this person owns, with the way back. Null when there are none. */
export function deletedCard(app, galaxies) {
  if (!galaxies.length) return null;
  const heading = h('h2', { id: 'deleted-title', tabindex: -1 }, tr`Deleted galaxies`);
  const card = h('section', { class: 'card deleted-card', 'aria-labelledby': 'deleted-title' });

  function row(galaxy) {
    const by = galaxy.deletedBy === app.user.displayName ? tr`you` : galaxy.deletedBy;
    const restore = h('button', { type: 'button', class: 'button', 'aria-label': tr`Restore “${galaxy.name}”`, onclick: async () => {
      restore.disabled = true;
      try {
        await api.post(`/galaxies/deleted/${galaxy.id}/restore`);
        app.go(`/g/${galaxy.id}`);
        toast(tr`“${galaxy.name}” is back, with its crew.`);
      } catch (error) {
        restore.disabled = false;
        toast(error.message);
      }
    } }, tr`Restore`);
    const node = h('li', {},
      icon('wreckage', 20),
      h('span', { class: 'wreck-text' },
        h('strong', {}, galaxy.name),
        h('span', { class: 'quiet' }, [plural(galaxy.stars, 'star', 'stars'), galaxy.cluster && tr`in ${galaxy.cluster.name}`].filter(Boolean).join(', ')),
        h('span', { class: 'quiet' }, tr`Deleted${by ? tr` by ${by},` : ''} ${when(galaxy.deletedAt)}. ${goneIn(galaxy.expiresAt)}`)),
      h('span', { class: 'wreck-actions' }, restore, confirmButton(tr`Delete forever`, tr`Delete “${galaxy.name}” and its backups forever?`, async () => {
        await api.del(`/galaxies/deleted/${galaxy.id}`);
        toast(tr`“${galaxy.name}” is gone for good.`);
        node.remove();
        if (card.querySelector('li')) heading.focus();
        else {
          card.remove();
          document.querySelector('.home-list .page-head .button')?.focus();
        }
      })));
    return node;
  }

  card.append(heading,
    h('p', {}, tr`For 30 days an owner can restore them. Invites, read-only links, tokens for scripts and webhooks do not come back.`),
    h('ul', { class: 'wrecks' }, galaxies.map(row)));
  return card;
}

/** In the form for a new galaxy: making one from the file of a backup. */
export function fromFile(app) {
  const status = h('p', { class: 'vault-status', id: 'from-file-step', role: 'status' });
  const progress = progressBar(status);
  const input = h('input', { type: 'file', hidden: true, accept: '.zip,application/zip', onchange: async () => {
    const [file] = input.files;
    input.value = '';
    if (!file) return;
    button.disabled = true;
    status.classList.remove('form-error');
    try {
      if (file.size > MAX_FILE) throw new Error(tr`A backup file can be at most 1,024 MB.`);
      progress.show(tr`Sending the file…`, 0, tr`0 of ${megabytes(file.size)} MB`);
      const { galaxy, leftOut, leftOutCount } = await api.upload('/galaxies/from-file', file, 'application/zip', (sent, total) => {
        if (sent < total) progress.show(tr`Sending the file…`, (sent / total) * 0.6, tr`${megabytes(sent)} of ${megabytes(total)} MB`);
        else progress.show(tr`Making the galaxy…`, 0.6, '', true);
      });
      progress.hide();
      if (!status.isConnected) return toast(tr`“${galaxy.name}” is under Your galaxies.`);
      if (!leftOutCount) {
        app.go(`/g/${galaxy.id}`);
        toast(tr`This is the new galaxy “${galaxy.name}”.`);
        return;
      }
      const others = leftOutCount - leftOut.length;
      status.replaceChildren(tr`The new galaxy is ready: `, h('a', { href: `/g/${galaxy.id}` }, galaxy.name),
        tr`. Left out, because it is damaged or not allowed here: ${names.format([...leftOut, ...others > 0 ? [tr`${others.toLocaleString(locale())} more`] : []])}.`);
    } catch (error) {
      progress.hide();
      status.classList.add('form-error');
      status.textContent = error.message;
    }
    button.disabled = false;
  } });
  const button = h('button', { type: 'button', class: 'button', onclick: () => input.click() }, tr`Open a backup file…`);
  return h('div', { class: 'from-file' },
    h('p', { class: 'quiet' }, tr`Or start from a backup that you downloaded, from this HELIOS or another one.`),
    button, input, progress.element);
}
