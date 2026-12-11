//
// Checks on index.html that the pure-function tests can't see. Plain text
// matching keeps this free of a DOM dependency.
//
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

import { KM_PER_MILE, splits } from '../public/js/pace.js';
import { keysFor } from '../public/js/i18n.js';

const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const mainJs = await readFile(new URL('../public/js/main.js', import.meta.url), 'utf8');

function tagWithId(id) {
  const match = html.match(new RegExp(`<[^>]*\\bid="${id}"[^>]*>`));
  assert.ok(match, `#${id} exists`);
  return match[0];
}

test('the hours slider reaches the ceiling main.js clamps to', () => {
  const max = Number(tagWithId('hourSlide').match(/\bmax="(\d+)"/)[1]);
  const ceiling = Number(mainJs.match(/const MAX_HOURS = (\d+);/)[1]);
  assert.equal(max, ceiling);
  assert.ok(max >= 36, '100-mile cutoffs fit');
});

// Regression: these updated on every slider tick and flooded screen readers.
test('the result values are not live regions', () => {
  assert.doesNotMatch(tagWithId('TimeValue'), /aria-live/);
  assert.doesNotMatch(tagWithId('PaceValue'), /aria-live/);
});

test('a separate polite region announces the settled result', () => {
  assert.match(tagWithId('resultAnnouncer'), /aria-live="polite"/);
});

// Presets carry both distances; they must describe the same race.
test('every preset distance is the same race in miles and kilometres', () => {
  const presets = [...html.matchAll(/data-mi="([\d.]+)"\s+data-km="([\d.]+)"/g)];
  assert.equal(presets.length, 9);
  for (const [, mi, km] of presets) {
    assert.ok(Math.abs(Number(mi) * KM_PER_MILE - Number(km)) < 0.01, `${mi} mi vs ${km} km`);
  }
});

test('every split strategy is one the split model accepts', () => {
  const select = html.match(/<select id="splitStrategy">([\s\S]*?)<\/select>/)[1];
  const values = [...select.matchAll(/value="(-?[\d.]+)"/g)].map((m) => Number(m[1]));
  assert.ok(values.some((v) => v < 0), 'offers a fade');
  for (const value of values) assert.ok(splits(480, 26.2188, { negativeSplit: value }).length > 0);
});

// A string looked up in JS but missing from the table shows up as its raw key.
test('every string main.js asks for exists', () => {
  const english = new Set(keysFor('en'));
  const used = [...mainJs.matchAll(/\bt\(\s*'([\w.]+)'/g)].map((m) => m[1]);
  assert.ok(used.length > 20);
  for (const key of used) assert.ok(english.has(key), key);
});

// A module the service worker doesn't cache breaks the app offline.
test('the service worker caches every script module', async () => {
  const sw = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8');
  const modules = (await readdir(new URL('../public/js/', import.meta.url))).filter((f) =>
    f.endsWith('.js'),
  );
  for (const file of modules) assert.ok(sw.includes(`'js/${file}'`), file);
});
