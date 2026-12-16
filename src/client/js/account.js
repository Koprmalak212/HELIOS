import { avatar } from './avatar.js';
import { h } from './dom.js';
import { menuButton } from './ui.js';

/** You, at the end of the header: your picture or your initials, and your name, with a menu for your settings and signing out. */
export function accountMenu(app) {
  const { displayName, color, picture } = app.user;
  return menuButton({ class: 'account-button', title: 'Your account' },
    [avatar({ name: displayName, color, picture }), h('span', { class: 'account-name' }, displayName)], () => [
      ['Settings', () => app.visit('/settings')],
      ['Sign out', app.signOut],
    ]);
}
