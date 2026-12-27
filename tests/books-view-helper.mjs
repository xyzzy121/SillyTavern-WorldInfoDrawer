import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createBookLoader } from '../src/book-browser/book-list/book-list.loading.js';

// A minimal DOM exercises actual book assembly, cache ownership, and commit
// order without loading SillyTavern or a browser-specific testing dependency.
export class Element {
  children = [];
  parentElement = null;
  dataset = {};
  style = {};
  classes = new Set();
  classList = {
    add: (...names) => names.forEach((name) => this.classes.add(name)),
    remove: (...names) => names.forEach((name) => this.classes.delete(name)),
    contains: (name) => this.classes.has(name),
    toggle: (name, value = !this.classes.has(name)) => value ? this.classes.add(name) : this.classes.delete(name),
  };
  get isConnected() { return this.connected || Boolean(this.parentElement?.isConnected); }
  set innerHTML(value) {
    assert.equal(value, '');
    for (const child of this.children) child.parentElement = null;
    this.children = [];
  }
  append(...children) {
    for (const child of children) {
      child.remove();
      child.parentElement = this;
      this.children.push(child);
    }
  }
  remove() {
    if (this.parentElement) {
      const children = this.parentElement.children;
      children.splice(children.indexOf(this), 1);
      this.parentElement = null;
    }
  }
  replaceWith(next) {
    if (!this.parentElement) return;
    next.remove();
    const children = this.parentElement.children;
    children.splice(children.indexOf(this), 1, next);
    next.parentElement = this.parentElement;
    this.parentElement = null;
  }
  listeners = new Map();
  addEventListener(type, listener) { this.listeners.set(type, listener); }
  removeEventListener(type) { this.listeners.delete(type); }
  click() { return this.listeners.get('click')?.(); }
  querySelector() { return null; }
  attr = new Map();
  get attributes() {
    const entries = [...this.attr, ['class', [...this.classes].join(' ')]];
    return entries.map(([name, value]) => ({ name, value }));
  }
  setAttribute(name, value) {
    if (name === 'class') this.classes = new Set(value.split(' ').filter(Boolean));
    else this.attr.set(name, value);
  }
  getAttribute(name) { return this.attr.get(name) ?? null; }
  removeAttribute(name) { this.attr.delete(name); }
}

// Deterministic three-row viewport. The actual geometry, scroll scheduling,
// focus pins and spacer behavior are exercised by the browser suite.
function createTestWindow({ container, mount, unmount }) {
  const rows = new Map();
  let keys = [];
  const clear = () => {
    for (const [uid, row] of rows) {
      unmount(uid, row);
      row.remove();
    }
    rows.clear();
  };
  const render = (start = 0) => {
    clear();
    for (const uid of keys.slice(start, start + 3)) {
      const row = mount(uid);
      rows.set(uid, row);
      container.append(row);
    }
  };
  return {
    rows,
    setKeys(next) { keys = next; render(); },
    reveal(uid) {
      if (!keys.includes(uid)) return null;
      render(Math.max(0, keys.indexOf(uid) - 1));
      return rows.get(uid);
    },
    height: () => keys.length * 41,
    dispose: clear,
  };
}

const windowsSource = await readFile(new URL('../src/book-browser/book-list/book-list.entry-window.js', import.meta.url), 'utf8');
const booksSource = await readFile(new URL('../src/book-browser/book-list/book-list.books-view.js', import.meta.url), 'utf8');
export const makeBooksView = async ({ load = () => ({}), checkpoint = () => null, getBookSortChoice = () => ({}) } = {}) => {
  const context = vm.createContext({ console, structuredClone, document: { createElement: () => new Element() } });
  const module = new vm.SourceTextModule(booksSource, { context });
  const windows = new vm.SourceTextModule(windowsSource, { context });
  await windows.link(() => new vm.SyntheticModule(['createRowWindow', 'DRAWER_THRESHOLD'], function () {
    this.setExport('createRowWindow', createTestWindow);
    this.setExport('DRAWER_THRESHOLD', 500);
  }, { context }));
  const stubs = {
    '../../shared/sort-helpers.js': { cloneMetadata: (metadata) => structuredClone(metadata ?? {}) },
    '../../shared/utils.js': { createWorkBudget: () => checkpoint },
    './book-list.loading.js': { createBookLoader },
  };
  await module.link((specifier) => {
    if (specifier === './book-list.entry-window.js') return windows;
    const values = stubs[specifier];
    return new vm.SyntheticModule(Object.keys(values), function () {
      for (const [key, value] of Object.entries(values)) this.setExport(key, value);
    }, { context });
  });
  await module.evaluate();
  const root = new Element();
  root.connected = true;
  let aggregateUpdates = 0;
  let demandRequests = 0;
  const collapsed = new Map();
  const runtime = {
    Settings: { instance: { featureFolderGrouping: false } },
    cache: {},
    dom: { books: root },
    selected_world_info: [],
    world_names: ['Z', 'A'],
    loadWorldInfo: load,
    getSortFromMetadata: () => null,
    sortEntries: (entries) => entries,
    safeToSorted: (values, compare) => [...values].sort(compare),
    renderEntry(entry, name, before, options = {}) {
      const world = options.world ?? runtime.cache[name];
      const row = new Element();
      row.dataset.uid = String(entry.uid);
      world.dom.entry[entry.uid] = { root: row };
      if (options.attach !== false) world.dom.entryList.append(row);
      return row;
    },
  };
  const listState = {
    getCollapseState: (name) => collapsed.get(name),
    pruneCollapseStatesStaleBooks() {},
    pruneFolderCollapseStatesStaleFolders: () => 0,
  };
  const slice = module.namespace.createBooksViewSlice({
    runtime,
    listPanelState: listState,
    coreUiSelectors: {},
    foldersViewSlice: { resetFolderDoms() {}, updateCollapseAllFoldersToggle() {} },
    selectionDnDSlice: () => null,
    bookMenuSlice: () => null,
    getFolderFromMetadata: () => null,
    getFolderRegistry: () => [],
    registerFolderName() {},
    getBookSortChoice,
    setCacheMetadata(name, metadata) { runtime.cache[name].metadata = metadata ?? {}; },
    updateBookSourceLinks() {},
    updateCollapseAllToggle: () => { aggregateUpdates += 1; },
    persistFolderCollapseStates() {},
    setBookCollapsed(name, value, { updateToggle = true, updateDemand = true } = {}) {
      assert.ok(runtime.cache[name].dom.root.isConnected, 'collapse state applies only to committed rows');
      runtime.cache[name].dom.entryList.classList.toggle('stwid--state-collapsed', value);
      collapsed.set(name, value);
      if (updateToggle) aggregateUpdates += 1;
      if (updateDemand) demandRequests += 1;
    },
  });
  return {
    slice, runtime, collapsed, listState,
    getAggregateUpdates: () => aggregateUpdates,
    getDemandRequests: () => demandRequests,
  };
};
