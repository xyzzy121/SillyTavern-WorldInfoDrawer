import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, SourceTextModule, SyntheticModule } from 'node:vm';
import { createEntryManagerFilters } from '../src/entry-manager/logic/logic.filters.js';
import { createScopeMemory, entryManagerRowKey, resolveManagerBooks } from '../src/entry-manager/logic/logic.scope.js';
import { createWorkBudget } from '../src/shared/utils.js';
import { createManagerModel } from '../src/entry-manager/table/table.model.js';
import { createSelectionCounter } from '../src/entry-manager/table/table.selection.js';

const turn = () => new Promise((resolve) => setImmediate(resolve));
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

class Element {
  constructor(tagName = 'div') {
    this.tagName = tagName;
    this.children = [];
    this.attributes = new Map();
    this.listeners = new Map();
    this.dataset = {};
    this.value = '';
    this.style = { setProperty() {} };
    this.isConnected = true;
    this.classUpdates = 0;
    const classes = new Set();
    this.classList = {
      add: (...names) => names.forEach((name) => classes.add(name)),
      remove: (...names) => names.forEach((name) => classes.delete(name)),
      contains: (name) => classes.has(name),
      toggle: (name, enabled = !classes.has(name)) => {
        this.classUpdates += 1;
        if (enabled) classes.add(name); else classes.delete(name);
        return enabled;
      },
    };
  }
  append(...children) { this.children.push(...children); }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  addEventListener(name, handler) { this.listeners.set(name, handler); }
  dispatch(name) { this.listeners.get(name)?.({ type: name, target: this }); }
  contains(target) { return this === target || this.children.some((child) => child.contains?.(target)); }
  find(predicate) {
    if (predicate(this)) return this;
    for (const child of this.children) {
      const result = child.find?.(predicate);
      if (result) return result;
    }
  }
}

async function loadModule(path, imports, globals = {}) {
  const context = createContext({ console, ...globals });
  const module = new SourceTextModule(await readFile(new URL(path, import.meta.url), 'utf8'), { context });
  await module.link((specifier) => {
    assert.ok(imports[specifier], `Unexpected dependency: ${specifier}`);
    const exports = imports[specifier];
    return new SyntheticModule(Object.keys(exports), function () {
      for (const [key, value] of Object.entries(exports)) this.setExport(key, value);
    }, { context });
  });
  await module.evaluate();
  return module.namespace;
}

function filterHarness() {
  const state = {
    book: 'A',
    strategyValues: ['normal', 'constant'], positionValues: ['0', '4'],
    recursionValues: ['excludeRecursion', 'preventRecursion', 'delayUntilRecursion'],
    outletValues: ['', 'port'], automationIdValues: ['', 'auto'], groupValues: ['', 'red', 'blue'],
    filters: {
      strategy: ['constant'], position: ['4'], recursion: ['excludeRecursion'],
      outlet: ['port'], automationId: ['auto'], group: ['red'],
      characterFilterPresence: ['has'], characterFilterValue: ['character:Alice'],
    },
  };
  const baseline = {
    uid: 1, strategy: 'constant', position: 4, excludeRecursion: true,
    outletName: 'port', automationId: 'auto', group: 'blue,red',
    characterFilter: { names: ['Alice'], tags: [], isExclude: true },
  };
  const entries = [
    { book: 'A', data: baseline },
    { book: 'A', data: { ...baseline, uid: 2, position: 0 } },
    { book: 'B', data: { ...baseline, uid: 3 } },
    { book: 'A', data: { ...baseline, uid: 4, group: '', characterFilter: undefined } },
  ];
  const dom = { order: { entries: { A: {}, B: {} }, filter: {} } };
  for (const { book, data } of entries) dom.order.entries[book][data.uid] = new Element('tr');
  let sourceReads = 0;
  const api = createEntryManagerFilters({
    dom, entryManagerState: state, entryState: (entry) => entry.strategy,
    getEntryManagerEntries: () => assert.fail('Filtering must not request sorted entries'),
    getEntryManagerSourceEntries: (book) => {
      sourceReads += 1;
      return entries.filter((entry) => !book || entry.book === book);
    },
    getStrategyValues: () => state.strategyValues, getPositionValues: () => state.positionValues,
    getOutletValues: () => state.outletValues, getOutletValue: (entry) => entry.outletName ?? '',
    getAutomationIdValues: () => state.automationIdValues,
    getAutomationIdValue: (entry) => entry.automationId ?? '',
    getGroupValues: () => state.groupValues, getGroupValue: (entry) => entry.group.split(','),
    getCharacterFilterValueKeys: () => ['character:Alice'],
  });
  return { state, baseline, entries, dom, api, sourceReads: () => sourceReads };
}

