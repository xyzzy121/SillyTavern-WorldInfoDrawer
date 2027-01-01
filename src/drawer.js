import {
  createNewWorldInfo,
  createWorldInfoEntry,
  debounce,
  debounceAsync,
  delay,
  deleteWIOriginalDataValue,
  deleteWorldInfo,
  deleteWorldInfoEntry,
  download,
  extensionNames,
  getFreeWorldName,
  getSortableDelay,
  getWorldEntry,
  isTrueBoolean,
  onWorldInfoChange,
  renderTemplateAsync,
  selected_world_info,
  world_names,
} from './shared/st-host.js';
import { Settings, SORT, SORT_DIRECTION } from './shared/settings.js';
import { closeMobileSheet, followDrawerViewport } from './shared/mobile-sheet.js';
import { mountMobileSelection } from './book-browser/book-list/mobile-selection.js';
import { initSplitter } from './drawer.splitter.js';
import { initEditorPanel } from './editor-panel/editor-panel.js';
import { initBookBrowser } from './book-browser/book-browser.js';
import { createBookImporter } from './book-browser/book-import-ui.js';
import { connectPrimaryLorebooks } from './book-browser/primary-lorebooks.js';
import { initEntryManager } from './entry-manager/entry-manager.js';
import {
  METADATA_NAMESPACE,
  METADATA_SORT_KEY,
  getSortFromMetadata,
  sortEntries,
} from './shared/sort-helpers.js';
import {
  entryState,
  renderEntry,
  setWorldEntryContext,
} from './book-browser/book-list/book-list.world-entry.js';
import {
  appendSortOptions,
  executeSlashCommand,
  getSortLabel,
  isOutletPosition,
  safeToSorted,
} from './shared/utils.js';
import { buildDrawerListContainer, buildDrawerEditorContainer } from './drawer.controls.js';
import { installDrawerKeyboardShortcuts, installDrawerObservers } from './drawer.interactions.js';

const DRAWER_ACTIVE_CLASS = 'stwid--';
const ENTRY_MANAGER_ACTIVE_CLASS = 'stwid--state-active';

const setHiddenIfElement = (el, hidden) => {
  if (el instanceof HTMLElement) {
    el.hidden = hidden;
  }
};

const createDrawerRuntimeState = ({ saveWorldInfo, wiHandlerApi }) => {
  const dom = {
    drawer: {
      body: undefined,
    },
    books: undefined,
    editor: undefined,
    collapseAllToggle: undefined,
    collapseAllFoldersToggle: undefined,
    activationToggle: undefined,
    lorebooksTabContent: undefined,
    foldersTabContent: undefined,
    settingsTabContent: undefined,
    folderControls: {
      group: undefined,
      add: undefined,
      import: undefined,
      select: undefined,
      collapseAll: undefined,
    },
    sortingRow: undefined,
    order: {
      toggle: undefined,
      start: undefined,
      step: undefined,
      direction: {
        up: undefined,
        down: undefined,
      },
      uid: {
        start: undefined,
      },
      filter: {
        root: undefined,
        preview: undefined,
      },
      selectAll: undefined,
      sortSelect: undefined,
      entries: {},
      tbody: undefined,
    },
  };

  const activationBlock = document.querySelector('#wiActivationSettings');
  if (!activationBlock) {
    console.warn(
      '[WorldInfoDrawer] Host activation settings block "#wiActivationSettings" was not found; embedded activation settings are unavailable.',
    );
  }
  const activationBlockParent = activationBlock?.parentElement;
  const entryStateSaveQueueByBook = new Map();
  dom.hasPendingBookSave = () => entryStateSaveQueueByBook.size > 0;
  dom.waitForBookSave = name => entryStateSaveQueueByBook.get(name);
  // Every write to one book chains after the previous one — whatever it is —
  // so two saves to the same book can never interleave.
  const enqueueBookSave = (
    bookName,
    saveThunk = () => saveWorldInfo(bookName, wiHandlerApi.buildSavePayload(bookName), true),
  ) => {
    const previousSave = entryStateSaveQueueByBook.get(bookName) ?? Promise.resolve();
    const queuedSave = previousSave.catch(() => {}).then(saveThunk);
    entryStateSaveQueueByBook.set(bookName, queuedSave);
    return queuedSave.finally(() => {
      if (entryStateSaveQueueByBook.get(bookName) === queuedSave) {
        entryStateSaveQueueByBook.delete(bookName);
      }
    });
  };
  const enqueueEntryStateSave = (bookName) => enqueueBookSave(bookName);

  return {
    dom,
    activationBlock,
    activationBlockParent,
    entryStateSaveQueueByBook,
    enqueueEntryStateSave,
    enqueueBookSave,
  };
};

