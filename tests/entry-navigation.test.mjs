import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext, SourceTextModule, SyntheticModule } from 'node:vm';

const source = await readFile(new URL('../src/book-browser/book-browser.js', import.meta.url), 'utf8');
const navigationSource = await readFile(new URL('../src/shared/entry-navigation.js', import.meta.url), 'utf8');
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};
const turn = () => new Promise((resolve) => setImmediate(resolve));

async function browser({ ensureRows = async () => true, openRow = async () => true } = {}) {
  const context = createContext({ console });
  const navigation = new SourceTextModule(navigationSource, { context });
  const module = new SourceTextModule(`${source}\nexport const configureTest = (options, slice) => { state = options; booksViewSlice = slice; };`, { context });
  const imports = new Map([...source.matchAll(/import\s*\{([\s\S]*?)\}\s*from\s*['"]([^'"]+)['"]/g)]
    .map(([, names, path]) => [path, names.split(',').map((name) => name.trim().split(/\s+as\s+/)[0]).filter(Boolean)]));
  await module.link((specifier) => {
    if (specifier.endsWith('entry-navigation.js')) return navigation;
    const names = imports.get(specifier);
    return new SyntheticModule(names, function () {
      for (const name of names) this.setExport(name, name === 'listPanelState'
        ? { setCollapseState() {}, getCollapseState: () => false }
        : () => {});
    }, { context });
  });
  await module.evaluate();
  const opened = [];
  const state = { cache: {}, navigationBooks: new Map(), dom: {}, isDirtyCheck: () => state.dirty };
  for (const name of ['A', 'B']) {
    const row = { stwidOpenEntry: async (token) => { opened.push(name); return openRow(name, token); } };
    state.cache[name] = {
      entries: { 0: { uid: 0 } },
      dom: { entry: { 0: { root: row } }, entryList: { classList: { contains: () => true } } },
    };
  }
  module.namespace.configureTest(state, { ensureBookRows: ensureRows, updateEntryDemand: async () => {} });
  return { state, opened, open: module.namespace.openEntry, navigation: navigation.namespace };
}

for (const outcome of ['mounted', 'stale', 'canceled']) {
  test(`a cold UID-zero jump opens before the list finishes and never reopens it (${outcome})`, async () => {
    const remaining = deferred();
    const fixture = await browser({
      async ensureRows(name, options) {
        assert.equal(name, 'A');
        assert.equal(options.priorityUid, 0);
        await options.onPriorityRow(row, () => true);
        const mounted = await remaining.promise;
        if (mounted) dom.entry[0] = { root: row };
        return mounted;
      },
    });
    const { dom } = fixture.state.cache.A;
    const row = dom.entry[0].root;
    delete dom.entry[0];
    const jump = fixture.open('A', 0);
    await turn();
    assert.deepEqual(fixture.opened, ['A'], 'the editor can open while the remaining rows are pending');
    assert.equal(dom.entry[0], undefined);
    if (outcome === 'canceled') fixture.navigation.cancelEntryNavigation();
    remaining.resolve(outcome !== 'stale');
    assert.equal(await jump, outcome === 'mounted');
    assert.deepEqual(fixture.opened, ['A']);
    assert.equal(fixture.state.navigationBooks.size, 0);
    assert.equal(fixture.navigation.hasPendingEntryNavigation(), false);
  });
}

test('an explicit jump to hidden UID zero opens the editor without scrolling the list', async () => {
  const fixture = await browser();
  fixture.state.isPrimaryBookHidden = name => name === 'A';
  fixture.state.cache.A.dom.entry[0].root.scrollIntoView = () => assert.fail('hidden row scrolled');
  assert.equal(await fixture.open('A', 0), true);
  assert.deepEqual(fixture.opened, ['A']);
  assert.equal(fixture.state.navigationBooks.size, 0);
  fixture.state.dirty = true;
  assert.equal(await fixture.open('A', 0), false);
  assert.deepEqual(fixture.opened, ['A']);
});

