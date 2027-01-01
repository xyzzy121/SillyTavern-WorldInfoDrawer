import { closeContextMenu } from '../shared/context-menu.js';
import { cloneMetadata } from '../shared/sort-helpers.js';
import { reloadBooksFromDisk } from '../shared/book-reload.js';
import { beginEntryNavigation } from '../shared/entry-navigation.js';
import {
  getFolderFromMetadata,
  getFolderRegistry,
  registerFolderName,
  sanitizeFolderMetadata,
  setFolderInMetadata,
} from './book-list/book-folders/book-folders.lorebook-folders.js';
import {
  createBookInFolder,
  setFolderBooksActive,
} from './book-list/book-folders/book-folders.folder-actions.js';
import { closeAddLorebooksDialog } from './book-list/book-folders/book-folders.add-lorebooks.js';
import {
  captureBookCollapseStatesFromDom,
  clearCacheBooks,
  clearEntrySearchCache,
  hydrateFolderCollapseStates,
  listPanelState,
  persistFolderCollapseStates,
  resetBookVisibilityState,
  setFolderCollapsedAndPersist,
} from './book-browser.state.js';
import {
  CORE_UI_ACTION_SELECTORS,
  clickCoreUiAction as clickCoreUiActionBridge,
  setSelectedBookInCoreUi as setSelectedBookInCoreUiBridge,
} from './book-browser.core-bridge.js';
import { createFilterBarSlice } from './browser-tabs/browser-tabs.js';
import { BOOK_VISIBILITY_MODES } from './browser-tabs/browser-tabs.visibility-tab.js';
import { createSelectionDnDSlice } from './book-list/book-list.selection-dnd.js';
import { createBookMenuSlice } from './book-list/book-list.book-menu.js';
import { createFoldersViewSlice } from './book-list/book-folders/book-folders.folders-view.js';
import { createBooksViewSlice } from './book-list/book-list.books-view.js';

const EXPANDED_CHEVRON_CLASS = 'fa-chevron-up';
const COLLAPSED_CHEVRON_CLASS = 'fa-chevron-down';
const COLLAPSED_STATE_CLASS = 'stwid--state-collapsed';
const SOURCE_ICON_CLASS = 'stwid--source-icon';
const LOADING_STATE_CLASS = 'stwid--state-loading';
const BOOKS_CONTAINER_CLASS = 'stwid--books';
// How many consecutive list refreshes `waitForListRefreshIdle` will sit through
// before giving up. See the comment on that function for why giving up is safe.
const MAX_LIST_REFRESH_WAITS = 5;

const CORE_UI_SELECTORS = Object.freeze({
  worldInfoSelect: '#world_info',
});

let state = {};

let filterBarSlice = null;
let selectionDnDSlice = null;
let bookMenuSlice = null;
let foldersViewSlice = null;
let booksViewSlice = null;
let listPanelInitialized = false;
let booksRootDragOverHandler = null;
let booksRootDropHandler = null;
let refreshRequestToken = 0;
let refreshCompletedToken = 0;
let refreshWorkerPromise = null;
// Bumped by `teardownListPanel` so a worker suspended mid-teardown can tell it
// has been orphaned and keep its hands off the shared refresh state.
let refreshWorkerGeneration = 0;

const SOURCE_ICON_DEFINITIONS = Object.freeze([
  { key: 'character', icon: 'fa-user', label: 'Character' },
  { key: 'chat', icon: 'fa-comments', label: 'Chat' },
  { key: 'persona', icon: 'fa-id-badge', label: 'Persona' },
]);

const setCollapseState = (name, isCollapsed) => {
  listPanelState.setCollapseState(name, isCollapsed);
};

const hasExpandedBooks = () =>
  Object.values(state.cache).some((book) => {
    const entryList = book?.dom?.entryList;
    return entryList && !entryList.classList.contains(COLLAPSED_STATE_CLASS);
  });

const updateCollapseAllToggle = () => {
  const hasExpanded = hasExpandedBooks();
  const collapseAllButton = state.dom.collapseAllToggle;
  if (!collapseAllButton) return;
  const icon = collapseAllButton.querySelector('i');
  icon?.classList.toggle('fa-compress', hasExpanded);
  icon?.classList.toggle('fa-expand', !hasExpanded);
  const label = hasExpanded ? 'Collapse All Books' : 'Expand All Books';
  collapseAllButton.title = label;
  collapseAllButton.setAttribute('aria-label', label);
  collapseAllButton.setAttribute('aria-pressed', hasExpanded ? 'true' : 'false');
};

const hasExpandedFolders = () => foldersViewSlice?.hasExpandedFolders() ?? false;
const updateCollapseAllFoldersToggle = () => foldersViewSlice?.updateCollapseAllFoldersToggle();
const setAllFoldersCollapsed = (isCollapsed) =>
  foldersViewSlice?.setAllFoldersCollapsed(isCollapsed);
const setFolderGroupingVisibility = (enabled) =>
  foldersViewSlice?.setFolderGroupingVisibility(enabled);
const setEntryManagerToggleVisibility = (enabled) =>
  filterBarSlice?.setEntryManagerToggleVisibility(enabled);
const applyHiddenTabs = (hiddenTabIds) => filterBarSlice?.applyHiddenTabs(hiddenTabIds);