test('initial filters are fused, respect every predicate, and leave scripts independent', () => {
  const { api, baseline, sourceReads } = filterHarness();
  const apply = api.createEntryManagerRowFilter();
  const mutations = [
    ['strategy', { strategy: 'normal' }], ['position', { position: 0 }],
    ['recursion', { excludeRecursion: false }], ['outlet', { outletName: '' }],
    ['automationId', { automationId: '' }], ['group', { group: '' }],
    ['characterFilterPresence', { characterFilter: undefined }],
    ['characterFilterValue', { characterFilter: { names: ['Bob'], tags: [] } }],
  ];
  const passing = new Element('tr');
  apply(passing, baseline);
  assert.equal(passing.classList.contains('stwid--state-filtered'), false);
  assert.equal(passing.classUpdates, 0, 'An already-visible row must not emit a redundant class mutation');
  for (const [key, changes] of mutations) {
    const row = new Element('tr');
    apply(row, { ...baseline, ...changes });
    const datasetKey = `stwidFilter${key[0].toUpperCase()}${key.slice(1)}`;
    assert.equal(row.dataset[datasetKey], 'true', key);
    assert.equal(row.classList.contains('stwid--state-filtered'), true, key);
    assert.equal(row.classUpdates, 1);
  }
  const scripted = new Element('tr');
  scripted.dataset.stwidFilterScript = 'true';
  apply(scripted, baseline);
  assert.equal(scripted.classList.contains('stwid--state-filtered'), true);
  assert.equal(sourceReads(), 0, 'Initial predicates reuse the row builder entries');
});

test('column filters walk scoped unsorted entries, skip absent rows, and avoid unchanged writes', () => {
  const { api, dom, state, baseline } = filterHarness();
  delete dom.order.entries.A[4];
  api.applyEntryManagerPositionFilters();
  assert.equal(dom.order.entries.A[1].dataset.stwidFilterPosition, 'false');
  assert.equal(dom.order.entries.A[2].dataset.stwidFilterPosition, 'true');
  assert.equal(dom.order.entries.B[3].dataset.stwidFilterPosition, undefined);
  const before = dom.order.entries.A[2].classUpdates;
  api.applyEntryManagerPositionFilters();
  assert.equal(dom.order.entries.A[2].classUpdates, before);
  state.filters.characterFilterPresence = ['has', 'hasnt'];
  state.filters.characterFilterValue = [];
  const row = new Element('tr');
  api.createEntryManagerRowFilter()(row, { ...baseline, characterFilter: undefined });
  assert.equal(row.dataset.stwidFilterCharacterFilterPresence, 'false');
  assert.equal(row.dataset.stwidFilterCharacterFilterValue, 'false');
});

async function scriptHarness({ getScope, count = 3, yieldTask = () => Promise.resolve() } = {}) {
  const entries = Array.from({ length: count }, (_, uid) => ({ book: 'A', data: { uid } })).reverse();
  const dom = { order: { tbody: new Element('tbody'), entries: { A: {} }, filter: {} } };
  for (const entry of entries) {
    const row = new Element('tr');
    row.setAttribute('data-book', entry.book);
    row.setAttribute('data-uid', entry.data.uid);
    dom.order.entries.A[entry.data.uid] = row;
  }
  const timers = new Map();
  const writes = [];
  const executed = [];
  class Scope {
    scope = { setVariable: (_name, value) => { this.entry = JSON.parse(value); } };
    async compile() {}
    async execute() { executed.push(this.entry.uid); return { pipe: true }; }
  }
  const { buildFilterPanel } = await loadModule('../src/entry-manager/table/table.filter-panel.js', {
    '../logic/logic.scope.js': { entryManagerRowKey },
    '../../shared/utils.js': {
      createWorkBudget: (options) => createWorkBudget({ ...options, now: () => 0, yieldTask }),
    },
    './table.body.character-filter.js': { closeOpenCharacterFilterDropdown() {} },
  }, {
    document: { createElement: (tag) => new Element(tag) },
    DOMPurify: { sanitize: (text) => text },
    localStorage: { getItem: () => '', setItem() {} },
  });
  const panel = buildFilterPanel({
    dom, entryManagerState: { book: 'A' }, SlashCommandParser: { getScope: getScope ?? (async () => Scope) },
    getEntryManagerEntries: (book, includeDom) => {
      assert.equal(book, 'A'); assert.equal(includeDom, true); return entries;
    },
    setEntryManagerRowFilterState: (row, key, value) => { writes.push({ row, value }); row.dataset[key] = value; },
    debounce: (callback, milliseconds) => (...args) => {
      timers.set(milliseconds, () => callback(...args));
    },
    hljs: { highlight: (value) => ({ value }) }, isTrueBoolean: (value) => value === true,
  });
  panel.classList.add('stwid--state-active');
  const input = panel.find((element) => element.tagName === 'textarea');
  const error = panel.find((element) => element.classList.contains('stwid--orderFilterError'));
  const inputOnly = (value = 'return true;') => { input.value = value; input.dispatch('input'); };
  const start = (value) => {
    inputOnly(value);
    assert.ok(timers.has(250), 'Script debounce should be 250 ms');
    const callback = timers.get(250);
    timers.delete(250);
    return callback();
  };
  return { dom, panel, entries, writes, executed, error, inputOnly, start, timers, Scope };
}

test('scripts preserve sequential sort order and yield during reset and execution', async () => {
  let yields = 0;
  const h = await scriptHarness({ count: 201, yieldTask: () => { yields += 1; return Promise.resolve(); } });
  await h.start();
  assert.deepEqual(h.executed, h.entries.map((entry) => entry.data.uid));
  assert.equal(h.writes.length, 402);
  assert.equal(h.panel.stwidScriptMatches.size, 201);
  assert.equal(yields, 4);
  assert.equal(h.error.hidden, true);
});

