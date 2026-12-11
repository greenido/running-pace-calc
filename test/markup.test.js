//
// Checks on index.html that the pure-function tests can't see. Plain text
// matching keeps this free of a DOM dependency.
//
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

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
