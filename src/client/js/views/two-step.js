import { api } from '../api.js';
import { h, s } from '../dom.js';
import { copy, field, form, openDialog, toast } from '../ui.js';
import { tr } from '../../../shared/i18n.js';

// Two-step sign-in, in Settings: see src/server/two-step.js. The QR code is drawn here, never by another service, since
// it holds the secret.

const password = () => field(tr`Your password`, h('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true, autofocus: true }));

/** The QR code of the address an authenticator app reads, black on white with the margin scanners need. */
async function qrCode(address) {
  const { encode } = await import('uqr');
  const { data, size } = encode(address, { ecc: 'M', border: 0 });
  let path = '';
  data.forEach((row, y) => row.forEach((isDark, x) => { if (isDark) path += `M${x} ${y}h1v1h-1z`; }));
  return s('svg', { class: 'qr-code', viewBox: `-4 -4 ${size + 8} ${size + 8}`, role: 'img', 'aria-label': tr`QR code for your authenticator app`, 'shape-rendering': 'crispEdges' },
    s('rect', { x: -4, y: -4, width: size + 8, height: size + 8, fill: '#fff' }),
    s('path', { d: path, fill: '#000' }));
}

/** The recovery codes, once, with ways to keep them. */
function showCodes(dialog, codes, done) {
  const text = tr`HELIOS recovery codes for ${location.host}. Each works once, instead of the code from your app.\n\n${codes.join('\n')}\n`;
  const file = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  dialog.addEventListener('close', () => URL.revokeObjectURL(file), { once: true });
  dialog.replaceChildren(
    h('h2', { id: 'two-step-title', tabindex: -1 }, tr`Keep your recovery codes`),
    h('p', {}, tr`Each one lets you in once, instead of a code from your app: for when you lose your phone. They are shown only now. Keep them somewhere safe that is not your phone.`),
    h('ul', { class: 'recovery-codes' }, codes.map((code) => h('li', {}, code))),
    h('div', { class: 'form-actions' },
      h('button', { type: 'button', class: 'button', onclick: () => copy(codes.join('\n'), tr`The recovery codes are copied.`) }, tr`Copy`),
      h('a', { class: 'button', href: file, download: 'helios-recovery-codes.txt' }, tr`Save as a file`),
      h('button', { type: 'button', class: 'button primary', onclick: () => { dialog.close(); done(); } }, tr`Done`)));
  dialog.querySelector('h2').focus();
}

/** Turning it on: the password, then the QR code and a code from the app, then the recovery codes. */
function turnOn(done) {
  const { dialog } = openDialog({ class: 'ask two-step', 'aria-labelledby': 'two-step-title' },
    h('h2', { id: 'two-step-title' }, tr`Turn on two-step sign-in`),
    h('p', {}, tr`You need an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator, 1Password or Aegis.`),
    form({
      action: tr`Next`,
      busy: tr`Checking…`,
      extra: h('button', { type: 'button', class: 'button text', onclick: () => dialog.close() }, tr`Cancel`),
      submit: async (values) => {
        const { secret, address } = await api.post('/account/two-step/start', values);
        await scan(secret, address);
      },
    }, password()));

  async function scan(secret, address) {
    const key = secret.match(/.{1,4}/g).join(' ');
    dialog.replaceChildren(
      h('h2', { id: 'two-step-title', tabindex: -1 }, tr`Add HELIOS to your app`),
      h('p', {}, tr`Scan this with your authenticator app, then enter the six digits it shows.`),
      h('div', { class: 'qr-box' }, await qrCode(address)),
      h('p', { class: 'hint' }, tr`No camera? Add an account in the app by hand, with this key:`),
      h('div', { class: 'token-row' },
        h('input', { class: 'token-secret', readonly: true, value: key, 'aria-label': tr`Key for your authenticator app`, onfocus: (event) => event.target.select() }),
        h('button', { type: 'button', class: 'button', onclick: () => copy(secret, tr`The key is copied.`) }, tr`Copy`)),
      form({
        action: tr`Turn on`,
        busy: tr`Checking…`,
        extra: h('button', { type: 'button', class: 'button text', onclick: () => dialog.close() }, tr`Cancel`),
        submit: async ({ code }) => {
          const { recoveryCodes } = await api.post('/account/two-step', { code });
          showCodes(dialog, recoveryCodes, done);
          toast(tr`Two-step sign-in is on.`);
        },
      }, field(tr`Code from the app`, h('input', { name: 'code', autocomplete: 'one-time-code', inputmode: 'numeric', maxlength: 7, required: true }))));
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
      extra: h('button', { type: 'button', class: 'button text', onclick: () => dialog.close() }, tr`Cancel`),
      submit: (values) => doing(values, dialog),
    }, password()));
}

export function twoStepCard() {
  const heading = h('h2', { id: 'two-step-card-title', tabindex: -1 }, tr`Two-step sign-in`);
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
        h('p', {}, tr`Signing in then takes a code from an app on your phone as well as your password. Somebody who learns your password still cannot get in.`),
        h('div', { class: 'form-actions' }, h('button', { type: 'button', class: 'button', onclick: () => turnOn(reload) }, tr`Turn on…`)));
      return;
    }
    const newCodes = () => withPassword(tr`New recovery codes`, tr`Ten new codes replace the ones you have now, which stop working.`, tr`Make new codes`,
      async (values, dialog) => showCodes(dialog, (await api.post('/account/two-step/recovery', values)).recoveryCodes, reload));
    const off = () => withPassword(tr`Turn off two-step sign-in?`, tr`Signing in then takes only your password again. You can remove HELIOS from your authenticator app.`, tr`Turn off`,
      async (values, dialog) => {
        await api.post('/account/two-step/off', values);
        dialog.close();
        toast(tr`Two-step sign-in is off.`);
        reload();
      });
    card.replaceChildren(heading,
      h('p', {}, tr`On. Signing in takes your password and a code from your authenticator app. `,
        codesLeft ? tr`${codesLeft} of 10 recovery codes are left.` : tr`No recovery codes are left: make new ones.`),
      h('div', { class: 'form-actions' },
        h('button', { type: 'button', class: 'button', onclick: newCodes }, tr`New recovery codes…`),
        h('button', { type: 'button', class: 'button text danger', onclick: off }, tr`Turn off…`)));
  }
  load();
  return card;
}
