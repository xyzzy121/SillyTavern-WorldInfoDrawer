import { cloneMetadata } from '../../shared/sort-helpers.js';
import { createWorkBudget } from '../../shared/utils.js';
import { createBookLoader } from './book-list.loading.js';
import { createEntryWindows } from './book-list.entry-window.js';

// The shared time budget can yield earlier than this row-count cap.
const ENTRY_RENDER_BATCH_SIZE = 50;
// Each window can change the layout of the whole library. Frequent paints
// between small batches made 750 short books take over a second to expand.
const WINDOW_BATCH_SIZE = 400;
const WINDOW_BUDGET_MS = 200;
const BOOK_COLLAPSE_TOOLTIP = 'Collapse/expand this book';
const UNSAVED_ENTRY_RETRY_MESSAGE =
  'Entry was not saved. Keep this editor open and save again when ready.';

const createBooksViewSlice = ({
  listPanelState,
  runtime,
  coreUiSelectors,
  foldersViewSlice,
  selectionDnDSlice,
  bookMenuSlice,
  getFolderFromMetadata,
  getFolderRegistry,
  registerFolderName,
  getBookSortChoice,
  setBookCollapsed,
  setCacheMetadata,
  updateBookSourceLinks,
  updateCollapseAllToggle,
  persistFolderCollapseStates,
}) => {
  const bookLoader = createBookLoader((name) => runtime.loadWorldInfo(name));
  const pendingReplacementRoots = new WeakMap();
  let renderGeneration = 0;
  let disposed = false;
  const windows = createEntryWindows({ runtime, listPanelState, getBookSortChoice });
  let demandGeneration = 0;
  const needsRows = (name, world) => {
    if (runtime.bookSelection) return false;
    if (runtime.dom.books.stwidDragEntryBook === name) return true;
    const root = world.dom?.root;
    if (!root) return false;
    if (world.dom.entryList.classList.contains('stwid--state-collapsed')) return false;
    if (root.classList.contains('stwid--filter-query') || root.classList.contains('stwid--filter-visibility')) return false;
    if (runtime.isPrimaryBookHidden?.(name)) return false;
    const folder = isFolderGroupingEnabled()
      ? listPanelState.getFolderDom?.(getFolderFromMetadata(world.metadata)) : null;
    return !folder || (!folder.root.hidden && !folder.books.classList.contains('stwid--state-collapsed'));
  };
  const releaseRows = (name, world) => {
    const rows = world.rowRender;
    if (!rows || rows.status === 'unmounted') return;
    rows.generation += 1;
    windows.release(world);
    rows.status = 'unmounted';
    rows.promise = null;
    if (world.dom.entryList.style) world.dom.entryList.style.minHeight = '';
    world.dom.entryList.innerHTML = '';
    world.dom.entry = {};
    world.dom.entryList.removeAttribute?.('aria-busy');
    runtime.releaseSearchRows?.(world);
  };
  const ensureFullRows = (name) => {
    const world = runtime.cache[name];
    if (!world || disposed) return Promise.resolve(false);
    const rows = world.rowRender;
    if (!needsRows(name, world)) {
      releaseRows(name, world);
      return Promise.resolve(false);
    }
    if (rows.status === 'mounted') return Promise.resolve(true);
    if (rows.promise) return rows.promise;
    const generation = ++rows.generation;
    const listGeneration = renderGeneration;
    const entries = world.entries;
    const entryList = world.dom.entryList;
    const revision = rows.revision;
    const isCurrent = () => !disposed && listGeneration === renderGeneration &&
      runtime.cache[name] === world && world.entries === entries && world.dom.entryList === entryList &&
      rows.revision === revision && rows.generation === generation && needsRows(name, world);
    rows.status = 'rendering';
    entryList.setAttribute('aria-busy', 'true');
    const loading = document.createElement('div');
    loading.classList.add('stwid--entry-loading');
    loading.textContent = 'Loading entries…';
    loading.setAttribute('role', 'status');
    entryList.append(loading);
    const task = async () => {
      const staging = { ...world, dom: { ...world.dom, entry: {}, entryList: document.createElement('div') } };
      const initialEditor = runtime.getCurrentEditor?.();
      const { sort, direction } = getBookSortChoice(name);
      let sorted = runtime.sortEntries(Object.values(entries), sort, direction);
      const checkpoint = createWorkBudget({ maxItems: ENTRY_RENDER_BATCH_SIZE });
      for (const entry of sorted) {
        if (!isCurrent()) return false;
        runtime.renderEntry(entry, name, null, { world: staging });
        const pause = checkpoint();
        if (pause) await pause;
      }
      if (!isCurrent() || entryList.parentElement !== world.dom.root) return false;
      // Sort controls remain available while a detached list is being built.
      const latest = getBookSortChoice(name);
      if (latest.sort !== sort || latest.direction !== direction) {
        sorted = runtime.sortEntries(Object.values(entries), latest.sort, latest.direction);
        for (const entry of sorted) {
          staging.dom.entryList.append(staging.dom.entry[entry.uid].root);
        }
      }
      const query = (listPanelState.searchInput?.value ?? '').toLowerCase();
      const filterEntries = Boolean(listPanelState.searchEntriesInput?.checked) &&
        query.length >= 2 && !name.toLowerCase().includes(query);
      if (filterEntries) {
        for (const entry of sorted) {
          const match = `${entry.comment ?? ''}\n${(entry.key ?? []).join(', ')}`.toLowerCase().includes(query);
          if (!match) staging.dom.entry[entry.uid]?.root?.classList.add('stwid--filter-query');
        }
      }
      // The host keyboard observer scans each added node. Publish one populated
      // list after all batches share the same current sort and query.
      windows.storeOrder(world, sorted, latest);
      const editor = runtime.getCurrentEditor?.();
      if (initialEditor !== editor) {
        for (const row of staging.dom.entryList.querySelectorAll('.stwid--state-active')) {
          row.classList.remove('stwid--state-active');
        }
        if (editor?.name === name) staging.dom.entry[editor.uid]?.root.classList.add('stwid--state-active');
      }
      if (entryList.style) entryList.style.minHeight = '';
      for (const attribute of entryList.attributes) {
        if (attribute.name !== 'aria-busy') staging.dom.entryList.setAttribute(attribute.name, attribute.value);
      }
      entryList.replaceWith(staging.dom.entryList);
      world.dom.entryList = staging.dom.entryList;
      world.dom.entry = staging.dom.entry;
      if (filterEntries) runtime.registerSearchRows?.(world);
      else runtime.releaseSearchRows?.(world);
      rows.status = 'mounted';
      return true;
    };
    rows.promise = task().finally(() => {
      if (rows.generation !== generation) return;
      rows.promise = null;
      loading.remove();
      if (entryList.style) entryList.style.minHeight = '';
      entryList.removeAttribute('aria-busy');
      if (rows.status === 'rendering') rows.status = 'unmounted';
    });
    return rows.promise;
  };
  const collectDemand = () => {
    windows.prune();
    const demand = [];
    for (const [name, world] of Object.entries(runtime.cache)) {
      if (needsRows(name, world)) demand.push([name, world]);
      else releaseRows(name, world);
    }
    const selectedBook = listPanelState.selectFrom;
    if (selectedBook != null && listPanelState.selectList?.length) {
      const entries = runtime.cache[selectedBook]?.entries;
      const remaining = listPanelState.selectList.filter(uid => entries?.[uid]);
      if (!remaining.length) selectionDnDSlice()?.selectEnd();
      else if (remaining.length !== listPanelState.selectList.length) {
        listPanelState.selectList = remaining;
        if (!entries[listPanelState.selectLast]) listPanelState.selectLast = null;
        runtime.dom.mobileSelection?.update();
      }
    }
    return demand;
  };

  const renderRows = (name, world, useWindows, options = {}) => {
    const rows = world.rowRender;
    // Preserve native drag ownership until dragend has cleared the source.
    if (runtime.dom.books.stwidDragEntry && runtime.dom.books.stwidDragEntryBook === name) {
      useWindows = Boolean(rows.window);
    }
    if (useWindows) {
      if (rows.status !== 'windowed') releaseRows(name, world);
      windows.mount(name, world);
      if (options.priorityUid != null) {
        return Promise.resolve(Boolean(rows.window.reveal(String(options.priorityUid))));
      }
      // Registration is synchronous. A large pass only needs to wait at
      // batch boundaries, keeping the host's DOM observations together.
      if (options.windowCheckpoint) return options.windowCheckpoint();
      return Promise.resolve(true);
    }
    if (rows.window) {
      // A yielding Full build may take several frames. Keep its scroll space
      // reserved until the populated list replaces the temporary placeholder.
      const height = rows.window.height();
      releaseRows(name, world);
      world.dom.entryList.style.minHeight = `${height}px`;
    }
    return ensureFullRows(name);
  };

  const ensureBookRows = (name, options = {}) => {
    const world = runtime.cache[name];
    if (disposed || !world) return Promise.resolve(false);
    if (options.priorityUid != null && !windows.matchesEntry(name, options.priorityUid)) {
      return Promise.resolve(false);
    }
    const demand = collectDemand();
    if (!needsRows(name, world)) return Promise.resolve(false);
    const useWindows = windows.useWindows(demand);
    if (useWindows) {
      // A direct reveal may cross the combined threshold. Register every
      // expanded list before resolving the target's position in the scroller.
      for (const [other, book] of demand) {
        if (other !== name) renderRows(other, book, true);
      }
    }
    return renderRows(name, world, useWindows, options);
  };

  const updateEntryDemand = async () => {
    if (disposed) return;
    const generation = ++demandGeneration;
    const demand = collectDemand();
    const useWindows = windows.useWindows(demand);
    const options = useWindows && demand.length > WINDOW_BATCH_SIZE
      ? { windowCheckpoint: createWorkBudget({ maxItems: WINDOW_BATCH_SIZE, budgetMs: WINDOW_BUDGET_MS }) }
      : undefined;
    // Sequential work budgets prevent expanding many books from spawning many
    // simultaneous Full builders and starving input on mobile.
    for (const [name, world] of demand) {
      if (disposed || generation !== demandGeneration) return;
      if (runtime.cache[name] !== world || !needsRows(name, world)) continue;
      const pending = renderRows(name, world, useWindows, options);
      if (pending) await pending;
    }
  };
  const isFolderGroupingEnabled = () => Boolean(runtime?.Settings?.instance?.featureFolderGrouping);
  const compareCaseInsensitiveNames = (leftName, rightName) =>
    leftName.toLowerCase().localeCompare(rightName.toLowerCase());
  const toggleBookCollapsedState = (bookName, entryList) => {
    const isCollapsed = !entryList.classList.contains('stwid--state-collapsed');
    setBookCollapsed(bookName, isCollapsed);
  };

  const createCachedBookState = (bookName, bookData, parentElement) => {
    const data = bookData ?? null;
    if (!data || typeof data !== 'object') {
      console.warn(`[STWID] renderBook: skipping "${bookName}" — invalid or missing book payload.`);
      return null;
    }

    const { entries: rawEntries, metadata: rawMetadata, ...rawExtras } = data;
    const world = {
      entries: {},
      metadata: cloneMetadata(rawMetadata),
      sort: runtime.getSortFromMetadata(rawMetadata),
      extras: structuredClone(rawExtras),
      rowRender: { status: 'unmounted', generation: 0, revision: 0, promise: null },
    };
    for (const [entryId, entryData] of Object.entries(rawEntries ?? {})) {
      world.entries[entryId] = structuredClone(entryData);
    }
    world.dom = {
      root: undefined,
      name: undefined,
      sourceLinks: undefined,
      active: undefined,
      entryList: undefined,
      entry: {},
    };
    // Assigning over the cache entry orphans whatever row the previous render
    // of this book left on screen: `runtime.cache` is the only handle anything
    // has on that node, so nothing would ever remove it and the book would show
    // twice. Two render paths reach this line — `loadList` and the
    // WORLDINFO_UPDATED handler's `renderMissingBooks` — and a full refresh
    // empties the cache while the rows stay attached, so they genuinely do
    // overlap (verified in the browser 14-08-2026: one drag-into-folder
    // rendered 19 books as 26 rows).
    //
    // Hand the node back rather than removing it here: renderBook can still
    // abort part-way (see its cache-identity guard) and must not leave the book
    // with no row at all. The caller drops it at insert time instead, so the
    // old row only ever goes away once a new one is ready to take its place.
    const previousWorld = runtime.cache[bookName];
    if (previousWorld?.rowRender?.window) releaseRows(bookName, previousWorld);
    const previousRoot =
      pendingReplacementRoots.get(previousWorld) ?? previousWorld?.dom?.root ?? null;
    if (previousRoot) pendingReplacementRoots.set(world, previousRoot);
    runtime.cache[bookName] = world;
    setCacheMetadata(bookName, data.metadata);

    let targetParent = parentElement ?? runtime.dom.books;
    if (!parentElement) {
      const folderName = getFolderFromMetadata(runtime.cache[bookName].metadata);
      if (isFolderGroupingEnabled() && folderName) {
        const folderDom = foldersViewSlice.ensureFolderDom(folderName);
        targetParent = folderDom?.books ?? targetParent;
      }
    }

    return { previousRoot, world, targetParent };
  };

  const resolveFailedEntrySave = async (editorOpened, bookName, rollbackOptimisticEntry) => {
    const hasUnsavedEditorChanges = Boolean(runtime.isDirtyCheck?.());
    const canConfirm = Boolean(runtime.Popup?.show?.confirm);
    if (!(editorOpened && hasUnsavedEditorChanges)) {
      rollbackOptimisticEntry();
      toastr.error('Failed to create new entry. Please try again.');
      return;
    }

    if (!canConfirm) {
      toastr.error(UNSAVED_ENTRY_RETRY_MESSAGE);
      return;
    }

    const retryNow = await runtime.Popup.show.confirm(
      'Failed to save this new entry. Retry now? Press Cancel to keep your edits open.',
    );
    if (retryNow) {
      try {
        const retryPayload = runtime.buildSavePayload(bookName);
        await runtime.saveWorldInfo(bookName, retryPayload, true);
        toastr.success('New entry saved after retry.');
        return;
      } catch (retryErr) {
        console.error('[STWID] add-entry: retry save failed; keeping editor open.', retryErr);
      }
    }

    const discardUnsaved = await runtime.Popup.show.confirm(
      'Save still failed. Discard this unsaved entry and close the editor?',
    );
    if (!discardUnsaved) {
      toastr.error(UNSAVED_ENTRY_RETRY_MESSAGE);
      return;
    }

    rollbackOptimisticEntry();
    toastr.error('Failed to create new entry. Please try again.');
  };

  const buildBookHeader = (bookName, worldState) => {
    const head = document.createElement('div');
    head.classList.add('stwid--head');

    let collapseToggle;
    const title = document.createElement('div');
    worldState.dom.name = title;
    title.classList.add('stwid--title');
    title.textContent = bookName;
    title.title = BOOK_COLLAPSE_TOOLTIP;
    title.setAttribute('draggable', 'true');
    title.addEventListener('dragstart', (evt) => {
      listPanelState.dragBookName = bookName;
      if (evt.dataTransfer) {
        evt.dataTransfer.effectAllowed = 'copyMove';
        evt.dataTransfer.setData('text/plain', bookName);
      }
    });
    title.addEventListener('dragend', () => {
      listPanelState.dragBookName = null;
      for (const folderDom of listPanelState.getFolderDomValues()) {
        folderDom.root.classList.remove('stwid--state-target');
      }
      for (const bookDom of Object.values(runtime.cache)) {
        bookDom.dom.root.classList.remove('stwid--state-target');
      }
      void runtime.updateEntryDemand?.();
    });
    title.addEventListener('click', () => {
      toggleBookCollapsedState(bookName, worldState.dom.entryList);
    });
    head.append(title);

    const actions = document.createElement('div');
    actions.classList.add('stwid--actions');

    const sourceLinks = document.createElement('div');
    worldState.dom.sourceLinks = sourceLinks;
    sourceLinks.classList.add('stwid--source-links', 'stwid--state-empty');
    actions.append(sourceLinks);

    const active = document.createElement('input');
    worldState.dom.active = active;
    active.title = 'Toggle global active status for this book';
    active.setAttribute('aria-label', 'Toggle global active status for this book');
    active.type = 'checkbox';
    const selected = runtime.getSelectedWorldInfo
      ? runtime.getSelectedWorldInfo()
      : runtime.selected_world_info;
    active.checked = selected.includes(bookName);
    active.addEventListener('click', async () => {
      active.disabled = true;
      try {
        const select = document.querySelector(coreUiSelectors.worldInfoSelect);
        const option = select
          ? [...select.options].find((opt) => opt.textContent === bookName)
          : null;
        if (option && select) {
          option.selected = active.checked;
          runtime.onWorldInfoChange('__notSlashCommand__');
        }
      } finally {
        active.disabled = false;
      }
    });
    const activation = document.createElement('label');
    activation.className = 'stwid--activation-target';
    activation.append(active);
    actions.append(activation);

    const add = document.createElement('div');
    add.classList.add('stwid--action');
    add.classList.add('stwid--add');
    add.classList.add('fa-solid', 'fa-fw', 'fa-plus');
    add.title = 'Create new entry in this book';
    add.setAttribute('aria-label', 'Create new entry in this book');
    const addEntry = async () => {
      const saveData = runtime.buildSavePayload(bookName);
      const newEntry = runtime.createWorldInfoEntry(bookName, saveData);
      let editorOpened = false;
      const rollbackOptimisticEntry = () => {
        const world = runtime.cache[bookName];
        if (world) {
          delete world.entries[newEntry.uid];
          world.dom.entry[newEntry.uid]?.root?.remove();
          delete world.dom.entry[newEntry.uid];
          world.rowRender.revision++;
          runtime.sortEntriesIfNeeded?.(bookName);
          void runtime.updateEntryDemand?.();
        }
        if (editorOpened) {
          runtime.resetEditor?.();
        }
      };
      try {
        runtime.cache[bookName].entries[newEntry.uid] = structuredClone(newEntry);
        runtime.cache[bookName].rowRender.revision += 1;
        if (runtime.cache[bookName].rowRender.status === 'rendering') {
          releaseRows(bookName, runtime.cache[bookName]);
        }
        if (runtime.cache[bookName].rowRender.status === 'mounted') {
          const row = runtime.renderEntry(newEntry, bookName);
          if (!windows.matchesEntry(bookName, newEntry.uid)) {
            row.classList.add('stwid--filter-query');
            runtime.registerSearchRows?.(runtime.cache[bookName]);
          }
          runtime.sortEntriesIfNeeded?.(bookName);
        }
        editorOpened = await runtime.openEntry?.(bookName, newEntry.uid);
        await runtime.saveWorldInfo(bookName, saveData, true);
      } catch (err) {
        console.error('[STWID] add-entry: save failed, rolling back optimistic state.', err);
        await resolveFailedEntrySave(editorOpened, bookName, rollbackOptimisticEntry);
      }
    };
    add.addEventListener('click', addEntry);
    actions.append(add);

    const menuTrigger = bookMenuSlice()?.buildBookMenuTrigger(bookName, addEntry);
    if (menuTrigger) {
      actions.append(menuTrigger);
    }

    collapseToggle = document.createElement('button');
    collapseToggle.type = 'button';
    runtime.cache[bookName].dom.collapseToggle = collapseToggle;
    collapseToggle.classList.add('stwid--action');
    collapseToggle.classList.add('stwid--collapseToggle');
    collapseToggle.classList.add('fa-solid', 'fa-fw', 'fa-chevron-down');
    collapseToggle.title = BOOK_COLLAPSE_TOOLTIP;
    collapseToggle.setAttribute('aria-label', 'Collapse or expand this book');
    collapseToggle.addEventListener('click', () => {
      toggleBookCollapsedState(bookName, worldState.dom.entryList);
    });
    actions.append(collapseToggle);

    updateBookSourceLinks(bookName);
    head.append(actions);

    return head;
  };

  const insertBookInAlphabeticalOrder = (bookName, bookElement, targetParent, beforeElement) => {
    if (beforeElement && beforeElement.parentElement === targetParent) {
      beforeElement.insertAdjacentElement('beforebegin', bookElement);
      return;
    }
    targetParent.append(bookElement);
  };

  const groupBooksByFolder = (books) => {
    const folderGroups = new Map();
    const rootBooks = [];
    for (const book of books) {
      const folderName = getFolderFromMetadata(book.data?.metadata);
      if (isFolderGroupingEnabled() && folderName) {
        if (!folderGroups.has(folderName)) {
          registerFolderName(folderName);
          folderGroups.set(folderName, []);
        }
        folderGroups.get(folderName).push(book);
        continue;
      }
      rootBooks.push(book);
    }

    const folderRegistry = getFolderRegistry();
    const allFolderNames = new Set(folderRegistry);
    for (const folderName of folderGroups.keys()) {
      allFolderNames.add(folderName);
    }

    return {
      folderGroups,
      rootBooks,
      sortedFolders: [...allFolderNames].sort(compareCaseInsensitiveNames),
    };
  };

  const renderBookBatch = async (booksToRender, getParentElement, isCurrent, checkpoint) => {
    for (let i = 0; i < booksToRender.length; i++) {
      if (!isCurrent()) return;
      const book = booksToRender[i];
      await renderBook(book.name, null, book.data, getParentElement(), {
        isCurrent,
        updateToggle: false,
        updateDemand: false,
      });
      const pause = checkpoint();
      if (pause) await pause;
    }
  };

  const renderGroupedBooks = async (sortedFolders, folderGroups, rootBooks, isCurrent) => {
    const checkpoint = createWorkBudget();
    for (const folderName of sortedFolders) {
      if (!isCurrent()) return;
      const folderDom = foldersViewSlice.ensureFolderDom(folderName, runtime.dom.books, {
        updateToggle: false,
      });
      const folderBooks = folderGroups.get(folderName) ?? [];
      await renderBookBatch(folderBooks, () => folderDom.books, isCurrent, checkpoint);
      const pause = checkpoint();
      if (pause) await pause;
    }
    await renderBookBatch(rootBooks, () => runtime.dom.books, isCurrent, checkpoint);
  };

  const renderBook = async (name, before = null, bookData = null, parent = null, options = {}) => {
    const generation = renderGeneration;
    const isCurrent = () =>
      !disposed && generation === renderGeneration && (options.isCurrent?.() ?? true);
    if (!isCurrent()) return null;
    const data = bookData ?? (await bookLoader.load(name));
    if (!isCurrent()) return null;
    const cachedBookState = createCachedBookState(name, data, parent);
    if (!cachedBookState) {
      return null;
    }
    const { previousRoot, world, targetParent } = cachedBookState;
    const book = document.createElement('div');
    world.dom.root = book;
    book.classList.add('stwid--book');
    if (runtime.isPrimaryBookHidden?.(name)) book.classList.add('stwid--filter-visibility');
    book.addEventListener('dragover', (evt) =>
      selectionDnDSlice()?.onBookDropTargetDragOver(evt, book),
    );
    book.addEventListener('dragleave', (evt) =>
      selectionDnDSlice()?.onBookDropTargetDragLeave(evt, book),
    );
    book.addEventListener('drop', async (evt) =>
      selectionDnDSlice()?.onBookDropTargetDrop(evt, name, book, () =>
        getFolderFromMetadata(runtime.cache[name]?.metadata),
      ),
    );

    const entryList = document.createElement('div');
    world.dom.entryList = entryList;
    entryList.classList.add('stwid--entry-list');
    entryList.setAttribute('role', 'list');
    entryList.classList.add('stwid--state-collapsed');

    const head = buildBookHeader(name, world);
    book.append(head);

    const initialCollapsed =
      listPanelState.getCollapseState(name) ??
      entryList.classList.contains('stwid--state-collapsed');
    book.append(entryList);

    // Swap, don't append: this render superseded whatever row the last one left
    // behind, and that row is unreachable from the cache now. Removing it only
    // here means every early return above leaves the old row on screen rather
    // than leaving the book with none.
    previousRoot?.remove();
    insertBookInAlphabeticalOrder(name, book, targetParent, before);
    pendingReplacementRoots.delete(world);
    // Applying after attachment also restores expanded state: the shared
    // setter deliberately ignores detached DOM left by superseded renders.
    setBookCollapsed(name, initialCollapsed, {
      updateToggle: options.updateToggle !== false,
      updateDemand: options.updateDemand !== false,
    });

    return book;
  };

  const loadList = async (options = {}) => {
    const generation = ++renderGeneration;
    const isCurrent = () =>
      !disposed && generation === renderGeneration && (options.isCurrent?.() ?? true);
    if (!isCurrent()) return false;
    runtime.dom.books.stwidDragEntryBook = null;
    runtime.dom.books.stwidDragEntry = null;
    listPanelState.dragBookName = null;
    runtime.dom.books.classList.remove('stwid--state-dragging');
    runtime.dom.books.innerHTML = '';
    foldersViewSlice.resetFolderDoms();

    const worldNames = runtime.getWorldNames ? runtime.getWorldNames() : runtime.world_names;
    const sortedNames = runtime.safeToSorted(worldNames ?? [], compareCaseInsensitiveNames);
    const books = await bookLoader.loadMany(sortedNames, isCurrent);
    if (!books || !isCurrent()) return false;
    const { folderGroups, rootBooks, sortedFolders } = groupBooksByFolder(books);

    // Prune collapse state for books/folders that no longer exist so these maps
    // don't grow unbounded across a long session. `sortedNames` and
    // `sortedFolders` are the authoritative live-name sets for this load. An
    // empty book library is valid and must still drop stale book state.
    listPanelState.pruneCollapseStatesStaleBooks(sortedNames);
    const removedFolderCollapseKeys =
      listPanelState.pruneFolderCollapseStatesStaleFolders(sortedFolders);
    if (removedFolderCollapseKeys > 0) {
      persistFolderCollapseStates();
    }

    await renderGroupedBooks(sortedFolders, folderGroups, rootBooks, isCurrent);
    if (!isCurrent()) return false;
    runtime.applyActiveFilter?.();
    updateCollapseAllToggle();
    foldersViewSlice.updateCollapseAllFoldersToggle();
    return true;
  };

  return {
    loadList,
    renderBook,
    ensureBookRows,
    updateEntryDemand,
    releaseRows,
    matchesEntry: windows.matchesEntry,
    updateOrder: windows.updateOrder,
    invalidate: () => {
      renderGeneration += 1;
      demandGeneration += 1;
      windows.prune(true);
    },
    cleanup: () => {
      disposed = true;
      renderGeneration += 1;
      windows.prune(true);
      bookLoader.dispose();
    },
  };
};

export { createBooksViewSlice };
