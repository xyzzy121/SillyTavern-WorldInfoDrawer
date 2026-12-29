import { closeContextMenu } from './shared/context-menu.js';
import { hasPendingEntryNavigation } from './shared/entry-navigation.js';
// Global drawer interaction wiring: keyboard shortcuts (bulk delete) and the
// MutationObservers that keep the drawer/select DOM in sync with WI changes.
// Extracted from drawer.js, which now stays focused on bootstrap + DOM map.

import { deleteWIOriginalDataValue } from './shared/st-host.js';
import { maybeYieldToEventLoop } from './shared/utils.js';

const STYLE_ATTRIBUTE = 'style';
const CLASS_ATTRIBUTE = 'class';
const DRAWER_CLOSED_CLASS = 'closedDrawer';
const DRAWER_OPEN_CLASS = 'openDrawer';
const DRAWER_STATE_ATTRIBUTES = [CLASS_ATTRIBUTE, STYLE_ATTRIBUTE];
const BULK_DELETE_BATCH_SIZE = 200;

// The host opens and closes #WorldInfo by toggling `openDrawer`/`closedDrawer`
// on it — `drawer.toggleClass('openDrawer closedDrawer')` in the host's
// script.js — and writes no inline style at all. Verified in the browser on
// 2026-08-27: one open/close cycle produces four `class` mutations and zero
// `style` mutations. Older host builds signalled the closed state with an
// inline `display: none;` instead, so both are read here. If only `style` were
// watched (as it was until 2026-08-27), the drawer-open observer would never
// fire on a current host: the splitter would never restore the Book Browser's
// width, and the previously open entry would never be re-opened on reopen.
const isDrawerOpen = (drawerContent) => {
  if (drawerContent.classList.contains(DRAWER_CLOSED_CLASS)) return false;
  if (drawerContent.classList.contains(DRAWER_OPEN_CLASS)) return true;
  return !(drawerContent.getAttribute(STYLE_ATTRIBUTE) ?? '').includes('display: none;');
};

export const getEventTargetElement = (evt) =>
  evt.target instanceof HTMLElement ? evt.target : null;

const shouldHandleDrawerKeydown = (evt) => {
  const centerEl = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
  if (!centerEl?.closest?.('.stwid--body') || centerEl.closest('.stwid--sheet')) return false;

  const target = getEventTargetElement(evt);
  const isTextEditing = Boolean(
    target?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]'),
  );
  return !isTextEditing;
};

const deleteSelectedEntriesAndSave = async ({
  selectFrom,
  selectedUids,
  loadWorldInfo,
  deleteWorldInfoEntryRuntime,
  saveWorldInfo,
  wiHandlerApi,
  listPanelApi,
}) => {
  try {
    const unavailable = () => listPanelApi.isPrimaryBookHidden?.(selectFrom) ||
      listPanelApi.getWorldNames?.().includes(selectFrom) === false;
    if (unavailable()) return;
    const srcBook = await loadWorldInfo(selectFrom);
    if (!srcBook || unavailable()) return;
    if (selectedUids.some(uid => !srcBook.entries[uid])) {
      toastr.warning('The selected entries changed. Please select them again.');
      return;
    }

    // SillyTavern caches the submitted object before its request settles.
    // Keep the pre-delete payload so a rejected save can be retried safely.
    const previous = structuredClone(srcBook);
    // deleteWorldInfoEntryRuntime resolves synchronously when silent:true, so the
    // per-iteration await does NOT hand control back to the browser. Yield a real
    // macrotask every batch so a large delete does not freeze the tab (PERF-W4-08).
    // The loop only mutates the local srcBook copy; the save happens once, after.
    for (let index = 0; index < selectedUids.length; index += 1) {
      const uid = selectedUids[index];
      const deleted = await deleteWorldInfoEntryRuntime(srcBook, uid, { silent: true });
      if (!deleted) throw new Error('A selected entry could not be deleted.');
      deleteWIOriginalDataValue(srcBook, uid);
      await maybeYieldToEventLoop(index, BULK_DELETE_BATCH_SIZE);
    }

    if (unavailable()) return;
    try {
      await saveWorldInfo(selectFrom, srcBook, true);
    } catch (error) {
      Object.assign(srcBook, previous);
      throw error;
    }
    wiHandlerApi.updateWIChange(selectFrom, srcBook);
    listPanelApi.selectEnd();
  } catch (error) {
    console.error('[STWID] Bulk delete failed:', error);
    toastr.error('Failed to delete selected entries. Check the console for details.');
  }
};

