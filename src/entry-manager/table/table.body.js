import { createWorkBudget } from '../../shared/utils.js';
import { setupEntryManagerSorting } from './table.body.row-sorting.js';
import { buildEntryManagerRow } from './table.body.cells.js';
import { createTableHydration } from './table.hydration.js';
import { createCharacterFilterIndex } from '../entry-manager.utils.js';
import { resetCharacterFilterCells } from './table.body.character-filter.js';
import { createSelectionCounter } from './table.selection.js';
import { createManagerModel } from './table.model.js';
import { installTableView, useManagerWindow } from './table.view.js';

// Even lightweight row placeholders share a bounded budget with initial filters.
const ROW_BUILD_BATCH_SIZE = 50;

// Exported for tests only — a failed save is invisible to callers (enqueueSave
// always resolves), so the failure path is covered directly. Everything inside
// the extension still reaches this through buildTableBody().
export function createBookSaveSerializer(saveWorldInfo, buildSavePayload, canSaveBook = () => true) {
  const inFlightByBook = new Map();
  const pendingByBook = new Map();
  const reportFailure = (bookName, err) => {
    console.error('[WorldInfoDrawer] Entry Manager save failed for book:', bookName, err);
    toastr.error(`Failed to save "${bookName}" — the last edit may not have been kept.`);
  };

  async function runSave(bookName) {
    do {
      const payload = pendingByBook.get(bookName);
      pendingByBook.delete(bookName);
      try {
        if (await saveWorldInfo(bookName, payload, true) === false) throw new Error('Save was declined.');
      } catch (err) {
        reportFailure(bookName, err);
      }
    } while (pendingByBook.has(bookName));
    inFlightByBook.delete(bookName);
  }

  async function enqueueSave(bookName) {
    // Snapshot the latest accepted edit while its book is eligible. A later
    // scope switch cannot revoke it or add hidden changes to the payload.
    if (!canSaveBook(bookName)) return false;
    try {
      pendingByBook.set(bookName, buildSavePayload(bookName));
    } catch (err) {
      reportFailure(bookName, err);
      return false;
    }
    let active = inFlightByBook.get(bookName);
    if (!active) {
      active = {};
      inFlightByBook.set(bookName, active);
      active.promise = runSave(bookName);
    }
    await active.promise;
  }
  enqueueSave.whenIdle = bookName => inFlightByBook.get(bookName)?.promise;
  return enqueueSave;
}

function getEntryEditTemplates() {
  const entryEditTemplate = document.querySelector('#entry_edit_template');
  const enabledToggleTemplate = entryEditTemplate?.querySelector('[name="entryKillSwitch"]');
  const strategyTemplate = entryEditTemplate?.querySelector('[name="entryStateSelector"]');
  const positionTemplate = entryEditTemplate?.querySelector('[name="position"]');
  if (!enabledToggleTemplate || !strategyTemplate || !positionTemplate) {
    throw new Error(
      '[WorldInfoDrawer] Missing entry edit template controls for Entry Manager render.',
    );
  }
  return { enabledToggleTemplate, strategyTemplate, positionTemplate };
}

