import ICAL from 'ical.js';
import { addDays, daysBetween, isDate, isTimezone, localDate, localTime, toInstant } from '../time.js';

export const MAX_EVENTS = 5000;
const MAX_REPEATS = 1000;
const MAX_DAYS = 60;

const pad = (number, length = 2) => String(number).padStart(length, '0');
const dateOf = (time) => `${pad(time.year, 4)}-${pad(time.month)}-${pad(time.day)}`;

function components(text) {
  const parsed = ICAL.parse(text.replace(/^﻿/, '').trim());
  // One file may hold several calendars.
  const calendars = typeof parsed[0] === 'string' ? [parsed] : parsed;
  return calendars.map((calendar) => new ICAL.Component(calendar)).filter((calendar) => calendar.name === 'vcalendar');
}

/** Where a moment from the file falls on the user's own clock. */
function localStart(time, zoneName, timezone) {
  if (time.isDate) return { date: dateOf(time), time: null };
  const clock = `${pad(time.hour)}:${pad(time.minute)}`;
  let instant;
  if (zoneName && isTimezone(zoneName)) instant = toInstant(dateOf(time), clock, zoneName);
  else if (time.zone && time.zone !== ICAL.Timezone.localTimezone) instant = time.toJSDate();
  // Without a timezone the file means "at this time, wherever you are".
  else return { date: dateOf(time), time: clock };
  return { date: localDate(instant, timezone), time: localTime(instant, timezone) };
}

const zoneOf = (component) => component.getFirstProperty('dtstart')?.getFirstParameter('tzid');
const isCancelled = (component) => String(component.getFirstPropertyValue('status')).toUpperCase() === 'CANCELLED';

function titleOf(component) {
  const summary = String(component.getFirstPropertyValue('summary') ?? '').replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim();
  return Array.from(summary || 'Untitled event').slice(0, 200).join('');
}

/**
 * Turns calendar text into one row per day an event takes place on. Repeating events are
 * written out between `from` and `to`; single events are kept whatever their date.
 */
export function parseCalendar(text, { timezone, today, from, to }) {
  const rows = new Map();
  const uids = new Set();
  let skipped = 0;
  let shortened = false;

  const add = (uid, occurrence, component, start, end) => {
    const first = localStart(start, zoneOf(component), timezone);
    // An all-day event ends on the day after its last one.
    const length = start.isDate && end?.isDate ? daysBetween(dateOf(start), dateOf(end)) : 1;
    const days = Math.min(Math.max(length || 1, 1), MAX_DAYS);
    if (length > MAX_DAYS) shortened = true;
    for (let day = 0; day < days; day += 1) {
      const key = JSON.stringify([uid, occurrence, day]);
      const date = day ? addDays(first.date, day) : first.date;
      if (!isDate(date)) return false;
      rows.set(key, { uid, key, date, time: first.time, title: titleOf(component) });
    }
    return true;
  };

  for (const calendar of components(text)) {
    const groups = Map.groupBy(calendar.getAllSubcomponents('vevent'), (component) => {
      const uid = component.getFirstPropertyValue('uid');
      return uid ? String(uid) : `no-uid ${component.getFirstPropertyValue('dtstart')} ${titleOf(component)}`;
    });

    for (const [uid, group] of groups) {
      uids.add(uid);
      const changed = group.filter((component) => component.hasProperty('recurrence-id'));
      const main = group.findLast((component) => !component.hasProperty('recurrence-id'));

      try {
        if (!main) {
          // Only some occurrences were shared, without the series they belong to.
          for (const component of changed) {
            if (isCancelled(component)) continue;
            const event = new ICAL.Event(component, { exceptions: [] });
            add(uid, String(event.recurrenceId), component, event.startDate, event.endDate);
          }
          continue;
        }
        if (isCancelled(main)) continue;
        if (!main.hasProperty('dtstart')) throw new Error('no start');

        const event = new ICAL.Event(main, { exceptions: changed });
        if (!event.isRecurring()) {
          if (!add(uid, '', main, event.startDate, event.endDate)) skipped += 1;
          continue;
        }
        const repeats = event.iterator();
        let count = 0;
        for (let next = repeats.next(); next && dateOf(next) <= to; next = repeats.next()) {
          if (dateOf(next) < from) continue;
          const { item, recurrenceId, startDate, endDate } = event.getOccurrenceDetails(next);
          if (isCancelled(item.component)) continue;
          count += 1;
          if (count > MAX_REPEATS) {
            shortened = true;
            break;
          }
          add(uid, String(recurrenceId), item.component, startDate, endDate);
        }
      } catch {
        // One broken event should not cost the user the rest of the calendar, nor the copy
        // of it that an earlier import may have left.
        skipped += 1;
        uids.delete(uid);
      }
    }
  }

  let events = [...rows.values()];
  if (events.length > MAX_EVENTS) {
    shortened = true;
    const distance = (event) => Math.abs(daysBetween(today, event.date));
    events = events.sort((a, b) => distance(a) - distance(b)).slice(0, MAX_EVENTS);
  }
  return { events, uids: [...uids], skipped, shortened };
}
