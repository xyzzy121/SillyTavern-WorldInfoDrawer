import {
  buildEntryManagerRootEl,
  buildEntryManagerTopRows,
  buildEntryManagerTabs,
  buildEntryManagerFilterPanel,
  buildEntryManagerTable,
} from './bulk-editor-tab.sections.js';
import { registerBookReloadHooks } from '../../shared/book-reload.js';
import {
  registerCharacterFilterUpdateHook,
  resetCharacterFilterCells,
} from '../table/table.body.character-filter.js';
import { createWorkBudget } from '../../shared/utils.js';
import { BULK_APPLY_BATCH_SIZE } from './bulk-edit-row.helpers.js';
import { createScopeMemory, entryManagerRowKey } from '../logic/logic.scope.js';
import { closeOpenMultiselectDropdownMenus } from '../../shared/multiselect-dropdown.js';
import { installMobileManager } from '../mobile-manager.js';
import { installManagerFind } from '../table/table.find.js';

const resetBulkEditRow = (cleanupBulkEditRowRef) => {
  if (typeof cleanupBulkEditRowRef.current === 'function') {
    cleanupBulkEditRowRef.current();
    cleanupBulkEditRowRef.current = null;
  }
};

const resetEntryManagerStateForRender = ({
  book,
  entryManagerState,
  dom,
  syncEntryManagerStrategyFilters,
  syncEntryManagerPositionFilters,
  syncEntryManagerOutletFilters,
  syncEntryManagerAutomationIdFilters,
  syncEntryManagerGroupFilters,
  syncEntryManagerCharacterFilterValueFilters,
  getEditorPanelApi,
}) => {
  dom.order.filter.cancel?.();
  dom.order.hydration?.dispose();
  dom.order.hydration = undefined;
  entryManagerState.book = book;

  // R14b — the table is about to be rebuilt, so an open inline character/tag
  // filter dropdown is closed without saving; it must never write into a row
  // that no longer exists.
  resetCharacterFilterCells();

  syncEntryManagerStrategyFilters();
  syncEntryManagerPositionFilters();
  syncEntryManagerOutletFilters();
  syncEntryManagerAutomationIdFilters();
  syncEntryManagerGroupFilters();
  syncEntryManagerCharacterFilterValueFilters();

  const editorPanelApi = getEditorPanelApi();
  editorPanelApi.resetEditorState();

  dom.order.entries = Object.create(null);
  dom.order.memory = createScopeMemory();
  dom.order.filter.root = undefined;
  dom.order.filter.cancel = undefined;
  dom.order.filter.preview = undefined;
  dom.order.tbody = undefined;
};

const saveCustomDisplayIndexForBooks = async ({
  updatedBooks,
  saveWorldInfo,
  buildSavePayload,
}) => {
  for (const bookName of updatedBooks) {
    await saveWorldInfo(bookName, buildSavePayload(bookName), true);
  }
};

const persistCustomSortOrderIfNeeded = async ({
  book,
  isRenderCurrent,
  entryManagerState,
  SORT,
  ensureCustomDisplayIndex,
  saveWorldInfo,
  buildSavePayload,
}) => {
  if (entryManagerState.sort !== SORT.CUSTOM) return;

  const updatedBooks = ensureCustomDisplayIndex(book, isRenderCurrent);
  try {
    await saveCustomDisplayIndexForBooks({
      updatedBooks,
      saveWorldInfo,
      buildSavePayload,
    });
  } catch (err) {
    console.error('[STWID] Failed to save custom display index:', err);
    toastr.error('Failed to save custom sort order. Check console for details.');
  }
};

