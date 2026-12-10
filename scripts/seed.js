// Creates a demo account with 30 days of invented entries. Running it again replaces that
// account and leaves every other account alone.

import { fileURLToPath } from 'node:url';
import bcrypt from 'bcrypt';
import { DB_FILE } from '../src/config.js';
import { openDb } from '../src/db.js';
import { noteIndex } from '../src/links.js';
import { dayLength } from '../src/sun.js';
import { addDays, localDate, toInstant, weekday } from '../src/time.js';

// Easy to type and easy to guess, so only for a copy that nobody else can reach. Nobody can
// register this name, because registering needs a real email address.
export const DEMO = { email: 'admin', password: 'admin' };
const PLACE = { lat: 52.37, lon: 4.9, timezone: 'Europe/Amsterdam' };
const DAYS = 30;

// [intention, win, note, note title]
const WORKDAYS = [
  ['Write down what gives me energy', 'A list that feels honest', 'Gives: mornings, walking, finishing things, Noor, soup.\nTakes: late screens, back-to-back calls, skipping lunch.\nCompare with a month from now. #reflection', 'What gives me energy'],
  ['Finish the first draft of the proposal', 'The draft is done and it reads well', 'Two quiet hours before anyone else was online made the difference. #work #focus'],
  ['Cycle to work instead of taking the tram', 'Cycled both ways, even with the headwind', 'Cold hands, clear head. Gloves go on the list. #exercise'],
  ['Say no to one meeting', 'Moved the Thursday sync to a message', 'Nobody minded. Same idea as in [[What gives me energy]]. #work'],
  ['Eat lunch away from the desk', 'Walked along the canal at noon', 'Ten minutes of actual sun. It changes the whole afternoon. #outside #daylight'],
  ['Call the garage about the car', 'It is only the battery', 'Put this off for a week and it took four minutes.'],
  ['Read a chapter before bed', 'Read three', 'Started the second book from the [[Reading list]]. #reading'],
  ['Get outside before it is dark', 'Caught the last light in the park', 'The sky was orange for maybe five minutes. #outside #daylight'],
  ['Keep the afternoon free for design work', 'Two screens finished', 'Headphones on, messages off. #work #focus'],
  ['Go to bed before eleven', 'Lights out at 22:40', 'Screens away at ten helps more than I want to admit. #sleep'],
  ['Cook something that is not pasta', 'Made the lentil soup from Noor', 'Enough left for two lunches. #food'],
  ['Go for a run, even a short one', 'Four slow kilometres', 'Legs like lead at first, better after ten minutes. #exercise #outside'],
  ['Clear the inbox once and leave it', 'Inbox at zero by ten', 'Then it filled up again, as it does. #work'],
  ['Ask for help with the planning', 'Sam took over half of it', 'Should have asked on Monday. #work'],
  ['Stretch before sitting down', 'Did it twice', 'My back noticed. #exercise'],
  ['Keep calls under half an hour', 'Three out of four', 'The fourth one was worth the overtime. #work'],
  ['Order seeds for the herbs', 'Ordered, and nothing extra', 'Thyme, sage, chives. The rest of the [[Garden plan]] can wait. #garden'],
  ['Take the long way home', 'Saw the heron by the lock again', 'Already dark at five, but dry. #outside'],
  ['Finish the report before lunch', 'Sent at 11:50', 'Slept badly and still got it done. #work #sleep'],
  ['Put the phone in another room', 'Until four o’clock', 'Reached for it at least ten times. #focus'],
  ['Make time for music', 'Practised the hard part twenty times', 'The bit before the key change finally sits. #music'],
  ['Start the day without news', 'Made it to nine', 'Breakfast by the window instead. #daylight #rest'],
];
const WEEKENDS = [
  ['Make a list of books for winter', 'Six books, no duty reads', 'Two novels, one about trees, one about tides, a cookbook and the one Noor keeps quoting. #reading', 'Reading list'],
  ['Plan the garden for spring', 'Sketched three raised beds', 'Beans along the fence, herbs by the kitchen door, and a bench in the corner that still gets sun in November.\nSeeds to order in January. #garden', 'Garden plan'],
  ['Do nothing useful until noon', 'Managed until half past eleven', 'Coffee, paper, rain on the window. #rest'],
  ['Visit the market early', 'Found the good bread', 'Cheese, bread, and far too many clementines. #food #outside'],
  ['Long walk with Noor', 'Fourteen kilometres through the dunes', 'Talked about the [[Garden plan]] the whole way back. #outside #family'],
  ['Fix the leaking tap', 'It no longer drips', 'One washer, forty cents, three videos. #home'],
  ['Call Mum', 'Called for an hour', 'She wants to help with the [[Garden plan]] in March. #family'],
  ['Rest, no laptop', 'The laptop stayed in its bag', 'Slept in the afternoon. Needed it. #rest #sleep'],
  ['Bake something for the neighbours', 'Apple cake, still warm', 'The whole stairwell smelled of cinnamon. #food #home'],
  ['Get the bikes ready for winter', 'New lights on both', 'Finished just before dark. #home #daylight'],
];
const ABOUT_EVENTS = {
  dentist: ['Go to the dentist without putting it off', 'No cavities', 'Dreaded it all week and it took twelve minutes. Next one is in June. #health'],
  dinner: ['Be on time for dinner with Noor', 'Was early for once', 'The small place by the bridge. We made a plan for the holidays, and I told her about [[What gives me energy]]. #family #food'],
};