test('input immediately cancels an executing script before the replacement debounce runs', async () => {
  const execution = deferred();
  let calls = 0;
  const h = await scriptHarness({ getScope: async () => class {
    scope = { setVariable() {} };
    async compile() {}
    execute() { calls += 1; return execution.promise; }
  } });
  const first = h.start('old script');
  await turn();
  assert.equal(calls, 1);
  const before = h.writes.length;
  h.inputOnly('new script');
  execution.resolve({ pipe: false });
  await first;
  assert.equal(h.writes.length, before);
  assert.equal(calls, 1, 'No further entries should execute');
});

test('a delayed acquisition or compilation cannot become current after a newer run completes', async () => {
  for (const boundary of ['acquisition', 'compilation']) {
    const pending = deferred();
    let acquisitions = 0;
    let oldExecutions = 0;
    let OldScope;
    const h = await scriptHarness({ getScope: () => {
      acquisitions += 1;
      if (acquisitions > 1) return Promise.resolve(h.Scope);
      return boundary === 'acquisition' ? pending.promise : Promise.resolve(OldScope);
    } });
    OldScope = class {
      scope = { setVariable() {} };
      compile() { return boundary === 'compilation' ? pending.promise : Promise.resolve(); }
      async execute() { oldExecutions += 1; return { pipe: false }; }
    };
    const old = h.start('old script');
    await turn();
    await h.start('new script');
    const before = h.writes.length;
    pending.resolve(boundary === 'acquisition' ? OldScope : undefined);
    await old;
    assert.equal(h.writes.length, before, boundary);
    assert.equal(oldExecutions, 0, boundary);
    assert.equal(h.error.hidden, true);
  }
});

test('obsolete execution results and errors cannot affect a closed or replacement table', async () => {
  for (const action of ['close', 'replace', 'reject']) {
    const pending = deferred();
    const h = await scriptHarness({ getScope: async () => class {
      scope = { setVariable() {} };
      async compile() {}
      execute() { return pending.promise; }
    } });
    const running = h.start();
    await turn();
    const before = h.writes.length;
    if (action === 'replace') h.dom.order.tbody = new Element('tbody');
    else {
      h.dom.order.filter.cancel();
      h.panel.classList.remove('stwid--state-active');
      h.panel.classList.add('stwid--state-active');
    }
    if (action === 'reject') pending.reject(new Error('obsolete failure'));
    else pending.resolve({ pipe: false });
    await running;
    assert.equal(h.writes.length, before, action);
    assert.equal(h.error.hidden, true, action);
  }
});

test('cancelled pending debounce and reset yields do not restart obsolete work', async () => {
  const gate = deferred();
  const h = await scriptHarness({ count: 201, yieldTask: () => gate.promise });
  const first = h.start();
  await turn();
  assert.equal(h.writes.length, 100);
  h.inputOnly('new script');
  h.dom.order.filter.cancel();
  gate.resolve();
  await first;
  await h.timers.get(250)();
  assert.equal(h.writes.length, 100);
  assert.deepEqual(h.executed, []);
});

test('an active script failure still reports its error', async () => {
  const h = await scriptHarness({ getScope: async () => { throw new Error('scope unavailable'); } });
  await h.start();
  assert.equal(h.error.hidden, false);
  assert.match(h.error.textContent, /scope unavailable/);
});

test('manager scopes keep their origin through primary exclusions, empty results and folder changes', () => {
  const cache = { A: { metadata: { folder: 'Maps' } }, B: { metadata: { folder: 'maps' } }, C: { metadata: {} } };
  const hidden = new Set();
  const panel = { isPrimaryBookHidden: (name) => hidden.has(name) };
  const resolve = (origin, visible) => resolveManagerBooks(origin, visible, cache, panel);
  const folder = { folderName: 'Maps' };
  assert.deepEqual(resolve({}, ['C', 'B', 'A', 'B', 'missing']), ['A', 'B', 'C']);
  assert.deepEqual(resolve(folder, ['A', 'C']), ['A']);
  assert.deepEqual(resolve({ book: 'A' }, []), ['A'], 'Single-book mode ignores ordinary list filters');
  hidden.add('A');
  assert.deepEqual(resolve({ book: 'A' }, ['A']), []);
  assert.deepEqual(resolve(folder, ['A', 'C']), []);
  assert.deepEqual(resolve({}, ['A', 'C']), ['C']);
  assert.deepEqual(resolve({}, []), []);
  hidden.clear();
  delete cache.A.metadata.folder;
  assert.deepEqual(resolve(folder, ['A', 'B', 'C']), ['B']);
  assert.deepEqual(resolve({ book: 'A' }, []), ['A']);
});

test('scope changes preserve drafts, script results and selection by book and UID without dispatching changes', () => {
  const memory = createScopeMemory();
  const makeRow = (book) => {
    const row = new Element('tr');
    row.setAttribute('data-book', book);
    row.setAttribute('data-uid', 0);
    row.selected = true;
    row.input = { name: 'group', value: 'original', matches: () => true };
    row.input.closest = () => ({ dataset: { col: 'group' }, closest: () => row });
    row.stwidHydrateCell = () => ({ querySelector: () => row.input });
    return row;
  };
  const a = makeRow('A'), b = makeRow('B');
  a.selected = false;
  a.dataset.stwidFilterScript = 'true';
  const tbody = new Element('tbody');
  let current = true;
  memory.watch(tbody, () => current);
  a.input.value = 'unfinished';
  tbody.listeners.get('input')({ type: 'input', target: a.input });
  const matches = new Set([entryManagerRowKey(b)]);
  memory.capture([a, b], row => row.selected);
  current = false;
  let blocked = false;
  tbody.listeners.get('change')({ type: 'change', target: a.input, stopImmediatePropagation: () => { blocked = true; } });
  assert.equal(blocked, true);
  memory.capture([], row => row.selected);
  const rows = ['A', 'B', 'C'].map(makeRow);
  for (const row of rows) memory.restore(row, (r, selected) => { r.selected = selected; },
    (r, key, value) => { r.dataset[key] = String(value); }, matches);
  assert.deepEqual(rows.map(r => r.input.value), ['unfinished', 'original', 'original']);
  assert.deepEqual(rows.map(r => r.selected), [false, true, false]);
  assert.deepEqual(rows.map(r => r.dataset.stwidFilterScript), ['true', undefined, 'true']);
});