const applyCollapseState = (name) => {
  const isCollapsed = listPanelState.getCollapseState(name);
  const world = state.cache[name];
  if (
    isCollapsed === undefined ||
    !world?.dom?.entryList ||
    !world?.dom?.collapseToggle ||
    !world.dom.entryList.isConnected ||
    !world.dom.collapseToggle.isConnected
  )
    return;
  world.dom.entryList.classList.toggle(COLLAPSED_STATE_CLASS, isCollapsed);
  if (isCollapsed) {
    world.dom.collapseToggle.classList.remove(EXPANDED_CHEVRON_CLASS);
    world.dom.collapseToggle.classList.add(COLLAPSED_CHEVRON_CLASS);
  } else {
    world.dom.collapseToggle.classList.add(EXPANDED_CHEVRON_CLASS);
    world.dom.collapseToggle.classList.remove(COLLAPSED_CHEVRON_CLASS);
  }
};

const setBookCollapsed = (name, isCollapsed, { updateToggle = true, updateDemand = true } = {}) => {
  listPanelState.setCollapseState(name, isCollapsed);
  applyCollapseState(name);
  if (updateToggle) updateCollapseAllToggle();
  if (updateDemand) void updateEntryDemand().catch(reportRowRenderError);
};

const reportRowRenderError = (error) => console.warn('[STWID] Failed to render book entries.', error);
const updateEntryDemand = () => booksViewSlice?.updateEntryDemand?.() ?? Promise.resolve();
const canReveal = (name, uid) => Boolean(
  state.cache[name]?.entries?.[uid] && !state.isPrimaryBookHidden?.(name) &&
  booksViewSlice?.matchesEntry(name, uid),
);

// Mobile hides the list during editing. Defer the final positioning by
// identity so Back works even after a renderer change or row eviction.
let pendingReveal;
const cancelPendingReveal = () => {
  pendingReveal?.observer.disconnect();
  pendingReveal = null;
};

const positionEntry = (name, uid) => {
  const book = state.cache[name];
  const root = state.dom.books;
  if (root?.clientHeight === 0) {
    const observer = new ResizeObserver(() => {
      if (pendingReveal?.observer !== observer || !root.clientHeight) return;
      const target = pendingReveal.uid;
      cancelPendingReveal();
      if (state.cache[name] === book && !listPanelState.getCollapseState(name) && canReveal(name, target)) {
        positionEntry(name, target);
      }
    });
    pendingReveal = { name, uid, observer };
    observer.observe(root);
    return;
  }
  if (book.rowRender?.window) book.rowRender.window.reveal(String(uid));
  else book.dom.entry[uid]?.root?.scrollIntoView?.({ block: 'center', inline: 'nearest' });
};

// Revealing a row is optional. An explicit navigation can edit any cached UID,
// including one excluded by the current search, source or primary-book filter.
const ensureEntryVisible = async (name, uid, isCurrent = () => true) => {
  if (uid == null || !isCurrent() || !canReveal(name, uid)) return null;
  const book = state.cache[name];
  const folderName = getFolderFromMetadata(book.metadata);
  if (folderName) {
    setFolderCollapsedAndPersist(folderName, false, { transientExpand: true });
    updateCollapseAllFoldersToggle();
  }
  setBookCollapsed(name, false, { updateDemand: false });
  const ready = await booksViewSlice.ensureBookRows(name, { priorityUid: uid });
  if (ready && folderName && !book.rowRender?.window && isCurrent()) {
    // Expanding the parent also exposes previously expanded siblings. A
    // reusable editor won't dispatch a separate ownership change for them.
    await updateEntryDemand();
  }
  if (!ready || !isCurrent() || state.cache[name] !== book || !canReveal(name, uid)) return null;
  const row = book.dom.entry[uid]?.root;
  if (!row) return null;
  if (!book.rowRender?.window) row.scrollIntoView?.({ block: 'center', inline: 'nearest' });
  return row;
};

const openEntry = async (name, uid) => {
  if (state.bookImport?.writing.has(name)) return false;
  const book = state.cache[name];
  if (uid == null || !book?.entries?.[uid] || state.isDirtyCheck?.()) return false;
  if (state.bookSelection?.saving) return false;
  state.bookSelection?.end({ restore: false });
  // External navigation can arrive while a modal owns the list controls.
  // Restore them before hiding the list or scrolling to the requested row.
  state.closeMobileSheet?.();
  const reusable = state.editorPanel.canReuseEditor(name, uid);
  cancelPendingReveal();
  const navigation = beginEntryNavigation();
  try {
    // A queued host save can replace this book's entry map during template
    // creation. Retry once against the live map without stealing a newer jump.
    for (let attempt = 0; attempt < 2; ++attempt) {
      const entries = book.entries;
      const entry = entries[uid];
      const revision = book.rowRender?.revision;
      const valid = () => navigation.isCurrent() && state.cache[name] === book &&
        book.entries === entries && entries[uid] === entry && book.rowRender?.revision === revision;
      if (!entry || !valid() || state.isDirtyCheck?.()) return false;
      const reveal = ensureEntryVisible(name, uid, valid);
      const editing = reusable && !attempt ? true : state.editorPanel.openEntryEditor({
        entry, name, navigation, isTokenCurrent: valid,
      });
      const [row, opened] = await Promise.all([reveal, editing]);
      if (!navigation.isCurrent() || state.cache[name] !== book) return false;
      if (!valid()) continue;
      if (!opened) return false;
      if (row && canReveal(name, uid)) {
        // Editor controls and the mobile/desktop transition can change the
        // scrollport after the first reveal. Recenter against the final size.
        positionEntry(name, uid);
        book.dom.entry[uid]?.root?.classList?.add('stwid--state-active');
      }
      return true;
    }
    return false;
  } finally {
    navigation.finish();
  }
};