const initDrawerEntryManager = ({
  dom,
  cache,
  saveWorldInfo,
  wiHandlerApi,
  getListPanelApi,
  getEditorPanelApi,
  getCurrentEditor,
  SlashCommandParser,
}) =>
  initEntryManager({
    dom,
    cache,
    SORT,
    SORT_DIRECTION,
    sortEntries,
    appendSortOptions,
    saveWorldInfo,
    buildSavePayload: wiHandlerApi.buildSavePayload,
    getSelectedWorldInfo: () => selected_world_info,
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
  });

const wireMobileBackButton = ({ dom, editorPanelApi, getCurrentEditor, mobileBackBtn }) => {
  mobileBackBtn.addEventListener('click', () => {
    if (dom.order.toggle?.classList?.contains(ENTRY_MANAGER_ACTIVE_CLASS)) {
      dom.order.toggle.click();
      return;
    }

    const currentEditor = getCurrentEditor();
    if (currentEditor && editorPanelApi.isDirty(currentEditor.name, currentEditor.uid)) {
      if (dom.draftWarning) {
        dom.draftWarning.hidden = false;
        dom.draftWarning.textContent = 'Unsaved edits. Keep this entry open until your changes are saved.';
      } else {
        toastr.warning('Unsaved edits detected. Save or discard changes before returning to Books.');
      }
      return;
    }

    editorPanelApi.resetEditorState();
  });
};

const SELECTION_CONTEXT_FIELDS = ['selectFrom', 'selectLast', 'selectList', 'selectToast'];

// Object-literal accessors are enumerable and configurable; defineProperty
// defaults both to false, so both are set explicitly to keep the semantics of
// the hand-written pairs this replaces identical.
const forwardSelectionField = (target, key, source) => {
  Object.defineProperty(target, key, {
    get: () => source[key],
    set: (value) => {
      source[key] = value;
    },
    enumerable: true,
    configurable: true,
  });
};

const wireWorldEntrySelectionContext = ({
  dom,
  cache,
  enqueueEntryStateSave,
  wiHandlerApi,
  saveWorldInfo,
  uuidv4,
  listPanelApi,
  editorPanelApi,
  selectionState,
  getCurrentEditor,
  setCurrentEditor,
}) => {
  // `renderTemplateAsync` and `getWorldEntry` are module imports, referenced
  // directly rather than passed through so they do not shadow the upper scope.
  const worldEntryContext = {
    buildSavePayload: wiHandlerApi.buildSavePayload,
    cache,
    dom,
    enqueueEntryStateSave,
    getWorldEntry,
    renderTemplateAsync,
    saveWorldInfo,
    selectAdd: listPanelApi.selectAdd,
    selectEnd: listPanelApi.selectEnd,
    selectRemove: listPanelApi.selectRemove,
    updateEntryDemand: listPanelApi.updateEntryDemand,
    uuidv4,
    editorPanel: editorPanelApi,
    get currentEditor() {
      return getCurrentEditor();
    },
    set currentEditor(value) {
      setCurrentEditor(value);
    },
  };
  SELECTION_CONTEXT_FIELDS.forEach((key) =>
    forwardSelectionField(worldEntryContext, key, selectionState),
  );
  setWorldEntryContext(worldEntryContext);
};

