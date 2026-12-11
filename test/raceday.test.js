import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  gelTimes,
  gelsPerSplit,
  heatFactor,
  fahrenheitToCelsius,
  hillSeconds,
  adjustedTime,
} from '../public/js/raceday.js';
import { parseClock, paceFromTime, splits } from '../public/js/pace.js';

const minutes = (m) => m * 60;

test('gels are spaced to hit the hourly carb target', () => {
  // 60 g/h with 25 g gels is one every 25 minutes.
  const times = gelTimes(parseClock('3:30:00'), { carbsPerHour: 60, gramsPerGel: 25 });
  assert.equal(times[0], minutes(25));
  assert.equal(times[1], minutes(50));
  // Up to 3:15, then nothing in the last 15 minutes.
  assert.equal(times.length, 7);
  assert.equal(times.at(-1), minutes(175));
});

test('no fuel for a race under an hour', () => {
  assert.deepEqual(gelTimes(parseClock('45:00')), []);
});

test('gelTimes refuses nonsense settings', () => {
  assert.deepEqual(gelTimes(parseClock('3:30:00'), { carbsPerHour: 0 }), []);
  assert.deepEqual(gelTimes(parseClock('3:30:00'), { gramsPerGel: -5 }), []);
  assert.deepEqual(gelTimes(NaN), []);
});

test('each gel lands in exactly one split row', () => {
  const total = parseClock('3:30:00');
  const rows = splits(paceFromTime(total, 26.2), 26.2);
  const times = gelTimes(total);
  const counts = gelsPerSplit(rows, times);
  assert.equal(counts.length, rows.length);
  assert.equal(counts.reduce((a, b) => a + b, 0), times.length);
  // 25 min at 8:01/mi falls in mile 4.
  assert.equal(counts.indexOf(1), 3);
});

test('heat costs about 2% per 5°C above 15°C, nothing below', () => {
  assert.equal(heatFactor(10), 1);
  assert.equal(heatFactor(15), 1);
  assert.ok(Math.abs(heatFactor(20) - 1.02) < 1e-12);
  assert.ok(Math.abs(heatFactor(30) - 1.06) < 1e-12);
  assert.equal(heatFactor(undefined), 1);
  assert.equal(heatFactor(NaN), 1);
});

test('fahrenheitToCelsius', () => {
  assert.equal(fahrenheitToCelsius(59), 15);
  assert.equal(fahrenheitToCelsius(32), 0);
});

test('climbing costs time, descending gives some of it back', () => {
  // 5:00/km is 0.3 s per metre. 100 m up costs 330 m of flat: 99 s.
  const total = parseClock('3:30:00');
  const meters = total / 0.3;
  assert.ok(Math.abs(hillSeconds(total, meters, { gainMeters: 100 }) - 99) < 1e-9);
  // Coming back down refunds 180 m worth: 54 s. A loop still costs 45 s.
  assert.ok(
    Math.abs(hillSeconds(total, meters, { gainMeters: 100, lossMeters: 100 }) - 45) < 1e-9,
  );
  assert.equal(hillSeconds(total, meters, { gainMeters: -50 }), 0);
});

test('adjustedTime combines hills and heat, flat and cool is unchanged', () => {
  const total = parseClock('3:30:00');
  assert.equal(adjustedTime(total, 42195), total);
  assert.equal(adjustedTime(total, 42195, { tempC: 25 }), total * 1.04);

  const both = adjustedTime(total, 42195, { tempC: 25, gainMeters: 200, lossMeters: 200 });
  const hillsOnly = adjustedTime(total, 42195, { gainMeters: 200, lossMeters: 200 });
  assert.ok(Math.abs(both - hillsOnly * 1.04) < 1e-9, 'heat applies to the hilly time');
});

test('a steep net-downhill course never claims more than 10% off', () => {
  const total = parseClock('3:30:00');
  assert.equal(adjustedTime(total, 42195, { lossMeters: 5000 }), total * 0.9);
  assert.equal(adjustedTime(0, 42195), null);
});