// Bulk UID renumbering preserves entry objects and row identities. Update the
// selection's string keys in one pass after the caller commits the new maps.
const remapEntryUids = async (name, uidMap) => {
  const world = state.cache[name];
  if (!world) return;
  const mapped = new Map([...uidMap].map(([oldUid, newUid]) => [String(oldUid), String(newUid)]));
  if (pendingReveal?.name === name) pendingReveal.uid = mapped.get(String(pendingReveal.uid)) ?? pendingReveal.uid;
  if (listPanelState.selectFrom === name && listPanelState.selectList) {
    listPanelState.selectList = listPanelState.selectList.map((uid) => mapped.get(String(uid)) ?? String(uid));
  }
  if (listPanelState.selectFrom === name && listPanelState.selectLast != null) {
    listPanelState.selectLast = mapped.get(String(listPanelState.selectLast)) ?? listPanelState.selectLast;
  }
  if (world.rowRender) {
    world.rowRender.window?.remap(mapped);
    world.rowRender.revision += 1;
    if (world.rowRender.status === 'rendering') booksViewSlice.releaseRows(name, world);
  }
  listPanelState.pruneEntrySearchCacheStaleEntries(name, new Set());
  sortEntriesIfNeeded(name);
  await refreshSearchFilter(new Set([name]));
  await updateEntryDemand();
};

const getBookSortChoice = (name) => {
  const bookSort = state.Settings.instance.useBookSorts ? state.cache[name]?.sort : null;
  return {
    sort: bookSort?.sort ?? state.Settings.instance.sortLogic,
    direction: bookSort?.direction ?? state.Settings.instance.sortDirection,
  };
};

const normalizeBookSourceLinks = (links) => ({
  character: Boolean(links?.character),
  chat: Boolean(links?.chat),
  persona: Boolean(links?.persona),
});

const normalizeBookSourceLinkDetails = (links) => ({
  characterNames: Array.isArray(links?.characterNames)
    ? links.characterNames
        .filter((name) => typeof name === 'string' && name.trim())
        .map((name) => name.trim())
    : [],
  personaName: typeof links?.personaName === 'string' ? links.personaName.trim() : '',
});

const getSourceIconTooltip = (sourceKey, label, details) => {
  if (sourceKey === 'character' && details.characterNames.length === 1) {
    return `Lorebook linked to character: ${details.characterNames[0]}`;
  }
  if (sourceKey === 'character' && details.characterNames.length > 1) {
    return `Lorebook linked to characters: ${details.characterNames.join(', ')}`;
  }
  if (sourceKey === 'persona' && details.personaName) {
    return `Lorebook linked to active persona: ${details.personaName}`;
  }
  return `${label} linked`;
};

const getBookVisibilityScope = (selectedNames = null) =>
  filterBarSlice?.getBookVisibilityScope(selectedNames) ?? [];

const renderBookSourceLinks = (sourceLinksContainer, links = null) => {
  if (!sourceLinksContainer) return;
  const normalized = normalizeBookSourceLinks(links);
  const details = normalizeBookSourceLinkDetails(links);
  const nextDefs = SOURCE_ICON_DEFINITIONS.filter((def) => normalized[def.key]);
  const nextKeys = new Set(nextDefs.map((def) => def.key));
  const existingIconsByKey = new Map();

  for (const child of Array.from(sourceLinksContainer.children)) {
    if (!(child instanceof HTMLElement)) continue;
    if (!child.classList.contains(SOURCE_ICON_CLASS)) continue;
    const sourceKey =
      child.dataset.source ||
      SOURCE_ICON_DEFINITIONS.find((def) => child.classList.contains(def.icon))?.key;
    if (!sourceKey || existingIconsByKey.has(sourceKey)) {
      child.remove();
      continue;
    }
    child.dataset.source = sourceKey;
    existingIconsByKey.set(sourceKey, child);
  }

  for (const [key, icon] of existingIconsByKey.entries()) {
    if (!nextKeys.has(key)) {
      icon.remove();
      existingIconsByKey.delete(key);
    }
  }

  for (let i = 0; i < nextDefs.length; i++) {
    const def = nextDefs[i];
    const icon = existingIconsByKey.get(def.key) ?? document.createElement('i');
    icon.dataset.source = def.key;
    icon.className = `${SOURCE_ICON_CLASS} fa-solid fa-fw ${def.icon}`;
    const tooltip = getSourceIconTooltip(def.key, def.label, details);
    if (icon.title !== tooltip) {
      icon.title = tooltip;
    }
    if (icon.getAttribute('aria-label') !== tooltip) {
      icon.setAttribute('aria-label', tooltip);
    }
    const currentChild = sourceLinksContainer.children[i];
    if (currentChild !== icon) {
      sourceLinksContainer.insertBefore(icon, currentChild ?? null);
    }
  }

  sourceLinksContainer.classList.toggle(
    'stwid--state-empty',
    sourceLinksContainer.childElementCount === 0,
  );
};

