import { avatar } from './avatar.js';
import { h } from './dom.js';
import { menuButton } from './ui.js';
import { tr } from '../../shared/i18n.js';

/** You, at the end of the header: your picture or your initials, and your name, with a menu for your settings and signing out. */
export function accountMenu(app) {
  const { displayName, color, picture } = app.user;
  return menuButton({ class: 'account-button', title: tr`Your account` },
    [avatar({ name: displayName, color, picture }), h('span', { class: 'account-name' }, displayName)], () => [
      [tr`Settings`, () => app.visit('/settings')],
      [tr`Sign out`, app.signOut],
    ]);
}
