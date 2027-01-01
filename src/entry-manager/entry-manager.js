import {
  ENTRY_MANAGER_COLUMNS_STORAGE_KEY,
  ENTRY_MANAGER_DEFAULT_COLUMNS,
  ENTRY_MANAGER_HIDE_KEYS_STORAGE_KEY,
  ENTRY_MANAGER_SORT_STORAGE_KEY,
  createEntryManagerState,
  getPositionOptions,
  getPositionValues,
  getStrategyOptions,
  getStrategyValues,
} from './logic/logic.state.js';
import { createEntryManagerFilters } from './logic/logic.filters.js';
import { resolveManagerBooks } from './logic/logic.scope.js';
import { createDynamicOptionAccessors } from './logic/logic.dynamic-options.js';
import { mirrorEntryFieldsToOriginalData } from '../shared/original-data.js';
import { createEntryManagerRenderer } from './bulk-editor-tab/bulk-editor-tab.js';
import {
  closeOpenCharacterFilterDropdown,
  registerCharacterFilterRowFilterHook,
} from './table/table.body.character-filter.js';
import { registerCharacterFilterSortResolver } from '../shared/sort-helpers.js';
import {
  buildCharacterFilterPickerOptions,
  createCharacterFilterIndex,
  formatCharacterFilter,
  toCharacterFilterValueKeys,
} from './entry-manager.utils.js';
import { BULK_APPLY_BATCH_SIZE } from './bulk-editor-tab/bulk-edit-row.helpers.js';
import { maybeYieldToEventLoop } from '../shared/utils.js';
import { affectsEntrySort, registerEntryChangeHook } from '../shared/wi-update-handler.js';

const ROW_SELECTED_CLASS = 'stwid--apply-selected';
const ICON_UNCHECKED_CLASS = 'fa-square';
const ICON_CHECKED_CLASS = 'fa-square-check';
const STATE_ACTIVE_CLASS = 'stwid--state-active';
const MOBILE_PANEL_OPEN_CLASS = 'stwid--mobile-panel-open';

const getMaxDisplayIndex = (entries, getEntryDisplayIndex) => {
  let maxIndex = -1;
  for (const entry of entries) {
    const displayIndex = getEntryDisplayIndex(entry);
    if (Number.isFinite(displayIndex)) {
      maxIndex = Math.max(maxIndex, displayIndex);
    }
  }
  return maxIndex;
};

const createEntryAccessors = ({
  cache,
  getSelectedWorldInfo,
  sortEntries,
  entryManagerState,
  getScopedBookNames,
  canSaveBook,
}) => {
  const getEntryDisplayIndex = (entry) => {
    const displayIndex = Number(entry?.extensions?.display_index);
    return Number.isFinite(displayIndex) ? displayIndex : null;
  };

  const compareEntryUid = (a, b) => {
    const auid = Number(a.uid);
    const buid = Number(b.uid);
    if (Number.isFinite(auid) && Number.isFinite(buid) && auid !== buid) return auid - buid;
    return String(a.uid).localeCompare(String(b.uid));
  };

  const getEntryManagerSourceEntries = (book = entryManagerState.book) => {
    const scopeSet = new Set(getScopedBookNames() ?? getSelectedWorldInfo());
    if (book) {
      if (!scopeSet.has(book) || !cache[book]) return [];
      return Object.values(cache[book].entries).map((entryData) => ({ book, data: entryData }));
    }
    return Object.entries(cache)
      .filter(([name]) => scopeSet.has(name))
      .map(([name, data]) =>
        Object.values(data.entries).map((entryData) => ({ book: name, data: entryData })),
      )
      .flat();
  };

  // The caller saves each yielded book before this generator touches the
  // next one. A visibility change can invalidate the view during that save.
  function* ensureCustomDisplayIndex(book = entryManagerState.book, isCurrent = () => true) {
    for (const bookName of book ? [book] : Object.keys(cache)) {
      if (!isCurrent()) return;
      if (!canSaveBook(bookName) || !cache[bookName]) continue;
      const entries = Object.values(cache[bookName].entries);
      const maxIndex = getMaxDisplayIndex(entries, getEntryDisplayIndex);
      let nextIndex = maxIndex + 1;
      const missing = entries
        .filter((entry) => !Number.isFinite(getEntryDisplayIndex(entry)))
        .sort(compareEntryUid);
      for (const entry of missing) {
        entry.extensions ??= {};
        entry.extensions.display_index = nextIndex;
        mirrorEntryFieldsToOriginalData(cache[bookName], entry, ['displayIndex']);
        nextIndex += 1;
      }
      if (missing.length) yield bookName;
    }
  }

  const getEntryManagerEntries = (
    book = entryManagerState.book,
    displayOrder = false,
    dom = null,
  ) => {
    if (displayOrder && dom?.order?.model) {
      return dom.order.model.rows.filter(row => row.data && (!book || row.book === book))
        .map(({ book, data }) => ({ book, data }));
    }
    return sortEntries(getEntryManagerSourceEntries(book), entryManagerState.sort, entryManagerState.direction);
  };

  return {
    ensureCustomDisplayIndex,
    getEntryManagerEntries,
    getEntryManagerSourceEntries,
  };
};

