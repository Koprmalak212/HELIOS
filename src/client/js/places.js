// Where a timezone is: the place of the city it is named after, from public/data/zones.json.

const HOME = { lat: 52.4, lon: 4.9, name: 'Amsterdam' };
const KEY = 'helios.timezone';

let zones = {};
export const placesReady = fetch('/data/zones.json').then((response) => response.json())
  .then((data) => { zones = data; }).catch(() => {});

/** Zones without a place, such as UTC, count as Amsterdam. */
export function placeOf(timezone) {
  if (!Object.hasOwn(zones, timezone ?? '')) return HOME;
  const [lat, lon] = zones[timezone];
  return { lat, lon, name: timezone.split('/').at(-1).replaceAll('_', ' ') };
}

/** Keeps the timezone in this browser, because on the sign-in page nobody is known yet. */
export function rememberTimezone(timezone) {
  try {
    localStorage.setItem(KEY, timezone);
  } catch {
    // Storage can be turned off. The sign-in page then shows Amsterdam.
  }
}

export function rememberedPlace() {
  try {
    return placeOf(localStorage.getItem(KEY));
  } catch {
    return HOME;
  }
}