test('revealing a book cannot bypass a script that rejected every entry', async () => {
  const h = await scriptHarness({ getScope: async () => class {
    scope = { setVariable() {} };
    async compile() {}
    async execute() { return { pipe: false }; }
  } });
  await h.start();
  const memory = createScopeMemory();
  memory.capture(Object.values(h.dom.order.entries.A), () => true);
  const revealed = new Element('tr');
  revealed.setAttribute('data-book', 'B');
  revealed.setAttribute('data-uid', 0);
  memory.restore(revealed, assert.fail, (row, key, filtered) => {
    row.dataset[key] = String(filtered);
  }, h.panel.stwidScriptMatches);
  assert.equal(revealed.dataset.stwidFilterScript, 'true');
  memory.restore(revealed, assert.fail, assert.fail, undefined);
});

async function renderHarness({ saveWorldInfo = async () => {}, ensureCustomDisplayIndex = () => [], yieldTask = () => Promise.resolve() } = {}) {
  const dom = { editor: new Element(), order: { entries: {}, filter: {}, toggle: new Element() } };
  dom.order.toggle.classList.add('stwid--state-active');
  const built = [];
  const state = { sort: 'custom' };
  const sections = {
    buildEntryManagerRootEl: () => new Element(),
    buildEntryManagerTopRows: () => ({ refreshDisplayToolbar() {}, refreshSelectionCount() {} }),
    buildEntryManagerTabs: () => ({ iconTabDock: new Element(), iconTab: new Element() }),
    buildEntryManagerFilterPanel: () => new Element(),
    buildEntryManagerTable: async ({ entries }) => {
      built.push(entries[0].book);
      const wrap = new Element();
      wrap.remove = () => {
        const root = dom.editor.children[0];
        root.children = root.children.filter(child => child !== wrap);
      };
      const tbody = new Element('tbody');
      dom.order.tbody = tbody;
      for (let uid = 0; uid < 401; uid++) {
        const row = new Element('tr');
        row.selected = true;
        row.setAttribute('data-book', entries[0].book); row.setAttribute('data-uid', uid);
        tbody.append(row);
      }
      wrap.append(tbody);
      return wrap;
    },
  };
  const { createEntryManagerRenderer } = await loadModule('../src/entry-manager/bulk-editor-tab/bulk-editor-tab.js', {
    './bulk-editor-tab.sections.js': sections,
    '../table/table.find.js': { installManagerFind() {} },
    '../mobile-manager.js': { installMobileManager() {} },
    '../logic/logic.scope.js': { createScopeMemory, entryManagerRowKey },
    '../../shared/multiselect-dropdown.js': { closeOpenMultiselectDropdownMenus() {} },
    '../../shared/book-reload.js': { registerBookReloadHooks() {} },
    '../table/table.body.character-filter.js': { registerCharacterFilterUpdateHook() {}, resetCharacterFilterCells() {} },
    '../../shared/utils.js': { createWorkBudget: (options) => createWorkBudget({ ...options, now: () => 0, yieldTask }) },
    './bulk-edit-row.helpers.js': { BULK_APPLY_BATCH_SIZE: 200 },
  }, { toastr: { error: assert.fail } });
  const noOp = () => {};
  const api = createEntryManagerRenderer({
    dom, entryManagerState: state, SORT: { CUSTOM: 'custom' }, saveWorldInfo, ensureCustomDisplayIndex,
    buildSavePayload: (book) => ({ book }), getEntryManagerEntries: (book) => [{ book, data: { uid: 0 } }],
    getEditorPanelApi: () => ({ resetEditorState: () => { dom.editor.children = []; } }),
    syncEntryManagerStrategyFilters: noOp, syncEntryManagerPositionFilters: noOp,
    syncEntryManagerOutletFilters: noOp, syncEntryManagerAutomationIdFilters: noOp,
    syncEntryManagerGroupFilters: noOp, syncEntryManagerCharacterFilterValueFilters: noOp,
    getEntryManagerRows: () => dom.order.tbody.children,
    updateEntryManagerPreview: noOp, applyEntryManagerColumnVisibility: noOp,
    isEntryManagerRowSelected: (row) => row.selected,
    setEntryManagerRowSelected: (row, selected) => { row.selected = selected; },
    updateEntryManagerSelectAllButton: noOp,
  });
  return { ...api, dom, built };
}