// Option lists are order-independent (buildDynamicOptions dedupes into a Set and
// sorts labels itself), so they read the unsorted source rather than paying for
// getEntryManagerEntries' full sort on every recompute.
const createDynamicOptionHelpers = ({
  getEntryManagerSourceEntries,
  entryManagerState,
  isOutletPosition,
}) => {
  const OUTLET_NONE_VALUE = '';
  const AUTOMATION_ID_NONE_VALUE = '';
  const GROUP_NONE_VALUE = '';

  const getOutletValueForEntry = (entry) => {
    if (!isOutletPosition(entry?.position)) {
      return OUTLET_NONE_VALUE;
    }
    const outletName = entry?.outletName;
    if (outletName === null || outletName === undefined) return OUTLET_NONE_VALUE;
    const normalized = String(outletName).trim();
    return normalized || OUTLET_NONE_VALUE;
  };

  const getAutomationIdValueForEntry = (entry) => {
    const automationId = entry?.automationId;
    if (automationId === null || automationId === undefined) return AUTOMATION_ID_NONE_VALUE;
    const normalized = String(automationId).trim();
    return normalized || AUTOMATION_ID_NONE_VALUE;
  };

  const splitGroupValues = (value) =>
    String(value ?? '')
      .split(/,\s*/)
      .filter(Boolean);

  const getGroupValueForEntry = (entry) => {
    const groupValue = entry?.group;
    if (groupValue === null || groupValue === undefined) return [GROUP_NONE_VALUE];
    const groups = splitGroupValues(groupValue);
    return groups.length ? groups : [GROUP_NONE_VALUE];
  };

  const { getOptions: getOutletOptions, getValues: getOutletValues } = createDynamicOptionAccessors(
    {
      getEntries: (book = entryManagerState.book) => getEntryManagerSourceEntries(book),
      getValueForEntry: getOutletValueForEntry,
      noneValue: OUTLET_NONE_VALUE,
    },
  );

  const { getOptions: getAutomationIdOptions, getValues: getAutomationIdValues } =
    createDynamicOptionAccessors({
      getEntries: (book = entryManagerState.book) => getEntryManagerSourceEntries(book),
      getValueForEntry: getAutomationIdValueForEntry,
      noneValue: AUTOMATION_ID_NONE_VALUE,
    });

  const { getOptions: getGroupOptions, getValues: getGroupValues } = createDynamicOptionAccessors({
    getEntries: (book = entryManagerState.book) => getEntryManagerSourceEntries(book),
    getValueForEntry: getGroupValueForEntry,
    noneValue: GROUP_NONE_VALUE,
  });

  return {
    getAutomationIdOptions,
    getAutomationIdValueForEntry,
    getAutomationIdValues,
    getGroupOptions,
    getGroupValueForEntry,
    getGroupValues,
    getOutletOptions,
    getOutletValueForEntry,
    getOutletValues,
  };
};

