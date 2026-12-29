import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createBookLoader } from '../src/book-browser/book-list/book-list.loading.js';
import { Element, makeBooksView } from './books-view-helper.mjs';

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const turn = () => new Promise((resolve) => setImmediate(resolve));

async function loadBrowserModule(path, valuesByFile, globals = {}) {
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  const context = vm.createContext({
    console, URL, document: { createElement: () => new Element() },
    toastr: { error: assert.fail, warning: assert.fail }, ...globals,
  });
  const module = new vm.SourceTextModule(source, {
    context,
    // Skip the optional development CSS watcher.
    initializeImportMeta(meta) { meta.url = 'http://localhost/reload/WorldInfoDrawer/index.js'; },
  });
  await module.link((specifier) => {
    const values = valuesByFile[specifier.split('/').at(-1)];
    assert.ok(values, specifier);
    return new vm.SyntheticModule(Object.keys(values), function () {
      for (const [key, value] of Object.entries(values)) this.setExport(key, value);
    }, { context });
  });
  await module.evaluate();
  return module.namespace;
}

for (const initialGrouping of [true, false]) {
  for (const templateFirst of [true, false]) {
    test(`startup requests one load with grouping ${initialGrouping} and ${templateFirst ? 'settings' : 'books'} ready first`, async () => {
      const template = deferred();
      const startup = deferred();
      let requests = 0;
      const refreshList = () => { requests += 1; return startup.promise; };
      const checkbox = new Element();
      const panel = new Element();
      panel.querySelector = (selector) => selector === '#stwid-feature-folder-grouping' ? checkbox : null;
      const filteredFolder = new Element();
      const listPanelApi = {
        refreshList,
        setFolderGroupingVisibility() { filteredFolder.hidden = true; },
      };
      const noop = () => {};
      const settings = { featureFolderGrouping: initialGrouping, hiddenTabs: [], save: noop };
      await loadBrowserModule('../index.js', {
        'book-list.book-source-links.js': { initBookSourceLinks: noop },
        'drawer.js': { initDrawer: () => ({ listPanelApi }) },
        'book-browser.js': {
          refreshList, waitForListRefreshIdle: noop, refreshSearchFilter: noop,
          invalidateSearchFilter: noop, remapEntryUids: noop,
        },
        'book-list.world-entry.js': { entryState: {}, renderEntry: noop },
        'wi-update-handler.js': { initWIUpdateHandler: noop, registerUiRefreshHooks: noop },
        'settings.js': { Settings: { instance: settings } },
        'host-compat.js': { initHostCompatibility: noop },
      }, {
        HTMLElement: Element, HTMLInputElement: Element,
        SillyTavern: { getContext: () => ({ renderExtensionTemplateAsync: () => template.promise }) },
        document: {
          body: new Element(),
          querySelector: () => new Element(),
          createElement: () => panel,
          querySelectorAll: (selector) => selector === '.stwid--folder' ? [filteredFolder] : [],
        },
      });
      assert.equal(requests, 1);
      (templateFirst ? template : startup).resolve('');
      await turn();
      assert.equal(requests, 1);
      (templateFirst ? startup : template).resolve('');
      await turn();
      assert.equal(requests, 1);
      assert.equal(filteredFolder.hidden, true, 'applying settings preserves the list visibility filter');
      assert.equal(checkbox.checked, initialGrouping);
      checkbox.checked = !initialGrouping;
      checkbox.listeners.get('change')();
      assert.equal(requests, 2, 'a real grouping change still refreshes the list');
      checkbox.listeners.get('change')();
      assert.equal(requests, 2, 'applying the same value again is a no-op');
    });
  }
}

test('book reads share a four-request limit and return original order', async () => {
  const names = ['A', 'B', 'C', 'D', 'E', 'F'];
  const requests = new Map();
  const admitted = new Map(names.map((name) => [name, deferred()]));
  let active = 0;
  let maximum = 0;
  const loader = createBookLoader((name) => {
    active += 1;
    maximum = Math.max(maximum, active);
    const request = deferred();
    requests.set(name, request);
    admitted.get(name).resolve();
    return request.promise.finally(() => { active -= 1; });
  });
  const result = loader.loadMany(names);
  await Promise.all(names.slice(0, 4).map((name) => admitted.get(name).promise));
  assert.deepEqual([...requests.keys()], ['A', 'B', 'C', 'D']);
  requests.get('D').resolve({ entries: {} });
  // A worker may cross its elapsed-time work budget before admitting its next
  // request. Observe admission itself instead of assuming one event-loop turn.
  await admitted.get('E').promise;
  assert.ok(requests.has('E'));
  requests.get('C').resolve({ entries: {} });
  await admitted.get('F').promise;
  for (const request of requests.values()) request.resolve({ entries: {} });
  assert.deepEqual((await result).map((book) => book.name), ['A', 'B', 'C', 'D', 'E', 'F']);
  assert.equal(maximum, 4);
});