test('scope-only refresh keeps the toolbar and dirty controls mounted, restores selections and never saves', async () => {
  const saves = [];
  const h = await renderHarness({
    saveWorldInfo: async (name) => { saves.push(name); },
    ensureCustomDisplayIndex: (book) => [book],
  });
  await h.renderEntryManager('A');
  const root = h.dom.editor.children[0];
  const controls = root.children[1];
  controls.value = 'unapplied';
  const old = h.dom.order.tbody;
  old.children[1].selected = false;
  await h.renderEntryManager('A', { scopeOnly: true });
  assert.equal(h.dom.editor.children[0], root);
  assert.equal(root.children[1], controls);
  assert.equal(controls.value, 'unapplied');
  assert.equal(root.children.length, 4);
  assert.notEqual(h.dom.order.tbody, old);
  assert.equal(h.dom.order.tbody.children[1].selected, false);
  assert.equal(h.dom.order.tbody.children[0].selected, true);
  assert.deepEqual(saves, ['A']);
});

function loadBulkHelpers({ yieldTask = () => {}, mirror = () => {} } = {}) {
  return loadModule('../src/entry-manager/bulk-editor-tab/bulk-edit-row.helpers.js', {
    '../entry-manager.utils.js': { setTooltip() {} },
    '../../shared/constants.js': { ENTRY_MANAGER_RECURSION_OPTIONS: [] },
    '../../shared/utils.js': { maybeYieldToEventLoop: yieldTask },
    '../../shared/original-data.js': { mirrorEntryFieldsToOriginalData: mirror },
    '../../shared/book-reload.js': { reloadBooksFromDisk: assert.fail },
  }, { HTMLElement: Element, document: { createElement: (tag) => new Element(tag) } });
}

test('a replaced table cancels pending bulk actions and skipped saves leave changes dirty', async () => {
  const helpers = await loadBulkHelpers();
  const tbody = new Element('tbody'), row = new Element('tr'), applyButton = new Element();
  row.setAttribute('data-book', 'A');
  row.setAttribute('data-uid', 0);
  tbody.append(row);
  const cache = { A: { entries: { 0: { uid: 0 } } } };
  const dom = { order: { tbody } };
  const args = { applyButton, cache, dom, isEntryManagerRowSelected: () => true, buildSavePayload: () => ({}) };
  applyButton.classList.add(helpers.APPLY_DIRTY_CLASS);
  await helpers.runBulkTargetsApply({
    ...args, prepare: async () => { dom.order.tbody = new Element('tbody'); },
    applyToTarget: assert.fail, saveWorldInfo: assert.fail,
  });
  assert.equal(applyButton.classList.contains(helpers.APPLY_DIRTY_CLASS), true);
  dom.order.tbody = tbody;
  await helpers.runBulkTargetsApply({ ...args, applyToTarget() {}, saveWorldInfo: () => false });
  assert.equal(applyButton.classList.contains(helpers.APPLY_DIRTY_CLASS), true);
  const [target] = helpers.getBulkTargets([row], cache, () => true);
  cache.A.entries[0] = { uid: 0 };
  assert.equal(helpers.isBulkTargetCurrent(target, cache), false);
  row.isConnected = false;
  assert.equal(helpers.getBulkTargets([row], cache, () => true).length, 0);
});

test('a save echo during a position refresh updates remaining deferred and mounted rows from live data', async () => {
  const gate = deferred();
  const helpers = await loadBulkHelpers({ yieldTask: () => gate.promise });
  const { buildBulkPositionSection } = await loadModule('../src/entry-manager/bulk-editor-tab/bulk-edit-row.position.js', {
    './bulk-edit-row.helpers.js': helpers,
    '../entry-manager.utils.js': { setTooltip() {} },
    '../../shared/original-data.js': { mirrorEntryFieldsToOriginalData() {} },
    '../../shared/multiselect-dropdown.js': {
      MULTISELECT_DROPDOWN_CLOSE_HANDLER: Symbol(), closeOpenMultiselectDropdownMenus() {},
      wireMultiselectDropdownKeyboardNavigation: () => ({ handleKeydown() {} }),
    },
  }, { document: { createElement: (tag) => new Element(tag) }, localStorage: { getItem: () => null } });
  const tbody = new Element('tbody'), applyRegistry = [], cache = { A: { entries: {} } };
  const labels = ['↑Char', '↓Char', '↑AN'];
  const input = new Element('select');
  for (let uid = 0; uid < 204; uid++) {
    cache.A.entries[uid] = { uid, position: 0 };
    const tr = new Element('tr');
    tr.setAttribute('data-book', 'A');
    tr.setAttribute('data-uid', uid);
    tr.querySelector = () => uid === 202 ? input : null;
    tr.preview = labels[0];
    tr.stwidRefreshPending = () => { tr.preview = labels[cache.A.entries[uid]?.position]; };
    tbody.append(tr);
  }
  const saves = [];
  const { positionContainer } = buildBulkPositionSection({
    dom: { order: { tbody } }, cache, applyRegistry, isEntryManagerRowSelected: () => true,
    saveWorldInfo: (name, data) => { saves.push(data); },
    buildSavePayload: (name) => structuredClone(cache[name]),
    getPositionOptions: () => labels.map((label, value) => ({ value, label })),
    applyEntryManagerPositionFilterToRow: (tr, entry) => { tr.filteredPosition = entry.position; },
    isOutletPosition: () => false, debounce: (fn) => fn,
  });
  positionContainer.find(el => el.tagName === 'select').value = '1';
  const run = applyRegistry[0].runApply();
  assert.equal(saves.length, 1);
  assert.ok(Object.values(saves[0].entries).every(entry => entry.position === 1));
  assert.equal(tbody.children[199].preview, labels[1]);
  assert.equal(tbody.children[203].preview, labels[0]);
  // The host sends cloned entries back before the next UI batch. A later
  // change may also remove a row, remap its UID, or replace a saved value.
  cache.A.entries = structuredClone(saves[0].entries);
  delete cache.A.entries[200];
  tbody.children[201].setAttribute('data-uid', 400);
  cache.A.entries[202].position = 2;
  gate.resolve();
  await run;
  assert.equal(tbody.children[200].filteredPosition, undefined);
  assert.equal(tbody.children[201].filteredPosition, undefined);
  assert.equal(input.value, '2');
  assert.equal(tbody.children[202].filteredPosition, 2);
  assert.equal(tbody.children[203].preview, labels[1]);
  assert.equal(saves.length, 1);
});