const createSelectionAndPreviewHelpers = ({ dom }) => {
  const updateEntryManagerPreview = (entries) => {
    if (!dom.order.filter.preview) return;
    const previewEntry = entries[0];
    if (!previewEntry) {
      dom.order.filter.preview.textContent = '';
      return;
    }
    dom.order.filter.preview.textContent = JSON.stringify(
      Object.assign({ book: previewEntry.book }, previewEntry.data),
      null,
      2,
    );
  };

  const getEntryManagerRows = () => dom.order.model?.rows ?? [];

  const isEntryManagerRowSelected = (row) => (row?.stwidRecord ?? row)?.selected === true;

  const setEntryManagerRowSelected = (row, selected) => {
    if (!row) return;
    const record = row.stwidRecord ?? row;
    if (record.model) {
      if (!record.model.current()) return;
      record.model.select(record, selected);
      row = record.row;
      if (!row) return;
    }
    if (row.classList.contains(ROW_SELECTED_CLASS) !== selected) row.classList.toggle(ROW_SELECTED_CLASS, selected);
    const ariaSelected = selected ? 'true' : 'false';
    if (row.getAttribute('aria-selected') !== ariaSelected) row.setAttribute('aria-selected', ariaSelected);
    const icon = row.querySelector('.stwid--order-select .stwid--icon');
    if (icon?.parentElement?.getAttribute('aria-checked') !== ariaSelected) {
      icon?.parentElement?.setAttribute('aria-checked', ariaSelected);
    }
    if (icon) {
      if (icon.classList.contains(ICON_UNCHECKED_CLASS) === selected) icon.classList.toggle(ICON_UNCHECKED_CLASS, !selected);
      if (icon.classList.contains(ICON_CHECKED_CLASS) !== selected) icon.classList.toggle(ICON_CHECKED_CLASS, selected);
    }
  };

  const setAllEntryManagerRowSelected = async (selected, rows = getEntryManagerRows()) => {
    for (let i = 0; i < rows.length; i++) {
      setEntryManagerRowSelected(rows[i], selected);
      if ((i + 1) % BULK_APPLY_BATCH_SIZE === 0) await maybeYieldToEventLoop(i, BULK_APPLY_BATCH_SIZE);
    }
  };

  const updateEntryManagerSelectAllButton = (rows) => {
    if (!dom.order.selectAll) return;
    const selection = dom.order.selection;
    const counts = selection?.tbody === dom.order.tbody ? selection.counter.snapshot() : null;
    const rowList = counts ? null : rows ?? getEntryManagerRows();
    const allSelected = counts
      ? counts.total > 0 && counts.total === counts.selected
      : rowList.length > 0 && rowList.every(isEntryManagerRowSelected);
    for (const [className, enabled] of [[STATE_ACTIVE_CLASS, allSelected], [ICON_CHECKED_CLASS, allSelected], [ICON_UNCHECKED_CLASS, !allSelected]]) {
      if (dom.order.selectAll.classList.contains(className) !== enabled) dom.order.selectAll.classList.toggle(className, enabled);
    }
  };

  return {
    getEntryManagerRows,
    isEntryManagerRowSelected,
    setAllEntryManagerRowSelected,
    setEntryManagerRowSelected,
    updateEntryManagerPreview,
    updateEntryManagerSelectAllButton,
  };
};

const initEntryManagerFilters = (args) => createEntryManagerFilters(args);

const initEntryManagerRenderer = (args) => createEntryManagerRenderer(args);

