import test from 'node:test';
import assert from 'node:assert/strict';
import { RowHeights } from '../src/shared/row-window.js';
import { Settings } from '../src/shared/settings.js';

test('row offsets and their inverse are exact at fractional row boundaries', () => {
  const keys = ['a', 'b', 'c', 'd', 'e'];
  const heights = new RowHeights(keys, new Map([['b', 250.25]]), 40);
  assert.equal(heights.offset(5), 410.25);
  assert.equal(heights.at(-1), 0);
  assert.equal(heights.at(40), 1);
  assert.equal(heights.at(290.24), 1);
  assert.equal(heights.at(290.25), 2);
  assert.equal(heights.at(500), 4);
  heights.measure(1, 39.75);
  heights.measure(3, 0);
  assert.equal(heights.offset(5), 199.75);
  assert.equal(heights.at(79.75), 2);
  assert.equal(new RowHeights([], new Map(), 40).at(0), -1);
});

test('height corrections remain consistent through a large mixed-height list', () => {
  const sizes = Array(4000).fill(70);
  const heights = new RowHeights(sizes, new Map(), 70);
  for (let i = 0; i < sizes.length; i += 5) heights.measure(i, sizes[i] = 125 + i % 139);
  let sum = 0;
  sizes.forEach((size, i) => {
    assert.equal(heights.offset(i), sum);
    assert.equal(heights.at(sum), i);
    assert.equal(heights.at(sum + size - 0.01), i);
    sum += size;
  });
  assert.equal(heights.offset(sizes.length), sum);
});

test('rendering preferences validate independently and survive serialization', t => {
  const extensionSettings = { worldInfoDrawer: { managerRendering: 'full', drawerRendering: 'invalid', showAllRows: true } };
  globalThis.SillyTavern = { getContext: () => ({ extensionSettings }) };
  t.after(() => { delete globalThis.SillyTavern; });
  const saved = JSON.parse(JSON.stringify(new Settings()));
  assert.equal(saved.managerRendering, 'full');
  assert.equal(saved.drawerRendering, 'auto');
  assert.equal('showAllRows' in saved, false);
  extensionSettings.worldInfoDrawer = { ...saved, drawerRendering: 'full' };
  assert.equal(new Settings().drawerRendering, 'full');
});
