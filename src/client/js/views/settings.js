import { CREW_COLOR_NAMES, CREW_COLORS } from '../../../shared/colors.js';
import { PICTURE_TYPES, PROFILE_PICTURE_MB } from '../../../shared/picture-files.js';
import { accountMenu } from '../account.js';
import { api } from '../api.js';
import { avatarButton, isMoving } from '../avatar.js';
import { h } from '../dom.js';
import { moment } from '../format.js';
import { findLocation } from '../location.js';
import { pauseButton } from '../motion.js';
import { rememberTimezone } from '../places.js';
import { setMine } from '../theme.js';
import { ownLooks, themeChoice } from '../theme-choice.js';
import { field, form, openDialog, toast } from '../ui.js';
import { THEMES } from '../../../shared/themes.js';
import { clipperCard } from './clip.js';
import { notificationsCard } from './notifications.js';
import { tokensCard } from './tokens.js';
import { twoStepCard } from './two-step.js';

function timezoneSelect(current) {
  const zones = new Set(['UTC', ...Intl.supportedValuesOf('timeZone'), current]);
  return h('select', { name: 'timezone', value: current },
    [...zones].sort().map((zone) => h('option', { value: zone }, zone.replaceAll('_', ' '))));
}

function colorPicker(current) {
  return h('fieldset', { class: 'swatches' },
    h('legend', {}, 'Colour'),
    h('div', {}, CREW_COLORS.map((color, i) => {
      const dot = h('span');
      dot.style.backgroundColor = color;
      return h('label', { title: CREW_COLOR_NAMES[i] },
        h('input', { type: 'radio', name: 'color', value: color, checked: color === current, 'aria-label': CREW_COLOR_NAMES[i] }), dot);
    })),
    h('p', { class: 'hint' }, 'Others see your cursor and your name in this colour.'));
}

const drawAccountButton = (app) => document.querySelector('.account-button')?.replaceWith(accountMenu(app));

/** Your picture, or your initials. Not part of the form below it: a picture is saved as soon as you choose it. */
function pictureRow(app) {
  const face = h('div', { class: 'picture-face' });
  const motion = h('span');
  const status = h('p', { class: 'hint', role: 'status' });
  const problem = h('p', { class: 'field-error', role: 'alert' });
  const choose = h('button', { type: 'button', class: 'button', onclick: () => input.click() });
  const remove = h('button', { type: 'button', class: 'button text', onclick: () => change('Removing the picture…', () => api.del('/account/picture'), 'You have your initials again.') }, 'Remove');
  const input = h('input', { type: 'file', accept: PICTURE_TYPES.join(','), hidden: true, onchange: () => {
    const [file] = input.files;
    // Choosing the same file again counts as well.
    input.value = '';
    if (file) add(file);
  } });

  function draw() {
    if (!app.user) return;
    const { displayName: name, color, picture } = app.user;
    face.replaceChildren(avatarButton({ name, color, picture }));
    choose.textContent = picture ? 'Choose another picture…' : 'Choose a picture…';
    remove.hidden = !picture;
    motion.replaceChildren(...(isMoving(picture) ? [pauseButton()] : []));
  }
  async function change(doing, work, done) {
    problem.textContent = '';
    status.textContent = doing;
    choose.disabled = remove.disabled = true;
    try {
      const { user } = await work();
      // Signed out meanwhile, or the profile was saved: only this is new.
      if (app.user) app.user.picture = user.picture;
      drawAccountButton(app);
      toast(done);
    } catch (error) {
      problem.textContent = error.message;
    } finally {
      status.textContent = '';
      choose.disabled = remove.disabled = false;
      draw();
      if (remove.hidden && row.contains(document.activeElement) || document.activeElement === document.body) choose.focus();
    }
  }
  function add(file) {
    status.textContent = '';
    problem.textContent = '';
    if (!PICTURE_TYPES.includes(file.type)) problem.textContent = `“${file.name}” is not a PNG, JPEG, GIF or WebP picture.`;
    else if (file.size > PROFILE_PICTURE_MB * 1024 * 1024) problem.textContent = `“${file.name}” is larger than ${PROFILE_PICTURE_MB} MB.`;
    else change(file.type === 'image/gif' ? 'Adding the picture… A long GIF can take a while.' : 'Adding the picture…', () => api.put('/account/picture', file, file.type), 'Others see your picture now.');
  }
  const row = h('div', { class: 'picture-row', role: 'group', 'aria-label': 'Profile picture' }, face,
    h('div', {},
      h('div', { class: 'form-actions' }, choose, remove, motion),
      h('p', { class: 'hint' }, `PNG, JPEG, WebP or a moving GIF, up to ${PROFILE_PICTURE_MB} MB. A picture larger than HD (1920 × 1080) is made smaller. The circle shows the middle of it.`),
      status, problem),
    input);
  draw();
  return { row, draw };
}

