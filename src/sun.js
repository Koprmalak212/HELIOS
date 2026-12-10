import { getTimes } from 'suncalc';
import { addDays, clockMinutes, localTime, toInstant } from './time.js';

const MINUTES_PER_DAY = 1440;

// Without a UTC offset suncalc returns the solar day around noon, so sunset always follows
// sunrise. With one it keeps to the calendar day, and in Reykjavik in June, where the sun sets
// just after midnight, that pairs a sunrise with the previous day's sunset.
const sunTimes = (date, { lat, lon, timezone }) => getTimes(toInstant(date, '12:00', timezone), lat, lon);

function lengthOf(times) {
  if (times.alwaysUp) return MINUTES_PER_DAY;
  if (times.alwaysDown || !times.sunrise || !times.sunset) return 0;
  return (times.sunset - times.sunrise) / 60_000;
}

const hasLocation = (user) => user.lat !== null && user.lon !== null;

/** Minutes of daylight on that date, or null while the user has not set a location. */
export function dayLength(date, user) {
  return hasLocation(user) ? lengthOf(sunTimes(date, user)) : null;
}

/** Everything the sun arc needs, or null while the user has not set a location. */
export function sunFor(date, user) {
  if (!hasLocation(user)) return null;
  const times = sunTimes(date, user);
  const at = (instant) => ({
    time: localTime(instant, user.timezone),
    minutes: clockMinutes(instant, date, user.timezone),
  });
  const rises = Boolean(times.sunrise && times.sunset);
  const length = lengthOf(times);
  return {
    // 'up' is a day without a sunset, 'down' a day without a sunrise.
    state: rises ? 'normal' : times.alwaysUp ? 'up' : 'down',
    sunrise: rises ? at(times.sunrise) : null,
    sunset: rises ? at(times.sunset) : null,
    noon: at(times.solarNoon),
    dayLength: length,
    change: length - lengthOf(sunTimes(addDays(date, -1), user)),
  };
}