const createEntryManagerOpeners = ({
  dom,
  cache,
  getListPanelApi,
  getSelectedWorldInfo,
  getCurrentEditor,
  getEditorPanelApi,
  renderEntryManager,
  syncEntryManagerStrategyFilters,
  syncEntryManagerPositionFilters,
  getScopedBookNames,
  setScopedBookNames,
}) => {
  let origin = {};
  const resolveScope = (scope) => {
    const panel = getListPanelApi();
    return resolveManagerBooks(origin, scope ?? panel?.getBookVisibilityScope?.() ?? getSelectedWorldInfo(), cache, panel);
  };
  const openEntryManager = async (book = null, scope = null, { folderName } = {}) => {
    if (!dom.order.toggle) return;
    const currentEditor = getCurrentEditor?.();
    const dirty = Boolean(
      currentEditor && getEditorPanelApi()?.isDirty?.(currentEditor.name, currentEditor.uid),
    );
    if (dirty) {
      toastr.warning(
        'Unsaved edits detected. Save or discard changes before opening Entry Manager.',
      );
      return;
    }

    syncEntryManagerStrategyFilters();
    syncEntryManagerPositionFilters();

    origin = { book, folderName };
    setScopedBookNames(resolveScope(scope));
    dom.order.toggle.classList.add(STATE_ACTIVE_CLASS);
    try {
      await renderEntryManager(book);
      // The toggle may have been deactivated while the render was suspended
      // (a concurrent close); only re-apply the mobile panel class when the
      // open is still wanted.
      if (dom.order.toggle.classList.contains(STATE_ACTIVE_CLASS)) {
        dom.drawer.body?.classList?.add(MOBILE_PANEL_OPEN_CLASS);
      }
    } catch (error) {
      dom.order.toggle.classList.remove(STATE_ACTIVE_CLASS);
      console.error('Failed to open Entry Manager.', error);
      toastr.error('Failed to open Entry Manager.');
    }
  };

  const refreshEntryManagerScope = async (scope = null) => {
    if (!dom.order.toggle?.classList.contains(STATE_ACTIVE_CLASS)) return;
    const nextScope = resolveScope(scope);
    const previous = getScopedBookNames();
    if (previous?.length === nextScope.length && previous.every((name, i) => name === nextScope[i])) return;
    setScopedBookNames(nextScope);
    try {
      await renderEntryManager(origin.book, { scopeOnly: true });
    } catch (error) {
      console.error('[STWID] Failed to refresh Entry Manager scope.', error);
      toastr.error('Could not update Entry Manager. Reopen it to try again.');
    }
  };

  return { openEntryManager, refreshEntryManagerScope };
};