const secret = (name, autocomplete, props = {}) => h('input', { name, type: 'password', autocomplete, required: true, ...props });

/** Where this account is signed in, with a way to end each other session. */
/** Browsers shown before "Show all": somebody who signs in often would otherwise get a list as long as the page. */
const SESSIONS_SHOWN = 5;

function sessionsCard() {
  const list = h('ul', { class: 'sessions' });
  let isAll = false;
  const endOthers = h('button', { type: 'button', class: 'button', hidden: true, onclick: async () => {
    endOthers.disabled = true;
    try {
      const { ended } = await api.post('/sessions/end-others');
      toast(ended === 1 ? 'One other browser is signed out.' : `${ended} other browsers are signed out.`);
      await load();
      // The button is gone now.
      endOthers.closest('section').querySelector('h2').focus();
    } catch (error) {
      toast(error.message);
    } finally {
      endOthers.disabled = false;
    }
  } }, 'Sign out everywhere else');

  async function load() {
    try {
      const { sessions } = await api.get('/sessions');
      const more = isAll || sessions.length <= SESSIONS_SHOWN + 1 ? 0 : sessions.length - SESSIONS_SHOWN;
      const showAll = h('li', { class: 'sessions-more' }, h('button', { type: 'button', class: 'button text', onclick: () => {
        isAll = true;
        const at = list.children.length - 1;
        load().then(() => list.children[at]?.querySelector('button')?.focus());
      } }, `Show ${more} more`));
      list.replaceChildren(...sessions.slice(0, sessions.length - more).map((one) => h('li', {},
        h('span', { class: 'session-text' },
          h('strong', {}, one.agent, one.isThis && h('span', { class: 'quiet' }, ' · this browser')),
          h('span', { class: 'quiet' }, [one.createdAt && `Signed in ${moment(one.createdAt)}`, `last used ${moment(one.lastUsedAt)}`].filter(Boolean).join(', '))),
        !one.isThis && h('button', { type: 'button', class: 'button text', onclick: async (event) => {
          event.currentTarget.disabled = true;
          try {
            await api.del(`/sessions/${one.id}`);
            toast(`${one.agent} is signed out.`);
          } catch (error) {
            toast(error.message);
          }
          await load();
          (list.querySelector('button') ?? endOthers.closest('section').querySelector('h2')).focus?.();
        } }, 'Sign out'))), ...(more > 0 ? [showAll] : []));
      endOthers.hidden = sessions.length < 2;
    } catch (error) {
      list.replaceChildren(h('li', { class: 'quiet' }, error.message));
    }
  }
  load();
  return h('section', { class: 'card', 'aria-labelledby': 'sessions-title' },
    h('h2', { id: 'sessions-title', tabindex: -1 }, 'Where you are signed in'),
    list,
    h('div', { class: 'form-actions' }, endOthers));
}

/** The password, the email address and deleting the account. Each asks for the password again. */
function accountCards(app) {
  const passwordCard = h('section', { class: 'card', 'aria-labelledby': 'password-title' },
    h('h2', { id: 'password-title' }, 'Password'),
    form({
      action: 'Change password',
      busy: 'Changing…',
      primary: false,
      submit: async (values, node) => {
        await api.put('/account/password', values);
        node.reset();
        toast('Password changed. Everywhere else you were signed in, you are signed out now, and your tokens for scripts are revoked.');
      },
    },
    field('Current password', secret('current', 'current-password')),
    field('New password', secret('password', 'new-password'), { hint: 'At least 8 characters. Every other browser where you are signed in is signed out, and your tokens for scripts stop working.' })));

  const emailCard = h('section', { class: 'card', 'aria-labelledby': 'email-title' },
    h('h2', { id: 'email-title' }, 'Email address'),
    form({
      action: 'Change email address',
      busy: 'Changing…',
      primary: false,
      submit: async (values, node) => {
        app.user = (await api.put('/account/email', values)).user;
        node.reset();
        node.elements.email.value = app.user.email;
        signedInAs.textContent = `You are signed in as ${app.user.email}.`;
        toast('Email address changed.');
      },
    },
    field('Email address', h('input', { name: 'email', type: 'email', autocomplete: 'email', required: true, value: app.user.email }),
      { hint: 'You sign in with it. HELIOS sends no email, so the address is not checked.' }),
    field('Password', secret('password', 'current-password'))));

  const remove = h('button', { type: 'button', class: 'button danger', onclick: () => {
    const { dialog } = openDialog({ class: 'ask', 'aria-labelledby': 'delete-account-title' },
      h('h2', { id: 'delete-account-title' }, 'Delete your account?'),
      h('p', {}, 'You leave every galaxy. Galaxies that nobody else is in are deleted with everything in them. What you wrote in other galaxies stays there. This cannot be undone.'),
      form({
        action: 'Delete account',
        busy: 'Deleting…',
        extra: h('button', { type: 'button', class: 'button text', onclick: () => dialog.close() }, 'Cancel'),
        submit: async (values) => {
          await api.post('/account/delete', values);
          dialog.close();
          toast('Your account is deleted.');
          app.sessionEnded();
        },
      },
      field('Password', secret('password', 'current-password', { autofocus: true }))));
  } }, 'Delete account…');

  const signedInAs = h('p', {}, `You are signed in as ${app.user.email}.`);
  const accountCard = h('section', { class: 'card', 'aria-labelledby': 'account-title' },
    h('h2', { id: 'account-title' }, 'Account'),
    signedInAs,
    h('div', { class: 'form-actions' },
      h('button', { type: 'button', class: 'button', onclick: app.signOut }, 'Sign out'),
      remove));
  return [passwordCard, twoStepCard(), emailCard, sessionsCard(), clipperCard(), tokensCard(), accountCard];
}