test('overlapping reads of one name share only the in-flight request', async () => {
  let count = 0;
  let request = deferred();
  const loader = createBookLoader(() => { count += 1; return request.promise; });
  const first = loader.load('A');
  const overlapping = loader.load('A');
  assert.equal(first, overlapping);
  request.resolve({ entries: {} });
  await first;
  request = deferred();
  const fresh = loader.load('A');
  request.resolve({ entries: { 0: {} } });
  assert.notEqual(fresh, first);
  assert.deepEqual(await fresh, { entries: { 0: {} } });
  assert.equal(count, 2);
});

test('superseded loading settles active reads without admitting more', async () => {
  const requests = [];
  let current = true;
  const loader = createBookLoader(() => {
    const request = deferred();
    requests.push(request);
    return request.promise;
  });
  const result = loader.loadMany(Array.from({ length: 20 }, (_, i) => String(i)), () => current);
  await turn();
  current = false;
  for (const request of requests) request.resolve({});
  assert.equal(await result, null);
  assert.equal(requests.length, 4);
});

test('warm cached reads yield to input and stop after that input supersedes the load', async () => {
  let current = true;
  let reads = 0;
  const loader = createBookLoader(() => { reads += 1; return { entries: {} }; });
  setTimeout(() => { current = false; }, 0);
  const result = await loader.loadMany(Array.from({ length: 1000 }, (_, i) => String(i)), () => current);
  assert.equal(result, null);
  assert.ok(reads > 0 && reads < 1000, `${reads} reads started before input was handled`);
});

test('load failure waits for all active reads and prevents additional reads', async () => {
  const requests = [];
  const loader = createBookLoader(() => {
    const request = deferred();
    requests.push(request);
    return request.promise;
  });
  const result = loader.loadMany(['A', 'B', 'C', 'D', 'E']);
  const rejection = assert.rejects(result, /read failed/);
  await turn();
  requests[0].reject(new Error('read failed'));
  await turn();
  for (const request of requests.slice(1)) request.resolve({});
  await rejection;
  assert.equal(requests.length, 4);
});

test('invalid book payloads are skipped, and disposing settles queued reads', async () => {
  const loader = createBookLoader((name) => name === 'bad' ? null : { entries: {} });
  assert.deepEqual((await loader.loadMany(['good', 'bad'])).map((book) => book.name), ['good']);
  const active = deferred();
  const limited = createBookLoader(() => active.promise, 1);
  const first = limited.load('active');
  const queued = limited.load('queued');
  limited.dispose();
  assert.equal(await queued, null);
  assert.equal(await limited.load('after disposal'), null);
  active.resolve({ entries: {} });
  await first;
});

test('full list restores expansion in sorted order without per-header summary or demand scans', async () => {
  const { slice, runtime, collapsed, getAggregateUpdates, getDemandRequests } = await makeBooksView({
    load: () => ({ entries: { 0: { uid: 0, key: [] } } }),
  });
  collapsed.set('A', false);
  assert.equal(await slice.loadList(), true);
  assert.deepEqual(runtime.dom.books.children, [runtime.cache.A.dom.root, runtime.cache.Z.dom.root]);
  assert.equal(runtime.cache.A.dom.entryList.classList.contains('stwid--state-collapsed'), false);
  assert.equal(runtime.cache.Z.dom.entryList.classList.contains('stwid--state-collapsed'), true);
  assert.equal(getAggregateUpdates(), 1);
  assert.equal(getDemandRequests(), 0);
  await slice.renderBook('B', null, { entries: {} });
  assert.equal(getDemandRequests(), 1, 'a single render still requests an immediate scan');
});

test('teardown while host reads are pending cannot populate cache or DOM', async () => {
  const request = deferred();
  const { slice, runtime } = await makeBooksView({ load: () => request.promise });
  const loading = slice.loadList();
  await turn();
  slice.cleanup();
  request.resolve({ entries: { 0: { uid: 0 } } });
  assert.equal(await loading, false);
  assert.equal(Object.keys(runtime.cache).length, 0);
  assert.equal(runtime.dom.books.children.length, 0);
});