const updateBookSourceLinks = (name, links = null) => {
  const sourceLinksContainer = state.cache[name]?.dom?.sourceLinks;
  if (!sourceLinksContainer) return;
  const resolved = links ?? state.getBookSourceLinks?.(name);
  renderBookSourceLinks(sourceLinksContainer, resolved);
};

const updateAllBookSourceLinks = (linksByBook = null) => {
  for (const name of Object.keys(state.cache)) {
    updateBookSourceLinks(name, linksByBook?.[name]);
  }
};

const sortEntriesIfNeeded = (name) => {
  if (!hasSortableBookDom(name)) {
    return false;
  }
  const world = state.cache[name];
  booksViewSlice.updateOrder(name, world, true);
  if (world.rowRender.window) return true;
  const order = world.rowRender.order;
  if (order.some((uid, i) => world.dom.entryList.children[i] !== world.dom.entry[uid].root)) {
    for (const uid of order) world.dom.entryList.append(world.dom.entry[uid].root);
  }
  return true;
};

const setCacheMetadata = (name, metadata = {}) => {
  state.cache[name].metadata = cloneMetadata(metadata);
  state.cache[name].sort = state.getSortFromMetadata(state.cache[name].metadata);
  sanitizeFolderMetadata(state.cache[name].metadata);
};

const buildLatestBookSavePayload = (latest) => {
  const { entries, metadata, ...extras } = latest ?? {};
  return {
    ...structuredClone(extras),
    entries: structuredClone(entries ?? {}),
    metadata: metadata && typeof metadata === 'object' ? structuredClone(metadata) : {},
  };
};

// The whole load-modify-save rides the drawer's per-book save queue so a
// metadata write can never interleave with (and overwrite) a concurrent entry
// save to the same book.
const saveBookMetadataUpdate = async (name, updateMetadata, messages, guard) =>
  state.enqueueBookSave(name, async () => {
    const blocked = guard?.();
    if (blocked) return { ok: false, error: blocked };
    let latest;
    try {
      latest = await state.loadWorldInfo(name);
    } catch (error) {
      console.warn(messages.loadWarn, error);
      if (!guard) toastr.error(messages.loadError);
      return { ok: false, error: 'load_failed' };
    }
    if (!latest || typeof latest !== 'object' ||
        (guard && (!latest.entries || typeof latest.entries !== 'object'))) {
      return { ok: false, error: 'book_missing' };
    }

    const reason = guard?.(latest.metadata);
    if (reason) return { ok: false, error: reason };
    const nextPayload = buildLatestBookSavePayload(latest);
    const updateResult = updateMetadata(nextPayload.metadata);
    if (updateResult?.ok === false) {
      return updateResult;
    }

    try {
      await state.saveWorldInfo(name, nextPayload, true);
    } catch (error) {
      console.warn(messages.saveWarn, error);
      // The host has already cached the submitted payload. Recover before
      // releasing the queue or a retry can mistake the rejection for success.
      if (guard) await reloadBooksFromDisk([name]);
      else toastr.error(messages.saveError);
      return { ok: false, error: 'save_failed' };
    }

    if (state.cache[name]) {
      setCacheMetadata(name, nextPayload.metadata);
      if (guard && state.bookSelection?.saving) state.bookSelection.saved.set(nextPayload, name);
    }
    return { ok: true, nextPayload, updateResult };
  });

const hasSortableBookDom = (name) => {
  const world = state.cache[name];
  if (
    !world ||
    !world.entries ||
    !world.dom?.root ||
    !world.dom?.entryList ||
    !world.dom?.entry ||
    !world.dom.root.isConnected ||
    !world.dom.entryList.isConnected
  ) {
    return false;
  }
  if (world.rowRender?.window) return true;
  for (const entry of Object.values(world.entries)) {
    if (!world.dom.entry[entry.uid]?.root) {
      return false;
    }
  }
  return true;
};

const setBookSortPreference = async (name, sort = null, direction = null) => {
  const hasSort = Boolean(sort && direction);
  const refreshTokenBeforeSave = refreshRequestToken;
  const saveResult = await saveBookMetadataUpdate(
    name,
    (metadata) => {
      metadata[state.METADATA_NAMESPACE] ??= {};
      if (hasSort) {
        metadata[state.METADATA_NAMESPACE][state.METADATA_SORT_KEY] = { sort, direction };
        return { ok: true };
      }

      delete metadata[state.METADATA_NAMESPACE][state.METADATA_SORT_KEY];
      if (Object.keys(metadata[state.METADATA_NAMESPACE]).length === 0) {
        delete metadata[state.METADATA_NAMESPACE];
      }
      return { ok: true };
    },
    {
      loadWarn: `[STWID] Failed to load book "${name}" before saving sort preference.`,
      loadError: `Could not load "${name}" before saving sort preference.`,
      saveWarn: `[STWID] Failed to save sort preference for "${name}".`,
      saveError: `Could not save sort preference for "${name}".`,
    },
  );
  if (!saveResult.ok) {
    return saveResult;
  }
  if (refreshTokenBeforeSave !== refreshRequestToken) {
    console.warn('[STWID] Skipping stale post-save sort after refresh.', { name });
    return { ok: true };
  }
  if (!hasSortableBookDom(name)) {
    console.warn('[STWID] Skipping post-save sort: book cache/DOM not ready.', { name });
    return { ok: true };
  }
  sortEntriesIfNeeded(name);
  return { ok: true };
};

