import { createWorkBudget } from '../../shared/utils.js';
import { closeContextMenu } from '../../shared/context-menu.js';
import { closeMobileSheet, mobileButton } from '../../shared/mobile-sheet.js';
import { setFolderCollapsed } from './book-folders/book-folders.folder-dom.js';
import { createBookSelection } from './book-selection.model.js';
import { openMoveBooks } from './book-folders/book-folders.move-dialog.js';

const collapsed = 'stwid--state-collapsed';
const filtered = root => root.classList.contains('stwid--filter-query') ||
  root.classList.contains('stwid--filter-visibility');

// Use the first few visible headers as landmarks. A moved book may end up
// inside a collapsed destination, leaving its neighbour as the best anchor.
function capturePosition(books, names) {
  const top = books.scrollTop;
  if (!top) return { top, anchors: [] };
  const bounds = books.getBoundingClientRect();
  const anchors = [];
  let previous;
  for (let y = bounds.top + 6; y < bounds.bottom && anchors.length < 4; y += 28) {
    const hit = document.elementFromPoint(bounds.left + bounds.width / 2, y);
    const root = hit?.closest('.stwid--book, .stwid--folder');
    if (!root || !books.contains(root) || previous === root) continue;
    previous = root;
    anchors.push({ name: names.get(root), folder: root.closest('.stwid--folder')?.dataset.folder,
      offset: root.getBoundingClientRect().top - bounds.top });
  }
  return { top, anchors };
}

function restorePosition(saved, runtime, state, compact = false) {
  if (!saved) return;
  const books = runtime.dom.books;
  if (!saved.anchors.length) {
    books.scrollTop = saved.top;
    return;
  }
  const top = books.getBoundingClientRect().top;
  for (const { name, folder, offset } of saved.anchors) {
    const node = name == null ? state.getFolderDom(folder)?.root : runtime.cache[name]?.dom?.root;
    if (!node?.getClientRects().length || node.closest('.stwid--folder')?.dataset.folder !== folder) continue;
    books.scrollTop += node.getBoundingClientRect().top - top - (compact ? Math.max(0, offset) : offset);
    return;
  }
  books.scrollTop = saved.top;
}

function makeCheckbox(label, kind) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'stwid--book-check stwid--check-' + kind;
  button.setAttribute('role', 'checkbox');
  button.setAttribute('aria-label', label);
  button.setAttribute('aria-checked', 'false');
  return button;
}

function createBar({ finish, choose, change, arm }) {
  const root = document.createElement('div');
  root.className = 'stwid--book-selection';
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', 'Select books');
  const count = document.createElement('output');
  count.setAttribute('aria-live', 'polite');
  const done = mobileButton('Done', 'fa-check', 'stwid--books-done', finish);
  const all = mobileButton('Select all', '', 'stwid--books-all', () => change('all'));
  all.title = 'Select every matching book, including books in collapsed folders';
  const clear = mobileButton('Clear', '', 'stwid--books-clear', () => change('clear'));
  clear.setAttribute('aria-label', 'Clear selection');
  const range = mobileButton('Range', '', 'stwid--books-range', arm);
  range.title = 'Select all matching books from the last book to the next one you tap';
  const move = mobileButton('Move to folder', 'fa-folder-tree', 'stwid--books-move', choose);
  move.setAttribute('aria-haspopup', 'dialog');
  root.append(count, done, all, range, clear, move);
  return { root, count, done, all, clear, range, move };
}