/** The look of HELIOS for this account, on every device. */
function themeCard(app) {
  const { node } = themeChoice({
    label: 'Your theme',
    value: app.user.theme,
    show: setMine,
    undo: () => setMine(app.user?.theme),
    save: async (theme) => {
      const { user } = await api.put('/account/theme', { theme });
      // Signed out meanwhile, or the profile was saved: only this is new.
      if (app.user) app.user.theme = user.theme;
      setMine(app.user?.theme);
      toast(`Your theme is ${THEMES.find(({ key }) => key === theme).name}.`);
    },
  });
  return h('section', { class: 'card', 'aria-labelledby': 'theme-title' },
    h('h2', { id: 'theme-title' }, 'Theme'),
    h('p', {}, 'How HELIOS looks for you, wherever you sign in. A galaxy or a cluster can have a theme that its owners chose for everybody in it, and then you see that one there.'),
    node,
    ownLooks());
}

export function settingsView(app) {
  const { user } = app;
  const picture = pictureRow(app);
  const lat = h('input', { name: 'lat', inputmode: 'decimal', value: user.lat ?? '', placeholder: '52.37' });
  const lon = h('input', { name: 'lon', inputmode: 'decimal', value: user.lon ?? '', placeholder: '4.90' });
  const timezone = timezoneSelect(user.timezone);
  const locationNote = h('p', { class: 'hint', role: 'status' },
    'Used only for the stars at the top of your pages. It stays in your HELIOS account.');

  const locate = h('button', { type: 'button', class: 'button', onclick: async () => {
    locate.disabled = true;
    locationNote.textContent = 'Finding your location…';
    try {
      const found = await findLocation();
      lat.value = found.lat;
      lon.value = found.lon;
      timezone.value = Intl.DateTimeFormat().resolvedOptions().timeZone;
      locationNote.textContent = 'Location and timezone filled in. Save to keep them.';
      lat.dispatchEvent(new Event('input', { bubbles: true }));
    } catch (error) {
      locationNote.textContent = error.message;
    } finally {
      locate.disabled = false;
    }
  } }, 'Use my location');

  return {
    title: 'Settings',
    content: h('div', { class: 'sections' },
      h('div', { class: 'page-head' }, h('h1', {}, 'Settings')),
      // Every card below has a heading; this one too, so that the page reads as a list of parts.
      h('section', { class: 'card', 'aria-labelledby': 'profile-title' }, h('h2', { id: 'profile-title' }, 'Profile'), picture.row, form({
        action: 'Save settings',
        guard: true,
        submit: async (values) => {
          // Dutch and many other keyboards type a comma as the decimal sign.
          const decimal = (text) => text.trim().replace(',', '.');
          app.user = (await api.put('/settings', { ...values, lat: decimal(values.lat), lon: decimal(values.lon) })).user;
          rememberTimezone(app.user.timezone);
          toast('Settings saved.');
          drawAccountButton(app);
          picture.draw();
        },
      },
      field('Display name', h('input', { name: 'displayName', value: user.displayName, maxlength: 60, autocomplete: 'name' })),
      colorPicker(user.color),
      h('fieldset', { class: 'group' },
        h('legend', {}, 'Location'),
        h('div', { class: 'pair' }, field('Latitude', lat), field('Longitude', lon)),
        locate,
        locationNote),
      field('Timezone', timezone, { hint: 'Decides when a new daily star starts, and which sky is on the sign-in page.' }))),
      themeCard(app),
      notificationsCard(),
      accountCards(app)),
  };
}
