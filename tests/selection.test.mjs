import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../src/book-browser/book-list/book-list.world-entry.js', import.meta.url), 'utf8');
const module = new vm.SourceTextModule(source);
await module.link(() => new vm.SyntheticModule(['mirrorEntryFieldsToOriginalData', 'beginEntryNavigation', 'applyEntryToggleA11y', 'syncEntryToggleChecked'], function () {
  this.setExport('mirrorEntryFieldsToOriginalData', () => {});
  this.setExport('applyEntryToggleA11y', () => {});
  this.setExport('syncEntryToggleChecked', () => {});
  this.setExport('beginEntryNavigation', () => ({ isCurrent: () => true }));
}));
await module.evaluate();
const { selectEntryRange, setWorldEntryContext } = module.namespace;

const logicalBook = (rows, mounted = rows) => {
  const order = rows.map(row => row.dataset.uid);
  return {
    rowRender: { order, positions: new Map(order.map((uid, i) => [uid, i])) },
    dom: { entry: Object.fromEntries(mounted.map(root => [root.dataset.uid, { root }])) },
  };
};

test('range selection preserves logical order, existing selections, UID zero, and overlap', () => {
  const rows = Array.from({ length: 6 }, (_, uid) => ({ dataset: { uid: String(uid) } }));
  const selectedRows = [];
  const context = { selectList: ['5'], selectAdd: (row) => selectedRows.push(row) };
  setWorldEntryContext(context);
  selectEntryRange('3', '0', logicalBook(rows));
  selectEntryRange('2', '5', logicalBook(rows));
  assert.deepEqual(context.selectList, ['5', '0', '1', '2', '3', '4']);
  assert.deepEqual(selectedRows, [rows[0], rows[1], rows[2], rows[3], rows[4]]);
});

test('large range avoids repeated linear membership checks', () => {
  const rows = Array.from({ length: 10000 }, (_, uid) => ({ dataset: { uid: String(uid) } }));
  const selectList = ['0'];
  selectList.includes = () => { throw new Error('linear membership check'); };
  let added = 0;
  setWorldEntryContext({ selectList, selectAdd: () => { added += 1; } });
  selectEntryRange('0', '9999', logicalBook(rows, rows.slice(-3)));
  assert.equal(selectList.length, 10000);
  assert.equal(added, 3, 'only currently mounted rows get UI updates');
  assert.equal(selectList.at(-1), '9999');
});

test('a touch range includes only matching UIDs in the current order, preserving earlier hidden selections', () => {
  const rows = [6, 19, 42, 0, 3, 4, 11].map(uid => ({ dataset: { uid: String(uid) } }));
  const selected = [];
  const context = { selectList: ['19', '3'], selectAdd: row => selected.push(row.dataset.uid) };
  setWorldEntryContext(context);
  selectEntryRange('3', '6', logicalBook(rows, [rows[0], rows[1], rows[4]]),
    uid => ['6', '0', '3', '4'].includes(uid));
  assert.deepEqual(context.selectList, ['19', '3', '6', '0']);
  assert.deepEqual(selected, ['6'], 'only newly selected, mounted matches should repaint');
});

test('a deleted range anchor leaves the selection untouched', () => {
  const row = { dataset: { uid: '1' } };
  const context = { selectList: [], selectAdd: () => assert.fail('must not select') };
  setWorldEntryContext(context);
  selectEntryRange('42', '1', logicalBook([row]));
  assert.deepEqual(context.selectList, []);
});

async function selectionModule(state, warnings, errors) {
  const source = await readFile(new URL('../src/book-browser/book-list/book-list.selection-dnd.js', import.meta.url), 'utf8');
  const realm = vm.createContext({
    structuredClone, console: errors ? { error() {}, warn: assert.fail } : console,
    SillyTavern: { getContext: () => ({}) },
    toastr: { warning: text => warnings.push(text), error: errors ? text => errors.push(text) : assert.fail },
  });
  const dnd = new vm.SourceTextModule(source, { context: realm });
  await dnd.link(() => new vm.SyntheticModule(['resetSelectionMemory', 'maybeYieldToEventLoop'], function () {
    this.setExport('resetSelectionMemory', () => { state.selectList = null; });
    this.setExport('maybeYieldToEventLoop', () => Promise.resolve());
  }, { context: realm }));
  await dnd.evaluate();
  return dnd.namespace;
}