export async function startSelectingBooks({
  runtime, listPanelState, initialName, current, pending, clearEntries,
  cancelPendingReveal, updateCollapseAllFoldersToggle,
}) {
  const { dom, list, cache, isPrimaryBookHidden, Popup } = runtime;
  const { books } = dom;
  const actions = listPanelState.folderMenuActions;
  const ready = () => {
    if (!current() || !list.getClientRects().length) return false;
    if (runtime.isDirtyCheck()) {
      toastr.warning('Save or discard entry edits before selecting books.');
      return false;
    }
    if (dom.mobileSelection?.busy || dom.hasPendingBookSave() || actions.isFolderImporting() ||
        listPanelState.dragBookName != null || books.stwidDragEntry) {
      toastr.warning('Finish the current operation before selecting books.');
      return false;
    }
    return true;
  };
  if (!ready()) return;
  const origin = document.activeElement;
  if (listPanelState.selectList?.length) {
    if (!await Popup.show.confirm('Clear the current entry selection and select books?') || !ready()) return;
    clearEntries();
  }
  cancelPendingReveal();
  closeContextMenu();
  runtime.closeMobileSheet?.();
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const selection = createBookSelection();
  const names = new WeakMap();
  const bookButtons = new Map();
  const folders = new Map();
  const originalFolds = new Map();
  const tempFolds = new Map();
  let painting = 0;
  let version = 0;
  let waiting = false;
  let saving = false;
  let armed = false;
  let review;
  let destination;
  let place;
  let first = true;
  let initialScroll;
  const activeTab = list.querySelector('.stwid--icon-tab__bar button.active');
  const bar = createBar({
    finish: () => { if (!saving) end(); },
    choose: () => {
      if (locked() || !selection.selected.size || review || !ready()) return;
      // The dialog covers the list, so capture the scroll position now.
      const anchor = initialScroll === books.scrollTop ? place : capturePosition(books, names);
      review = openMoveBooks({
        owner: list, trigger: bar.move, selection, actions, destination,
        onClose: () => {
          review = null;
          if (saving) end({ restore: false });
        },
        onSaving(value, folder) {
          saving = value;
          destination = folder;
          if (value) place = anchor;
          if (!value && selection.selected.size) {
            if (pending()) pause();
            else sync();
          }
        },
        onComplete: () => end({ moved: true }),
      });
    },
    arm: () => {
      if (locked() || selection.anchor == null) return;
      armed = !armed;
      updateBar();
    },
    change,
  });

  function locked() {
    return saving || waiting || Boolean(painting);
  }

  function updateBar() {
    if (selection.anchor == null) armed = false;
    const count = selection.selected.size;
    const hidden = selection.hiddenCount;
    const label = `${count} selected` + (hidden ? ` · ${hidden} hidden` : '') +
      (armed ? ' · Tap the last book' : '');
    if (bar.count.textContent !== label) bar.count.textContent = label;
    bar.root.setAttribute('aria-busy', String(locked()));
    bar.move.disabled = bar.clear.disabled = locked() || !count;
    bar.all.disabled = locked() || selection.allChecked;
    bar.range.disabled = locked() || selection.anchor == null;
    bar.range.setAttribute('aria-pressed', String(armed));
    bar.done.disabled = saving;
  }

  function paintGroup(name) {
    const { check, count } = folders.get(name);
    const group = selection.groups.get(name);
    const total = group?.names.length ?? 0;
    const n = group?.count ?? 0;
    check.disabled = !total;
    check.setAttribute('aria-checked', n && n < total ? 'mixed' : String(n > 0));
    count.textContent = `${n} of ${total}`;
  }

  function paintBook(name) {
    const check = bookButtons.get(name)?.check;
    if (!check?.parentElement) return;
    const selected = selection.selected.has(name);
    if (check.getAttribute('aria-checked') !== String(selected)) {
      check.setAttribute('aria-checked', String(selected));
      check.parentElement.classList.toggle('stwid--book-checked', selected);
    }
  }

  function addBookControl(name) {
    const title = cache[name]?.dom?.name;
    if (!title?.parentElement || bookButtons.has(name)) return;
    const check = makeCheckbox('Select book ' + name, 'book');
    bookButtons.set(name, { check, title, tooltip: title.title });
    title.draggable = false;
    title.title = name + '\nSelect book · Shift-click to select a range';
    title.parentElement.prepend(check);
  }

  function removeBookControl(name) {
    const { check, title, tooltip } = bookButtons.get(name);
    bookButtons.delete(name);
    if (!check.isConnected) return;
    check.parentElement.classList.remove('stwid--book-checked');
    check.remove();
    title.draggable = true;
    title.title = tooltip;
  }

  // The Set changes in one operation. Only the affected visible controls
  // need repainting. Invalidate a paused paint on refresh, new search or exit.
  async function paint(changed, rebuild = false) {
    const token = ++version;
    const affected = new Set();
    // Avoid a whole-library layout after each small group of cheap changes.
    // Retain a time limit for slow devices and very large libraries.
    const checkpoint = createWorkBudget({ maxItems: 1000, budgetMs: 12 });
    for (const name of changed) {
      if (rebuild) {
        addBookControl(name);
      } else {
        const folder = selection.matches.get(name)?.group;
        if (folder) affected.add(folder.folder);
      }
      paintBook(name);
      const pause = checkpoint();
      if (pause) {
        if (!painting) {
          painting = token;
          updateBar();
        }
        await pause;
        if (token !== version) return;
      }
    }
    for (const folder of rebuild ? folders.keys() : affected) paintGroup(folder);
    painting = 0;
    updateBar();
    if (rebuild) {
      review?.update();
      if (first) {
        first = false;
        restorePosition(place, runtime, listPanelState, true);
        initialScroll = books.scrollTop;
        (bookButtons.get(initialName)?.check ?? bar.done).focus({ preventScroll: true });
      }
    }
  }

  function change(action, name, range = false) {
    if (locked()) return;
    let changed;
    if (action === 'book') changed = selection.toggle(name, range || armed);
    else if (action === 'folder') changed = selection.toggleFolder(name);
    else if (action === 'all') changed = selection.selectAll();
    else changed = selection.clear();
    armed = false;
    void paint(changed);
  }

  function pause() {
    if (signal.aborted || saving) return;
    ++version;
    painting = 0;
    waiting = true;
    updateBar();
    review?.pause();
  }

  function sync() {
    if (signal.aborted || saving || pending()) return;
    waiting = false;
    const live = new Set(actions.getWorldNames());
    for (const [name, book] of Object.entries(cache)) {
      if (book.dom?.root) names.set(book.dom.root, name);
    }
    // Every book header is present even in a collapsed folder. Use the
    // Drawer's actual grouped order, never object key order (numeric names)
    // or the subset of entry rows mounted by virtualization.
    const records = [];
    for (const root of books.querySelectorAll('.stwid--book')) {
      const name = names.get(root);
      if (cache[name]?.dom?.root !== root || !live.has(name) || isPrimaryBookHidden(name)) continue;
      const folder = root.parentElement.closest('.stwid--folder')?.dataset.folder;
      records.push({ name, folder, matching: !filtered(root) });
    }
    selection.rebuild(records);
    if (first && initialName != null && !selection.selected.has(initialName)) selection.toggle(initialName);
    for (const [name, { title }] of bookButtons) {
      if (title !== cache[name]?.dom?.name || !live.has(name) || isPrimaryBookHidden(name)) removeBookControl(name);
    }
    for (const [name, group] of folders) {
      if (group.dom !== listPanelState.getFolderDom(name)) folders.delete(name);
    }
    for (const dom of listPanelState.getFolderDomValues()) {
      const name = dom.root.dataset.folder;
      if (folders.has(name)) continue;
      if (!originalFolds.has(name)) originalFolds.set(name, dom.books.classList.contains(collapsed));
      setFolderCollapsed(dom, tempFolds.get(name) ?? originalFolds.get(name));
      const check = makeCheckbox('Select matching books in ' + name, 'folder');
      const count = document.createElement('span');
      count.className = 'stwid--book-group-count';
      dom.header.prepend(check);
      dom.count.after(count);
      folders.set(name, { dom, check, count });
    }
    // A collapsed group needs its total, but none of its child controls.
    const visible = [];
    for (const [name, { group }] of selection.matches) {
      if (!group || !folders.get(group.folder)?.dom.books.classList.contains(collapsed)) visible.push(name);
    }
    void paint(visible, true);
  }

  function toggleFolderExpansion(name) {
    const folder = folders.get(name);
    if (!folder || locked()) return;
    const next = !folder.dom.books.classList.contains(collapsed);
    tempFolds.set(name, next);
    setFolderCollapsed(folder.dom, next);
    if (!next) void paint(selection.groups.get(name)?.names ?? [], true);
  }

  function end({ restore = true, dispose = false, moved = false } = {}) {
    if (signal.aborted) return;
    lifetime.abort();
    ++version;
    closeMobileSheet(list);
    if (restore && !moved && !first && initialScroll !== books.scrollTop) {
      place = capturePosition(books, names);
    }
    runtime.bookSelection = null;
    bar.root.remove();
    list.classList.remove('stwid--picking-books');
    for (const name of bookButtons.keys()) removeBookControl(name);
    for (const [name, group] of folders) {
      group.check.remove();
      group.count.remove();
      const dom = listPanelState.getFolderDom(name);
      if (dom) setFolderCollapsed(dom, originalFolds.get(name));
    }
    if (dispose) return;
    dom.updateTools?.();
    if (activeTab?.isConnected && !activeTab.hidden) activeTab.click();
    updateCollapseAllFoldersToggle();
    const restored = runtime.updateEntryDemand();
    if (!restore) return;
    // Full mode can yield while building a restored entry list. Wait for
    // that pass to finish before measuring the anchor's final offset.
    void restored.then(() => {
      if (!current() || runtime.bookSelection) return;
      restorePosition(place, runtime, listPanelState);
      const candidates = [origin, dom.folderControls.select, list.querySelector('.stwid--tools-open'), activeTab];
      const trigger = candidates.find(el => el && el !== document.body && el.getClientRects().length);
      if (document.activeElement === document.body) trigger?.focus({ preventScroll: true });
    });
  }

  const controller = {
    sync, pause, toggleFolderExpansion, end,
    saved: new WeakMap(),
    get saving() { return saving; },
  };
  runtime.bookSelection = controller;
  for (const type of ['dragstart', 'dragover', 'drop']) {
    books.addEventListener(type, event => {
      event.stopImmediatePropagation();
      event.preventDefault();
    }, { capture: true, signal });
  }
  books.addEventListener('click', event => {
    const header = event.target.closest('.stwid--head, .stwid--folder-header');
    if (!header) return;
    const book = header.classList.contains('stwid--head');
    if (!book && !event.target.closest('.stwid--check-folder')) return;
    event.stopImmediatePropagation();
    event.preventDefault();
    if (book) change('book', names.get(header.parentElement), event.shiftKey);
    else change('folder', header.parentElement.dataset.folder);
  }, { capture: true, signal });
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.key !== 'Escape' || saving || document.querySelector('dialog[open]') ||
        (!list.contains(event.target) && event.target !== document.body) ||
        list.querySelector('.stwid--multiselect-dropdown__menu.stwid--state-active')) return;
    event.stopPropagation();
    if (event.target.matches('input[type="search"]') && event.target.value) return;
    event.preventDefault();
    if (armed) {
      armed = false;
      updateBar();
    } else end();
  }, { capture: true, signal });

  // This notification can arrive before the (yielding) search has caught up.
  // Revoke hidden books immediately, including queued writes under review.
  const unsubscribe = actions.onPrimaryVisibilityChange?.(() => {
    for (const name of selection.selected) {
      if (isPrimaryBookHidden(name)) selection.discard(name);
    }
    sync();
  });
  if (unsubscribe) signal.addEventListener('abort', unsubscribe, { once: true });

  for (const [name, book] of Object.entries(cache)) {
    if (book.dom?.root) names.set(book.dom.root, name);
  }
  place = capturePosition(books, names);
  list.classList.add('stwid--picking-books');
  list.append(bar.root);
  dom.updateTools?.();
  const tabs = list.querySelector('.stwid--icon-tab__bar');
  const available = id => tabs.querySelector(`button[data-tab-id="${id}"]:not([hidden])`);
  (available('search') ?? available('visibility'))?.click();
  void runtime.updateEntryDemand();
  if (pending()) pause();
  else sync();
}
