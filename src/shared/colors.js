import { tr } from './i18n.js';
// Used for a person's cursor, name label and initials. Dark text is readable on all of them.
export const CREW_COLORS = ['#ff8a73', '#f7a94b', '#cfc94f', '#63cf90', '#48c9d6', '#78aeff', '#b79bff', '#f48fc8'];
export const CREW_COLOR_NAMES = [tr`Coral`, tr`Amber`, tr`Lime`, tr`Mint`, tr`Cyan`, tr`Blue`, tr`Violet`, tr`Pink`];

// For groups on the Star Map: sectors or tags. The order matters. In the first eight, neighbours can be told
// apart with every kind of colour vision on the map's background. The owner asked on 2026-12-14 for every
// sector to have its own colour, so sixteen more follow: picked to be as far from all others as they can be,
// also for colour blindness, but the further down the list, the closer a pair can be. Names and the legend
// always say which group a colour is.
export const GROUP_COLORS = [
  '#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263',
  '#66ccba', '#b7c231', '#76a9e2', '#eaa679', '#7778ba', '#faabf3', '#37ee94', '#c88ec3',
  '#9be353', '#f275a0', '#4a944b', '#f188fb', '#90b353', '#a780bf', '#85e0be', '#fe93a1',
];
/** Stars without a group, and groups after the twenty-fourth. */
export const NO_GROUP_COLOR = '#cdd8f6';