for (const copy of [false, true]) {
  test(`a ${copy ? 'copy' : 'partial move'} preserves the logical target list across offscreen changes`, async () => {
    const state = { selectFrom: 'A', selectList: ['0', '500', '999'], selectLast: '999' };
    const warnings = [];
    const dnd = await selectionModule(state, warnings);
    const books = {
      A: { entries: Object.fromEntries([0, 7, 500, 999].map(uid => [uid, { uid, comment: String(uid) }])) },
      B: { entries: {} },
    };
    const saves = [];
    const runtime = {
      dom: { books: { classList: { remove() {} }, querySelectorAll: () => [] } },
      loadWorldInfo: async name => books[name],
      createWorldInfoEntry(_, book) {
        const uid = Object.keys(book.entries).length;
        return book.entries[uid] = { uid };
      },
      deleteWorldInfoEntry(book, uid) {
        if (uid === '500') return false;
        return delete book.entries[uid];
      },
      saveWorldInfo: async name => { saves.push(name); },
      updateWIChange() {},
    };
    const slice = dnd.createSelectionDnDSlice({ runtime, listPanelState: state });
    const dropped = slice.onBookDropTargetDrop({ ctrlKey: copy, preventDefault() {} }, 'B');
    state.selectList.push('7');
    await dropped;
    assert.deepEqual(saves, copy ? ['B'] : ['B', 'A']);
    assert.deepEqual(Object.values(books.B.entries).map(entry => entry.comment), ['0', '500', '999']);
    if (copy) {
      assert.equal(state.selectList, null);
      assert.equal(Object.keys(books.A.entries).length, 4);
    } else {
      assert.deepEqual(Object.keys(books.A.entries), ['7', '500']);
      assert.deepEqual(state.selectList, ['500']);
      assert.equal(state.selectLast, '500');
      assert.equal(warnings.length, 1);
    }
  });
}

test('the picker refuses missing or hidden books even when visibility changes during a load', async () => {
  const state = { selectFrom: 'A', selectList: ['0'] };
  const errors = [];
  const dnd = await selectionModule(state, [], errors);
  let hidden = 'A';
  const loads = [];
  const runtime = {
    isPrimaryBookHidden: name => name === hidden,
    getWorldNames: () => ['A', 'B'],
    loadWorldInfo: async name => {
      loads.push(name);
      if (name === 'B') hidden = 'B';
      return { entries: { 0: { uid: 0 } } };
    },
    saveWorldInfo: assert.fail,
    createWorldInfoEntry: assert.fail,
  };
  const { moveOrCopySelectedEntriesToBook: transfer } = dnd.createSelectionDnDSlice({ runtime, listPanelState: state });
  await transfer('B', true);
  hidden = 'B';
  await transfer('B', false);
  hidden = null;
  await transfer('removed', false);
  assert.deepEqual(loads, []);
  await transfer('B', false);
  assert.deepEqual(loads, ['A', 'B']);
  assert.equal(errors.length, 4);
  for (const error of errors) assert.match(error, /no longer available/);
  assert.deepEqual(state.selectList, ['0']);
});

test('a move rolls back a saved destination when the source becomes ineligible before its save', async () => {
  const state = { selectFrom: 'A', selectList: ['0'] };
  const errors = [];
  const dnd = await selectionModule(state, [], errors);
  const books = { A: { entries: { 0: { uid: 0, comment: 'keep' } } }, B: { entries: {} } };
  const original = structuredClone(books);
  const saves = [];
  const runtime = {
    isPrimaryBookHidden: name => name === 'A' && saves.length > 0,
    loadWorldInfo: async name => books[name],
    createWorldInfoEntry: (_, book) => book.entries[1] = { uid: 1 },
    deleteWorldInfoEntry: (book, uid) => delete book.entries[uid],
    saveWorldInfo: async (name, data) => saves.push([name, Object.keys(data.entries)]),
    updateWIChange() {},
  };
  const slice = dnd.createSelectionDnDSlice({ runtime, listPanelState: state });
  await slice.moveOrCopySelectedEntriesToBook('B', false);
  assert.deepEqual(saves, [['B', ['1']], ['B', []]]);
  assert.deepEqual(books, original);
  assert.deepEqual(state.selectList, ['0']);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /no longer available/);
});

test('rendered row selection and dragging follow a committed UID remap', async () => {
  class Element {
    children = [];
    dataset = {};
    listeners = new Map();
    attributes = new Map();
    classList = { add() {}, remove() {} };
    append(...nodes) { this.children.push(...nodes); }
    addEventListener(type, callback) { this.listeners.set(type, callback); }
    setAttribute(name, value) { this.attributes.set(name, value); }
  }
  const realm = vm.createContext({ document: { createElement: () => new Element(), querySelector: () => null } });
  const rowsModule = new vm.SourceTextModule(source, { context: realm });
  await rowsModule.link(() => new vm.SyntheticModule(['mirrorEntryFieldsToOriginalData', 'beginEntryNavigation', 'applyEntryToggleA11y', 'syncEntryToggleChecked'], function () {
    this.setExport('mirrorEntryFieldsToOriginalData', () => {});
    this.setExport('applyEntryToggleA11y', () => {});
    this.setExport('syncEntryToggleChecked', () => {});
    this.setExport('beginEntryNavigation', () => ({ isCurrent: () => true }));
  }, { context: realm }));
  await rowsModule.evaluate();
  const entry = { uid: 0, comment: 'Renumber', key: [] };
  const world = { entries: { 0: entry }, dom: { entry: {}, entryList: new Element() } };
  const selected = [];
  const context = {
    cache: { A: world }, dom: { books: new Element() },
    selectFrom: 'A', selectList: [], selectAdd: (row) => selected.push(row),
  };
  rowsModule.namespace.setWorldEntryContext(context);
  const row = await rowsModule.namespace.renderEntry(entry, 'A');
  entry.uid = 77;
  row.dataset.uid = '77';
  world.entries = { 77: entry };
  world.dom.entry = { 77: world.dom.entry[0] };
  row.children[0].listeners.get('click')({ preventDefault() {}, stopPropagation() {} });
  assert.deepEqual(context.selectList, ['77']);
  assert.equal(selected[0], row);
  row.listeners.get('pointerdown')({ button: 0 });
  assert.equal(row.attributes.get('draggable'), 'true');
  row.listeners.get('dragstart')({ preventDefault: () => assert.fail('remapped selected row must drag'), dataTransfer: { setData() {} } });
  assert.equal(context.dom.books.stwidDragEntryBook, 'A');
  row.listeners.get('dragend')();
  assert.equal(context.dom.books.stwidDragEntryBook, null);
});