export const installDrawerKeyboardShortcuts = ({
  mobileSelection,
  Popup,
  loadWorldInfo,
  saveWorldInfo,
  wiHandlerApi,
  listPanelApi,
  selectionState,
  deleteWorldInfoEntryRuntime,
}) => {
  let bulkDeleteInFlight = false;

  // Both entry points hold the same lock across the confirmation, yielding
  // mutation loop and final save. A second delete must never race that save.
  const requestDelete = async () => {
    if (bulkDeleteInFlight || mobileSelection?.busy) return;
    const selectFrom = selectionState.selectFrom;
    const selectedUids = [...(selectionState.selectList ?? [])];
    if (selectFrom == null || !selectedUids.length || listPanelApi.isPrimaryBookHidden?.(selectFrom)) return;
    bulkDeleteInFlight = true;
    mobileSelection?.setBusy(true);
    try {
      const hidden = selectedUids.filter(uid => !listPanelApi.matchesEntry(selectFrom, uid)).length;
      if (hidden || mobileSelection?.mobile) {
        const noun = hidden === 1 ? 'entry is' : 'entries are';
        const warning = hidden ? `${hidden} selected ${noun} currently hidden by filters. ` : '';
        const question = selectedUids.length === 1
          ? 'Delete the selected entry?' : `Delete all ${selectedUids.length} selected entries?`;
        if (!await Popup.show.confirm(warning + question)) return;
      }
      if (selectionState.selectFrom !== selectFrom || selectedUids.length !== selectionState.selectList?.length ||
          selectedUids.some((uid, i) => selectionState.selectList[i] !== uid)) return;
      await deleteSelectedEntriesAndSave({
        selectFrom, selectedUids, loadWorldInfo, deleteWorldInfoEntryRuntime,
        saveWorldInfo, wiHandlerApi, listPanelApi,
      });
    } finally {
      bulkDeleteInFlight = false;
      mobileSelection?.setBusy(false);
    }
  };

  mobileSelection?.setDeleteAction(requestDelete);
  const onDrawerKeydown = async (evt) => {
    if (evt.key !== 'Delete' || !shouldHandleDrawerKeydown(evt)) return;
    if (selectionState.selectFrom === null || !selectionState.selectList?.length) return;
    evt.preventDefault();
    evt.stopPropagation();
    await requestDelete();
  };

  document.addEventListener('keydown', onDrawerKeydown);
  return () => document.removeEventListener('keydown', onDrawerKeydown);
};

export const installDrawerObservers = ({
  closeSheets,
  drawerContent,
  cache,
  getCurrentEditor,
  getEditorPanelApi,
  getListPanelApi,
  restoreSplitterForCurrentLayout,
  wiHandlerApi,
  onSelectObserverReady,
}) => {
  let moSel;
  let moDrawer;

  const moSelTarget = document.querySelector('#world_editor_select');
  if (moSelTarget) {
    moSel = new MutationObserver(() => wiHandlerApi.updateWIChangeDebounced());
    moSel.observe(moSelTarget, { childList: true });
  }

  // Watching `class` means every class mutation on the drawer wakes this
  // observer, not just an open/close. Acting only on the closed -> open edge
  // keeps the restore check to one per reopen, as it was when only the
  // inline style was watched.
  let drawerWasOpen = isDrawerOpen(drawerContent);

  moDrawer = new MutationObserver(() => {
    const drawerIsOpen = isDrawerOpen(drawerContent);
    const justOpened = drawerIsOpen && !drawerWasOpen;
    if (!drawerIsOpen && drawerWasOpen) {
      closeContextMenu();
      closeSheets?.();
      getListPanelApi?.()?.endBookSelection?.();
      getListPanelApi?.()?.resetDrawerRendering?.();
    }
    drawerWasOpen = drawerIsOpen;
    if (!justOpened) return;

    restoreSplitterForCurrentLayout();

    const currentEditor = getCurrentEditor();
    if (!currentEditor || hasPendingEntryNavigation()) return;

    const editorPanelApi = getEditorPanelApi();
    const isDirty = Boolean(editorPanelApi?.isDirty?.(currentEditor.name, currentEditor.uid));
    if (isDirty) {
      console.debug('[STWID] Drawer reopen: preserving pending edits.');
      return;
    }

    const { name, uid } = currentEditor;
    if (!cache[name]?.entries?.[uid]) {
      editorPanelApi?.clearEditor?.();
      return;
    }
    if (!editorPanelApi?.canReuseEditor?.(name, uid)) {
      void getListPanelApi?.()?.openEntry?.(name, uid);
    }
  });
  moDrawer.observe(drawerContent, { attributes: true, attributeFilter: DRAWER_STATE_ATTRIBUTES });

  onSelectObserverReady?.(moSel);
  return {
    moSel,
    moDrawer,
    cleanup: () => {
      closeContextMenu();
      closeSheets?.();
      moSel?.disconnect();
      moDrawer?.disconnect();
    },
  };
};