export const initEntryManager = ({
  dom,
  cache,
  SORT,
  SORT_DIRECTION,
  sortEntries,
  appendSortOptions,
  saveWorldInfo,
  buildSavePayload,
  getSelectedWorldInfo,
  getListPanelApi,
  getEditorPanelApi,
  getCurrentEditor,
  debounce,
  isTrueBoolean,
  SlashCommandParser,
  getSortableDelay,
  entryState,
  isOutletPosition,
  hljs,
  $,
}) => {
  // Ticket 07 — the character/tag filter sort key reuses ticket 04's label
  // resolution, which lives in this feature folder. `shared/` stays free of
  // feature-folder imports (ARCHITECTURE.md), so the formatter is handed to the
  // sorter here rather than imported by it.
  let characterSortIndex;
  registerCharacterFilterSortResolver((entry) => formatCharacterFilter(entry, characterSortIndex));

  const entryManagerState = createEntryManagerState({ SORT, SORT_DIRECTION });
  let scopedBookNames = null;
  const getScopedBookNames = () => scopedBookNames;
  const setScopedBookNames = (scope) => {
    scopedBookNames = scope;
  };
  const inScope = name => scopedBookNames?.includes(name) &&
    !getListPanelApi()?.isPrimaryBookHidden?.(name);
  // Incoming versions still reconcile the table while local edits are locked.
  dom.order.canSaveBook = name => inScope(name) && !dom.order.importing?.has(name);
  const {
    ensureCustomDisplayIndex,
    getEntryManagerEntries: getBaseEntryManagerEntries,
    getEntryManagerSourceEntries,
  } = createEntryAccessors({
    cache,
    getSelectedWorldInfo,
    sortEntries,
    entryManagerState,
    getScopedBookNames,
    canSaveBook: dom.order.canSaveBook,
  });
  const getEntryManagerEntries = (book = entryManagerState.book, displayOrder = false) => {
    characterSortIndex = entryManagerState.sort === SORT.CHARACTER_FILTER
      ? createCharacterFilterIndex() : undefined;
    try {
      return getBaseEntryManagerEntries(book, displayOrder, dom);
    } finally {
      characterSortIndex = undefined;
    }
  };
  // Ticket 08 — what the R22 picker offers: every character and tag, plus the
  // stale values the loaded entries still reference (E6). Read from the
  // unsorted source, like the other dynamic option lists.
  const getCharacterFilterPickerOptions = () =>
    buildCharacterFilterPickerOptions({
      entries: getEntryManagerSourceEntries().map((entry) => entry.data),
      selected: entryManagerState.filters.characterFilterValue,
    });
  const getCharacterFilterValueKeys = () =>
    toCharacterFilterValueKeys(getCharacterFilterPickerOptions());
  const {
    getAutomationIdOptions,
    getAutomationIdValueForEntry,
    getAutomationIdValues,
    getGroupOptions,
    getGroupValueForEntry,
    getGroupValues,
    getOutletOptions,
    getOutletValueForEntry,
    getOutletValues,
  } = createDynamicOptionHelpers({
    getEntryManagerSourceEntries,
    entryManagerState,
    isOutletPosition,
  });
  const {
    getEntryManagerRows,
    isEntryManagerRowSelected,
    setAllEntryManagerRowSelected,
    setEntryManagerRowSelected,
    updateEntryManagerPreview,
    updateEntryManagerSelectAllButton,
  } = createSelectionAndPreviewHelpers({
    dom,
  });

  const filterFields = new Set([
    'constant', 'vectorized', 'position', 'outletName', 'automationId', 'group',
    'excludeRecursion', 'preventRecursion', 'delayUntilRecursion', 'characterFilter',
  ]);
  let committedChangeBatch;
  registerEntryChangeHook((book, uid, entry, changedFields) => {
    const model = dom.order.model;
    if (!model?.current() || !inScope(book)) return;
    // A host update can arrive during the builder's time-budget yield. Do
    // not sort a partially populated scope or consume stale entry references.
    if (!model.render) {
      model.changedDuringBuild = true;
      return;
    }
    const record = model.get(book, uid);
    if (!record && !entry) return;
    if (!committedChangeBatch || committedChangeBatch.tbody !== dom.order.tbody) {
      const batch = { tbody: dom.order.tbody, needsSort: false, filter: null };
      committedChangeBatch = batch;
      queueMicrotask(() => {
        if (committedChangeBatch === batch) committedChangeBatch = undefined;
        if (dom.order.tbody !== batch.tbody) return;
        if (batch.needsSort) applyEntryManagerSortToDom();
        else dom.order.refreshFind?.();
        updateEntryManagerSelectAllButton();
        dom.order.refreshSelectionCount?.();
      });
    }
    if (!entry || !record) {
      if (record) model.remove(record);
      else {
        committedChangeBatch.filter ??= createEntryManagerRowFilter();
        const added = model.add(book, uid, committedChangeBatch.filter);
        const { selected, total } = dom.order.selection.counter.snapshot();
        if (selected < total) model.select(added, false);
      }
      committedChangeBatch.needsSort = true;
      return;
    }
    if (changedFields) record.row?.stwidRefreshFields?.(changedFields);
    else record.row?.stwidRefreshPending?.();
    if (record.row) dom.order.memory?.restoreDrafts(record.row);
    // Reuse the same complete filter predicate as initial rendering. Script
    // filter state remains independent and is not rerun as a save side effect.
    if (!changedFields || [...changedFields].some((field) => filterFields.has(field))) {
      committedChangeBatch.filter ??= createEntryManagerRowFilter();
      committedChangeBatch.filter(record, entry);
    }
    committedChangeBatch.needsSort ||= !changedFields || affectsEntrySort(changedFields, entryManagerState.sort);
  });

  const applyEntryManagerSortToDom = () => {
    if (!dom.order.tbody) return;
    // R14b — rows are about to move; an in-cell dropdown is positioned against
    // the cell it belongs to, so it closes rather than following it.
    closeOpenCharacterFilterDropdown();
    const entries = getEntryManagerEntries(entryManagerState.book);
    dom.order.model?.sort(entries);
    // Host adds and deletes can cross the Auto threshold in either direction.
    void dom.order.refreshRendering?.();
    updateEntryManagerPreview(entries);
  };

  const setEntryManagerSort = (sort, direction) => {
    entryManagerState.sort = sort;
    entryManagerState.direction = direction;
    const value = JSON.stringify({ sort, direction });
    localStorage.setItem(ENTRY_MANAGER_SORT_STORAGE_KEY, value);
    if (dom.order.sortSelect) {
      dom.order.sortSelect.value = value;
    }
  };

  const applyEntryManagerColumnVisibility = (root) => {
    if (!root) return;
    const apply = () => {
      for (const [key, visible] of Object.entries(entryManagerState.columns)) {
        root.classList.toggle(`stwid--hide-col-${key}`, !visible);
      }
      dom.order.model?.window?.invalidate();
      dom.order.refreshFind?.();
    };
    // Reveal the header and its cells together, after every row has caught up.
    if (!dom.order.hydration) return apply();
    for (const [key, visible] of Object.entries(entryManagerState.columns)) {
      if (!visible) root.classList.add(`stwid--hide-col-${key}`);
    }
    void dom.order.hydration.refreshColumns(apply);
  };

  const {
    createEntryManagerRowFilter,
    applyEntryManagerRecursionFilterToRow,
    applyEntryManagerRecursionFilters,
    applyEntryManagerPositionFilterToRow,
    applyEntryManagerPositionFilters,
    applyEntryManagerStrategyFilterToRow,
    applyEntryManagerStrategyFilters,
    applyEntryManagerOutletFilterToRow,
    applyEntryManagerOutletFilters,
    applyEntryManagerAutomationIdFilterToRow,
    applyEntryManagerAutomationIdFilters,
    applyEntryManagerGroupFilterToRow,
    applyEntryManagerGroupFilters,
    applyEntryManagerCharacterFilterPresenceFilterToRow,
    applyEntryManagerCharacterFilterPresenceFilters,
    applyEntryManagerCharacterFilterValueFilterToRow,
    applyEntryManagerCharacterFilterValueFilters,
    syncEntryManagerCharacterFilterValueFilters,
    clearEntryManagerScriptFilters,
    normalizePositionFilters,
    normalizeStrategyFilters,
    normalizeOutletFilters,
    normalizeAutomationIdFilters,
    normalizeGroupFilters,
    setEntryManagerRowFilterState,
    syncEntryManagerOutletFilters,
    syncEntryManagerAutomationIdFilters,
    syncEntryManagerGroupFilters,
    syncEntryManagerPositionFilters,
    syncEntryManagerStrategyFilters,
  } = initEntryManagerFilters({
    dom,
    entryManagerState,
    entryState,
    getEntryManagerSourceEntries,
    getStrategyValues,
    getPositionValues,
    getOutletValues,
    getOutletValue: getOutletValueForEntry,
    getAutomationIdValues,
    getAutomationIdValue: getAutomationIdValueForEntry,
    getGroupValues,
    getGroupValue: getGroupValueForEntry,
    getCharacterFilterValueKeys,
  });

  // Ticket 08 — an inline or bulk edit of this field changes which side of the
  // two new filters its row falls on, so the row is re-judged right after the
  // write, the way every other filterable cell does it.
  registerCharacterFilterRowFilterHook((row, entryData) => {
    applyEntryManagerCharacterFilterPresenceFilterToRow(row, entryData);
    applyEntryManagerCharacterFilterValueFilterToRow(row, entryData);
  });

  const focusWorldEntry = (book, uid) => getListPanelApi().openEntry(book, uid);

  const { renderEntryManager } = initEntryManagerRenderer({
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
    applyEntryManagerOutletFilterToRow,
    applyEntryManagerOutletFilters,
    applyEntryManagerAutomationIdFilterToRow,
    applyEntryManagerAutomationIdFilters,
    applyEntryManagerGroupFilterToRow,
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

  const { openEntryManager, refreshEntryManagerScope } = createEntryManagerOpeners({
    dom,
    cache,
    getListPanelApi,
    getSelectedWorldInfo,
    getCurrentEditor,
    getEditorPanelApi,
    renderEntryManager,
    syncEntryManagerStrategyFilters,
    syncEntryManagerPositionFilters,
    getScopedBookNames,
    setScopedBookNames,
  });

  return { openEntryManager, refreshEntryManagerScope };
};