test('a mid-batch scope change never leaves partial or unsent cache writes behind', async () => {
  const gate = deferred();
  const helpers = await loadBulkHelpers({
    yieldTask: () => gate.promise,
    mirror: (book, entry) => { book.shadow[entry.uid] = entry.order; },
  });
  const tbody = new Element('tbody'), applyButton = new Element();
  const dom = { order: { tbody } };
  const cache = { A: { entries: {}, shadow: {} }, B: { entries: {}, shadow: {} } };
  for (let uid = 0; uid < 201; uid++) {
    for (const book of ['A', 'B']) {
      const row = new Element('tr');
      row.setAttribute('data-book', book);
      row.setAttribute('data-uid', uid);
      row.querySelector = () => null;
      cache[book].entries[uid] = { uid, order: -1 };
      cache[book].shadow[uid] = -1;
      tbody.append(row);
    }
  }
  const saves = [];
  applyButton.classList.add(helpers.APPLY_DIRTY_CLASS);
  const run = helpers.runBulkNumericFieldApply({
    dom, cache, applyButton, isEntryManagerRowSelected: () => true,
    resolveValue: (_, index) => index, entryField: 'order', rowInputName: 'order',
    buildSavePayload: (name) => Object.values(cache[name].entries).map(entry => entry.order),
    saveWorldInfo: (name, payload) => { saves.push([name, payload]); },
  });
  const expected = Array.from({ length: 201 }, (_, i) => 2 * i);
  assert.deepEqual(saves, [['A', expected]], 'the full book was submitted before the first DOM yield');
  assert.deepEqual(Object.values(cache.A.shadow), expected);
  dom.order.tbody = new Element('tbody');
  gate.resolve();
  await run;
  assert.equal(saves.length, 1);
  assert.ok(Object.values(cache.B.entries).every(entry => entry.order === -1));
  assert.ok(Object.values(cache.B.shadow).every(value => value === -1));
  assert.equal(applyButton.classList.contains(helpers.APPLY_DIRTY_CLASS), true);
});

test('revoking a book while the previous save is in flight prevents cache and shadow writes', async () => {
  const gate = deferred();
  const helpers = await loadBulkHelpers();
  const tbody = new Element('tbody'), applyButton = new Element();
  const cache = { A: { entries: { 0: { uid: 0 } } }, B: { entries: { 0: { uid: 0 } } } };
  const hidden = new Set();
  const dom = { order: { tbody, canSaveBook: name => !hidden.has(name) } };
  for (const book of ['A', 'B']) {
    const row = new Element('tr');
    row.setAttribute('data-book', book);
    row.setAttribute('data-uid', 0);
    tbody.append(row);
  }
  const committed = [], sent = [];
  const run = helpers.runBulkTargetsApply({
    dom, cache, applyButton, isEntryManagerRowSelected: () => true,
    commit: target => committed.push(target.bookName), applyToTarget() {},
    buildSavePayload: name => name, saveWorldInfo: name => { sent.push(name); return gate.promise; },
  });
  hidden.add('B');
  gate.resolve();
  await run;
  assert.deepEqual(committed, ['A']);
  assert.deepEqual(sent, ['A']);
});

test('logical selection and reverse bulk order survive row eviction, interleaved books and UID zero', async () => {
  const { runBulkNumericFieldApply } = await loadBulkHelpers();
  const cache = { A: { entries: {} }, B: { entries: {} } };
  const counter = createSelectionCounter();
  const order = { tbody: new Element('tbody') };
  const model = order.model = createManagerModel({ order, cache, current: () => true, counter, filter() {} });
  for (let uid = 0; uid < 4; uid++) {
    for (const book of ['A', 'B']) {
      cache[book].entries[uid] = { uid, order: -1 };
      model.add(book, uid);
    }
  }
  model.select(model.get('A', 1), false);
  model.filter(model.get('B', 2), true);
  model.flush();
  assert.equal(model.matching.length, 7);
  assert.deepEqual(counter.snapshot(), { total: 8, selected: 7, visible: 7, visibleSelected: 6 });
  const obsolete = new Element('tr');
  obsolete.querySelector = () => assert.fail('Stale row retained');
  model.get('A', 3).row = obsolete;
  const input = new Element('input');
  const saves = [];
  await runBulkNumericFieldApply({
    dom: { order }, cache, applyButton: new Element(), reverse: true,
    isEntryManagerRowSelected: record => record.selected,
    resolveValue: (_, i) => i, entryField: 'order', rowInputName: 'order',
    buildSavePayload: name => Object.values(cache[name].entries).map(e => e.order),
    saveWorldInfo(name, payload) {
      saves.push([name, payload]);
      if (name === 'B') {
        model.get('A', 3).row = null;
        obsolete.isConnected = false;
        model.get('A', 0).row = { querySelector: () => input };
      }
    },
  });
  assert.deepEqual(saves, [['B', [4, 3, -1, 0]], ['A', [5, -1, 2, 1]]]);
  assert.equal(input.value, '5');
  assert.deepEqual(counter.snapshot(), { total: 8, selected: 7, visible: 7, visibleSelected: 6 });
});

