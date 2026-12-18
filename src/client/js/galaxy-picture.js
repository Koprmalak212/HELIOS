import { GROUP_COLORS } from '../../shared/colors.js';
import { h } from './dom.js';

const SIZE = 88;

/**
 * A galaxy as seen from far away: one dot for each of its stars, along two spiral arms. Stars in the
 * same sector have the same colour, and stars with more links are larger.
 */
export function galaxyPicture({ id, picture }) {
  const canvas = h('canvas', { class: 'galaxy-picture night', width: SIZE * 2, height: SIZE * 2, 'aria-hidden': 'true' });
  const c = canvas.getContext('2d');
  c.scale(2, 2);
  c.translate(SIZE / 2, SIZE / 2);
  c.rotate(id * 2.4);
  c.scale(1, 0.62);

  const core = c.createRadialGradient(0, 0, 0, 0, 0, SIZE * 0.34);
  core.addColorStop(0, 'rgb(255 214 133 / 0.55)');
  core.addColorStop(0.35, 'rgb(255 190 61 / 0.14)');
  core.addColorStop(1, 'rgb(255 190 61 / 0)');
  c.fillStyle = core;
  c.fillRect(-SIZE / 2, -SIZE / 2, SIZE, SIZE);

  const sectors = [...new Set(picture.map((star) => star.sectorId))].filter(Boolean);
  picture.forEach((star, i) => {
    const out = Math.sqrt((i + 0.6) / picture.length);
    // Steps of the golden angle keep the dots apart without looking regular.
    const scatter = Math.sin(i * 2.399 + id) * 0.55 * (1.2 - out * 0.5);
    const angle = out * 5.2 + (i % 2) * Math.PI + scatter;
    const distance = out * SIZE * 0.46;
    c.fillStyle = star.sectorId ? GROUP_COLORS[sectors.indexOf(star.sectorId) % GROUP_COLORS.length] : '#e8f0ff';
    c.beginPath();
    c.ellipse(Math.cos(angle) * distance, Math.sin(angle) * distance, 0.9 + Math.min(1.5, star.links * 0.25), (0.9 + Math.min(1.5, star.links * 0.25)) / 0.62, 0, 0, 7);
    c.fill();
  });
  return canvas;
}
