import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

const zones = JSON.parse(fs.readFileSync(new URL('../src/client/public/data/zones.json', import.meta.url), 'utf8'));

test('timezones have a place, under their old names too', () => {
  assert.deepEqual(zones['Europe/Amsterdam'], [52.4, 4.9]);
  assert.deepEqual(zones['Asia/Calcutta'], zones['Asia/Kolkata']);
  for (const [name, [lat, lon]] of Object.entries(zones)) assert.ok(Math.abs(lat) <= 90 && Math.abs(lon) <= 180, name);
  // A newer Node can know a zone that the list does not have yet, so a few may be missing.
  const missing = Intl.supportedValuesOf('timeZone').filter((zone) => zone.includes('/') && !zone.startsWith('Etc/') && !zones[zone]);
  assert.ok(missing.length < 5, missing.join(', '));
});