/** Repeatable random numbers, so the demo looks the same each time. */
function randomSource(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seed(db, now = new Date(), bcryptRounds = 12) {
  const random = randomSource(21);
  const score = (value) => Math.min(5, Math.max(1, Math.round(value)));
  const clock = (hour, spread) => {
    const minutes = Math.round(hour * 60 + (random() - 0.5) * spread);
    return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  };
  const today = localDate(now, PLACE.timezone);
  const start = addDays(today, -DAYS);
  const passwordHash = bcrypt.hashSync(DEMO.password, bcryptRounds);

  return db.transaction(() => {
    db.prepare('DELETE FROM users WHERE email = ?').run(DEMO.email);
    const userId = db.prepare(`INSERT INTO users (email, password_hash, display_name, lat, lon, timezone, created_at)
      VALUES (?, ?, 'Robin (demo)', ?, ?, ?, ?)`)
      .run(DEMO.email, passwordHash, PLACE.lat, PLACE.lon, PLACE.timezone, toInstant(start, '07:00', PLACE.timezone).toISOString()).lastInsertRowid;

    const insertEvent = db.prepare(`INSERT INTO events (user_id, date, time, title, source, ics_uid, ics_key, created_at)
      VALUES (@userId, @date, @time, @title, @source, @uid, @key, @now)`);
    const addEvent = (offset, time, title, uid = null) => {
      const date = addDays(today, offset);
      return insertEvent.run({
        userId, date, time, title, uid, source: uid ? 'ics' : 'manual', key: uid && JSON.stringify([uid, date, 0]), now: now.toISOString(),
      }).lastInsertRowid;
    };
    // Appointments that would not be made for a weekend move to the Friday before.
    const onWorkday = (offset) => offset - Math.max(0, weekday(addDays(today, offset)) - 4);
    const dentist = onWorkday(-8);
    const events = { [dentist]: ['dentist', addEvent(dentist, '15:30', 'Dentist')], [-3]: ['dinner', addEvent(-3, '19:00', 'Dinner with Noor')] };
    addEvent(-16, '20:15', 'Cinema');
    addEvent(0, '16:00', 'Pick up parcel');
    addEvent(onWorkday(5), '10:00', 'Car to the garage');
    addEvent(9, null, 'Sam’s birthday');
    for (let offset = -35; offset <= 35; offset += 1) {
      if (weekday(addDays(today, offset)) === 1) addEvent(offset, '19:30', 'Choir rehearsal', 'demo-choir');
    }
    addEvent(onWorkday(-12), '09:30', 'Quarterly review', 'demo-review');
    addEvent(onWorkday(7), '13:00', 'Team lunch', 'demo-lunch');

    const insertEntry = db.prepare(`INSERT INTO entries (user_id, date, kind, mood, energy, sleep_hours, intention,
        rating, win, title, note, intention_done, event_id, created_at, updated_at)
      VALUES (@userId, @date, @kind, @mood, @energy, @sleep, @intention, @rating, @win, @title, @note, @done, @eventId, @at, @at)`);
    const blank = { mood: null, energy: null, sleep: null, intention: null, rating: null, win: null, title: null, note: null, done: null, eventId: null };
    const addEntry = (date, kind, time, fields) => {
      const at = toInstant(date, time, PLACE.timezone);
      if (at > now) return;
      insertEntry.run({ ...blank, ...fields, userId, date, kind, at: at.toISOString() });
    };

    const lengths = [dayLength(start, PLACE), dayLength(today, PLACE)];
    const middle = (lengths[0] + lengths[1]) / 2;
    const spread = Math.abs(lengths[0] - lengths[1]) / 2 || 1;
    let workday = 0;
    let weekend = 0;

    for (let offset = -DAYS; offset <= 0; offset += 1) {
      const date = addDays(today, offset);
      const isWeekend = weekday(date) >= 5;
      const [about, eventId = null] = events[offset] ?? [];
      const [intention, win, note, title = null] = about ? ABOUT_EVENTS[about]
        : isWeekend ? WEEKENDS[weekend++ % WEEKENDS.length] : WORKDAYS[workday++ % WORKDAYS.length];

      // Longer days, weekends and sleep lift the mood a little, and chance does the rest.
      const light = (dayLength(date, PLACE) - middle) / spread;
      const sleep = Math.round((7.1 + (isWeekend ? 0.8 : 0) + (random() - 0.5) * 2.6) * 4) / 4;
      const base = 3.2 + light * 0.7 + (isWeekend ? 0.7 : 0) - (weekday(date) === 0 ? 0.6 : 0) + (sleep - 7.2) * 0.4;
      const mood = score(base + (random() - 0.5) * 2.6);
      const energy = score(base - 0.2 + (sleep - 7.2) * 0.5 + (random() - 0.5) * 2.4);
      const rating = score(mood * 0.6 + 1.2 + (random() - 0.5) * 3.8);

      addEntry(date, 'morning', clock(isWeekend ? 8.6 : 7.1, 60), { mood, energy, sleep, intention });
      // Today's wrap-up is left for whoever tries the demo, and one evening was skipped
      // (unless other notes link to it).
      if (offset === 0 || (offset === -19 && !title)) continue;
      addEntry(date, 'evening', clock(22, 110), {
        rating, win, note, title, eventId, done: rating >= 4 ? 'yes' : rating >= 3 ? 'partly' : random() < 0.5 ? 'partly' : 'no',
      });
    }
    noteIndex(db).rebuild(userId);
    return userId;
  })();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const db = openDb(DB_FILE);
  seed(db);
  db.close();
  console.log(`Demo account ready, with ${DAYS} days of invented entries.\n\n  Email:    ${DEMO.email}\n  Password: ${DEMO.password}\n\nStart HELIOS with: npm start`);
}