test('collapsed books have no rows; expansion shares its builder and collapse releases references', async () => {
  const pause = deferred();
  let checkpoints = 0;
  const { slice, runtime } = await makeBooksView({ checkpoint: () => ++checkpoints === 1 ? pause.promise : null });
  await slice.renderBook('A', null, { entries: { 0: { uid: 0 }, 1: { uid: 1 } } });
  const book = runtime.cache.A;
  assert.equal(Object.keys(book.dom.entry).length, 0);
  book.dom.entryList.classList.remove('stwid--state-collapsed');
  const first = slice.ensureBookRows('A');
  assert.equal(slice.ensureBookRows('A'), first, 'one in-flight builder per book');
  await turn();
  assert.equal(Object.keys(book.dom.entry).length, 0, 'staged rows stay private');
  pause.resolve();
  assert.equal(await first, true);
  assert.equal(book.dom.entryList.children.length, 2);
  book.dom.entryList.classList.add('stwid--state-collapsed');
  await slice.updateEntryDemand();
  assert.equal(book.dom.entryList.children.length, 0);
  assert.equal(Object.keys(book.dom.entry).length, 0);
});

test('collapse cancels a yielded expansion and a later expansion uses current data', async () => {
  const pause = deferred();
  let checkpoints = 0;
  const { slice, runtime } = await makeBooksView({ checkpoint: () => ++checkpoints === 1 ? pause.promise : null });
  await slice.renderBook('A', null, { entries: { 0: { uid: 0 } } });
  const book = runtime.cache.A;
  book.dom.entryList.classList.remove('stwid--state-collapsed');
  const stale = slice.ensureBookRows('A');
  await turn();
  book.dom.entryList.classList.add('stwid--state-collapsed');
  await slice.updateEntryDemand();
  book.entries = { 9: { uid: 9 } };
  pause.resolve();
  assert.equal(await stale, false);
  assert.equal(book.dom.entryList.children.length, 0);
  book.dom.entryList.classList.remove('stwid--state-collapsed');
  assert.equal(await slice.ensureBookRows('A'), true);
  assert.deepEqual(Object.keys(book.dom.entry), ['9']);
});

test('selection and editor identity survive row release, native drag retains the source until dragend', async () => {
  const { slice, runtime, listState } = await makeBooksView();
  await slice.renderBook('A', null, { entries: { 0: { uid: 0 } } });
  listState.selectFrom = 'A';
  listState.selectList = ['0'];
  await slice.updateEntryDemand();
  assert.equal(runtime.cache.A.dom.entry[0], undefined);
  assert.deepEqual(listState.selectList, ['0']);
  runtime.getCurrentEditor = () => ({ name: 'A', uid: 0 });
  await slice.updateEntryDemand();
  assert.equal(runtime.cache.A.dom.entry[0], undefined);
  runtime.getCurrentEditor = () => null;
  runtime.dom.books.stwidDragEntryBook = 'A';
  await slice.updateEntryDemand();
  const root = runtime.cache.A.dom.entry[0].root;
  assert.equal(root.isConnected, true);
  runtime.dom.books.stwidDragEntryBook = null;
  await slice.updateEntryDemand();
  assert.equal(root.isConnected, false);
  assert.equal(Object.keys(runtime.cache.A.dom.entry).length, 0);
});

test('an expansion superseded during a yield cannot publish stale rows into a replacement book', async () => {
  const pause = deferred();
  let checkpoints = 0;
  const { slice, runtime } = await makeBooksView({ checkpoint: () => ++checkpoints === 1 ? pause.promise : null });
  const original = await slice.renderBook('A', null, { entries: { 0: { uid: 0 } } });
  runtime.cache.A.dom.name.click();
  const stale = slice.ensureBookRows('A');
  await turn();
  assert.equal(original.isConnected, true);
  const latest = await slice.renderBook('A', null, { entries: {} });
  pause.resolve();
  assert.equal(await stale, false);
  assert.deepEqual(runtime.dom.books.children, [latest]);
  assert.equal(original.isConnected, false);
});

