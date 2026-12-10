import { api } from '../api.js';
import { h } from '../dom.js';
import { moment, plural, ROLE } from '../format.js';
import { galaxyPicture } from '../galaxy-picture.js';
import { sunPortrait } from '../sun-portrait.js';
import { empty, field, form } from '../ui.js';

const row = (galaxy) => h('li', {}, h('a', { class: 'galaxy-row', href: `/g/${galaxy.id}` },
  galaxyPicture(galaxy),
  h('span', { class: 'galaxy-text' },
    h('strong', {}, galaxy.name),
    h('span', {}, [
      plural(galaxy.stars, 'star'),
      galaxy.crew > 1 ? `crew of ${galaxy.crew}` : 'only you',
      ROLE[galaxy.role].toLowerCase(),
    ].join(', ')),
    galaxy.updatedAt && h('span', {}, `Last change ${moment(galaxy.updatedAt)}`))));

export async function galaxiesView(app) {
  const [{ galaxies }, portrait] = await Promise.all([api.get('/galaxies'), sunPortrait()]);
  return {
    title: 'Your galaxies',
    content: h('div', { class: 'home' },
      portrait,
      h('div', { class: 'home-list' },
        h('div', { class: 'page-head' }, h('h1', {}, 'Your galaxies')),
        galaxies.length
          ? h('ul', { class: 'galaxies' }, galaxies.map(row))
          : h('section', { class: 'card' }, empty('No galaxies yet',
            'A galaxy holds the notes of one project. Create your first one below, or open an invite link from somebody else.')),
        h('section', { class: 'card', 'aria-labelledby': 'new-galaxy' },
          h('h2', { id: 'new-galaxy' }, 'New galaxy'),
          form({
            class: 'in-line',
            action: 'Create galaxy',
            busy: 'Creating…',
            primary: !galaxies.length,
            submit: async (values) => app.go(`/g/${(await api.post('/galaxies', values)).galaxy.id}`),
          }, field('Name', h('input', { name: 'name', maxlength: 80, autocomplete: 'off', required: true })))))),
  };
}