const clearBookSortPreferences = async () => {
  const failedBooks = [];
  const booksWithSort = Object.entries(state.cache).filter(
    ([, bookData]) => bookData.metadata?.[state.METADATA_NAMESPACE]?.[state.METADATA_SORT_KEY],
  );
  const BATCH_SIZE = 3;
  for (let i = 0; i < booksWithSort.length; i += BATCH_SIZE) {
    const batch = booksWithSort.slice(i, i + BATCH_SIZE);
    const results = await Promise.allSettled(
      batch.map(([name]) => setBookSortPreference(name, null, null)),
    );
    for (let j = 0; j < results.length; j++) {
      const result = results[j];
      const name = batch[j][0];
      if (result.status === 'rejected') {
        console.warn(`[STWID] Failed to clear sort preference for "${name}".`, result.reason);
        failedBooks.push(name);
        continue;
      }
      if (!result.value.ok) {
        failedBooks.push(name);
      }
    }
  }
  if (failedBooks.length) {
    toastr.error(
      `Could not clear sort preferences for ${failedBooks.length} book${failedBooks.length === 1 ? '' : 's'}.`,
    );
    return { ok: false, error: 'partial_failure', failedBooks };
  }
  return { ok: true, failedBooks };
};

const setBookFolder = async (name, folderName, { guard } = {}) => {
  const saveResult = await saveBookMetadataUpdate(
    name,
    (metadata) => {
      const result = setFolderInMetadata(metadata, folderName);
      if (!result.ok) {
        return { ok: false, error: 'invalid_folder' };
      }
      if (result.folder) {
        registerFolderName(result.folder);
      }
      return result;
    },
    {
      loadWarn: `[STWID] Failed to load book "${name}" before folder change.`,
      loadError: `Could not load "${name}" before moving it.`,
      saveWarn: `[STWID] Failed to save folder change for "${name}".`,
      saveError: `Could not move "${name}" to the selected folder.`,
    },
    guard,
  );
  if (!saveResult.ok) {
    return saveResult;
  }
  return { ok: true };
};

const refreshAndCenterBook = async (name) => {
  await refreshList();
  const target = state.cache[name]?.dom?.root;
  target?.scrollIntoView({ block: 'center' });
};

const applyBookFolderChange = async (name, folderName, { centerAfterRefresh = false } = {}) => {
  let updated;
  try {
    updated = await setBookFolder(name, folderName);
  } catch (error) {
    console.warn(`[STWID] Failed to apply folder change for "${name}".`, error);
    toastr.error(`Could not move "${name}" to the selected folder.`);
    return { ok: false, error: 'folder_change_failed' };
  }
  if (!updated.ok) return updated;
  if (centerAfterRefresh) {
    await refreshAndCenterBook(name);
  } else {
    await refreshList();
  }
  return { ok: true };
};

const handleDraggedBookMoveOrCopy = async (
  draggedName,
  targetFolder,
  isCopy,
  { skipIfSameFolder = true } = {},
) => {
  if (!isCopy) {
    if (skipIfSameFolder) {
      const currentFolder = getFolderFromMetadata(state.cache[draggedName]?.metadata);
      if (currentFolder === targetFolder) return { ok: false, error: 'same_folder' };
    }
    return applyBookFolderChange(draggedName, targetFolder);
  }
  const duplicated = await bookMenuSlice?.duplicateBookIntoFolder(draggedName, targetFolder);
  return duplicated ? { ok: true } : { ok: false, error: 'duplicate_failed' };
};

const setSelectedBookInCoreUi = (bookName) =>
  setSelectedBookInCoreUiBridge(bookName, {
    waitForWorldInfoUpdate: state.waitForWorldInfoUpdate,
    delay: state.delay,
  });

const clickCoreUiAction = (possibleSelectors, options = {}) =>
  clickCoreUiActionBridge(possibleSelectors, options);

const refreshSearchFilter = (bookNames = null) => filterBarSlice?.refreshSearchFilter?.(bookNames);
const invalidateSearchFilter = () => filterBarSlice?.invalidateSearchFilter?.();
const captureRefreshGuard = () => {
  const generation = refreshWorkerGeneration;
  const token = refreshRequestToken;
  return () =>
    listPanelInitialized && generation === refreshWorkerGeneration && token === refreshRequestToken;
};
const renderBook = async (...args) => {
  const slice = booksViewSlice;
  invalidateSearchFilter();
  const rendered = await slice?.renderBook(...args);
  if (rendered && slice === booksViewSlice && args[4]?.refreshSearch !== false) {
    await refreshSearchFilter();
  }
  return rendered;
};
const loadList = async (options) => booksViewSlice?.loadList(options);

