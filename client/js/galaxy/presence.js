import { h } from '../dom.js';
import { avatar } from '../ui.js';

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

function chip(space, person) {
  const star = space.star(person.star);
  const doing = person.isEditing ? 'writes in' : 'is in';
  const label = star ? `${person.name} ${doing} ${star.title}` : `${person.name} is here`;
  const content = [avatar(person), h('span', { class: 'chip-text' }, h('strong', {}, person.name), star && h('span', {}, star.title))];
  const props = { class: person.isEditing ? 'chip editing' : 'chip', title: label, 'aria-label': label };
  const node = star ? h('a', { ...props, href: space.starPath(star.id) }, content) : h('span', { ...props, role: 'img' }, content);
  node.style.setProperty('--person', person.color);
  return h('li', {}, node);
}

/** Who else is in the galaxy right now, and in which star. */
export function presenceBar(space) {
  const list = h('ul', { class: 'presence', 'aria-label': 'Online now' });
  function draw() {
    const others = othersOnline(space);
    const focused = list.contains(document.activeElement) ? [...list.querySelectorAll('.chip')].indexOf(document.activeElement) : -1;
    list.replaceChildren(...others.slice(0, MOST).map((person) => chip(space, person)));
    if (others.length > MOST) list.append(h('li', { class: 'quiet', title: others.slice(MOST).map((one) => one.name).join(', ') }, `+${others.length - MOST}`));
    list.querySelectorAll('.chip')[focused]?.focus();
  }
  space.live.on('people', draw);
  space.on('tree', draw);
  draw();
  return list;
}
