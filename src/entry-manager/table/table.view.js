import { createRowWindow, MANAGER_THRESHOLD } from '../../shared/row-window.js';
import { Settings } from '../../shared/settings.js';
import { createWorkBudget } from '../../shared/utils.js';
import { releaseCharacterFilterCell } from './table.body.character-filter.js';
import { captureRowFocus, restoreRowFocus } from './table.focus.js';

export const useManagerWindow = (count, order) =>
  count >= MANAGER_THRESHOLD && !order.showAllRows && Settings.instance.managerRendering !== 'full';

// Both renderers share the tbody, controls and logical scope. Switching modes
// cannot restart an active script, cancel a save or select additional entries.
export function installTableView({ model, tbody, order, mount, columns, hydration }) {
  const events = new AbortController();
  const listen = (el, type, fn) => el.addEventListener(type, fn, { signal: events.signal });
  let switching = false;
  let queuedSwitch = false;
  const staged = new Set();
  let pointer = false;
  let composing = false;
  let deferred = false;
  let disposed = false;
  const current = () => !disposed && model.current();
  const release = record => {
    staged.delete(record);
    const row = record.row;
    if (!row) return;
    record.row = null;
    hydration.remove(row);
    releaseCharacterFilterCell(record.book, record.uid);
    const registry = order.entries[record.book];
    if (registry?.[record.uid] === row) delete registry[record.uid];
  };
  model.release = record => {
    if (model.virtual && !staged.has(record)) return; // setKeys evicts ordinary window rows.
    record.row?.remove();
    release(record);
  };
  const getRow = record => {
    if (!record.row) hydration.add(mount(record));
    else if (staged.delete(record)) {
      hydration.add(record.row);
    }
    return record.row;
  };
  const createWindow = () => createRowWindow({
    container: tbody, root: () => model.root, estimate: 70, mobileEstimate: 93, columns,
    mount: getRow, unmount: release,
    pinned: (record, row) => record === model.dragSource ||
      Boolean(row.querySelector('.stwid--character-filter-menu.stwid--state-active')),
  });
  const renderFull = () => {
    let cursor = tbody.firstChild;
    let index = 2;
    for (const record of model.rows) {
      const row = getRow(record);
      if (cursor !== row) tbody.insertBefore(row, cursor);
      if (!record.filtered) {
        const position = String(index++);
        if (row.getAttribute('aria-rowindex') !== position) row.setAttribute('aria-rowindex', position);
      }
      cursor = row.nextSibling;
    }
  };
  model.render = () => {
    if (!current()) return;
    tbody.parentElement?.setAttribute('aria-rowcount', model.matching.length + 1);
    if (model.virtual) {
      model.window ??= createWindow();
      model.window.setKeys(model.matching);
    } else renderFull();
  };
  model.reveal = (key, align) => {
    const record = model.getByKey(key);
    if (!record || record.filtered || !current()) return null;
    if (model.window) return model.window.reveal(record, align);
    const row = record.row;
    if (model.root && row) {
      const rect = row.getBoundingClientRect();
      const inset = align === 'start' ? 0 : (model.root.clientHeight - rect.height) / 2;
      model.root.scrollTop += rect.top - model.root.getBoundingClientRect().top - inset;
    }
    return row;
  };
  model.anchor = () => {
    const root = model.root;
    if (!root || !tbody.isConnected) return null;
    const top = root.getBoundingClientRect().top;
    const wrap = tbody.closest('.stwid--order-table-wrap');
    const rows = model.matching;
    let index = model.window?.at(top);
    if (index == null) {
      let hi = rows.length;
      index = 0;
      while (index < hi) {
        const mid = (index + hi) >> 1;
        if (rows[mid].row.getBoundingClientRect().bottom <= top) index = mid + 1;
        else hi = mid;
      }
    }
    const record = rows[index];
    return { left: wrap.scrollLeft, top: root.scrollTop, key: record?.key, index,
      offset: record?.row?.getBoundingClientRect().top - top };
  };
  model.restoreAnchor = anchor => {
    if (!model.root || !anchor || !current()) return;
    const record = model.getByKey(anchor.key) ?? model.matching[Math.min(anchor.index, model.matching.length - 1)];
    const row = record && Number.isFinite(anchor.offset) && model.reveal(record.key, 'start');
    if (row) model.root.scrollTop += row.getBoundingClientRect().top - model.root.getBoundingClientRect().top - anchor.offset;
    else model.root.scrollTop = anchor.top;
    tbody.closest('.stwid--order-table-wrap').scrollLeft = anchor.left;
    model.window?.refresh();
  };
  const changeMode = async () => {
    if (!current()) return;
    if (switching) {
      queuedSwitch = true;
      return;
    }
    const virtual = useManagerWindow(model.rows.length, order);
    if (virtual === model.virtual) return;
    if (pointer || composing || model.dragSource) {
      deferred = true;
      return;
    }
    switching = true;
    try {
      if (!virtual) {
        // Prepare missing rows off the document with a bounded work budget.
        // The virtual list remains usable throughout, including mid-scroll.
        const checkpoint = createWorkBudget({ maxItems: 50 });
        for (const record of model.rows) {
          if (!current()) return;
          if (!record.row && record.data) {
            mount(record);
            staged.add(record);
          }
          const pause = checkpoint();
          if (pause) await pause;
        }
        if (!current()) return;
        if (useManagerWindow(model.rows.length, order)) return;
        if (pointer || composing || model.dragSource) {
          deferred = true;
          return;
        }
      }
      const anchor = model.anchor();
      const focused = captureRowFocus(tbody);
      if (virtual) {
        for (const record of model.rows) release(record);
        tbody.replaceChildren();
      } else {
        model.window.dispose();
        model.window = null;
      }
      model.virtual = virtual;
      model.flush();
      // Reacquire first so the window pins a focused control even when the
      // previous viewport was scrolled far away from its row.
      restoreRowFocus(model, focused);
      model.restoreAnchor(anchor);
    } finally {
      // A toggle back, a late pointer/IME event or a scope replacement can
      // interrupt promotion. Do not retain detached controls in the registry.
      for (const record of staged) release(record);
      switching = false;
      if (queuedSwitch && !deferred) {
        queuedSwitch = false;
        void changeMode();
      }
    }
  };
  const resume = () => {
    if (!deferred) return;
    deferred = false;
    void changeMode();
  };
  order.refreshRendering = changeMode;
  listen(window, 'stwid-rendering-change', event => {
    if (event.detail === 'manager') void changeMode();
  });
  listen(tbody, 'pointerdown', () => { pointer = true; });
  const releasePointer = () => { pointer = false; if (deferred) setTimeout(resume, 0); };
  listen(window, 'pointerup', releasePointer);
  listen(window, 'pointercancel', releasePointer);
  listen(tbody, 'compositionstart', () => { composing = true; });
  listen(tbody, 'compositionend', () => { composing = false; resume(); });
  const observer = new MutationObserver(() => {
    if (!current()) return;
    // Staged rows are outside tbody while Full is prepared. Keep their
    // placeholders in step if the user changes columns during a build yield.
    for (const record of staged) record.row.stwidSyncColumns();
    model.window?.invalidate();
  });
  model.attach = root => {
    model.root = root;
    tbody.parentElement.setAttribute('aria-rowcount', model.matching.length + 1);
    model.window?.refresh();
    observer.observe(tbody.closest('.stwid--entry-manager'), { attributes: true, attributeFilter: ['class'] });
  };
  model.dispose = () => {
    disposed = true;
    events.abort();
    observer.disconnect();
    for (const record of staged) release(record);
    model.cancel();
    model.window?.dispose();
    if (order.model === model) {
      order.model = undefined;
      order.refreshRendering = undefined;
    }
  };
  model.flush();
}