const runRefreshWorker = async () => {
  const generation = refreshWorkerGeneration;
  const workerState = state;
  workerState.dom.drawer.body.classList.add(LOADING_STATE_CLASS);
  try {
    try {
      while (
        generation === refreshWorkerGeneration &&
        refreshCompletedToken < refreshRequestToken
      ) {
        const token = refreshRequestToken;
        const isCurrent = () =>
          generation === refreshWorkerGeneration && token === refreshRequestToken;
        workerState.resetEditor?.();
        captureBookCollapseStatesFromDom(workerState.cache, listPanelState.setCollapseState);
        cancelPendingReveal();
        clearCacheBooks(workerState.cache, workerState.clearToast);
        await loadList({ isCurrent });
        if (isCurrent()) await refreshSearchFilter();
        if (isCurrent()) {
          refreshCompletedToken = token;
          // Both visibility and search update folder controls. Start loading
          // restored rows only after both filters have settled for this pass.
          void updateEntryDemand().catch(reportRowRenderError);
        }
      }
    } catch (error) {
      // The worker owns reporting: it sits on the one pipeline every refresh
      // flows through, and its callers range from UI handlers to fire-and-forget
      // waiters that would otherwise swallow the failure. The rethrow keeps
      // every waiter's existing rejection semantics, and leaves
      // `refreshCompletedToken` behind so the next refresh retries.
      console.error('[STWID] List refresh failed.', error);
      toastr.error('Could not refresh the book list.');
      throw error;
    }
  } finally {
    // A superseded worker leaves the loading class and the worker promise for
    // its live successor to manage.
    if (generation === refreshWorkerGeneration) {
      workerState.dom.drawer.body.classList.remove(LOADING_STATE_CLASS);
      refreshWorkerPromise = null;
      workerState.bookSelection?.sync();
    }
  }
};

const refreshList = async () => {
  closeContextMenu();
  if (!listPanelInitialized) return;
  state.bookSelection?.pause();
  const generation = refreshWorkerGeneration;
  refreshRequestToken += 1;
  booksViewSlice?.invalidate();
  invalidateSearchFilter();
  // Defer only to the next microtask: synchronous startup/settings requests
  // share one pass, without a debounce timer delaying opening the drawer.
  while (generation === refreshWorkerGeneration && refreshCompletedToken < refreshRequestToken) {
    refreshWorkerPromise ??= Promise.resolve().then(() => {
      if (generation === refreshWorkerGeneration) return runRefreshWorker();
    });
    await refreshWorkerPromise;
  }
};

// Resolves once no full list refresh is running.
//
// A refresh is a two-step teardown/rebuild: `clearCacheBooks` empties
// `state.cache` while every row is still on screen, then `loadList` clears the
// root container and re-renders, yielding to the browser as it goes. Any other
// render path that runs inside that window reads the emptied cache as "nothing
// is rendered" and renders a second copy of each book — which is exactly what
// the WORLDINFO_UPDATED handler's `renderMissingBooks` did (verified in the
// browser 14-08-2026: one drag-into-folder logged `[UPDATE-WI]` 193ms before
// loadList's clear and left 19 books rendered as 26 rows). Waiting here keeps
// the two paths strictly sequential; by the time this resolves the cache has
// been rebuilt from disk, so the incremental path finds nothing to do.
//
// Safe to await from the WORLDINFO_UPDATED handler: no refresh path waits on a
// World Info update, so this cannot deadlock against one.
//
// It is also bounded, for the case deadlock analysis does not cover: refreshes
// arriving back to back faster than they finish would otherwise hold the
// handler here indefinitely, with `isWIUpdateInProgress` stuck true and
// everything awaiting `updateWIChangeFinished` stuck with it. Giving up after
// MAX_LIST_REFRESH_WAITS is safe because this is an ordering guarantee, not the
// correctness guarantee — `renderBook` drops a book's previous row before
// caching a new one, so a handler that runs anyway still cannot duplicate rows.
const waitForListRefreshIdle = async () => {
  for (let waits = 0; waits < MAX_LIST_REFRESH_WAITS; waits += 1) {
    const pendingRefresh = refreshWorkerPromise;
    if (!pendingRefresh) return;
    try {
      await pendingRefresh;
    } catch {
      // The worker itself reports a failed refresh; this swallow only ends the
      // idle wait once the list has stopped being rebuilt.
    }
    // `runRefreshWorker` clears the field in a `finally`, so normally it is
    // already null or holds a newer refresh by now. If it still holds the one
    // just awaited, the worker rejected before that `finally` could run and the
    // field will never clear — stop rather than re-await a settled promise
    // forever.
    if (refreshWorkerPromise === pendingRefresh) return;
  }
};

const isBookDomFilteredOut = (bookRoot) =>
  bookRoot.classList.contains('stwid--filter-query') ||
  bookRoot.classList.contains('stwid--filter-visibility');

const updateFolderActiveToggles = () => {
  foldersViewSlice?.updateFolderActiveToggles({ isBookDomFilteredOut });
  state.dom.mobileSelection?.update();
  state.bookSelection?.sync();
  if (!refreshWorkerPromise) void updateEntryDemand().catch(reportRowRenderError);
};

// An import can change the folder without changing library membership.
// Keep the mounted rows and the current editor instead of reloading the Drawer.
const placeImportedBook = name => {
  const book = state.cache[name];
  const root = book?.dom?.root;
  if (!root || !state.Settings.instance.featureFolderGrouping) return;
  const folder = getFolderFromMetadata(book.metadata);
  if (!folder) return;
  const parent = foldersViewSlice.ensureFolderDom(folder).books;
  if (root.parentElement === parent) return;
  const before = Array.from(parent.children).find(row => {
    const title = row.querySelector('.stwid--head > .stwid--title')?.textContent;
    return title && title.toLowerCase().localeCompare(name.toLowerCase()) > 0;
  });
  parent.insertBefore(root, before ?? null);
  foldersViewSlice.updateFolderVisibility({ isBookDomFilteredOut });
};

