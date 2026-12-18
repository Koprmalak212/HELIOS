import { api } from '../api.js';
import { h, s } from '../dom.js';
import { copy, field, form, openDialog, toast } from '../ui.js';

// Two-step sign-in, in Settings: see src/server/two-step.js. The QR code is drawn here, never by another service, since
// it holds the secret.

const password = () => field('Your password', h('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true, autofocus: true }));

/** The QR code of the address an authenticator app reads, black on white with the margin scanners need. */
async function qrCode(address) {
  const { encode } = await import('uqr');
  const { data, size } = encode(address, { ecc: 'M', border: 0 });
  let path = '';
  data.forEach((row, y) => row.forEach((isDark, x) => { if (isDark) path += `M${x} ${y}h1v1h-1z`; }));
  return s('svg', { class: 'qr-code', viewBox: `-4 -4 ${size + 8} ${size + 8}`, role: 'img', 'aria-label': 'QR code for your authenticator app', 'shape-rendering': 'crispEdges' },
    s('rect', { x: -4, y: -4, width: size + 8, height: size + 8, fill: '#fff' }),
    s('path', { d: path, fill: '#000' }));
}

/** The recovery codes, once, with ways to keep them. */
function showCodes(dialog, codes, done) {
  const text = `HELIOS recovery codes for ${location.host}. Each works once, instead of the code from your app.\n\n${codes.join('\n')}\n`;
  const file = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  dialog.addEventListener('close', () => URL.revokeObjectURL(file), { once: true });
  dialog.replaceChildren(
    h('h2', { id: 'two-step-title', tabindex: -1 }, 'Keep your recovery codes'),
    h('p', {}, 'Each one lets you in once, instead of a code from your app: for when you lose your phone. They are shown only now. Keep them somewhere safe that is not your phone.'),
    h('ul', { class: 'recovery-codes' }, codes.map((code) => h('li', {}, code))),
    h('div', { class: 'form-actions' },
      h('button', { type: 'button', class: 'button', onclick: () => copy(codes.join('\n'), 'The recovery codes are copied.') }, 'Copy'),
      h('a', { class: 'button', href: file, download: 'helios-recovery-codes.txt' }, 'Save as a file'),
      h('button', { type: 'button', class: 'button primary', onclick: () => { dialog.close(); done(); } }, 'Done')));
  dialog.querySelector('h2').focus();
}

/** Turning it on: the password, then the QR code and a code from the app, then the recovery codes. */
function turnOn(done) {
  const { dialog } = openDialog({ class: 'ask two-step', 'aria-labelledby': 'two-step-title' },
    h('h2', { id: 'two-step-title' }, 'Turn on two-step sign-in'),
    h('p', {}, 'You need an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator, 1Password or Aegis.'),
    form({
      action: 'Next',
      busy: 'Checking…',
      extra: h('button', { type: 'button', class: 'button text', onclick: () => dialog.close() }, 'Cancel'),
      submit: async (values) => {
        const { secret, address } = await api.post('/account/two-step/start', values);
        await scan(secret, address);
      },
    }, password()));

  async function scan(secret, address) {
    const key = secret.match(/.{1,4}/g).join(' ');
    dialog.replaceChildren(
      h('h2', { id: 'two-step-title', tabindex: -1 }, 'Add HELIOS to your app'),
      h('p', {}, 'Scan this with your authenticator app, then enter the six digits it shows.'),
      h('div', { class: 'qr-box' }, await qrCode(address)),
      h('p', { class: 'hint' }, 'No camera? Add an account in the app by hand, with this key:'),
      h('div', { class: 'token-row' },
        h('input', { class: 'token-secret', readonly: true, value: key, 'aria-label': 'Key for your authenticator app', onfocus: (event) => event.target.select() }),
        h('button', { type: 'button', class: 'button', onclick: () => copy(secret, 'The key is copied.') }, 'Copy')),
      form({
        action: 'Turn on',
        busy: 'Checking…',
        extra: h('button', { type: 'button', class: 'button text', onclick: () => dialog.close() }, 'Cancel'),
        submit: async ({ code }) => {
          const { recoveryCodes } = await api.post('/account/two-step', { code });
          showCodes(dialog, recoveryCodes, done);
          toast('Two-step sign-in is on.');
        },
      }, field('Code from the app', h('input', { name: 'code', autocomplete: 'one-time-code', inputmode: 'numeric', maxlength: 7, required: true }))));
    dialog.querySelector('h2').focus();
  }
}

/** Asks for the password, then does something that needs it. */
function withPassword(title, about, action, doing) {
  const { dialog } = openDialog({ class: 'ask', 'aria-labelledby': 'two-step-title' },
    h('h2', { id: 'two-step-title' }, title),
    h('p', {}, about),
    form({
      action,
      extra: h('button', { type: 'button', class: 'button text', onclick: () => dialog.close() }, 'Cancel'),
      submit: (values) => doing(values, dialog),
    }, password()));
}

export function twoStepCard() {
  const heading = h('h2', { id: 'two-step-card-title', tabindex: -1 }, 'Two-step sign-in');
  const card = h('section', { class: 'card', 'aria-labelledby': 'two-step-card-title' }, heading);

  async function load() {
    try {
      draw(await api.get('/account/two-step'));
    } catch (error) {
      card.replaceChildren(heading, h('p', {}, error.message));
    }
  }
  const reload = () => load().then(() => heading.focus());

  function draw({ isOn, codesLeft }) {
    if (!isOn) {
      card.replaceChildren(heading,
        h('p', {}, 'Signing in then takes a code from an app on your phone as well as your password. Somebody who learns your password still cannot get in.'),
        h('div', { class: 'form-actions' }, h('button', { type: 'button', class: 'button', onclick: () => turnOn(reload) }, 'Turn on…')));
      return;
    }
    const newCodes = () => withPassword('New recovery codes', 'Ten new codes replace the ones you have now, which stop working.', 'Make new codes',
      async (values, dialog) => showCodes(dialog, (await api.post('/account/two-step/recovery', values)).recoveryCodes, reload));
    const off = () => withPassword('Turn off two-step sign-in?', 'Signing in then takes only your password again. You can remove HELIOS from your authenticator app.', 'Turn off',
      async (values, dialog) => {
        await api.post('/account/two-step/off', values);
        dialog.close();
        toast('Two-step sign-in is off.');
        reload();
      });
    card.replaceChildren(heading,
      h('p', {}, 'On. Signing in takes your password and a code from your authenticator app. ',
        codesLeft ? `${codesLeft} of 10 recovery codes are left.` : 'No recovery codes are left: make new ones.'),
      h('div', { class: 'form-actions' },
        h('button', { type: 'button', class: 'button', onclick: newCodes }, 'New recovery codes…'),
        h('button', { type: 'button', class: 'button text danger', onclick: off }, 'Turn off…')));
  }
  load();
  return card;
}
