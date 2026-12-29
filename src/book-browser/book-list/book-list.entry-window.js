import { createRowWindow, DRAWER_THRESHOLD } from '../../shared/row-window.js';

const ENTRY_HEIGHT = 41;
const MOBILE_ENTRY_HEIGHT = 54;
const entryIncludes = (entry, query) =>
  `${entry.comment ?? ''}\n${(entry.key ?? []).join(', ')}`.toLowerCase().includes(query);

// A book has one logical order including query-hidden entries (Shift-click),
// one filtered order, and a registry containing only currently mounted rows.
export function createEntryWindows({ runtime, listPanelState, getBookSortChoice }) {
  const active = new Map();
  const queryFor = (name) => {
    const query = (listPanelState.searchInput?.value ?? '').toLowerCase();
    if (!query || name.toLowerCase().includes(query)) return '';
    return listPanelState.searchEntriesInput?.checked && query.length >= 2 ? query : null;
  };

  const matchesEntry = (name, uid) => {
    const world = runtime.cache[name];
    const entry = world?.entries?.[uid];
    const root = world?.dom?.root;
    if (!entry || !root || runtime.isPrimaryBookHidden?.(name) ||
        root.classList.contains('stwid--filter-visibility') ||
        root.classList.contains('stwid--filter-query')) return false;
    const query = queryFor(name);
    return query !== null && (!query || entryIncludes(entry, query));
  };

  const storeOrder = (world, sorted, choice) => {
    const rows = world.rowRender;
    rows.order = sorted.map(entry => String(entry.uid));
    rows.positions = new Map(rows.order.map((uid, i) => [uid, i]));
    rows.orderRevision = rows.revision;
    rows.sort = choice.sort;
    rows.direction = choice.direction;
  };

  const updateOrder = (name, world, force = false) => {
    const rows = world.rowRender;
    const choice = getBookSortChoice(name);
    const changed = force || !rows.order || rows.orderRevision !== rows.revision ||
      rows.sort !== choice.sort || rows.direction !== choice.direction;
    if (changed) {
      const sorted = runtime.sortEntries(Object.values(world.entries), choice.sort, choice.direction);
      storeOrder(world, sorted, choice);
    }
    if (!rows.window) return;
    const query = queryFor(name);
    if (!changed && query === rows.query && rows.search === rows.appliedSearch) return;
    rows.query = query;
    rows.appliedSearch = rows.search;
    // Searches over an existing window already collected every matching UID
    // with a yielding scan. Newly expanded books only had a first-match scan.
    const matches = rows.search?.query === query && rows.search.revision === rows.revision
      ? rows.search.matches : null;
    const keys = query === null ? [] : !query ? rows.order :
      rows.order.filter(uid => matches ? matches.has(uid) : entryIncludes(world.entries[uid], query));
    rows.window.setKeys(keys);
  };

  const release = (world) => {
    const rows = world.rowRender;
    active.delete(world);
    rows.window?.dispose();
    rows.window = null;
    rows.order = rows.positions = rows.search = rows.appliedSearch = null;
  };

  const prune = (all = false) => {
    for (const [world, name] of active) {
      if (all || runtime.cache[name] !== world) release(world);
    }
  };

  const mount = (name, world) => {
    const { rowRender: rows, dom } = world;
    if (!rows.window) {
      dom.entryList.setAttribute('role', 'list');
      rows.status = 'windowed';
      active.set(world, name);
      rows.window = createRowWindow({
        container: dom.entryList,
        root: () => runtime.dom.books,
        estimate: ENTRY_HEIGHT, mobileEstimate: MOBILE_ENTRY_HEIGHT,
        mount: uid => runtime.renderEntry(world.entries[uid], name, null, { attach: false }),
        unmount: (uid, row) => {
          if (dom.entry[uid]?.root === row) delete dom.entry[uid];
        },
        pinned: (_, row) => row === runtime.dom.books.stwidDragEntry || row.stwidSaving,
      });
    }
    updateOrder(name, world);
  };

  const useWindows = (demand) => {
    if (runtime.Settings?.instance?.drawerRendering === 'full' ||
        runtime.dom.drawerShowAllRows?.checked) return false;
    let count = 0;
    for (const [, world] of demand) {
      const rows = world.rowRender;
      if (rows.countRevision !== rows.revision) {
        rows.count = Object.keys(world.entries).length;
        rows.countRevision = rows.revision;
      }
      count += rows.count;
      if (count >= DRAWER_THRESHOLD) return true;
    }
    return false;
  };

  return { storeOrder, updateOrder, matchesEntry, mount, useWindows, release, prune };
}
