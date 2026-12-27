import test from 'node:test';
import assert from 'node:assert/strict';
import { Element, makeBooksView } from './books-view-helper.mjs';

const entries = {
  0: { uid: 0, comment: 'North', key: ['winter'] },
  1: { uid: 1, comment: 'South', key: ['summer'] },
};

test('a hidden primary header never builds a list for a direct target', async () => {
  const { slice, runtime } = await makeBooksView();
  runtime.isPrimaryBookHidden = name => name === 'A';
  await slice.renderBook('A', null, { entries });
  const { dom } = runtime.cache.A;
  assert.equal(dom.root.classList.contains('stwid--filter-visibility'), true);
  dom.entryList.classList.remove('stwid--state-collapsed');
  await slice.updateEntryDemand();
  assert.deepEqual(Object.keys(dom.entry), []);
  assert.equal(await slice.ensureBookRows('A', { priorityUid: 0 }), false);
  assert.equal(dom.root.classList.contains('stwid--filter-visibility'), true);
  assert.deepEqual(Object.keys(dom.entry), []);
  await slice.updateEntryDemand();
  assert.deepEqual(Object.keys(dom.entry), []);
});

test('a query-hidden target cannot trigger expansion of a Full list', async () => {
  const { slice, runtime, listState } = await makeBooksView();
  await slice.renderBook('A', null, { entries });
  const { dom } = runtime.cache.A;
  listState.searchEntriesInput = { checked: true };
  listState.searchInput = { value: 'winter' };
  assert.equal(slice.matchesEntry('A', 0), true);
  assert.equal(slice.matchesEntry('A', 1), false);
  assert.equal(await slice.ensureBookRows('A', { priorityUid: 1 }), false);
  assert.equal(dom.entryList.classList.contains('stwid--state-collapsed'), true);
  assert.deepEqual(Object.keys(dom.entry), []);
  dom.name.click();
  assert.equal(await slice.ensureBookRows('A', { priorityUid: 0 }), true);
  assert.deepEqual(dom.entryList.children, [dom.entry[0].root, dom.entry[1].root]);
  assert.equal(dom.entry[1].root.classList.contains('stwid--filter-query'), true);
});

test('sort changes during expansion are applied before publishing the detached list', async () => {
  const gate = Promise.withResolvers();
  let direction = 'ascending';
  const { slice, runtime } = await makeBooksView({
    checkpoint: () => gate.promise,
    getBookSortChoice: () => ({ sort: 'uid', direction }),
  });
  runtime.sortEntries = (items, _, order) => order === 'descending' ? items.reverse() : items;
  await slice.renderBook('A', null, { entries });
  runtime.cache.A.dom.name.click();
  const building = slice.ensureBookRows('A');
  direction = 'descending';
  gate.resolve();
  assert.equal(await building, true);
  assert.deepEqual(runtime.cache.A.dom.entryList.children.map((row) => row.dataset.uid), ['1', '0']);
});

test('a newly excluded book cannot publish an in-flight Full list for a direct target', async () => {
  const gate = Promise.withResolvers();
  const { slice, runtime } = await makeBooksView({ checkpoint: () => gate.promise });
  await slice.renderBook('A', null, { entries });
  const { dom } = runtime.cache.A;
  dom.name.click();
  const building = slice.ensureBookRows('A', { priorityUid: 0 });
  dom.root.classList.add('stwid--filter-visibility');
  await slice.updateEntryDemand();
  gate.resolve();
  assert.equal(await building, false);
  assert.deepEqual(Object.keys(dom.entry), []);
  assert.equal(dom.entryList.children.length, 0);
});

test('expansion publishes one populated list and both header controls follow it across remounts', async () => {
  const { slice, runtime } = await makeBooksView();
  runtime.sortEntries = (items) => items.reverse();
  runtime.registerSearchRows = () => assert.fail('Unfiltered rows need no search scan');
  await slice.renderBook('A', null, { entries });
  const dom = runtime.cache.A.dom;
  const original = dom.entryList;
  const header = dom.root.children[0];
  original.setAttribute('aria-label', 'Book A');
  original.replaceWith = (next) => {
    assert.equal(next.isConnected, false);
    assert.deepEqual(next.children.map((row) => row.dataset.uid), ['1', '0']);
    Element.prototype.replaceWith.call(original, next);
  };

  dom.name.click();
  await slice.updateEntryDemand();
  assert.equal(original.isConnected, false);
  assert.deepEqual(dom.root.children, [header, dom.entryList]);
  assert.deepEqual(dom.entryList.children, [dom.entry[1].root, dom.entry[0].root]);
  assert.equal(dom.entryList.classList.contains('stwid--entry-list'), true);
  assert.equal(dom.entryList.getAttribute('aria-label'), 'Book A');
  assert.equal(dom.entryList.getAttribute('aria-busy'), null);
  for (const control of [dom.collapseToggle, dom.name]) {
    const previous = dom.entryList;
    control.click();
    await slice.updateEntryDemand();
    assert.equal(previous.children.length, 0);
    control.click();
    await slice.updateEntryDemand();
    assert.notEqual(dom.entryList, previous);
    assert.equal(dom.entryList.children.length, 2);
  }
});

test('a Full expansion checks the latest search when it publishes', async () => {
  const pause = Promise.withResolvers();
  const { slice, runtime, listState } = await makeBooksView({ checkpoint: () => pause.promise });
  await slice.renderBook('A', null, { entries });
  const book = runtime.cache.A;
  const { dom } = book;
  dom.name.click();
  const initial = dom.entryList;
  const building = slice.ensureBookRows('A');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(initial.getAttribute('aria-busy'), 'true');
  listState.searchEntriesInput = { checked: true };
  listState.searchInput = { value: 'WINTER' };
  let registered;
  runtime.registerSearchRows = (world) => { registered = world.dom.entryList; };
  pause.resolve();
  assert.equal(await building, true);
  assert.equal(registered, dom.entryList);
  assert.equal(dom.entryList.classList.contains('stwid--state-collapsed'), false);
  assert.equal(dom.entry[0].root.classList.contains('stwid--filter-query'), false);
  assert.equal(dom.entry[1].root.classList.contains('stwid--filter-query'), true);
  dom.collapseToggle.click();
  await slice.updateEntryDemand();
  assert.equal(dom.entryList.children.length, 0);
});

test('a superseded list cannot replace its successor or clear its busy indicator', async () => {
  const pause = Promise.withResolvers();
  const { slice, runtime } = await makeBooksView({ checkpoint: () => pause.promise });
  await slice.renderBook('A', null, { entries });
  const dom = runtime.cache.A.dom;
  dom.name.click();
  const building = slice.ensureBookRows('A');
  const successor = new Element();
  successor.setAttribute('aria-busy', 'true');
  dom.entryList.replaceWith(successor);
  dom.entryList = successor;
  pause.resolve();
  assert.equal(await building, false);
  assert.equal(successor.isConnected, true);
  assert.equal(successor.getAttribute('aria-busy'), 'true');
  assert.equal(successor.children.length, 0);
  assert.deepEqual(Object.keys(dom.entry), []);
});