// Load the controls on the first explicit request. Normal browsing doesn't
// allocate book selection controls or subscribe to any extra row events.
const startBookSelection = async (initialName) => {
  const owner = state;
  if (owner.bookSelection || owner.startingSelection || !listPanelInitialized) return;
  owner.startingSelection = true;
  try {
    const { startSelectingBooks } = await import('./book-list/book-selection.js');
    const current = () => owner === state && listPanelInitialized && owner.list.isConnected;
    if (!current()) return;
    await startSelectingBooks({
      runtime: owner, listPanelState, initialName, current,
      pending: () => Boolean(refreshWorkerPromise || filterBarSlice?.isSearchPending()),
      clearEntries: () => selectionDnDSlice.selectEnd(),
      cancelPendingReveal, updateCollapseAllFoldersToggle,
    });
  } catch (error) {
    owner.bookSelection?.end();
    console.error('[STWID] Could not select books.', error);
    toastr.error('Could not start book selection.');
  } finally {
    owner.startingSelection = false;
  }
};

const setupBooks = (list) => {
  const booksContainer = document.createElement('div');
  {
    state.dom.books = booksContainer;
    booksContainer.classList.add(BOOKS_CONTAINER_CLASS);
    booksRootDragOverHandler = (evt) => selectionDnDSlice?.onRootDropTargetDragOver(evt);
    booksRootDropHandler = async (evt) => selectionDnDSlice?.onRootDropTargetDrop(evt);
    booksContainer.addEventListener('dragover', booksRootDragOverHandler);
    booksContainer.addEventListener('drop', booksRootDropHandler);
    list.append(booksContainer);
  }
};

const teardownListPanel = () => {
  state.bookImport?.dispose();
  cancelPendingReveal();
  state.bookSelection?.end({ restore: false, dispose: true });
  closeContextMenu();
  if (listPanelState.folderMenuActions) closeAddLorebooksDialog(listPanelState.folderMenuActions);
  booksViewSlice?.cleanup?.();
  state.dom?.mobileSelection?.cleanup();
  if (state.dom?.books) {
    if (booksRootDragOverHandler) {
      state.dom.books.removeEventListener('dragover', booksRootDragOverHandler);
    }
    if (booksRootDropHandler) {
      state.dom.books.removeEventListener('drop', booksRootDropHandler);
    }
  }
  booksRootDragOverHandler = null;
  booksRootDropHandler = null;

  foldersViewSlice?.resetFolderDoms?.();
  for (const filter of state.list?.querySelectorAll?.('.stwid--filter') ?? []) {
    filter.remove();
  }
  for (const booksContainer of state.list?.querySelectorAll?.(BOOKS_CONTAINER_CLASS) ?? []) {
    booksContainer.remove();
  }

  listPanelState.searchInput = null;
  listPanelState.searchEntriesInput = null;
  listPanelState.loadListDebounced = null;
  listPanelState.folderMenuActions = null;

  filterBarSlice?.cleanup?.();
  filterBarSlice = null;
  selectionDnDSlice = null;
  bookMenuSlice = null;
  foldersViewSlice = null;
  booksViewSlice = null;

  refreshRequestToken = 0;
  refreshCompletedToken = 0;
  refreshWorkerPromise = null;
  refreshWorkerGeneration += 1;
  listPanelInitialized = false;
};

const setupListPanel = (list) => {
  filterBarSlice?.setupFilter(list);
  setupBooks(list);
};

const createFilterBarSliceConfig = () => ({
  listPanelState,
  runtime: state,
  onBookVisibilityScopeChange: (visibleBookNames) =>
    state.onBookVisibilityScopeChange?.(visibleBookNames),
  setApplyActiveFilter: (applyActiveFilter) => {
    state.applyActiveFilter = applyActiveFilter;
  },
  updateFolderActiveToggles,
});

const createBookMenuSliceConfig = () => ({
  listPanelState,
  runtime: state,
  coreUiActionSelectors: CORE_UI_ACTION_SELECTORS,
  folderDeps: {
    getFolderFromMetadata,
    getFolderRegistry,
    registerFolderName,
    sanitizeFolderMetadata,
  },
  setSelectedBookInCoreUi,
  clickCoreUiAction,
  getBookSortChoice,
  refreshList,
  setBookFolder,
  setBookSortPreference,
  applyBookFolderChange,
});

const createBooksViewSliceConfig = () => ({
  listPanelState,
  runtime: state,
  coreUiSelectors: CORE_UI_SELECTORS,
  foldersViewSlice,
  selectionDnDSlice: () => selectionDnDSlice,
  bookMenuSlice: () => bookMenuSlice,
  getFolderFromMetadata,
  getFolderRegistry,
  registerFolderName,
  getBookSortChoice,
  setBookCollapsed,
  setCacheMetadata,
  updateBookSourceLinks,
  updateCollapseAllToggle,
  persistFolderCollapseStates,
});