test('a queued save replacing the entries during a cold jump opens the updated row once', async () => {
  let builds = 0;
  const fixture = await browser({
    async ensureRows(name, options) {
      const book = fixture.state.cache[name];
      builds++;
      if (builds === 1) {
        const original = book.entries;
        const target = { stwidOpenEntry: async token => {
          assert.equal(token.isCurrent(), true);
          book.entries = { 0: { uid: 0, comment: 'updated' } };
          assert.equal(token.isCurrent(), false);
          return false;
        } };
        await options.onPriorityRow(target, () => book.entries === original);
        return false;
      }
      assert.equal(options.onPriorityRow, undefined);
      assert.equal(book.entries[0].comment, 'updated');
      return true;
    },
  });
  assert.equal(await fixture.open('A', 0), true);
  assert.equal(builds, 2);
  assert.deepEqual(fixture.opened, ['A']);
  assert.equal(fixture.state.navigationBooks.size, 0);
});

test('a superseded jump never retries after the book receives a save', async () => {
  let builds = 0;
  const fixture = await browser({
    async ensureRows(name) {
      builds++;
      fixture.state.cache[name].entries = { 0: { uid: 0 } };
      fixture.navigation.cancelEntryNavigation();
      return false;
    },
  });
  assert.equal(await fixture.open('A', 0), false);
  assert.equal(builds, 1);
  assert.deepEqual(fixture.opened, []);
});

test('a later cross-book jump wins over a slower unmounted-book jump', async () => {
  const pending = deferred();
  const fixture = await browser({ ensureRows: (name) => name === 'A' ? pending.promise : true });
  const first = fixture.open('A', 0);
  assert.equal(await fixture.open('B', 0), true);
  pending.resolve(true);
  assert.equal(await first, false);
  assert.deepEqual(fixture.opened, ['B']);
  assert.equal(fixture.state.navigationBooks.size, 0);
});

test('a direct entry click also supersedes a jump awaiting lazy rows', async () => {
  const pending = deferred();
  const fixture = await browser({ ensureRows: () => pending.promise });
  const first = fixture.open('A', 0);
  // The direct row handler and editor constructor share this exact module.
  const directNavigation = fixture.navigation.beginEntryNavigation();
  pending.resolve(true);
  assert.equal(await first, false);
  assert.equal(directNavigation.isCurrent(), true);
  assert.deepEqual(fixture.opened, []);
});

test('Back or clear cancellation prevents a lazy jump from opening later', async () => {
  const pending = deferred();
  const fixture = await browser({ ensureRows: () => pending.promise });
  const first = fixture.open('A', 0);
  fixture.navigation.cancelEntryNavigation();
  pending.resolve(true);
  assert.equal(await first, false);
  assert.deepEqual(fixture.opened, []);
  assert.equal(fixture.state.navigationBooks.size, 0);
});

test('an older same-book request cannot release the newer request pin', async () => {
  const rows = deferred();
  const editor = deferred();
  const fixture = await browser({ ensureRows: () => rows.promise, openRow: () => editor.promise });
  const first = fixture.open('A', 0);
  const latest = fixture.open('A', 0);
  rows.resolve(true);
  await turn();
  assert.equal(await first, false);
  assert.equal(fixture.state.navigationBooks.has('A'), true);
  assert.equal(fixture.navigation.hasPendingEntryNavigation(), true);
  assert.deepEqual(fixture.opened, ['A']);
  editor.resolve(true);
  assert.equal(await latest, true);
  assert.equal(fixture.state.navigationBooks.size, 0);
  assert.equal(fixture.navigation.hasPendingEntryNavigation(), false);
});

test('dirty guards refuse before loading and again after row materialization', async () => {
  let reads = 0;
  const pending = deferred();
  const fixture = await browser({ ensureRows: () => { reads += 1; return pending.promise; } });
  fixture.state.dirty = true;
  assert.equal(await fixture.open('A', 0), false);
  assert.equal(reads, 0);
  fixture.state.dirty = false;
  const first = fixture.open('A', 0);
  fixture.state.dirty = true;
  pending.resolve(true);
  assert.equal(await first, false);
  assert.equal(reads, 1);
  assert.deepEqual(fixture.opened, []);
});
