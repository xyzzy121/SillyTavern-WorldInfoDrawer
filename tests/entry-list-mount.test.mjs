import test from 'node:test';
import assert from 'node:assert/strict';
import { Element, makeBooksView } from './books-view-helper.mjs';

const entries = {
  0: { uid: 0, comment: 'North', key: ['winter'] },
  1: { uid: 1, comment: 'South', key: ['summer'] },
};

test('a primary header starts filtered and a forced editor mount keeps the book hidden', async () => {
  const { slice, runtime } = await makeBooksView();
  runtime.isPrimaryBookHidden = name => name === 'A';
  await slice.renderBook('A', null, { entries });
  const { dom } = runtime.cache.A;
  assert.equal(dom.root.classList.contains('stwid--filter-visibility'), true);
  dom.entryList.classList.remove('stwid--state-collapsed');
  await slice.updateEntryDemand();
  assert.deepEqual(Object.keys(dom.entry), []);
  assert.equal(await slice.ensureBookRows('A', { force: true }), true);
  assert.equal(dom.root.classList.contains('stwid--filter-visibility'), true);
  assert.deepEqual(Object.keys(dom.entry), ['0', '1']);
  await slice.updateEntryDemand();
  assert.deepEqual(Object.keys(dom.entry), []);
});

test('a cold jump sizes the editor with the completed list detached, then publishes the same row once', async () => {
  const { slice, runtime } = await makeBooksView();
  const render = runtime.renderEntry;
  const rendered = [];
  runtime.renderEntry = (entry, name, before, options) => {
    rendered.push(entry.uid);
    return render(entry, name, before, options);
  };
  await slice.renderBook('A', null, { entries });
  const { dom } = runtime.cache.A;
  const opened = [];
  const mounted = await slice.ensureBookRows('A', {
    force: true,
    priorityUid: 1,
    onPriorityRow: async (row, isCurrent) => {
      assert.equal(isCurrent(), true);
      assert.deepEqual(rendered, [0, 1], 'there must be no more row batches after opening the editor');
      assert.equal(row.isConnected, false);
      assert.equal(row.dataset.uid, '1');
      row.classList.add('stwid--state-active');
      opened.push(row);
      return true;
    },
  });
  assert.equal(mounted, true);
  assert.deepEqual(rendered, [0, 1]);
  assert.equal(opened.length, 1);
  assert.equal(dom.entry[1].root, opened[0]);
  assert.equal(dom.entry[1].root.classList.contains('stwid--state-active'), true);
  assert.deepEqual(dom.entryList.children, [dom.entry[0].root, opened[0]]);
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
  const building = slice.ensureBookRows('A', { force: true });
  direction = 'descending';
  gate.resolve();
  assert.equal(await building, true);
  assert.deepEqual(runtime.cache.A.dom.entryList.children.map((row) => row.dataset.uid), ['1', '0']);
});

test('a replaced book invalidates the priority callback before it can publish old rows', async () => {
  const { slice, runtime } = await makeBooksView();
  await slice.renderBook('A', null, { entries });
  const previous = runtime.cache.A;
  let calls = 0;
  const result = await slice.ensureBookRows('A', {
    force: true,
    priorityUid: 0,
    onPriorityRow: async (row, isCurrent) => {
      calls++;
      assert.equal(row.dataset.uid, '0');
      assert.equal(isCurrent(), true);
      await slice.renderBook('A', null, { entries: {} });
      assert.equal(isCurrent(), false);
      return false;
    },
  });
  assert.equal(calls, 1);
  assert.equal(result, false);
  assert.equal(previous.dom.root.isConnected, false);
  assert.deepEqual(Object.keys(runtime.cache.A.dom.entry), []);
  assert.equal(runtime.cache.A.dom.entryList.children.length, 0);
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

test('a pinned expansion keeps the latest collapse state and search when it publishes', async () => {
  const pause = Promise.withResolvers();
  const { slice, runtime, listState } = await makeBooksView({ checkpoint: () => pause.promise });
  runtime.navigationBooks = new Set(['A']);
  await slice.renderBook('A', null, { entries });
  const book = runtime.cache.A;
  const { dom } = book;
  dom.name.click();
  const initial = dom.entryList;
  const building = slice.ensureBookRows('A');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(initial.getAttribute('aria-busy'), 'true');
  dom.collapseToggle.click();
  listState.searchEntriesInput = { checked: true };
  listState.searchInput = { value: 'WINTER' };
  let registered;
  runtime.registerSearchRows = (world) => { registered = world.dom.entryList; };
  pause.resolve();
  assert.equal(await building, true);
  assert.equal(registered, dom.entryList);
  assert.equal(dom.entryList.classList.contains('stwid--state-collapsed'), true);
  assert.equal(dom.entry[0].root.classList.contains('stwid--filter-query'), false);
  assert.equal(dom.entry[1].root.classList.contains('stwid--filter-query'), true);
  runtime.navigationBooks.clear();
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