export async function buildTableBody({
  isRenderCurrent,
  createEntryManagerRowFilter,
  entries,
  getLatestEntries,
  entryManagerState,
  dom,
  cache,
  refreshOutletFilterIndicator,
  refreshAutomationIdFilterIndicator,
  refreshGroupFilterIndicator,
  isOutletPosition,
  saveWorldInfo,
  buildSavePayload,
  focusWorldEntry,
  isEntryManagerRowSelected,
  setEntryManagerRowSelected,
  updateEntryManagerSelectAllButton,
  refreshSelectionCount,
  applyEntryManagerStrategyFilterToRow,
  applyEntryManagerPositionFilterToRow,
  applyEntryManagerRecursionFilterToRow,
  applyEntryManagerOutletFilters,
  applyEntryManagerAutomationIdFilters,
  applyEntryManagerGroupFilters,
  syncEntryManagerOutletFilters,
  syncEntryManagerAutomationIdFilters,
  syncEntryManagerGroupFilters,
  entryState,
  getEntryManagerRows,
  setEntryManagerSort,
  SORT,
  SORT_DIRECTION,
  getSortableDelay,
  $,
}) {
  if (!isRenderCurrent()) return null;
  const tbody = document.createElement('tbody');
  dom.order.tbody = tbody;
  dom.order.selection = { tbody, counter: createSelectionCounter() };

  // Keep one per-book queue across table replacements and reject new work
  // from stale controls before their listeners can mutate the cache.
  const queue = dom.order.saveQueue ??= createBookSaveSerializer(saveWorldInfo, buildSavePayload, dom.order.canSaveBook);
  const current = () => isRenderCurrent() && dom.order.tbody === tbody;
  const enqueueSave = (name) => {
    if (!current()) return Promise.resolve(false);
    const pending = queue(name);
    dom.order.refreshFind?.();
    return pending;
  };
  const guard = (event) => {
    const book = event.target.closest('tr[data-book]')?.getAttribute('data-book');
    if (!current() || (book && dom.order.canSaveBook?.(book) === false)) event.stopImmediatePropagation();
  };
  for (const type of ['change', 'click']) tbody.addEventListener(type, guard, true);
  const { enabledToggleTemplate, strategyTemplate, positionTemplate } = getEntryEditTemplates();
  const characterFilterIndex = createCharacterFilterIndex();
  const optionLabels = (select) => {
    const labels = new Map();
    for (const option of select.options ?? []) {
      // Native select.value resolves the first option when values repeat.
      if (!labels.has(option.value)) labels.set(option.value, option.textContent);
    }
    return labels;
  };
  const strategyLabels = optionLabels(strategyTemplate);
  const positionLabels = optionLabels(positionTemplate);
  const model = dom.order.model = createManagerModel({
    order: dom.order, cache, current, counter: dom.order.selection.counter, filter: createEntryManagerRowFilter(),
  });
  Object.assign(model, {
    strategyLabels, positionLabels, entryState, isOutletPosition, characterFilterIndex,
    virtual: useManagerWindow(entries.length, dom.order),
  });
  const { getVisibleEntryManagerRows, updateCustomOrderFromDom, disposeSorting } = setupEntryManagerSorting({
    tbody,
    dom,
    cache,
    entryManagerState,
    isRenderCurrent,
    enqueueSave,
    setEntryManagerSort,
    SORT,
    SORT_DIRECTION,
    getSortableDelay,
    $,
    getEntryManagerRows,
  });

  const mount = record => {
    const row = buildEntryManagerRow({
      record,
      entryRow: { book: record.book, data: record.data },
      entryManagerState,
      characterFilterIndex,
      strategyLabels,
      positionLabels,
      dom,
      cache,
      enqueueSave,
      focusWorldEntry,
      isEntryManagerRowSelected,
      setEntryManagerRowSelected,
      updateEntryManagerSelectAllButton,
      refreshSelectionCount,
      applyEntryManagerStrategyFilterToRow,
      applyEntryManagerPositionFilterToRow,
      applyEntryManagerRecursionFilterToRow,
      syncEntryManagerOutletFilters,
      syncEntryManagerAutomationIdFilters,
      syncEntryManagerGroupFilters,
      refreshOutletFilterIndicator,
      refreshAutomationIdFilterIndicator,
      refreshGroupFilterIndicator,
      applyEntryManagerOutletFilters,
      applyEntryManagerAutomationIdFilters,
      applyEntryManagerGroupFilters,
      isOutletPosition,
      entryState,
      enabledToggleTemplate,
      strategyTemplate,
      positionTemplate,
      getVisibleEntryManagerRows,
      updateCustomOrderFromDom,
    });
    dom.order.memory?.restoreDrafts(row);
    return row;
  };

  // Install cleanup before the first yield. A close or scope replacement
  // during construction must also release sorting and document listeners.
  const hydration = dom.order.hydration = createTableHydration({
    tbody,
    isRenderCurrent,
    onRootChange: root => model.attach(root),
    onDispose: () => {
      disposeSorting?.();
      model.dispose?.();
      if (dom.order.tbody === tbody) {
        resetCharacterFilterCells();
        dom.order.model = undefined;
        dom.order.entries = Object.create(null);
        dom.order.tbody = undefined;
        dom.order.selection = undefined;
      }
    },
  });
  while (current()) {
    const checkpoint = createWorkBudget({ maxItems: model.virtual ? 1000 : ROW_BUILD_BATCH_SIZE });
    for (const entryRow of entries) {
      const record = model.add(entryRow.book, entryRow.data.uid);
      if (!model.virtual) tbody.append(mount(record));
      const pause = checkpoint();
      if (pause) await pause;
      if (!current()) { hydration.dispose(); return tbody; }
      if (model.changedDuringBuild) break;
    }
    if (!model.changedDuringBuild) break;
    entries = getLatestEntries();
    model.restartBuild();
    model.virtual = useManagerWindow(entries.length, dom.order);
    dom.order.entries = Object.create(null);
    resetCharacterFilterCells();
    tbody.replaceChildren();
  }
  if (!current()) { hydration.dispose(); return tbody; }
  updateEntryManagerSelectAllButton();
  installTableView({
    model, tbody, order: dom.order, mount, hydration,
    columns: () => 4 + Object.values(entryManagerState.columns).filter(Boolean).length,
  });

  return tbody;
}