test('overlapping logical UID remaps preserve drafts, matching sets, selection, cache lookup and Find', () => {
  const cache = { A: { entries: { 0: { uid: 0 }, 1: { uid: 1 } } } };
  const memory = createScopeMemory();
  const root = {};
  const order = { memory, filter: { root } };
  const model = createManagerModel({ order, cache, current: () => true, counter: createSelectionCounter(), filter() {} });
  const first = model.add('A', 0), second = model.add('A', 1);
  model.select(second, false);
  root.stwidScriptMatches = new Set([first.key]);
  order.findKey = second.key;
  order.findOrigin = { key: first.key, column: 'drag', index: 1 };
  memory.capture(model.rows, record => record.selected);
  const input = { name: 'order', value: '731', matches: () => true };
  input.closest = () => ({ dataset: { col: 'order' }, closest: () => first });
  const tbody = new Element('tbody');
  memory.watch(tbody, () => true);
  tbody.listeners.get('input')({ type: 'input', target: input });
  cache.A.entries = { 1: { uid: 1, comment: 'First' }, 2: { uid: 2, comment: 'Second' } };
  model.remap('A', new Map([[0, 1], [1, 2]]));
  assert.equal(model.get('A', 0), undefined);
  assert.equal(model.get('A', 1), first);
  assert.equal(model.get('A', 2), second);
  assert.equal(first.data.comment, 'First');
  assert.equal(second.data.comment, 'Second');
  assert.equal(order.findKey, second.key);
  assert.equal(order.findOrigin.key, first.key, 'the overlapping source UID must move exactly once');
  assert.deepEqual([...root.stwidScriptMatches], [first.key]);
  assert.equal(memory.selectionFor(first.key), true);
  assert.equal(memory.selectionFor(second.key), false);
  const restored = { name: 'order' };
  memory.restoreDrafts({ key: first.key, stwidHydrateCell: () => ({ querySelector: () => restored }) });
  assert.equal(restored.value, '731');
  memory.restoreDrafts({ key: second.key, stwidHydrateCell: assert.fail });
  model.remove(first);
  assert.equal(order.findOrigin, undefined, 'a reused UID must not inherit the deleted focus target');
});

test('filtering and moving logical entries never consult a mounted row or cross a hidden neighbour', () => {
  const { api, dom, entries } = filterHarness();
  const cache = { A: { entries: Object.fromEntries(entries.filter(e => e.book === 'A').map(e => [e.data.uid, e.data])) } };
  const counter = createSelectionCounter();
  const model = dom.order.model = createManagerModel({
    order: dom.order, cache, current: () => true, counter, filter: api.createEntryManagerRowFilter(),
  });
  for (const uid of [1, 2, 4]) model.add('A', uid);
  model.flush();
  assert.deepEqual(model.matching.map(r => r.uid), ['1']);
  assert.equal(counter.snapshot().visibleSelected, 1);
  assert.equal(model.rows.every(record => record.row === null), true);
  cache.A.entries[4] = { ...cache.A.entries[1], uid: 4 };
  api.createEntryManagerRowFilter()(model.get('A', 4), cache.A.entries[4]);
  model.move(model.get('A', 4), model.get('A', 1), false);
  assert.deepEqual(model.rows.map(r => r.uid), ['4', '1', '2']);
  assert.deepEqual(model.matching.map(r => r.uid), ['4', '1']);
  assert.equal(counter.snapshot().visibleSelected, 2);
});

test('a render superseded during custom-order saving cannot build or append a table', async () => {
  const save = deferred();
  const h = await renderHarness({
    saveWorldInfo: (book) => book === 'A' ? save.promise : Promise.resolve(),
    ensureCustomDisplayIndex: (book) => [book],
  });
  const first = h.renderEntryManager('A');
  await turn();
  await h.renderEntryManager('B');
  save.resolve();
  await first;
  assert.deepEqual(h.built, ['B']);
  assert.equal(h.dom.editor.children.length, 1);
});

test('closing during preparation and superseding selection restoration abandon old renders', async () => {
  const save = deferred();
  const closing = await renderHarness({ saveWorldInfo: () => save.promise, ensureCustomDisplayIndex: () => ['A'] });
  const open = closing.renderEntryManager('A');
  closing.dom.order.toggle.classList.remove('stwid--state-active');
  save.resolve();
  await open;
  assert.deepEqual(closing.built, []);

  const gate = deferred();
  const restoring = await renderHarness({ yieldTask: () => gate.promise });
  const first = restoring.renderEntryManager('A', { selectedRowKeys: new Set() });
  await turn();
  const oldRows = restoring.dom.order.tbody.children;
  assert.equal(oldRows.filter((row) => row.selected === false).length, 200);
  await restoring.renderEntryManager('B');
  gate.resolve();
  await first;
  assert.equal(oldRows.filter((row) => row.selected === false).length, 200);
  assert.equal(restoring.dom.editor.children.length, 1);
});