const buildAndAttachDrawerDom = ({
  dom,
  primaryLorebooks,
  cache,
  activationBlock,
  activationBlockParent,
  wiHandlerApi,
  bookSourceLinksApi,
  getCurrentEditor,
  setCurrentEditor,
  getRequestHeaders,
  Popup,
  POPUP_RESULT,
  loadWorldInfo,
  saveWorldInfo,
  uuidv4,
  openEntryManager,
  refreshEntryManagerScope,
  enqueueEntryStateSave,
  enqueueBookSave,
  deleteWorldInfoEntryRuntime,
  updateWIChangeRuntime,
  setListPanelApi,
  setEditorPanelApi,
  setSelectionState,
}) => {
  let restoreSplitterForCurrentLayout = () => {};
  const drawerContent = document.querySelector('#WorldInfo');
  const body = document.createElement('div');
  dom.drawer.body = body;
  body.classList.add('stwid--body');
  body.classList.add('stwid--state-loading');
  // `data-extension-src` records which copy of this extension built this body.
  // It exists because a worktree checked out beside the main tree installs as a
  // second extension, and the witness element alone cannot say which folder the
  // page is running. See docs/agents/worktrees.md.
  body.dataset.extensionSrc = import.meta.url;

  const list = buildDrawerListContainer({
    dom,
    cache,
    Popup,
    wiHandlerApi,
    openEntryManager,
    getListPanelApi: () => setListPanelApi.current,
    getEditorPanelApi: () => setEditorPanelApi.current,
    getCurrentEditor,
  });

  const { editorContainer, mobileBackBtn } = buildDrawerEditorContainer({ dom, wiHandlerApi });

  const editorPanelApi = initEditorPanel({
    dom,
    activationBlock,
    activationBlockParent,
    renderTemplateAsync,
    getWorldEntry,
    buildSavePayload: wiHandlerApi.buildSavePayload,
    cache,
    setCurrentEditor,
    getSelectFrom: () => setSelectionState.current?.selectFrom,
    selectEnd: () => setListPanelApi.current.selectEnd(),
  });
  setEditorPanelApi.current = editorPanelApi;

  wireMobileBackButton({ dom, editorPanelApi, getCurrentEditor, mobileBackBtn });

  const bookImport = createBookImporter({
    dom, cache, getCurrentEditor, editorPanelApi, enqueueBookSave, wiHandlerApi,
    getListPanelApi: () => setListPanelApi.current,
  });
  dom.order.importing = bookImport.writing;
  const listPanelApi = initBookBrowser({
    bookImport,
    editorPanel: editorPanelApi,
    closeMobileSheet,
    primaryLorebooks,
    isPrimaryBookHidden: primaryLorebooks.isHidden,
    getCurrentEditor,
    Settings,
    METADATA_NAMESPACE,
    METADATA_SORT_KEY,
    appendSortOptions,
    buildSavePayload: wiHandlerApi.buildSavePayload,
    cache,
    debounce,
    debounceAsync,
    deleteWIOriginalDataValue,
    deleteWorldInfo,
    deleteWorldInfoEntry: deleteWorldInfoEntryRuntime,
    delay,
    dom,
    download,
    enqueueBookSave,
    executeSlashCommand,
    extensionNames,
    fillEmptyTitlesWithKeywords: wiHandlerApi.fillEmptyTitlesWithKeywords,
    getRequestHeaders,
    getSortFromMetadata,
    getSortLabel,
    getBookSourceLinks: (name) => bookSourceLinksApi.getBookSourceLinks(name),
    list,
    loadWorldInfo,
    onWorldInfoChange,
    onBookVisibilityScopeChange: (scope) => refreshEntryManagerScope(scope),
    openEntryManager,
    Popup,
    POPUP_RESULT,
    renderEntry,
    resetEditor: () => {
      editorPanelApi.clearEditor();
    },
    safeToSorted,
    saveWorldInfo,
    getSelectedWorldInfo: () => selected_world_info,
    getWorldNames: () => world_names,
    sortEntries,
    updateWIChange: updateWIChangeRuntime,
    waitForWorldInfoUpdate: wiHandlerApi.waitForWorldInfoUpdate,
    world_names,
    createNewWorldInfo,
    createWorldInfoEntry,
    getFreeWorldName,
    isDirtyCheck: () => {
      const currentEditor = getCurrentEditor();
      return Boolean(
        currentEditor && editorPanelApi?.isDirty?.(currentEditor.name, currentEditor.uid),
      );
    },
  });
  setListPanelApi.current = listPanelApi;

  bookSourceLinksApi.refreshBookSourceLinks('list_panel_init');

  const selectionState = listPanelApi.getSelectionState();
  setSelectionState.current = selectionState;
  dom.mobileSelection = mountMobileSelection({
    list, selection: selectionState, api: listPanelApi, primary: primaryLorebooks, Popup,
  });
  wireWorldEntrySelectionContext({
    dom,
    cache,
    enqueueEntryStateSave,
    wiHandlerApi,
    saveWorldInfo,
    uuidv4,
    listPanelApi,
    editorPanelApi,
    selectionState,
    getCurrentEditor,
    setCurrentEditor,
  });
  listPanelApi.updateCollapseAllToggle();
  listPanelApi.updateCollapseAllFoldersToggle();
  body.append(list);

  restoreSplitterForCurrentLayout = initSplitter(body, list);
  body.append(editorContainer);
  if (!drawerContent) {
    console.warn(
      '[WorldInfoDrawer] Host mount point "#WorldInfo" was not found; the drawer body will not be mounted.',
    );
  }
  drawerContent?.append(body);
  restoreSplitterForCurrentLayout();

  return {
    drawerContent,
    listPanelApi,
    editorPanelApi,
    selectionState,
    restoreSplitterForCurrentLayout,
  };
};

