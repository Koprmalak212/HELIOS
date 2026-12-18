import { h } from './dom.js';
import { galaxyPicture } from './galaxy-picture.js';

// Where the galaxies around the largest one go, as parts of the picture: across, down, and how large.
const AROUND = [[0.76, 0.3, 0.42], [0.24, 0.72, 0.38], [0.78, 0.76, 0.34], [0.2, 0.26, 0.32], [0.5, 0.88, 0.26], [0.52, 0.1, 0.24]];

/**
 * A cluster as a telescope sees one: its largest galaxy in the middle, the others around it, and the faint light
 * of the gas between them. Each galaxy is its own picture from the list of galaxies, so they look the same there.
 */
export function clusterPicture({ id, pictures }, size = 88) {
  const canvas = h('canvas', { class: 'cluster-picture night', width: size * 2, height: size * 2, 'aria-hidden': 'true' });
  const c = canvas.getContext('2d');
  c.scale(2, 2);
  // The gas between the galaxies glows in X-rays; here a cool haze, so it does not compete with their cores.
  const gas = c.createRadialGradient(size * 0.5, size * 0.52, 0, size * 0.5, size * 0.52, size * 0.62);
  gas.addColorStop(0, 'rgb(150 172 255 / 0.16)');
  gas.addColorStop(0.55, 'rgb(150 172 255 / 0.05)');
  gas.addColorStop(1, 'rgb(150 172 255 / 0)');
  c.fillStyle = gas;
  c.fillRect(0, 0, size, size);

  const largest = Math.max(1, ...pictures.map((galaxy) => galaxy.stars));
  const turn = (id * 2.4) % (Math.PI * 2);
  c.globalCompositeOperation = 'lighter';
  pictures.slice(0, AROUND.length + 1).forEach((galaxy, i) => {
    const [x, y, most] = i === 0 ? [0.5, 0.5, 0.66] : AROUND[i - 1];
    // Larger galaxies look larger, but even an empty one can be seen.
    const across = size * most * (i === 0 ? 1 : 0.55 + 0.45 * Math.sqrt(galaxy.stars / largest));
    // The cluster turns with its id, so two clusters with as many galaxies do not look alike.
    const dx = (x - 0.5) * Math.cos(turn) - (y - 0.5) * Math.sin(turn);
    const dy = (x - 0.5) * Math.sin(turn) + (y - 0.5) * Math.cos(turn);
    c.drawImage(galaxyPicture(galaxy), size * (0.5 + dx * 0.9) - across / 2, size * (0.5 + dy * 0.9) - across / 2, across, across);
  });
  if (!pictures.length) {
    // Nothing in it yet: a few dim smudges where galaxies will be.
    c.fillStyle = 'rgb(232 240 255 / 0.18)';
    for (const [x, y] of [[0.5, 0.5], ...AROUND.slice(0, 4)]) {
      c.beginPath();
      c.ellipse(size * x, size * y, size * 0.035, size * 0.022, turn, 0, 7);
      c.fill();
    }
  }
  return canvas;
}
