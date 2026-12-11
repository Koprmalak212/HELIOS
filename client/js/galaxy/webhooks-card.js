import { api } from '../api.js';
import { h } from '../dom.js';
import { moment } from '../format.js';
import { confirmButton, copy, field, form, toast } from '../ui.js';

/** How a webhook is doing, in one line. */
function statusOf(hook) {
  const last = hook.lastAt
    ? (hook.lastError ? `last try ${moment(hook.lastAt)}: ${hook.lastError}` : `last delivery ${moment(hook.lastAt)}: it answered ${hook.lastStatus}`)
    : 'nothing sent yet';
  if (hook.isActive) return `On, ${last}`;
  return hook.failures ? `Off: it turned itself off after ${hook.failures} failed deliveries in a row. ${last[0].toUpperCase()}${last.slice(1)}.` : `Off, ${last}`;
}

/** The secret of a webhook, once, with how to check a signature. */
function secretBox(secret, url) {
  const box = h('input', { class: 'token-secret', readonly: true, value: secret, 'aria-label': `Secret of ${url}`, onfocus: (event) => event.target.select() });
  return h('div', { class: 'webhook-secret', role: 'status' },
    h('p', {}, h('strong', {}, 'Copy the secret now. '), 'HELIOS shows it only this once.'),
    h('div', { class: 'token-row' }, box, h('button', { type: 'button', class: 'button', onclick: () => copy(secret, 'The secret is copied.') }, 'Copy')),
    h('p', { class: 'hint' }, 'Each delivery has X-Helios-Timestamp and X-Helios-Signature: "sha256=" and the HMAC-SHA256 of the timestamp, a dot and the body, with this secret.'));
}

/** Where news of the galaxy goes. For owners. */
export function webhooksCard(space) {
  const heading = h('h2', { id: 'webhooks-title', tabindex: -1 }, 'Webhooks');
  const list = h('ul', { class: 'sessions' });
  const shown = h('div', {});

  async function load() {
    try {
      const { webhooks } = await api.get(`${space.path}/webhooks`);
      list.replaceChildren(...(webhooks.length ? webhooks.map((hook) => h('li', {},
        h('span', { class: 'session-text' }, h('strong', { class: 'webhook-url' }, hook.url), h('span', { class: 'quiet' }, statusOf(hook))),
        h('span', { class: 'webhook-actions' },
          h('button', { type: 'button', class: 'button text', 'aria-label': `Send a test to ${hook.url}`, onclick: async (event) => {
            const button = event.currentTarget;
            button.disabled = true;
            try {
              const result = await api.post(`${space.path}/webhooks/${hook.id}/test`);
              toast(result.ok ? `The test arrived: it answered ${result.status}.` : `The test did not arrive. ${result.error}`);
              await load();
            } catch (error) {
              toast(error.message);
            } finally {
              button.disabled = false;
            }
          } }, 'Send a test'),
          h('button', { type: 'button', class: 'button text', 'aria-label': `${hook.isActive ? 'Turn off' : 'Turn on'} ${hook.url}`, onclick: async () => {
            try {
              await api.put(`${space.path}/webhooks/${hook.id}`, { isActive: !hook.isActive });
              toast(hook.isActive ? 'The webhook is off. Nothing is sent to it.' : 'The webhook is on again.');
              await load();
              heading.focus();
            } catch (error) {
              toast(error.message);
            }
          } }, hook.isActive ? 'Turn off' : 'Turn on'),
          h('button', { type: 'button', class: 'button text', 'aria-label': `New secret for ${hook.url}`, onclick: async () => {
            try {
              const { secret } = await api.post(`${space.path}/webhooks/${hook.id}/secret`);
              shown.replaceChildren(secretBox(secret, hook.url));
              shown.querySelector('input').focus();
              toast('Deliveries are signed with the new secret from now on.');
            } catch (error) {
              toast(error.message);
            }
          } }, 'New secret'),
          confirmButton('Delete', 'Delete this webhook?', async () => {
            await api.del(`${space.path}/webhooks/${hook.id}`);
            toast('The webhook is deleted.');
            shown.replaceChildren();
            await load();
            heading.focus();
          }))))
        : [h('li', { class: 'quiet' }, 'No webhooks yet.')]));
    } catch (error) {
      list.replaceChildren(h('li', { class: 'quiet' }, error.message));
    }
  }
  load();

  return h('section', { class: 'card', 'aria-labelledby': 'webhooks-title' },
    heading,
    h('p', {}, 'HELIOS sends a POST to these addresses a moment after stars are created, changed, deleted or restored: which stars, their titles and who did it, never their text. A script reads the text with a token for scripts.'),
    list,
    shown,
    form({
      class: 'in-line',
      action: 'Add webhook',
      busy: 'Adding…',
      primary: false,
      submit: async (values, node) => {
        const { webhook, secret } = await api.post(`${space.path}/webhooks`, values);
        node.reset();
        await load();
        shown.replaceChildren(secretBox(secret, webhook.url));
        shown.querySelector('input').focus();
      },
    }, field('Address', h('input', { name: 'url', type: 'url', inputmode: 'url', maxlength: 500, placeholder: 'https://example.com/helios', autocomplete: 'off' }),
      { hint: 'At most 5. Only https:// addresses on the internet.' })));
}
