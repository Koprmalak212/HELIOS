import { avatar, showPicture } from '../avatar.js';
import { h } from '../dom.js';
import { icon, openMenu } from '../ui.js';
import { tr } from '../../../shared/i18n.js';

const MOST = 5;

/** The others in the galaxy, each once. Of several tabs, the one where they write counts, then one with a star. */
export function othersOnline(space) {
  const { live } = space;
  const you = live.people.find((one) => one.id === live.id)?.userId;
  const best = new Map();
  const weight = (one) => (one.isEditing ? 2 : 0) + (one.star ? 1 : 0);
  for (const one of live.people) {
    if (one.userId !== you && (!best.has(one.userId) || weight(one) > weight(best.get(one.userId)))) best.set(one.userId, one);
  }
  return [...best.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Somebody else, with a menu: go to their star, and follow them. */
function chip(space, person) {
  const star = space.star(person.star);
  const isFollowed = space.following?.userId === person.userId;
  const doing = person.isEditing ? tr`writes in` : tr`is in`;
  const label = `${star ? `${person.name} ${doing} ${star.title}` : tr`${person.name} is here`}${isFollowed ? tr`, you follow them` : ''}`;
  const content = [avatar(person), h('span', { class: 'chip-text' }, h('strong', {}, person.name), star && h('span', {}, star.title))];
  const node = h('button', {
    type: 'button',
    class: ['chip', person.isEditing && 'editing', isFollowed && 'following'].filter(Boolean).join(' '),
    title: label,
    'aria-label': label,
    'aria-haspopup': 'menu',
    onclick: () => openMenu(node, [
      star && [tr`Go to “${star.title}”`, () => space.app.go(space.starPath(star.id))],
      isFollowed ? [tr`Stop following ${person.name}`, () => space.unfollowPerson()] : [tr`Follow ${person.name}`, () => space.followPerson(person.userId)],
      person.picture && [tr`Show the picture`, () => showPicture(person)],
    ], { back: node }),
  }, content);
  node.style.setProperty('--person', person.color);
  return h('li', {}, node);
}

/** Who else is in the galaxy right now, and in which star. */
export function presenceBar(space) {
  const list = h('ul', { class: 'presence', 'aria-label': tr`Online now` });
  function draw() {
    const others = othersOnline(space);
    const focused = list.contains(document.activeElement) ? [...list.querySelectorAll('.chip')].indexOf(document.activeElement) : -1;
    list.replaceChildren(...others.slice(0, MOST).map((person) => chip(space, person)));
    if (others.length > MOST) list.append(h('li', { class: 'quiet', title: others.slice(MOST).map((one) => one.name).join(', ') }, `+${others.length - MOST}`));
    list.querySelectorAll('.chip')[focused]?.focus();
  }
  space.live.on('people', draw);
  space.on('tree', draw);
  space.on('follow', draw);
  draw();
  return list;
}

/** While you follow somebody: whom, where they are, and a way to stop. */
export function followNote(space) {
  const text = h('span', { role: 'status' });
  const stop = h('button', { type: 'button', class: 'button text', onclick: () => space.unfollowPerson() }, tr`Stop following`);
  const note = h('div', { class: 'follow-note', hidden: true }, icon('crew', 18), text, stop);
  let wasFollowing = false;
  function draw() {
    const person = space.following;
    note.hidden = !person;
    if (!person) {
      // The focus was on Stop following: it goes to the page.
      if (wasFollowing && note.contains(document.activeElement)) document.querySelector('main')?.focus();
      wasFollowing = false;
      text.textContent = '';
      return;
    }
    wasFollowing = true;
    note.style.setProperty('--person', person.color);
    const star = space.star(person.star);
    text.textContent = star ? tr`Following ${person.name} · ${star.title}` : tr`Following ${person.name} · not in a star now`;
  }
  space.on('follow', draw);
  space.on('tree', draw);
  draw();
  return note;
}