const wireCloseButton = ({ dom, drawerContent }) => {
  // The full-height mobile drawer covers the host's top-bar toggle. Keep a
  // native close control in its visible header, using the host close path so
  // drafts and reopen state retain their normal ownership.
  const heading = drawerContent?.querySelector('h3');
  if (heading && !drawerContent.querySelector('.stwid--drawer-close')) {
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'stwid--drawer-close fa-solid fa-xmark';
    close.setAttribute('aria-label', 'Close World Info');
    close.title = 'Close World Info';
    close.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      drawerContent.parentElement?.querySelector(':scope > .drawer-toggle')?.click();
    });
    heading.parentElement.append(close);
  }
  // The host's own drawer-close control: the first h3 inside #WorldInfo and its
  // sole direct-child span (the "Worlds/Lorebooks" title). The selector is
  // positional by host design — see SILLYTAVERN_OWNERSHIP_BOUNDARY.md and the
  // vendored reference markup in vendor/SillyTavern/public/index.html
  // (Worlds/Lorebooks header, ~line 4699).
  const closeButton = drawerContent?.querySelector('h3 > span');
  if (closeButton) {
    closeButton.addEventListener('click', () => {
      const isDrawerActive = document.body.classList.toggle(DRAWER_ACTIVE_CLASS);
      if (!isDrawerActive && dom.activationToggle?.classList?.contains('stwid--state-active')) {
        dom.activationToggle.click();
      }
    });
  } else {
    console.warn(
      '[WorldInfoDrawer] Close button anchor "h3 > span" inside #WorldInfo was not found; drawer close handling is disabled.',
    );
  }
};

const registerUnloadCleanup = ({
  primaryLorebooks,
  removeViewportListeners,
  removeKeyboardShortcuts,
  observerCleanup,
  editorPanelApiRef,
  wiHandlerApi,
  bookSourceLinksApi,
}) => {
  globalThis.addEventListener?.(
    'beforeunload',
    () => {
      removeKeyboardShortcuts();
      removeViewportListeners();
      primaryLorebooks.cleanup();
      observerCleanup.cleanup();
      editorPanelApiRef.current?.cleanup?.();
      wiHandlerApi.cleanup?.();
      bookSourceLinksApi.cleanup();
    },
    { once: true },
  );
};