const wireSlices = () => {
  filterBarSlice = createFilterBarSlice(createFilterBarSliceConfig());
  selectionDnDSlice = createSelectionDnDSlice({
    listPanelState,
    runtime: state,
    handleDraggedBookMoveOrCopy,
  });
  bookMenuSlice = createBookMenuSlice(createBookMenuSliceConfig());
  foldersViewSlice = createFoldersViewSlice({
    listPanelState,
    runtime: state,
    selectionDnDSlice: () => selectionDnDSlice,
  });
  booksViewSlice = createBooksViewSlice(createBooksViewSliceConfig());
};

const getListPanelApi = () => ({
  startBookSelection,
  endBookSelection: () => state.bookSelection?.end({ restore: false }),
  isSavedFolderMove: (name, data) =>
    state.bookSelection?.saving && state.bookSelection.saved.get(data) === name,
  applyActiveFilter: state.applyActiveFilter,
  applyHiddenTabs,
  matchesEntry: (name, uid) => booksViewSlice.matchesEntry(name, uid),
  resetDrawerRendering: () => filterBarSlice?.resetDrawerRendering(),
  clearBookSortPreferences,
  destroyListPanel: teardownListPanel,
  ensureEntryVisible,
  openEntry,
  updateEntryDemand,
  getBookSortChoice,
  getBookVisibilityScope,
  isPrimaryBookHidden: state.isPrimaryBookHidden,
  getSelectionState: selectionDnDSlice.getSelectionState,
  getWorldNames: state.getWorldNames,
  moveOrCopySelectedEntriesToBook: selectionDnDSlice.moveOrCopySelectedEntriesToBook,
  hasExpandedBooks,
  hasExpandedFolders,
  openFolderImportDialog: () => bookMenuSlice?.openFolderImportDialog(),
  openImportDialog: () => state.bookImport.open(),
  placeImportedBook,
  refreshList,
  refreshSearchFilter,
  invalidateSearchFilter,
  captureRefreshGuard,
  renderBook,
  selectAdd: selectionDnDSlice.selectAdd,
  selectEnd: selectionDnDSlice.selectEnd,
  selectRemove: selectionDnDSlice.selectRemove,
  setBookCollapsed,
  setBookFolder,
  setCacheMetadata,
  setCollapseState,
  setAllFoldersCollapsed,
  setFolderGroupingVisibility,
  setEntryManagerToggleVisibility,
  setBookSortPreference,
  sortEntriesIfNeeded,
  updateAllBookSourceLinks,
  updateBookSourceLinks,
  updateFolderActiveToggles,
  updateCollapseAllToggle,
  updateCollapseAllFoldersToggle,
});

const initBookBrowser = (options) => {
  if (listPanelInitialized) {
    console.warn(
      '[STWID] initBookBrowser called more than once; resetting previous book browser instance.',
    );
    teardownListPanel();
  }
  state = { ...options };
  state.startBookSelection = startBookSelection;
  state.updateEntryDemand = () => updateEntryDemand().catch(reportRowRenderError);
  state.openEntry = openEntry;
  state.sortEntriesIfNeeded = sortEntriesIfNeeded;
  state.releaseSearchRows = (world) => filterBarSlice?.releaseSearchRows?.(world);
  state.registerSearchRows = (world) => filterBarSlice?.registerSearchRows?.(world);
  wireSlices();
  resetBookVisibilityState(BOOK_VISIBILITY_MODES);
  clearEntrySearchCache();
  hydrateFolderCollapseStates();
  // Retain the state hook for integrations, but refreshList owns coalescing.
  listPanelState.loadListDebounced = loadList;

  listPanelState.folderMenuActions = {
    Popup: state.Popup,
    isDirtyCheck: state.isDirtyCheck,
    POPUP_RESULT: state.POPUP_RESULT,
    buildSavePayload: state.buildSavePayload,
    cache: state.cache,
    createBookInFolder: (folderName) =>
      createBookInFolder({
        folderName,
        Popup: state.Popup,
        createNewWorldInfo: state.createNewWorldInfo,
        getFreeWorldName: state.getFreeWorldName,
        loadWorldInfo: state.loadWorldInfo,
        saveWorldInfo: state.saveWorldInfo,
        refreshList,
      }),
    deleteBook: (name, deleteOptions) => bookMenuSlice?.deleteBook(name, deleteOptions),
    download: state.download,
    getBookVisibilityScope: () => getBookVisibilityScope(),
    isPrimaryBookHidden: state.isPrimaryBookHidden,
    onPrimaryVisibilityChange: state.primaryLorebooks?.subscribe,
    getWorldNames: () => (state.getWorldNames ? state.getWorldNames() : state.world_names),
    getSelectedWorldInfo: () =>
      state.getSelectedWorldInfo ? state.getSelectedWorldInfo() : state.selected_world_info,
    isFolderImporting: () => Boolean(state.bookImport?.busy),
    openEntryManager: state.openEntryManager,
    openImportDialog: folderName => state.bookImport.open(folderName),
    refreshList,
    setBookFolder,
    setBooksActive: (bookNames, isActive) =>
      setFolderBooksActive(bookNames, isActive, state.onWorldInfoChange),
    waitForWorldInfoUpdate: state.waitForWorldInfoUpdate,
  };
  setupListPanel(state.list);
  listPanelInitialized = true;
  return getListPanelApi();
};

export { initBookBrowser, refreshList, waitForListRefreshIdle, refreshSearchFilter, invalidateSearchFilter, ensureEntryVisible, openEntry, remapEntryUids };
