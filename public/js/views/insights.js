import { api } from '../api.js';
import { daylightChart, weekdayChart } from '../charts.js';
import { h } from '../dom.js';
import { duration, plural, RATING, shortDate } from '../format.js';
import { empty, sun } from '../ui.js';

const ENOUGH = 10;

const fact = (name, value, note) => h('div', {}, h('dt', {}, name), h('dd', {}, value, h('small', {}, note)));
const dayFact = (name, day) => fact([h('span', { class: 'boxed' }, sun(day.rating, 30)), name], h('a', { href: `/day/${day.date}` }, shortDate(day.date)),
  `${RATING[day.rating - 1]}, ${day.rating} of 5`);

function lastMonth({ streak, best, worst, last30 }) {
  const label = (day) => `${shortDate(day.date)}: ${day.rating ? `${RATING[day.rating - 1]}, ${day.rating} of 5` : day.written ? 'written, not rated' : 'nothing written'}`;
  return h('section', { class: 'card', 'aria-labelledby': 'month-title' },
    h('h2', { id: 'month-title' }, 'Streak and last 30 days'),
    h('dl', { class: 'facts' },
      fact('Current streak', plural(streak.days, 'day'),
        streak.includesToday ? 'Today included' : streak.days ? 'Write today to keep it going' : 'Write today to start one'),
      best && dayFact('Best day', best),
      worst && dayFact('Hardest day', worst)),
    h('div', { class: 'strip-dates' },
      h('span', { class: 'strip-from' }, shortDate(last30[0].date)),
      h('ol', { class: 'strip' }, last30.map((day) => h('li', {}, h('a', {
        href: `/day/${day.date}`,
        title: label(day),
        'aria-label': label(day),
        class: [day.date === best?.date && 'best', day.date === worst?.date && 'worst', day.written && !day.rating && 'written'].filter(Boolean).join(' '),
      }, sun(day.rating ?? 0, 30))))),
      h('span', { class: 'strip-to' }, 'Today')),
    !best && h('p', { class: 'quiet' }, 'Your best and hardest day appear once two days have a different rating.'));
}

/** Compares the shorter half of the days with the longer half, once there is enough to compare. */
function daylightSummary(points) {
  if (points.length < ENOUGH) return `${plural(points.length, 'check-in')} so far. A pattern needs a few weeks, and changes most between seasons.`;
  const sorted = points.toSorted((a, b) => a.dayLength - b.dayLength);
  const middle = Math.floor(sorted.length / 2);
  const mean = (half) => (half.reduce((sum, point) => sum + point.mood, 0) / half.length).toFixed(1);
  const split = duration(sorted[middle].dayLength);
  return `Average mood ${mean(sorted.slice(middle))} on days of ${split} or longer, ${mean(sorted.slice(0, middle))} on shorter days.`;
}

function daylight(app, points) {
  if (!points) {
    return empty('Where is your sun?', 'Add your location in settings to compare your mood with the length of the day.',
      h('a', { class: 'button primary', href: '/settings' }, 'Add location'));
  }
  if (points.length < 2) return empty('One more check-in', 'Two mornings are enough to start this chart.');
  return [h('p', { class: 'quiet chart-note' }, daylightSummary(points)), daylightChart(points, (date) => app.go(`/day/${date}`))];
}

export async function insightsView(app) {
  const data = await api.get('/insights');
  const page = (...children) => ({
    title: 'Insights',
    content: h('div', {}, h('div', { class: 'page-head' }, h('h1', {}, 'Insights')), ...children),
  });

  if (!data.daysWritten) {
    return page(h('section', { class: 'card' }, empty('Nothing to compare yet',
      'After a few check-ins you will see your week, your streak and how your mood follows the daylight.',
      h('a', { class: 'button primary', href: '/' }, 'Write your first check-in'))));
  }
  return page(
    lastMonth(data),
    h('div', { class: 'columns' },
      h('section', { class: 'card', 'aria-labelledby': 'week-title' },
        h('h2', { id: 'week-title' }, 'Mood and energy by weekday'),
        data.checkIns
          ? [h('p', { class: 'quiet chart-note' }, `Averages from ${plural(data.checkIns, 'check-in')}.`), weekdayChart(data.weekdays)]
          : empty('No check-ins yet', 'Mood and energy come from your morning check-in.')),
      h('section', { class: 'card', 'aria-labelledby': 'light-title' },
        h('h2', { id: 'light-title' }, 'Mood and day length'),
        daylight(app, data.daylight))));
}
