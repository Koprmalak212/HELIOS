import { api } from '../api.js';
import { hasFolders } from '../device/mark.js';
import { h } from '../dom.js';
import { moment, OPEN_TO, plural, ROLE } from '../format.js';
import { galaxyPicture } from '../galaxy-picture.js';
import { sunPortrait } from '../sun-portrait.js';
import { clusterName, empty, field, form, icon, onDemand } from '../ui.js';
import { deletedCard, fromFile } from './deleted.js';
import { tr } from '../../../shared/i18n.js';

/** For a galaxy in a cluster that not everybody in it can open: who can. */
const reach = (cluster) => cluster && cluster.openTo !== 'member' && h('span', { class: 'reach' }, icon('lock', 15), OPEN_TO[cluster.openTo]);

export const galaxyRow = (galaxy) => h('li', {}, h('a', { class: 'galaxy-row', href: `/g/${galaxy.id}` },
  galaxyPicture(galaxy),
  h('span', { class: 'galaxy-text' },
    h('strong', {}, galaxy.name),
    h('span', {}, [
      plural(galaxy.stars, 'star', 'stars'),
      galaxy.crew > 1 ? tr`crew of ${galaxy.crew}` : tr`only you`,
      ROLE[galaxy.role].toLowerCase(),
    ].join(', ')),
    reach(galaxy.cluster)),
  galaxy.updatedAt && h('span', { class: 'galaxy-when' }, tr`Last change ${moment(galaxy.updatedAt)}`)));

/** Your own galaxies first, then those of each cluster under its name. */
function lists(galaxies) {
  const own = galaxies.filter((galaxy) => !galaxy.cluster);
  const byCluster = new Map();
  for (const galaxy of galaxies.filter((one) => one.cluster)) {
    if (!byCluster.has(galaxy.cluster.id)) byCluster.set(galaxy.cluster.id, { ...galaxy.cluster, galaxies: [] });
    byCluster.get(galaxy.cluster.id).galaxies.push(galaxy);
  }
  const clusters = [...byCluster.values()].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
  return [
    own.length > 0 && h('ul', { class: 'galaxies' }, own.map(galaxyRow)),
    ...clusters.map((cluster) => h('section', { class: 'galaxies-of', 'aria-labelledby': `in-cluster-${cluster.id}` },
      h('h2', { id: `in-cluster-${cluster.id}` }, clusterName(cluster, {}, icon('cluster', 18))),
      h('ul', { class: 'galaxies' }, cluster.galaxies.map(galaxyRow)))),
  ];
}

export async function galaxiesView(app) {
  const [{ galaxies, isHere }, { clusters }, portrait] = await Promise.all([api.get('/galaxies'), api.get('/clusters'), sunPortrait()]);
  const unsent = app.device && await (await import('../device/cards.js')).unsentCard(app);
  if (isHere) {
    return {
      title: tr`Your galaxies`,
      content: h('div', { class: 'home' }, portrait, h('div', { class: 'home-list' },
        h('div', { class: 'page-head' }, h('h1', {}, tr`Your galaxies`)),
        h('p', { class: 'home-note', role: 'status' }, tr`You are offline. These galaxies are kept on this device. The others come back with the connection.`),
        unsent,
        lists(galaxies))),
    };
  }
  // A folder that cannot be looked at is no reason to show no galaxies.
  const folders = hasFolders() && await import('../device/folder-card.js').then(({ waitingCard }) => waitingCard(app, galaxies)).catch((error) => console.warn(error));
  const deleted = deletedCard(app, (await api.get('/galaxies/deleted')).galaxies);
  // Managers and owners of a cluster can make a galaxy in it.
  const fillable = clusters.filter((cluster) => cluster.rank !== 'member');
  const made = onDemand({ label: tr`New galaxy`, isPrimary: true, isOpen: !galaxies.length }, (close) => h('section', { class: 'card', 'aria-labelledby': 'new-galaxy' },
    h('h2', { id: 'new-galaxy' }, tr`New galaxy`),
    form({
      action: tr`Create galaxy`,
      busy: tr`Creating…`,
      extra: close && h('button', { type: 'button', class: 'button text', onclick: close }, tr`Cancel`),
      submit: async ({ cluster, ...values }) => app.go(`/g/${(await api.post('/galaxies', { ...values, cluster: cluster || null })).galaxy.id}`),
    },
    field(tr`Name`, h('input', { name: 'name', maxlength: 80, autocomplete: 'off', required: true })),
    fillable.length > 0 && field(tr`Belongs to`, h('select', { name: 'cluster' },
      h('option', { value: '' }, tr`Only you`),
      fillable.map((cluster) => h('option', { value: cluster.id }, cluster.name))),
    { hint: tr`In a cluster it opens for everybody in it. Its settings can keep it for managers or owners.` })),
    fromFile(app)));
  return {
    title: tr`Your galaxies`,
    content: h('div', { class: 'home' },
      portrait,
      h('div', { class: 'home-list' },
        h('div', { class: 'page-head' }, h('h1', {}, tr`Your galaxies`), made.button),
        !galaxies.length && h('section', { class: 'card' }, empty(tr`No galaxies yet`,
          tr`A galaxy holds the notes of one project. Create your first one below, or open an invite link from somebody else.`)),
        made.box,
        unsent,
        folders,
        lists(galaxies),
        deleted)),
  };
}
