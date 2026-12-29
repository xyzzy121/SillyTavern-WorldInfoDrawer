import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBooksView } from './books-view-helper.mjs';
import { DRAWER_THRESHOLD } from '../src/shared/row-window.js';

const entries = (name, size) => Object.fromEntries(Array.from({ length: size }, (_, uid) => [
  uid, { uid, comment: `${name} #${uid}`, key: [uid === 0 || uid === size - 1 ? 'edge' : 'middle'] },
]));
const mounted = world => Object.values(world.dom.entry).map(entry => entry.root.dataset.uid);
const order = world => world.dom.entryList.children.filter(row => row.dataset.uid != null).map(row => row.dataset.uid);

test('combined expanded demand windows multiple small books and drops stale windows', async () => {
  const { slice, runtime } = await makeBooksView();
  const size = Math.ceil(DRAWER_THRESHOLD / 2);
  for (const name of ['A', 'B']) await slice.renderBook(name, null, { entries: entries(name, size) });
  const { A, B } = runtime.cache;
  A.dom.name.click();
  await slice.updateEntryDemand();
  assert.equal(mounted(A).length, size);
  B.dom.name.click();
  await slice.updateEntryDemand();
  assert.ok(mounted(A).length < 10);
  assert.ok(mounted(B).length < 10);
  assert.equal(A.rowRender.status, 'windowed');
  assert.equal(B.rowRender.status, 'windowed');
  const active = A.rowRender.window;
  const replaced = B.rowRender.window;
  await slice.renderBook('B', null, { entries: entries('Replacement', size) });
  await slice.updateEntryDemand();
  assert.equal(replaced.rows.size, 0, 'old cache references are released immediately');
  assert.ok(active.rows.size > 0);
  runtime.cache.B.dom.root.classList.add('stwid--filter-visibility');
  await slice.updateEntryDemand();
  assert.equal(mounted(runtime.cache.B).length, 0);
  assert.equal(active.rows.size, 0);
  assert.equal(mounted(A).length, size);
});

test('the complete order, search membership and mounted registry stay independent', async () => {
  const { slice, runtime, listState } = await makeBooksView();
  await slice.renderBook('A', null, { entries: entries('A', 1000) });
  const world = runtime.cache.A;
  world.dom.name.click();
  await slice.updateEntryDemand();
  const registry = world.dom.entry;
  assert.equal(world.rowRender.status, 'windowed');
  assert.equal(world.dom.entryList.getAttribute('role'), 'list');
  assert.equal(slice.matchesEntry('A', 0), true);
  assert.equal(slice.matchesEntry('A', 999), true);
  assert.equal(slice.matchesEntry('A', 1000), false);
  assert.equal(world.dom.entry[999], undefined);
  assert.equal(await slice.ensureBookRows('A', { priorityUid: 999 }), true);
  assert.equal(world.dom.entry, registry);
  assert.ok(registry['999']?.root?.isConnected);
  assert.equal(registry['0'], undefined);
  listState.searchEntriesInput = { checked: true };
  listState.searchInput = { value: 'EDGE' };
  await slice.updateEntryDemand();
  assert.deepEqual(order(world), ['0', '999']);
  assert.equal(slice.matchesEntry('A', 0), true);
  assert.equal(slice.matchesEntry('A', 500), false);
  assert.equal(world.rowRender.order.length, 1000);
  listState.searchInput.value = 'a';
  await slice.updateEntryDemand();
  assert.equal(slice.matchesEntry('A', 500), true, 'matching a book includes every entry');
  const current = world.rowRender.window;
  slice.invalidate();
  assert.equal(current.rows.size, 0);
  assert.deepEqual(mounted(world), []);
});

test('optimistic settings and host replacements keep search, current ordering and selection anchored by UID', async () => {
  let descending = false;
  const { slice, runtime, listState } = await makeBooksView({
    getBookSortChoice: () => ({ sort: 'uid', direction: descending ? 'descending' : 'ascending' }),
  });
  runtime.sortEntries = (entries, _, direction) => direction === 'descending' ? entries.reverse() : entries;
  await slice.renderBook('A', null, { entries: entries('A', 1000) });
  const world = runtime.cache.A;
  world.dom.name.click();
  listState.selectFrom = 'A';
  listState.selectLast = '499';
  listState.selectList = ['499', '500'];
  await slice.updateEntryDemand();
  listState.searchInput = { value: 'changed' };
  listState.searchEntriesInput = { checked: true };
  descending = true;
  world.entries = { ...world.entries, 500: { uid: 500, comment: 'Changed' }, 1500: { uid: 1500, comment: 'Changed' } };
  delete world.entries[499];
  world.rowRender.revision++;
  await slice.updateEntryDemand();
  assert.deepEqual(order(world), ['1500', '500']);
  assert.deepEqual([...listState.selectList], ['500']);
  assert.equal(listState.selectLast, null);
  world.dom.name.click();
  await slice.updateEntryDemand();
  assert.equal(mounted(world).length, 0);
  assert.deepEqual([...listState.selectList], ['500']);
  world.dom.name.click();
  await slice.updateEntryDemand();
  assert.deepEqual(order(world), ['1500', '500']);
});

test('a collapse and filter can supersede a paused Expand All without remounting stale windows', async () => {
  let resume;
  const pause = new Promise(resolve => { resume = resolve; });
  let announcePause;
  const paused = new Promise(resolve => { announcePause = resolve; });
  let checks = 0;
  const { slice, runtime } = await makeBooksView({
    checkpoint: () => {
      if (++checks !== 400) return null;
      announcePause();
      return pause;
    },
  });
  for (let i = 0; i < 500; ++i) {
    const name = 'Book ' + i;
    await slice.renderBook(name, null, { entries: entries(name, 2) });
    runtime.cache[name].dom.name.click();
  }
  const books = Object.values(runtime.cache);
  const expanding = slice.updateEntryDemand();
  assert.ok(await Promise.race([paused.then(() => true), expanding.then(() => false)]),
    'Expected an opportunity for input during Expand All');
  assert.equal(books[0].rowRender.status, 'windowed');
  assert.equal(books.at(-1).rowRender.status, 'unmounted');

  // With just the last book visible, the new scope fits without virtualization.
  books[0].dom.name.click();
  for (const world of books.slice(1, -1)) world.dom.root.classList.add('stwid--filter-query');
  await slice.updateEntryDemand();
  resume();
  await expanding;
  assert.ok(books.slice(0, -1).every(world => world.rowRender.status === 'unmounted'));
  assert.equal(books.at(-1).rowRender.status, 'mounted');
  assert.deepEqual(mounted(books.at(-1)), ['0', '1']);
});