test('row construction filters within each budget and stops at the first obsolete yield', async () => {
  const gate = deferred();
  let current = true;
  let filtered = 0;
  const dom = { order: {} };
  const { buildTableBody } = await loadModule('../src/entry-manager/table/table.body.js', {
    '../../shared/utils.js': {
      createWorkBudget: (options) => createWorkBudget({ ...options, now: () => 0, yieldTask: () => gate.promise }),
    },
    './table.body.row-sorting.js': { setupEntryManagerSorting: () => ({}) },
    './table.body.cells.js': { buildEntryManagerRow: () => new Element('tr') },
    './table.hydration.js': { createTableHydration: () => ({ start() {}, dispose() {} }) },
    '../entry-manager.utils.js': { createCharacterFilterIndex: () => ({}) },
    './table.body.character-filter.js': { resetCharacterFilterCells() {} },
    './table.selection.js': { createSelectionCounter },
    './table.model.js': { createManagerModel },
    './table.view.js': { installTableView() {}, useManagerWindow: () => false },
  }, {
    document: {
      createElement: (tag) => new Element(tag),
      querySelector: () => ({ querySelector: () => new Element() }),
    },
  });
  const running = buildTableBody({
    dom, cache: { A: { entries: {} } }, entries: Array.from({ length: 1000 }, (_, uid) => ({ book: 'A', data: { uid } })),
    isRenderCurrent: () => current,
    createEntryManagerRowFilter: () => () => { filtered += 1; },
    updateEntryManagerSelectAllButton: () => assert.fail('Obsolete builds must not publish selection state'),
  });
  await turn();
  assert.equal(filtered, 50);
  assert.equal(dom.order.tbody.children.length, 50);
  current = false;
  gate.resolve();
  await running;
  assert.equal(filtered, 50);
});

test('a host change during a construction yield rebuilds once from current entries, before publishing the view', async () => {
  const gate = deferred();
  const dom = { order: {} };
  let refreshed = 0;
  let published = 0;
  const cache = { A: { entries: { 0: { uid: 0 }, 1: { uid: 1 } } } };
  const { buildTableBody } = await loadModule('../src/entry-manager/table/table.body.js', {
    '../../shared/utils.js': {
      createWorkBudget: () => () => gate.promise,
    },
    './table.body.row-sorting.js': { setupEntryManagerSorting: () => ({}) },
    './table.body.cells.js': { buildEntryManagerRow: () => assert.fail('virtual rows should mount through the viewport') },
    './table.hydration.js': { createTableHydration: () => ({ start() {}, dispose() {} }) },
    '../entry-manager.utils.js': { createCharacterFilterIndex: () => ({}) },
    './table.body.character-filter.js': { resetCharacterFilterCells() {} },
    './table.selection.js': { createSelectionCounter },
    './table.model.js': { createManagerModel },
    './table.view.js': { installTableView() { published++; }, useManagerWindow: () => true },
  }, {
    document: {
      createElement: (tag) => Object.assign(new Element(tag), { replaceChildren() { this.children = []; } }),
      querySelector: () => ({ querySelector: () => new Element() }),
    },
  });
  const entries = () => Object.values(cache.A.entries).map(data => ({ book: 'A', data }));
  const running = buildTableBody({
    dom, cache, entries: entries(), getLatestEntries: () => { refreshed++; return entries(); },
    isRenderCurrent: () => true, createEntryManagerRowFilter: () => () => {},
    updateEntryManagerSelectAllButton: () => {},
  });
  await turn();
  assert.equal(dom.order.model.rows.length, 1);
  assert.equal(published, 0);
  cache.A.entries = { 58: { uid: 58 } };
  dom.order.model.changedDuringBuild = true;
  gate.resolve();
  await running;
  assert.equal(refreshed, 1);
  assert.equal(published, 1);
  assert.deepEqual(dom.order.model.rows.map(record => record.uid), ['58']);
  assert.equal(dom.order.model.get('A', 0), undefined);
  assert.equal(dom.order.selection.counter.snapshot().selected, 1);
});

test('the manager toggle can close pending rendering while preserving dirty guards and open locking', async () => {
  const gate = deferred();
  const dom = { order: {}, drawer: { body: new Element() } };
  let opens = 0;
  let clears = 0;
  let warnings = 0;
  let dirty = false;
  const { createSettingsTabContent } = await loadModule(
    '../src/book-browser/browser-tabs/browser-tabs.settings-tab.js', {}, {
      document: { createElement: (tag) => new Element(tag) },
      toastr: { warning: () => { warnings += 1; } },
    },
  );
  createSettingsTabContent({
    dom,
    openEntryManager: async () => {
      opens += 1;
      dom.order.toggle.classList.add('stwid--state-active');
      await gate.promise;
    },
    getListPanelApi: () => ({ getBookVisibilityScope: () => ['A'] }),
    getEditorPanelApi: () => ({ isDirty: () => dirty, clearEditor: () => { clears += 1; } }),
    getCurrentEditor: () => ({ name: 'A', uid: 0 }),
  });
  const click = dom.order.toggle.listeners.get('click');
  const opening = click();
  dirty = true;
  await click();
  assert.equal(warnings, 1);
  assert.equal(clears, 0);
  dirty = false;
  await click();
  assert.equal(clears, 1);
  assert.equal(dom.order.toggle.classList.contains('stwid--state-active'), false);
  await click();
  assert.equal(opens, 1, 'A cancelled open must settle before this button opens again');
  gate.resolve();
  await opening;
  await click();
  assert.equal(opens, 2);
});
