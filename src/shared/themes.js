/**
 * The themes that come with HELIOS. Each is something in the sky, and has its light. Their colours and fonts are in
 * src/client/css/themes.css, under the same keys; those of HELIOS itself are at the top of app.css.
 */
export const THEMES = [
  { key: 'helios', name: 'HELIOS', about: 'Night blue, with the gold of the sun.' },
  { key: 'mars', name: 'Mars', about: 'Rust and dust, and the blue of a sunset there.', fonts: 'Bitter:ital,wght@0,400;0,500;0,600;1,400;1,600' },
  { key: 'europa', name: 'Europa', about: 'Grey ice with rust-red cracks. The lightest, with very clear letters.', fonts: 'Atkinson+Hyperlegible+Next:ital,wght@0,400;0,500;0,600;1,400;1,600' },
  { key: 'neptune', name: 'Neptune', about: 'Deep blue under white clouds.', fonts: 'Literata:ital,wght@0,400;0,500;0,600;1,400;1,600' },
  { key: 'orion', name: 'Orion', about: 'Plum-coloured gas around a teal heart.', fonts: 'Vollkorn:ital,wght@0,400;0,500;0,600;1,400;1,600' },
  { key: 'aurora', name: 'Aurora', about: 'Green light over a dark forest.', fonts: 'Schibsted+Grotesk:ital,wght@0,400;0,500;0,600;1,400;1,600' },
  { key: 'moon', name: 'Moon', about: 'Grey dust without a colour, and notes from a typewriter.', fonts: 'Courier+Prime:ital,wght@0,400;0,700;1,400;1,700' },
  { key: 'eclipse', name: 'Eclipse', about: 'True black, with the red edge of a hidden sun.' },
];
export const THEME_KEYS = THEMES.map(({ key }) => key);
export const DEFAULT_THEME = 'helios';