async function makeBrowser() {
  const collapsed = new Map();
  const listPanelState = {
    setCollapseState: (name, value) => collapsed.set(name, value),
    getCollapseState: (name) => collapsed.get(name),
  };
  const loads = [];
  const demandAtSearch = [];
  let searches = 0;
  const noop = () => {};
  const { initBookBrowser } = await loadBrowserModule('../src/book-browser/book-browser.js', {
    'book-reload.js': { reloadBooksFromDisk: noop },
    'context-menu.js': { closeContextMenu: noop },
    'sort-helpers.js': { cloneMetadata: structuredClone },
    'entry-navigation.js': { beginEntryNavigation: () => ({ isCurrent: () => true }) },
    'book-folders.lorebook-folders.js': Object.fromEntries(['getFolderFromMetadata', 'getFolderRegistry', 'registerFolderName', 'sanitizeFolderMetadata', 'setFolderInMetadata'].map((key) => [key, noop])),
    'book-folders.folder-actions.js': { createBookInFolder: noop, setFolderBooksActive: noop },
    'book-folders.add-lorebooks.js': { closeAddLorebooksDialog: noop },
    'book-browser.state.js': {
      listPanelState,
      captureBookCollapseStatesFromDom: noop,
      clearCacheBooks: (cache) => Object.keys(cache).forEach((key) => delete cache[key]),
      clearEntrySearchCache: noop,
      hydrateFolderCollapseStates: noop,
      persistFolderCollapseStates: noop,
      resetBookVisibilityState: noop,
      setFolderCollapsedAndPersist: noop,
    },
    'book-browser.core-bridge.js': { CORE_UI_ACTION_SELECTORS: {}, clickCoreUiAction: noop, setSelectedBookInCoreUi: noop },
    'browser-tabs.js': {
      createFilterBarSlice: ({ updateFolderActiveToggles }) => ({
        setupFilter: noop,
        cleanup: noop,
        invalidateSearchFilter: noop,
        refreshSearchFilter: async () => { updateFolderActiveToggles(); searches += 1; },
      }),
    },
    'browser-tabs.visibility-tab.js': { BOOK_VISIBILITY_MODES: {} },
    'book-list.selection-dnd.js': { createSelectionDnDSlice: () => ({ getSelectionState: noop }) },
    'book-list.book-menu.js': { createBookMenuSlice: () => ({}) },
    'book-folders.folders-view.js': { createFoldersViewSlice: () => ({ resetFolderDoms: noop, updateFolderActiveToggles: noop }) },
    'book-list.books-view.js': {
      createBooksViewSlice: () => ({
        invalidate: noop,
        cleanup: noop,
        updateEntryDemand: async () => { demandAtSearch.push(searches); },
        loadList: ({ isCurrent }) => {
          const pending = deferred();
          loads.push({ pending, isCurrent });
          return pending.promise;
        },
      }),
    },
  });
  const dom = { drawer: { body: new Element() } };
  const cache = {};
  const api = initBookBrowser({ list: new Element(), cache, dom });
  return { api, loads, demandAtSearch, dom, cache };
}

test('refresh worker coalesces startup calls and replaces obsolete work with one current pass', async () => {
  const { api, loads, demandAtSearch } = await makeBrowser();
  const first = api.refreshList();
  const second = api.refreshList();
  await turn();
  assert.equal(loads.length, 1);
  const third = api.refreshList();
  assert.equal(loads[0].isCurrent(), false);
  loads[0].pending.resolve(false);
  await turn();
  assert.equal(loads.length, 2);
  assert.equal(loads[1].isCurrent(), true);
  api.updateFolderActiveToggles();
  assert.deepEqual(demandAtSearch, [], 'no demand scan while filters are pending');
  loads[1].pending.resolve(true);
  await Promise.all([first, second, third]);
  assert.deepEqual(demandAtSearch, [1], 'exactly one scan after the current search finishes');
  api.updateFolderActiveToggles();
  assert.deepEqual(demandAtSearch, [1, 1], 'later visibility changes still take effect immediately');
  const scheduled = api.refreshList();
  api.destroyListPanel();
  await scheduled;
  assert.equal(loads.length, 2, 'teardown cancels a refresh that has not started');
});

test('bulk toggles scan once per completed pass and a superseded pass cannot scan', async () => {
  const { api, cache, dom, demandAtSearch } = await makeBrowser();
  for (const name of ['A', 'B', 'C']) {
    const entryList = new Element();
    const collapseToggle = new Element();
    entryList.connected = collapseToggle.connected = true;
    entryList.classList.add('stwid--state-collapsed');
    cache[name] = { dom: { entryList, collapseToggle } };
  }
  const pause = deferred();
  let checkpoints = 0;
  const { createLorebooksTabContent } = await loadBrowserModule(
    '../src/book-browser/browser-tabs/browser-tabs.lorebooks-tab.js',
    { 'utils.js': { createWorkBudget: () => () => ++checkpoints === 1 ? pause.promise : null } },
    { document: { createElement: () => new Element(), querySelector: () => ({ cloneNode: () => new Element() }) } },
  );
  createLorebooksTabContent({ dom, cache, getListPanelApi: () => api });
  const interrupted = dom.collapseAllToggle.click();
  assert.equal(api.hasExpandedBooks(), true);
  assert.equal(demandAtSearch.length, 0);
  await dom.collapseAllToggle.click();
  pause.resolve();
  await interrupted;
  assert.equal(api.hasExpandedBooks(), false);
  assert.equal(demandAtSearch.length, 1);
  await dom.collapseAllToggle.click();
  assert.ok(Object.values(cache).every(({ dom }) => !dom.entryList.classList.contains('stwid--state-collapsed')));
  assert.equal(demandAtSearch.length, 2);
  api.setBookCollapsed('A', true);
  assert.equal(demandAtSearch.length, 3, 'individual toggle updates demand immediately');
});