const mountDrawerUI = ({
  cache,
  dom,
  activationBlock,
  activationBlockParent,
  enqueueEntryStateSave,
  enqueueBookSave,
  getCurrentEditor,
  setCurrentEditor,
  wiHandlerApi,
  bookSourceLinksApi,
  context,
  deleteWorldInfoEntryRuntime,
  updateWIChangeRuntime,
}) => {
  const listPanelApiRef = { current: undefined };
  const editorPanelApiRef = { current: undefined };
  const selectionStateRef = { current: undefined };

  const {
    Popup,
    POPUP_RESULT,
    SlashCommandParser,
    getRequestHeaders,
    loadWorldInfo,
    saveWorldInfo,
    uuidv4,
  } = context;
  const { openEntryManager, refreshEntryManagerScope } = initDrawerEntryManager({
    dom,
    cache,
    // Bulk edits and display-order saves bypass the table's cell serializer.
    // Include those writes when an import waits for a book to finish saving.
    saveWorldInfo: (name, ...args) => dom.order.importing?.has(name)
      ? Promise.resolve(false)
      : enqueueBookSave(name, () => saveWorldInfo(name, ...args)),
    wiHandlerApi,
    getListPanelApi: () => listPanelApiRef.current,
    getEditorPanelApi: () => editorPanelApiRef.current,
    getCurrentEditor,
    SlashCommandParser,
  });

  document.body.classList.add(DRAWER_ACTIVE_CLASS);
  const primaryLorebooks = connectPrimaryLorebooks(context.eventSource);
  const {
    drawerContent,
    listPanelApi,
    editorPanelApi,
    selectionState,
    restoreSplitterForCurrentLayout,
  } = buildAndAttachDrawerDom({
    dom,
    primaryLorebooks,
    cache,
    activationBlock,
    activationBlockParent,
    wiHandlerApi,
    bookSourceLinksApi,
    getCurrentEditor,
    setCurrentEditor,
    getRequestHeaders,
    Popup,
    POPUP_RESULT,
    loadWorldInfo,
    saveWorldInfo,
    uuidv4,
    openEntryManager,
    refreshEntryManagerScope,
    enqueueEntryStateSave,
    enqueueBookSave,
    deleteWorldInfoEntryRuntime,
    updateWIChangeRuntime,
    setListPanelApi: listPanelApiRef,
    setEditorPanelApi: editorPanelApiRef,
    setSelectionState: selectionStateRef,
  });

  const removeKeyboardShortcuts = installDrawerKeyboardShortcuts({
    mobileSelection: dom.mobileSelection,
    Popup,
    loadWorldInfo,
    saveWorldInfo,
    wiHandlerApi,
    listPanelApi,
    selectionState,
    deleteWorldInfoEntryRuntime,
  });

  wireCloseButton({ dom, drawerContent });

  const observerCleanup = installDrawerObservers({
    closeSheets: closeMobileSheet,
    getListPanelApi: () => listPanelApi,
    drawerContent,
    cache,
    getCurrentEditor,
    getEditorPanelApi: () => editorPanelApiRef.current,
    restoreSplitterForCurrentLayout,
    wiHandlerApi,
  });

  registerUnloadCleanup({
    primaryLorebooks,
    removeViewportListeners: followDrawerViewport(drawerContent),
    removeKeyboardShortcuts,
    observerCleanup,
    editorPanelApiRef,
    wiHandlerApi,
    bookSourceLinksApi,
  });

  return {
    listPanelApi,
    editorPanelApi,
    selectionState,
  };
};

const buildDrawerApi = ({ dom, editorPanelApi, listPanelApi, selectionState }) => ({
  editorPanelApi,
  getActivationToggle: () => dom.activationToggle,
  setFolderControlsVisibility: (enabled) => {
    const visible = Boolean(enabled);
    const folderControlsGroupEl = dom.folderControls.group;
    const addFolderButtonEl = dom.folderControls.add;
    [
      folderControlsGroupEl,
      addFolderButtonEl,
      dom.folderControls.import,
      dom.folderControls.select,
      dom.folderControls.collapseAll,
    ].forEach((el) => setHiddenIfElement(el, !visible));
  },
  getListPanelApi: () => listPanelApi,
  getOrderToggle: () => dom.order.toggle,
  listPanelApi,
  selectionState,
});

export const initDrawer = ({
  cache,
  getCurrentEditor,
  setCurrentEditor,
  wiHandlerApi,
  bookSourceLinksApi,
}) => {
  const context = SillyTavern.getContext();
  const { saveWorldInfo } = context;
  const deleteWorldInfoEntryRuntime = (book, uid, options) =>
    deleteWorldInfoEntry(book, uid, options);
  const updateWIChangeRuntime = (bookName, bookData) =>
    wiHandlerApi.updateWIChange(bookName, bookData);

  const { dom, activationBlock, activationBlockParent, enqueueEntryStateSave, enqueueBookSave } =
    createDrawerRuntimeState({ saveWorldInfo, wiHandlerApi });

  const { listPanelApi, editorPanelApi, selectionState } = mountDrawerUI({
    cache,
    dom,
    activationBlock,
    activationBlockParent,
    enqueueEntryStateSave,
    enqueueBookSave,
    getCurrentEditor,
    setCurrentEditor,
    wiHandlerApi,
    bookSourceLinksApi,
    context,
    deleteWorldInfoEntryRuntime,
    updateWIChangeRuntime,
  });

  return buildDrawerApi({
    dom,
    editorPanelApi,
    listPanelApi,
    selectionState,
  });
};