const renderEntryManager = async ({
  isRenderCurrent,
  createEntryManagerRowFilter,
  book = null,
  selectedRowKeys = null,
  scopeOnly = false,
  cleanupBulkEditRowRef,
  dom,
  cache,
  entryManagerState,
  ENTRY_MANAGER_COLUMNS_STORAGE_KEY,
  ENTRY_MANAGER_DEFAULT_COLUMNS,
  ENTRY_MANAGER_HIDE_KEYS_STORAGE_KEY,
  SORT,
  SORT_DIRECTION,
  appendSortOptions,
  ensureCustomDisplayIndex,
  saveWorldInfo,
  buildSavePayload,
  getEntryManagerEntries,
  applyEntryManagerSortToDom,
  updateEntryManagerPreview,
  clearEntryManagerScriptFilters,
  applyEntryManagerColumnVisibility,
  setEntryManagerSort,
  isEntryManagerRowSelected,
  setEntryManagerRowSelected,
  setAllEntryManagerRowSelected,
  updateEntryManagerSelectAllButton,
  applyEntryManagerStrategyFilters,
  applyEntryManagerStrategyFilterToRow,
  applyEntryManagerPositionFilterToRow,
  applyEntryManagerPositionFilters,
  applyEntryManagerRecursionFilterToRow,
  applyEntryManagerRecursionFilters,
  applyEntryManagerOutletFilters,
  applyEntryManagerOutletFilterToRow,
  applyEntryManagerAutomationIdFilters,
  applyEntryManagerGroupFilters,
  applyEntryManagerCharacterFilterPresenceFilters,
  applyEntryManagerCharacterFilterValueFilters,
  setEntryManagerRowFilterState,
  syncEntryManagerStrategyFilters,
  syncEntryManagerPositionFilters,
  syncEntryManagerOutletFilters,
  syncEntryManagerAutomationIdFilters,
  syncEntryManagerGroupFilters,
  syncEntryManagerCharacterFilterValueFilters,
  focusWorldEntry,
  entryState,
  isOutletPosition,
  getStrategyOptions,
  getStrategyValues,
  getPositionOptions,
  getPositionValues,
  getOutletOptions,
  getOutletValues,
  getAutomationIdOptions,
  getAutomationIdValues,
  getGroupOptions,
  getGroupValues,
  getCharacterFilterPickerOptions,
  normalizeStrategyFilters,
  normalizePositionFilters,
  normalizeOutletFilters,
  normalizeAutomationIdFilters,
  normalizeGroupFilters,
  getEntryManagerRows,
  SlashCommandParser,
  debounce,
  hljs,
  getSortableDelay,
  isTrueBoolean,
  $,
  getEditorPanelApi,
}) => {
  if (!isRenderCurrent()) return;
  resetBulkEditRow(cleanupBulkEditRowRef);

  resetEntryManagerStateForRender({
    book,
    entryManagerState,
    dom,
    syncEntryManagerStrategyFilters,
    syncEntryManagerPositionFilters,
    syncEntryManagerOutletFilters,
    syncEntryManagerAutomationIdFilters,
    syncEntryManagerGroupFilters,
    syncEntryManagerCharacterFilterValueFilters,
    getEditorPanelApi,
  });

  // Bulk and sort actions authorize each book at dispatch. Inline edits are
  // authorized on enqueue instead, so their queue uses the host directly.
  const saveEligibleBook = (name, ...args) =>
    dom.order.canSaveBook?.(name) === false ? false : saveWorldInfo(name, ...args);
  if (!scopeOnly) await persistCustomSortOrderIfNeeded({
    book,
    isRenderCurrent,
    entryManagerState,
    SORT,
    ensureCustomDisplayIndex,
    saveWorldInfo: saveEligibleBook,
    buildSavePayload,
  });

  if (!isRenderCurrent()) return;
  const entryManagerRootEl = buildEntryManagerRootEl({
    entryManagerState,
    applyEntryManagerColumnVisibility,
  });

  const {
    displayToolbarEl,
    bulkEditRowEl,
    refreshDisplayToolbar,
    refreshSelectionCount,
    filterIndicatorRefs,
  } = buildEntryManagerTopRows({
    entryManagerRootEl,
    entryManagerState,
    dom,
    cache,
    ENTRY_MANAGER_HIDE_KEYS_STORAGE_KEY,
    ENTRY_MANAGER_COLUMNS_STORAGE_KEY,
    ENTRY_MANAGER_DEFAULT_COLUMNS,
    applyEntryManagerColumnVisibility,
    clearEntryManagerScriptFilters,
    setEntryManagerSort,
    applyEntryManagerSortToDom,
    ensureCustomDisplayIndex,
    saveWorldInfo: saveEligibleBook,
    buildSavePayload,
    appendSortOptions,
    getEntryManagerEntries,
    updateEntryManagerPreview,
    SORT,
    SORT_DIRECTION,
    applyEntryManagerStrategyFilters,
    applyEntryManagerPositionFilters,
    applyEntryManagerRecursionFilters,
    applyEntryManagerOutletFilters,
    applyEntryManagerAutomationIdFilters,
    applyEntryManagerGroupFilters,
    applyEntryManagerCharacterFilterPresenceFilters,
    applyEntryManagerCharacterFilterValueFilters,
    getStrategyOptions,
    getPositionOptions,
    getOutletOptions,
    getAutomationIdOptions,
    getGroupOptions,
    getCharacterFilterPickerOptions,
    getStrategyValues,
    getPositionValues,
    getOutletValues,
    getAutomationIdValues,
    getGroupValues,
    isEntryManagerRowSelected,
    setAllEntryManagerRowSelected,
    updateEntryManagerSelectAllButton,
    getEntryManagerRows,
    applyEntryManagerStrategyFilterToRow,
    applyEntryManagerPositionFilterToRow,
    isOutletPosition,
    applyEntryManagerOutletFilterToRow,
    syncEntryManagerOutletFilters,
    applyEntryManagerRecursionFilterToRow,
    cleanupBulkEditRowRef,
    debounce,
  });

  const { iconTabDock: entryManagerTabDockEl, iconTab: entryManagerTabsEl } =
    buildEntryManagerTabs({ displayToolbarEl, bulkEditRowEl });
  const filterEl = buildEntryManagerFilterPanel({
    dom,
    entryManagerState,
    getEntryManagerEntries,
    setEntryManagerRowFilterState,
    SlashCommandParser,
    debounce,
    hljs,
    isTrueBoolean,
  });
  const buildTable = (current, entries = getEntryManagerEntries(book)) => buildEntryManagerTable({
    isRenderCurrent: current,
    createEntryManagerRowFilter,
    entries,
    getLatestEntries: () => getEntryManagerEntries(book),
    entryManagerState,
    dom,
    cache,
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
    applyEntryManagerStrategyFilters,
    applyEntryManagerPositionFilters,
    applyEntryManagerRecursionFilters,
    applyEntryManagerOutletFilters,
    applyEntryManagerAutomationIdFilters,
    applyEntryManagerGroupFilters,
    applyEntryManagerCharacterFilterPresenceFilters,
    applyEntryManagerCharacterFilterValueFilters,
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
    normalizeStrategyFilters,
    normalizePositionFilters,
    normalizeOutletFilters,
    normalizeAutomationIdFilters,
    normalizeGroupFilters,
    getStrategyOptions,
    getStrategyValues,
    getPositionOptions,
    getPositionValues,
    getOutletOptions,
    getOutletValues,
    getAutomationIdOptions,
    getAutomationIdValues,
    getGroupOptions,
    getGroupValues,
    getCharacterFilterPickerOptions,
    refreshDisplayToolbar,
    filterIndicatorRefs,
  });

  let orderTableWrapEl = await buildTable(isRenderCurrent);
  // The table build yields to the browser between row batches; if a newer
  // render took over during a yield, dom.order.tbody no longer belongs to
  // this render — drop this stale result instead of appending a second root.
  if (!isRenderCurrent() || !dom.order.tbody || !orderTableWrapEl?.contains(dom.order.tbody)) return;

  refreshDisplayToolbar();

  // A render selects every row. When the render is a forced refresh rather than
  // a user opening the table (see registerBookReloadHooks below), restore what
  // the user had picked — otherwise a failed bulk save would silently rearm the
  // Apply buttons against every entry in every visible book.
  if (selectedRowKeys) {
    const rows = getEntryManagerRows();
    const checkpoint = createWorkBudget({ maxItems: BULK_APPLY_BATCH_SIZE });
    for (let i = 0; i < rows.length; i++) {
      setEntryManagerRowSelected(rows[i], selectedRowKeys.has(entryManagerRowKey(rows[i])));
      // Same batching as setAllEntryManagerRowSelected: a scope of several
      // thousand rows must not block the UI thread in one pass.
      const pause = checkpoint();
      if (pause) await pause;
      if (!isRenderCurrent()) return;
    }
    updateEntryManagerSelectAllButton();
  }
  refreshSelectionCount();

  entryManagerRootEl.append(entryManagerTabDockEl, entryManagerTabsEl, filterEl, orderTableWrapEl);
  dom.editor.append(entryManagerRootEl);
  const memory = dom.order.memory;
  memory.watch(dom.order.tbody, isRenderCurrent);
  dom.order.hydration?.start(orderTableWrapEl);
  dom.order.disposeFind = installManagerFind({
    dom, entryManagerState, entryManagerRootEl, entryManagerTabDockEl, displayToolbarEl,
  });

  dom.order.mobile = installMobileManager({
    root: entryManagerRootEl, dock: entryManagerTabDockEl, tabs: entryManagerTabsEl, filter: filterEl,
  });
  refreshSelectionCount();

  // Changing book eligibility is a view operation. Keep the toolbar, bulk
  // controls (including unapplied picker choices) and filter text in place.
  return async (current) => {
    const anchor = dom.order.model?.anchor();
    if (orderTableWrapEl) {
      memory.capture(getEntryManagerRows(), isEntryManagerRowSelected);
      closeOpenMultiselectDropdownMenus(null, orderTableWrapEl);
      orderTableWrapEl.remove();
      orderTableWrapEl = null;
    }
    dom.order.filter.cancel?.();
    dom.order.hydration?.dispose();
    dom.order.hydration = undefined;
    dom.order.entries = Object.create(null);
    // Finish any column reveal whose callback was cancelled with the old table.
    applyEntryManagerColumnVisibility(entryManagerRootEl);
    const columns = JSON.stringify(entryManagerState.columns);
    syncEntryManagerOutletFilters();
    syncEntryManagerAutomationIdFilters();
    syncEntryManagerGroupFilters();
    syncEntryManagerCharacterFilterValueFilters();
    const entries = getEntryManagerEntries(book);
    updateEntryManagerPreview(entries);
    const next = await buildTable(current, entries);
    if (!current() || !next?.contains(dom.order.tbody)) return;
    const checkpoint = createWorkBudget({ maxItems: BULK_APPLY_BATCH_SIZE });
    for (const row of dom.order.model ? [] : getEntryManagerRows()) {
      memory.restore(row, setEntryManagerRowSelected, setEntryManagerRowFilterState, dom.order.filter.root?.stwidScriptMatches);
      const pause = checkpoint();
      if (pause) await pause;
      if (!current()) return;
    }
    orderTableWrapEl = next;
    memory.watch(dom.order.tbody, current);
    refreshDisplayToolbar();
    updateEntryManagerSelectAllButton();
    refreshSelectionCount();
    entryManagerRootEl.append(next);
    dom.order.hydration?.start(next);
    dom.order.model?.restoreAnchor(anchor);
    dom.order.refreshFind?.();
    if (columns !== JSON.stringify(entryManagerState.columns)) applyEntryManagerColumnVisibility(entryManagerRootEl);
  };
};

