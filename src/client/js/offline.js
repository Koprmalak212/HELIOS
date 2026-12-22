import { h } from './dom.js';
import { tr } from '../../shared/i18n.js';

/** Signing out: this browser shows no notifications any more, so that whoever signs in next does not get them. */
export const forgetPush = () => Promise.resolve(navigator.serviceWorker?.getRegistration())
  .then((registration) => registration?.pushManager?.getSubscription())
  .then((subscription) => subscription?.unsubscribe())
  .catch(() => {});

/** With a galaxy on this device, the parts that only some notes need have to be here too: equations, graphs and charts. */
export const keepExtras = () => navigator.serviceWorker?.ready.then(({ active }) => active.postMessage({ type: 'keep-extras' })).catch(() => {});

/**
 * Lets the browser keep the page shell, so HELIOS opens without a connection and can be installed. A new version
 * waits until it is asked for: a note at the bottom offers to reload, because a reload is never done for you.
 */
export function keepShell() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  let isReloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (isReloading) location.reload();
  });
  const offer = (worker) => {
    if (document.querySelector('.update-note')) return;
    const note = h('div', { class: 'update-note', role: 'status' },
      h('span', {}, tr`A new version of HELIOS is ready.`),
      h('button', {
        type: 'button',
        class: 'button',
        onclick: () => {
          isReloading = true;
          worker.postMessage({ type: 'skip-waiting' });
        },
      }, tr`Reload`),
      h('button', { type: 'button', class: 'button text', onclick: () => note.remove() }, tr`Later`));
    document.body.append(note);
  };
  navigator.serviceWorker.register('/sw.js').then((registration) => {
    // Only an update gets the note. The first version simply starts working.
    if (registration.waiting && navigator.serviceWorker.controller) offer(registration.waiting);
    registration.addEventListener('updatefound', () => {
      const worker = registration.installing;
      worker?.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) offer(worker);
      });
    });
  }).catch(() => {
    // Without it HELIOS works as before, only not offline.
  });
}
