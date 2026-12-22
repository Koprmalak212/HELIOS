import { api, ApiError } from '../api.js';
import { h } from '../dom.js';
import { fileSize, moment, plural } from '../format.js';
import { progressBar } from '../progress.js';
import { ask, confirmButton, toast } from '../ui.js';
import { locale, tr } from '../../../shared/i18n.js';

/** Why a text could not be sent, after its title. */
const WHY = {
  gone: tr`The star was deleted`,
  role: 'You can only read the galaxy now',
  full: tr`The star is full`,
  galaxy: tr`The galaxy is closed to you`,
  other: tr`HELIOS did not take it`,
};

function download({ title, text }) {
  const address = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }));
  h('a', { href: address, download: `${title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Star'}.md` }).click();
  setTimeout(() => URL.revokeObjectURL(address), 60_000);
}

/**
 * Text that is nowhere but on this device, because HELIOS did not take it, and text that still has to be sent. Null
 * when there is none.
 */
export async function unsentCard(app) {
  const { waiting, stuck } = await app.device.unsent();
  if (!waiting.length && !stuck.length) return null;
  const heading = h('h2', { id: 'unsent-title', tabindex: -1 }, tr`Only on this device`);
  return h('section', { class: 'card device-card', 'aria-labelledby': 'unsent-title' },
    heading,
    waiting.length > 0 && h('p', {}, tr`${waiting.length === 1 ? tr`One star has` : tr`${waiting.length} stars have`} changes that were not sent yet. They go to HELIOS as soon as it can be reached.`),
    stuck.length > 0 && h('p', {}, stuck.length === 1 ? tr`HELIOS could not take this text. Download it if you want to keep it.` : tr`HELIOS could not take these texts. Download what you want to keep.`),
    stuck.length > 0 && h('ul', { class: 'sessions' }, stuck.map((star) => {
      const row = h('li', {},
        h('span', { class: 'session-text' },
          h('strong', {}, star.title),
          h('span', { class: 'quiet' }, `${WHY[star.stuck] ?? WHY.other}. ${[star.galaxyName, moment(star.at)].filter(Boolean).join(', ')}`)),
        h('button', { type: 'button', class: 'button', 'aria-label': tr`Download “${star.title}”`, onclick: () => download(star) }, tr`Download`),
        confirmButton(tr`Remove`, tr`Remove “${star.title}” for good?`, async () => {
          await app.device.discard(star);
          const card = row.closest('section');
          row.remove();
          if (card.querySelector('li') || waiting.length) heading.focus();
          else app.reload();
        }));
      return row;
    })));
}

const CANNOT = tr`This browser only allows that on an address that starts with https, or on the computer that HELIOS runs on.`;
const canKeep = () => window.isSecureContext && 'indexedDB' in window && 'locks' in navigator;

/** On the settings page of a galaxy: keeping it on this device. Off until somebody asks for it. */
export function deviceCard(space) {
  const { app } = space;
  const card = h('section', { class: 'card device-card', 'aria-labelledby': 'device-title' });
  const heading = h('h2', { id: 'device-title', tabindex: -1 }, tr`On this device`);
  const status = h('p', { class: 'vault-status', id: 'device-step', role: 'status' });
  const progress = progressBar(status);
  const onProgress = (done, total) => progress.show(tr`Getting the stars…`, done / total, tr`${done.toLocaleString(locale())} of ${plural(total, 'star', 'stars')}`);

  async function work(button, doing) {
    button.disabled = true;
    status.classList.remove('form-error');
    progress.show(tr`Getting the stars…`, 0, '', true);
    let problem = null;
    try {
      await doing();
    } catch (error) {
      if (error.status === undefined) console.error(error);
      problem = error instanceof ApiError ? error.message
        : error.name === 'QuotaExceededError' ? tr`There is not enough room on this device.` : tr`This device did not keep it. In a private window that is not possible.`;
    }
    progress.hide();
    button.disabled = false;
    return problem;
  }

  async function switchOn(button) {
    const problem = await work(button, async () => {
      const device = await app.openDevice();
      await device.switchOn(space.id, app.user, onProgress);
    });
    if (problem) {
      status.classList.add('form-error');
      status.textContent = problem;
      return;
    }
    toast(tr`${space.galaxy.name} is kept on this device.`);
    // The connection of this galaxy starts again, now with the copies.
    app.leaveGalaxy();
    app.reload();
  }

  async function switchOff() {
    await space.live.kept();
    await app.device.push(space.id).catch(() => {});
    const { waiting } = await app.device.unsent(space.id);
    if (waiting.length && !await ask(tr`Remove it and lose your changes?`, tr`${waiting.length === 1 ? tr`One star has` : tr`${waiting.length} stars have`} changes that HELIOS does not have yet, because it cannot be reached.`, tr`Remove and lose them`)) return draw();
    await app.device.letGo(space.id);
    toast(tr`${space.galaxy.name} is no longer on this device.`);
    app.leaveGalaxy();
    app.reload();
  }

  async function draw() {
    const isOn = app.device?.keeps(space.id);
    const about = isOn ? await app.device.about(space.id) : null;
    const facts = h('p', { class: 'quiet' });
    if (about) facts.textContent = `${plural(about.stars, 'star', 'stars')}, ${fileSize(about.bytes)}. ${about.syncedAt ? tr`Last updated ${moment(about.syncedAt)}.` : tr`Not complete yet. The rest comes as soon as HELIOS can be reached.`}`;
    else if (canKeep()) api.get(`${space.path}/copies/size`).then(({ stars, bytes }) => { facts.textContent = tr`${plural(stars, 'star', 'stars')}, about ${fileSize(bytes)}.`; }, () => {});
    const update = h('button', { type: 'button', class: 'button', onclick: async () => {
      const problem = await work(update, () => app.device.sync(space.id, onProgress));
      if (problem) toast(problem);
      await draw();
      heading.focus();
    } }, tr`Update now`);
    const keep = h('button', { type: 'button', class: 'button', onclick: () => switchOn(keep) }, tr`Keep it on this device`);
    card.replaceChildren(...[
      heading,
      h('p', {}, isOn
        ? tr`This galaxy opens without a connection, and you can go on writing in it. What you write is sent as soon as HELIOS can be reached. Pictures, diagrams, comments, and moving or deleting stars still need a connection.`
        : tr`HELIOS stores none of your notes on a device. Keep this galaxy here, and it opens without a connection and you can go on writing in it.`),
      h('p', {}, tr`Whoever can use this browser can read it, so choose this on a device of your own. Signing out removes it.`),
      canKeep() ? facts : h('p', { class: 'quiet' }, CANNOT),
      canKeep() && h('div', { class: 'form-actions' }, isOn ? [update, confirmButton(tr`Remove from this device`, tr`Remove it from this device? It stays in HELIOS.`, switchOff)] : keep),
      progress.element,
    ].filter(Boolean));
  }
  draw();
  return card;
}