const createEntryManagerRenderer = ({
  createEntryManagerRowFilter,
  dom,
  cache,
  entryManagerState,
  ENTRY_MANAGER_COLUMNS_STORAGE_KEY,
  ENTRY_MANAGER_DEFAULT_COLUMNS,
  ENTRY_MANAGER_HIDE_KEYS_STORAGE_KEY,
  SORT,
  SORT_DIRECTION,
  appendSortOptions,
  ensureCustomDisplayIndex,
  saveWorldInfo,
  buildSavePayload,
  getEntryManagerEntries,
  applyEntryManagerSortToDom,
  updateEntryManagerPreview,
  clearEntryManagerScriptFilters,
  applyEntryManagerColumnVisibility,
  setEntryManagerSort,
  isEntryManagerRowSelected,
  setEntryManagerRowSelected,
  setAllEntryManagerRowSelected,
  updateEntryManagerSelectAllButton,
  applyEntryManagerStrategyFilters,
  applyEntryManagerStrategyFilterToRow,
  applyEntryManagerPositionFilterToRow,
  applyEntryManagerPositionFilters,
  applyEntryManagerRecursionFilterToRow,
  applyEntryManagerRecursionFilters,
  applyEntryManagerOutletFilters,
  applyEntryManagerOutletFilterToRow,
  applyEntryManagerAutomationIdFilters,
  applyEntryManagerGroupFilters,
  applyEntryManagerCharacterFilterPresenceFilters,
  applyEntryManagerCharacterFilterValueFilters,
  setEntryManagerRowFilterState,
  syncEntryManagerStrategyFilters,
  syncEntryManagerPositionFilters,
  syncEntryManagerOutletFilters,
  syncEntryManagerAutomationIdFilters,
  syncEntryManagerGroupFilters,
  syncEntryManagerCharacterFilterValueFilters,
  focusWorldEntry,
  entryState,
  isOutletPosition,
  getStrategyOptions,
  getStrategyValues,
  getPositionOptions,
  getPositionValues,
  getOutletOptions,
  getOutletValues,
  getAutomationIdOptions,
  getAutomationIdValues,
  getGroupOptions,
  getGroupValues,
  getCharacterFilterPickerOptions,
  normalizeStrategyFilters,
  normalizePositionFilters,
  normalizeOutletFilters,
  normalizeAutomationIdFilters,
  normalizeGroupFilters,
  getEntryManagerRows,
  SlashCommandParser,
  debounce,
  hljs,
  getSortableDelay,
  isTrueBoolean,
  $,
  getEditorPanelApi,
}) => {
  const cleanupBulkEditRowRef = { current: null };
  let refreshTable;
  dom.order.cleanup = () => {
    refreshTable = undefined;
    dom.order.mobile?.dispose();
    dom.order.mobile = undefined;
    dom.order.disposeFind?.();
    dom.order.disposeFind = undefined;
    dom.order.memory = undefined;
    dom.order.showAllRows = false;
    dom.order.findKey = undefined;
    resetBulkEditRow(cleanupBulkEditRowRef);
  };
  let renderGeneration = 0;

  // E8/E8b — hooks the existing World Info update path (no new listener) so an
  // outside edit to the entry being edited closes its dropdown and re-renders
  // the cell. Registered here, once, for the same reason as the reload hooks.
  registerCharacterFilterUpdateHook();

  const renderEntryManagerForBook = async (book = null, { selectedRowKeys = null, scopeOnly = false } = {}) => {
    const generation = ++renderGeneration;
    const isRenderCurrent = () => generation === renderGeneration &&
      dom.order.toggle?.classList.contains('stwid--state-active');
    try {
      if (scopeOnly && refreshTable) return await refreshTable(isRenderCurrent);
      refreshTable = undefined;
      const refresh = await renderEntryManager({
        isRenderCurrent,
        createEntryManagerRowFilter,
        book,
        selectedRowKeys,
        scopeOnly,
        cleanupBulkEditRowRef,
        dom,
        cache,
        entryManagerState,
        ENTRY_MANAGER_COLUMNS_STORAGE_KEY,
        ENTRY_MANAGER_DEFAULT_COLUMNS,
        ENTRY_MANAGER_HIDE_KEYS_STORAGE_KEY,
        SORT,
        SORT_DIRECTION,
        appendSortOptions,
        ensureCustomDisplayIndex,
        saveWorldInfo,
        buildSavePayload,
        getEntryManagerEntries,
        applyEntryManagerSortToDom,
        updateEntryManagerPreview,
        clearEntryManagerScriptFilters,
        applyEntryManagerColumnVisibility,
        setEntryManagerSort,
        isEntryManagerRowSelected,
        setEntryManagerRowSelected,
        setAllEntryManagerRowSelected,
        updateEntryManagerSelectAllButton,
        applyEntryManagerStrategyFilters,
        applyEntryManagerStrategyFilterToRow,
        applyEntryManagerPositionFilterToRow,
        applyEntryManagerPositionFilters,
        applyEntryManagerRecursionFilterToRow,
        applyEntryManagerRecursionFilters,
        applyEntryManagerOutletFilters,
        applyEntryManagerOutletFilterToRow,
        applyEntryManagerAutomationIdFilters,
        applyEntryManagerGroupFilters,
        applyEntryManagerCharacterFilterPresenceFilters,
        applyEntryManagerCharacterFilterValueFilters,
        setEntryManagerRowFilterState,
        syncEntryManagerStrategyFilters,
        syncEntryManagerPositionFilters,
        syncEntryManagerOutletFilters,
        syncEntryManagerAutomationIdFilters,
        syncEntryManagerGroupFilters,
        syncEntryManagerCharacterFilterValueFilters,
        focusWorldEntry,
        entryState,
        isOutletPosition,
        getStrategyOptions,
        getStrategyValues,
        getPositionOptions,
        getPositionValues,
        getOutletOptions,
        getOutletValues,
        getAutomationIdOptions,
        getAutomationIdValues,
        getGroupOptions,
        getGroupValues,
        getCharacterFilterPickerOptions,
        normalizeStrategyFilters,
        normalizePositionFilters,
        normalizeOutletFilters,
        normalizeAutomationIdFilters,
        normalizeGroupFilters,
        getEntryManagerRows,
        SlashCommandParser,
        debounce,
        hljs,
        getSortableDelay,
        isTrueBoolean,
        $,
        getEditorPanelApi,
      });
      if (isRenderCurrent()) refreshTable = refresh;
    } catch (error) {
      // An obsolete render must not close or report failure against the current
      // editor. The request that still owns the UI retains normal error handling.
      if (isRenderCurrent()) throw error;
    }
  };

  // After a book is reloaded from disk (e.g. a bulk save that failed on it),
  // the cache holds the saved truth while the table still shows the rejected
  // change. Re-render from the cache so the user sees what is actually stored.
  // Only when the table is on screen: `dom.order.tbody` is cleared on every
  // render and set again once the table is built.
  registerBookReloadHooks({
    refreshEntryManager: async () => {
      // `dom.order.tbody` is also undefined for the duration of any render, so
      // a reload landing mid-render is skipped. Say so rather than leave the
      // table silently showing values the reload just discarded.
      if (!dom.order.tbody) {
        console.warn('[STWID] Entry Manager not ready; skipped the post-reload table refresh.');
        return;
      }
      if (refreshTable) return renderEntryManagerForBook(entryManagerState.book ?? null, { scopeOnly: true });
      const selectedRowKeys = new Set(
        getEntryManagerRows().filter(isEntryManagerRowSelected).map(entryManagerRowKey),
      );
      await renderEntryManagerForBook(entryManagerState.book ?? null, { selectedRowKeys });
    },
  });

  return { renderEntryManager: renderEntryManagerForBook };
};

export { createEntryManagerRenderer };
