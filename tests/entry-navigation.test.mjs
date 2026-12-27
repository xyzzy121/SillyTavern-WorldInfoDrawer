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

async function browser({ ensureRows = async () => true, openRow = async () => true, ResizeObserver } = {}) {
  const context = createContext({ console, ResizeObserver });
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
  const state = {
    cache: {}, dom: {}, isDirtyCheck: () => state.dirty,
    editorPanel: {
      canReuseEditor: () => false,
      async openEntryEditor({ name, entry, navigation, isTokenCurrent }) {
        const ok = await openRow(name, { ...navigation, isCurrent: isTokenCurrent }, entry);
        if (ok && isTokenCurrent() && !state.dirty) opened.push(name);
        return ok && isTokenCurrent() && !state.dirty;
      },
    },
  };
  for (const name of ['A', 'B']) {
    const row = { scrollIntoView: () => { state.scrolled = name; } };
    state.cache[name] = {
      entries: { 0: { uid: 0 } },
      dom: { entry: { 0: { root: row } }, entryList: { classList: { contains: () => true } } },
    };
  }
  module.namespace.configureTest(state, {
    matchesEntry: name => !state.excluded?.has(name),
    ensureBookRows: ensureRows,
  });
  return { state, opened, open: module.namespace.openEntry,
    reveal: module.namespace.ensureEntryVisible, navigation: navigation.namespace };
}

test('a cached UID zero opens during Full assembly independently of the eventual row', async () => {
  const pending = deferred();
  const fixture = await browser({
    ensureRows(name, options) {
      assert.equal(name, 'A');
      assert.deepEqual(Object.keys(options), ['priorityUid']);
      assert.equal(options.priorityUid, 0);
      return pending.promise;
    },
  });
  const result = fixture.open('A', 0);
  await turn();
  assert.deepEqual(fixture.opened, ['A']);
  pending.resolve(true);
  assert.equal(await result, true);
  assert.equal(fixture.state.scrolled, 'A');
  assert.equal(fixture.navigation.hasPendingEntryNavigation(), false);
});

for (const filter of ['primary', 'source', 'search']) {
  test(`an explicit jump to UID zero excluded by ${filter} opens only the cached editor`, async () => {
    const fixture = await browser({ ensureRows: () => assert.fail('filtered book expanded') });
    if (filter === 'primary') fixture.state.isPrimaryBookHidden = name => name === 'A';
    else fixture.state.excluded = new Set(['A']);
    delete fixture.state.cache.A.dom.entry[0];
    assert.equal(await fixture.reveal('A', '0'), null);
    assert.equal(await fixture.open('A', 0), true);
    assert.deepEqual(fixture.opened, ['A']);
    assert.equal(fixture.state.scrolled, undefined);
    assert.deepEqual(fixture.state.cache.A.dom.entry, {});
  });
}

test('mobile Back positions the latest eligible jump in the live renderer and skips superseded reveals', async () => {
  const observers = [];
  const fixture = await browser({ ResizeObserver: class {
    constructor(callback) { observers.push(callback); }
    observe() {}
    disconnect() {}
  } });
  const { state, open } = fixture;
  state.dom.books = { clientHeight: 0 };
  await open('A', 0);
  await open('B', 0);
  state.scrolled = undefined;
  state.dom.books.clientHeight = 300;
  observers[0]();
  assert.equal(state.scrolled, undefined);
  observers[1]();
  assert.equal(state.scrolled, 'B');
  state.dom.books.clientHeight = 0;
  await open('A', 0);
  state.cache.A.rowRender = { window: { reveal: uid => { state.scrolled = uid; } } };
  state.dom.books.clientHeight = 300;
  observers[2]();
  assert.equal(state.scrolled, '0');
  state.dom.books.clientHeight = 0;
  await open('A', 0);
  state.excluded = new Set(['B']);
  await open('B', 0);
  state.scrolled = undefined;
  state.dom.books.clientHeight = 300;
  observers[3]();
  assert.equal(state.scrolled, undefined);
});

test('invalid and dirty jumps never request rows or an editor', async () => {
  const fixture = await browser({ ensureRows: () => assert.fail('unexpected render') });
  for (const uid of [undefined, null, 17]) assert.equal(await fixture.open('A', uid), false);
  assert.equal(await fixture.open('missing', 0), false);
  fixture.state.dirty = true;
  assert.equal(await fixture.open('A', 0), false);
  assert.deepEqual(fixture.opened, []);
});

test('a queued save during editor construction retries once with the new entry', async () => {
  let builds = 0;
  const fixture = await browser({ openRow(name, token, entry) {
    assert.equal(token.isCurrent(), true);
    if (++builds === 1) {
      fixture.state.cache[name].entries = { 0: { uid: 0, comment: 'updated' } };
      assert.equal(token.isCurrent(), false);
      return false;
    }
    assert.equal(entry.comment, 'updated');
    return true;
  } });
  assert.equal(await fixture.open('A', 0), true);
  assert.equal(builds, 2);
  assert.deepEqual(fixture.opened, ['A']);
});

test('cache churn cannot turn navigation into an unbounded retry or cross a replacement book', async () => {
  for (const replaceBook of [false, true]) {
    let builds = 0;
    const fixture = await browser({ openRow(name) {
      builds++;
      const book = fixture.state.cache[name];
      if (replaceBook) fixture.state.cache[name] = { ...book };
      else book.entries = { 0: { uid: 0 } };
      return false;
    } });
    assert.equal(await fixture.open('A', 0), false);
    assert.equal(builds, replaceBook ? 1 : 2);
    assert.deepEqual(fixture.opened, []);
  }
});

for (const action of ['cross-book', 'same-book', 'click', 'back', 'draft']) {
  test(`${action} supersedes a pending reveal and editor build`, async () => {
    const pending = deferred();
    let builds = 0;
    const fixture = await browser({
      ensureRows: () => builds ? true : pending.promise,
      openRow: () => ++builds === 1 ? pending.promise : true,
    });
    const first = fixture.open('A', 0);
    const target = action === 'cross-book' ? 'B' : action === 'same-book' ? 'A' : null;
    let click;
    if (target) assert.equal(await fixture.open(target, 0), true);
    else if (action === 'click') click = fixture.navigation.beginEntryNavigation();
    else if (action === 'draft') fixture.state.dirty = true;
    else fixture.navigation.cancelEntryNavigation();
    pending.resolve(true);
    assert.equal(await first, false);
    if (click) {
      assert.equal(click.isCurrent(), true);
      click.finish();
    }
    assert.deepEqual(fixture.opened, target ? [target] : []);
    assert.equal(fixture.navigation.hasPendingEntryNavigation(), false);
  });
}

test('a reusable editor reveals its target without recreating host controls', async () => {
  const fixture = await browser({ openRow: () => assert.fail('rebuilt a clean editor') });
  fixture.state.editorPanel.canReuseEditor = () => true;
  assert.equal(await fixture.open('A', 0), true);
  assert.equal(fixture.state.scrolled, 'A');
});
