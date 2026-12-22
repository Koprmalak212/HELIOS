import { api } from '../api.js';
import { h } from '../dom.js';
import { toast } from '../ui.js';
import { tr } from '../../../shared/i18n.js';

// Notifications on this device, in Settings: see src/server/push.js. Each browser turns them on for itself, and the
// browser asks for permission only when somebody clicks "Turn on".

const bytesOf = (key) => Uint8Array.from(atob(key.replaceAll('-', '+').replaceAll('_', '/')), (char) => char.charCodeAt(0));

/** Whether a subscription was made with the key of this HELIOS. One made with another cannot be used. */
function hasKey(subscription, key) {
  const had = subscription.options?.applicationServerKey;
  if (!had) return false;
  const [one, other] = [new Uint8Array(had), bytesOf(key)];
  return one.length === other.length && one.every((byte, i) => byte === other[i]);
}

/** Why this browser cannot show them here, or null. */
function whyNot() {
  if (!window.isSecureContext) return tr`Notifications need HELIOS on an https:// address. This one starts with http://, so the browser does not allow them here.`;
  if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) return null;
  const isApple = /iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  return isApple
    ? tr`On an iPhone or iPad, add HELIOS to your Home Screen first: Share, then Add to Home Screen. Open it from there, and turn them on here.`
    : tr`This browser cannot show notifications from websites.`;
}

/** The service worker of HELIOS, or null when there is none: while developing, or when it could not start. */
const workerOf = () => Promise.race([navigator.serviceWorker.ready, new Promise((done) => { setTimeout(() => done(null), 3000); })]);

export function notificationsCard() {
  const heading = h('h2', { id: 'notifications-title', tabindex: -1 }, tr`Notifications`);
  const card = h('section', { class: 'card', 'aria-labelledby': 'notifications-title' }, heading);
  const say = (...parts) => card.replaceChildren(heading, ...parts);
  const about = () => h('p', {}, tr`A notification on this device when somebody mentions you or answers your comment, also when HELIOS is closed. Each browser has its own: turn them on in every one you use.`);
  const privacy = () => h('p', { class: 'hint' }, tr`The push service of your browser, from Google, Mozilla, Apple or Microsoft, only passes on that there is something new. What it is comes from HELIOS itself.`);

  const button = (label, work, kind = 'button') => {
    const one = h('button', { type: 'button', class: kind, onclick: async () => {
      one.disabled = true;
      try {
        await work();
      } catch (error) {
        toast(error.status ? error.message : tr`The browser could not do that: ${error.message}`);
      } finally {
        one.disabled = false;
      }
    } }, label);
    return one;
  };

  async function state() {
    const reason = whyNot();
    if (reason) return { reason };
    const registration = await workerOf();
    if (!registration) return { reason: tr`HELIOS is not ready for this in this browser yet. Reload the page and look again.` };
    const [{ key, endpoints }, subscription] = await Promise.all([api.get('/push'), registration.pushManager.getSubscription()]);
    const isOn = Notification.permission === 'granted' && !!subscription && hasKey(subscription, key)
      && endpoints.includes(new URL(subscription.endpoint).href);
    return { registration, key, subscription, isOn };
  }

  async function load() {
    try {
      draw(await state());
    } catch (error) {
      say(about(), h('p', { class: 'hint' }, error.message));
    }
  }
  const reload = () => load().then(() => heading.focus());

  async function turnOn({ registration, key, subscription: had }) {
    if (await Notification.requestPermission() !== 'granted') return reload();
    let subscription = had && hasKey(had, key) ? had : null;
    if (had && !subscription) await had.unsubscribe();
    subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytesOf(key) });
    await api.post('/push', { endpoint: subscription.endpoint });
    toast(tr`Notifications are on in this browser.`);
    return reload();
  }

  async function turnOff({ subscription }) {
    await subscription?.unsubscribe().catch(() => {});
    await api.del('/push');
    toast(tr`Notifications are off in this browser.`);
    return reload();
  }

  function draw(now) {
    if (now.reason) return say(about(), h('p', { class: 'hint' }, now.reason));
    if (Notification.permission === 'denied') {
      return say(about(), h('p', { class: 'hint' }, tr`They are blocked for HELIOS in this browser. To allow them, open the site settings with the icon to the left of the address, set Notifications to Allow, and reload this page.`));
    }
    if (!now.isOn) return say(about(), privacy(), h('div', { class: 'form-actions' }, button(tr`Turn on`, () => turnOn(now))));
    return say(
      h('p', {}, tr`On in this browser. A mention or an answer to your comment shows as a notification, also when HELIOS is closed.`),
      privacy(),
      h('div', { class: 'form-actions' },
        button(tr`Send a test`, async () => {
          await api.post('/push/test');
          toast(tr`Sent. The notification comes in a moment.`);
        }),
        button(tr`Turn off`, () => turnOff(now), 'button text')));
  }

  load();
  return card;
}