test('mounted row actions resolve replacement data and a later remapped UID at event time', async () => {
  class Element {
    children = [];
    dataset = {};
    listeners = new Map();
    classList = { add() {}, remove() {}, toggle() {} };
    append(...nodes) { this.children.push(...nodes); }
    addEventListener(type, callback) { this.listeners.set(type, callback); }
    setAttribute() {}
    cloneNode() { return new Element(); }
  }
  const realm = vm.createContext({ document: { createElement: () => new Element(), querySelector: () => new Element() } });
  const rowsModule = new vm.SourceTextModule(source, { context: realm });
  const mirrored = [];
  await rowsModule.link(() => new vm.SyntheticModule(['mirrorEntryFieldsToOriginalData', 'beginEntryNavigation', 'applyEntryToggleA11y', 'syncEntryToggleChecked'], function () {
    this.setExport('mirrorEntryFieldsToOriginalData', (_, entry) => mirrored.push(entry));
    this.setExport('applyEntryToggleA11y', () => {});
    this.setExport('syncEntryToggleChecked', () => {});
    this.setExport('beginEntryNavigation', () => ({ isCurrent: () => true, finish() {} }));
  }, { context: realm }));
  await rowsModule.evaluate();
  const original = { uid: 0, comment: 'Original object', key: [], disable: false, constant: false, vectorized: false };
  const world = { entries: { 0: original }, dom: { entry: {}, entryList: new Element() } };
  const opened = [];
  const saved = [];
  rowsModule.namespace.setWorldEntryContext({
    cache: { A: world }, dom: { books: new Element() },
    editorPanel: { openEntryEditor: async (options) => { opened.push(options.entry); return true; } },
    enqueueEntryStateSave: async (name) => { saved.push(name); },
  });
  const row = await rowsModule.namespace.renderEntry(original, 'A');
  // A host update replaces cache objects while retaining this mounted row.
  const current = { ...original, comment: 'Replacement object' };
  world.entries = { 0: current };
  // A later UID commit remaps current data and the row. The old captured object
  // retains UID 0, which now belongs to another entry and must remain unchanged.
  current.uid = 77;
  const unrelated = { ...original, comment: 'Different entry at old UID' };
  world.entries = { 0: unrelated, 77: current };
  world.dom.entry = { 77: world.dom.entry[0] };
  row.dataset.uid = '77';
  assert.equal(await row.stwidOpenEntry(), true);
  assert.equal(opened[0], current);
  const controls = world.dom.entry[77];
  await controls.isEnabled.listeners.get('click')();
  assert.equal(current.disable, true);
  assert.equal(unrelated.disable, false);
  controls.strategy.value = 'vectorized';
  await controls.strategy.listeners.get('change')();
  assert.equal(current.vectorized, true);
  assert.equal(current.constant, false);
  assert.equal(unrelated.vectorized, false);
  assert.equal(original.uid, 0);
  assert.equal(original.disable, false);
  assert.equal(original.vectorized, false);
  assert.deepEqual(saved, ['A', 'A']);
  assert.deepEqual(mirrored, [current, current]);
  const savedEntry = { ...current };
  rowsModule.namespace.setWorldEntryContext({
    cache: { A: world }, dom: { books: new Element() },
    editorPanel: { openEntryEditor: async ({ entry }) => {
      if (entry === savedEntry) return true;
      world.entries = { ...world.entries, 77: savedEntry };
      return false;
    } },
  });
  assert.equal(await row.stwidOpenEntry(), true, 'a queued save can settle during a click');
  delete world.entries[77];
  assert.equal(await row.stwidOpenEntry(), false);
  await controls.isEnabled.listeners.get('click')();
  await controls.strategy.listeners.get('change')();
  assert.equal(saved.length, 2, 'removed entries must not act on the old UID or save');
});
