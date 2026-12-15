import { h } from './dom.js';
import { avatar, menuButton } from './ui.js';

/** You, at the end of the header: your initials and your name, with a menu for your settings and signing out. */
export function accountMenu(app) {
  const { displayName, color } = app.user;
  return menuButton({ class: 'account-button', title: 'Your account' },
    [avatar({ name: displayName, color }), h('span', { class: 'account-name' }, displayName)], () => [
      ['Settings', () => app.visit('/settings')],
      ['Sign out', app.signOut],
    ]);
}
