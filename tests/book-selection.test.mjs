import test from 'node:test';
import assert from 'node:assert/strict';
import { createBookSelection } from '../src/book-browser/book-list/book-selection.model.js';
import { createFolderAssignmentBatch } from '../src/book-browser/book-list/book-folders/book-folders.bulk-selection.js';

const row = (name, folder, matching = true) => ({ name, folder, matching });

test('ranges use displayed order across groups, keep exact names and skip filtered records in both directions', () => {
  const s = createBookSelection();
  const literal = '  <tag> "猫" O\'Brien 😀  ';
  s.rebuild([
    row('11', 'a'), row('2', 'a'), row('hidden', 'a', false),
    row('__proto__', 'b'), row('constructor', 'b'), row(literal), row('2'), row('end'),
  ]);
  assert.deepEqual(s.toggle('missing'), []);
  assert.deepEqual(s.toggle('hidden', true), []);
  assert.deepEqual(s.toggle('2'), ['2']);
  assert.deepEqual(s.toggle(literal, true), ['__proto__', 'constructor', literal]);
  assert.equal(s.groups.get('a').count, 1);
  assert.equal(s.groups.get('b').count, 2);
  assert.deepEqual(s.toggle('11', true), ['11']);
  assert.equal(s.anchor, '11');
  assert.equal(s.allChecked, false);
  assert.deepEqual(s.selectAll(), ['end']);
  assert.equal(s.allChecked, true);
  assert.equal(s.hiddenCount, 0);
  assert.deepEqual(s.toggleFolder('b'), ['__proto__', 'constructor']);
  assert.equal(s.groups.get('b').count, 0);
  assert.deepEqual(s.toggleFolder('missing'), []);
  assert.equal(s.clear().length, 4);
  assert.equal(s.selected.size, 0);
  assert.equal(s.anchor, null);
});

test('a filter changes scope, keeps hidden selections and drops a filtered range anchor', () => {
  const s = createBookSelection();
  s.rebuild([row('a', 'f'), row('b', 'f'), row('c', 'g'), row('d')]);
  s.toggle('b');
  s.rebuild([row('a', 'f'), row('b', 'f', false), row('c', 'g'), row('d')]);
  assert.equal(s.anchor, null);
  assert.equal(s.hiddenCount, 1);
  assert.deepEqual(s.toggle('d', true), ['d']);
  assert.deepEqual(s.toggleFolder('f'), ['a']);
  assert.deepEqual(s.toggleFolder('f'), ['a']);
  assert.deepEqual(s.selected, new Set(['b', 'd']));
  assert.deepEqual(s.selectAll(), ['a', 'c']);
  assert.equal(s.allChecked, true);
  s.rebuild([row('b', 'new'), row('c', 'new'), row('d', null, false)]);
  assert.equal(s.selected.has('a'), false);
  assert.equal(s.groups.get('new').count, 2);
  assert.equal(s.hiddenCount, 1);
  s.discard('b');
  assert.equal(s.groups.get('new').count, 1);
  assert.equal(s.hiddenCount, 1);
  s.clear();
  assert.equal(s.hiddenCount, 0);
  assert.equal(s.groups.get('new').count, 0);
});

test('select all includes the full library even when only a handful of rows would fit the screen', () => {
  const s = createBookSelection();
  const rows = Array.from({ length: 5000 }, (_, i) => row(String(i), i % 2 ? 'odd' : 'even', i % 5 !== 0));
  s.rebuild(rows);
  s.toggle('1');
  assert.equal(s.toggle('4999', true).length, 3999);
  assert.equal(s.groups.get('even').count, 2000);
  assert.equal(s.groups.get('odd').count, 2000);
  assert.equal(s.allChecked, true);
  s.rebuild(rows.map(item => ({ ...item, matching: false })));
  assert.equal(s.hiddenCount, 4000);
  assert.equal(s.allChecked, true);
  assert.deepEqual(s.selectAll(), []);
  assert.equal(s.clear().length, 4000);
  assert.equal(s.hiddenCount, 0);
});

test('moving the selection updates live counters, excludes skips from progress and leaves failures retryable', async () => {
  const selection = createBookSelection();
  const names = ['a', 'b', 'c', 'd', 'e'];
  selection.rebuild(names.map(name => row(name, 'f')));
  selection.selectAll();
  selection.rebuild(names.map(name => row(name, 'f', name !== 'b')));
  const cache = Object.fromEntries(names.map(name => [name, { metadata: { folder: name === 'd' ? 'TARGET' : 'f' } }]));
  const writes = [];
  const progress = [];
  let refreshes = 0;
  const batch = createFolderAssignmentBatch({
    selection, cache, folderName: 'Target', getWorldNames: () => names,
    isPrimaryBookHidden: name => name === 'c',
    setBookFolder: async name => { writes.push(name); return name !== 'b' || writes.length > 3; },
    refreshList: () => { refreshes++; },
    onProgress: (n, total) => progress.push([n, total]),
  });
  const result = await batch.submit();
  assert.deepEqual(progress, [[1, 3], [2, 3], [3, 3]]);
  assert.deepEqual(result.moved, ['a', 'e']);
  assert.deepEqual(result.skipped, ['c', 'd']);
  assert.deepEqual(result.failed, ['b']);
  assert.equal(selection.groups.get('f').count, 0);
  assert.equal(selection.hiddenCount, 1);
  assert.deepEqual([...selection.selected], ['b']);
  assert.equal(refreshes, 1);
  assert.deepEqual((await batch.submit()).moved, ['b']);
  assert.deepEqual(writes, ['a', 'b', 'e', 'b']);
  assert.equal(selection.hiddenCount, 0);
  assert.equal(refreshes, 2);
});
