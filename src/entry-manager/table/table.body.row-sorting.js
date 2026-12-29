import { setTooltip } from '../entry-manager.utils.js';
import { mirrorEntryFieldsToOriginalData } from '../../shared/original-data.js';

const STATE_FILTERED_CLASS = 'stwid--state-filtered';
const isRowFilteredOut = (row) => row.filtered ?? row.classList.contains(STATE_FILTERED_CLASS);
const bookOf = row => row.book ?? row.getAttribute('data-book');
const uidOf = row => row.uid ?? row.getAttribute('data-uid');

function buildMoveButton({ iconClass, tooltipText }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.classList.add('stwid--order-move-button');
  setTooltip(button, tooltipText);
  const icon = document.createElement('i');
  icon.classList.add('fa-solid', 'fa-fw', iconClass);
  button.append(icon);
  return button;
}

function moveRowAndSyncCustomOrder({
  row,
  direction,
  mode,
  dom,
  getVisibleEntryManagerRows,
  updateCustomOrderFromDom,
}) {
  const visibleRows = getVisibleEntryManagerRows();
  row = row.stwidRecord ?? row;
  if (!visibleRows.includes(row)) return;

  let targetRow;
  if (mode === 'jump') {
    targetRow = direction === 'up' ? visibleRows[0] : visibleRows[visibleRows.length - 1];
    if (!targetRow || targetRow === row) return;
  } else {
    const index = visibleRows.indexOf(row);
    if (index === -1) return;
    targetRow = direction === 'up' ? visibleRows[index - 1] : visibleRows[index + 1];
    if (!targetRow) return;
  }

  // Let the sorting owner capture the unchanged rows and confirm before moving.
  // Dragging uses the same owner, with a snapshot taken at drag start instead.
  void updateCustomOrderFromDom(() => {
    if (row.model) {
      row.model.move(row, targetRow, direction === 'down');
      if (mode === 'jump') row.model.reveal(row.key);
    } else if (direction === 'up') {
      row.parentElement.insertBefore(row, targetRow);
    } else {
      targetRow.insertAdjacentElement('afterend', row);
    }
  });
}

function moveRowByOneStepInFilteredList({
  row,
  direction,
  dom,
  getVisibleEntryManagerRows,
  updateCustomOrderFromDom,
}) {
  moveRowAndSyncCustomOrder({
    row,
    direction,
    mode: 'step',
    dom,
    getVisibleEntryManagerRows,
    updateCustomOrderFromDom,
  });
}

export function createMoveMenuButton({ row, dom, getVisibleEntryManagerRows, updateCustomOrderFromDom }) {
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'stwid--manager-move';
  trigger.textContent = 'Move';
  trigger.setAttribute('aria-haspopup', 'dialog');
  trigger.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();
    dom.order.mobile?.showMoveOptions({
      trigger, row, rows: getVisibleEntryManagerRows(),
      move: (direction, mode) => moveRowAndSyncCustomOrder({
        row, direction, mode, dom, getVisibleEntryManagerRows, updateCustomOrderFromDom,
      }),
    });
  });
  return trigger;
}

export function createMoveButton({
  row,
  direction,
  iconClass,
  title,
  jumpTitle,
  dom,
  getVisibleEntryManagerRows,
  updateCustomOrderFromDom,
}) {
  const button = buildMoveButton({
    iconClass,
    tooltipText: `${title}. Double-click to jump to ${jumpTitle}`,
  });
  let clickTimer;
  button.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (clickTimer) {
      window.clearTimeout(clickTimer);
    }
    clickTimer = window.setTimeout(() => {
      clickTimer = null;
      moveRowByOneStepInFilteredList({
        row,
        direction,
        dom,
        getVisibleEntryManagerRows,
        updateCustomOrderFromDom,
      });
    }, 250);
  });
  button.addEventListener('dblclick', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (clickTimer) {
      window.clearTimeout(clickTimer);
      clickTimer = null;
    }
    moveRowAndSyncCustomOrder({
      row,
      direction,
      mode: 'jump',
      dom,
      getVisibleEntryManagerRows,
      updateCustomOrderFromDom,
    });
  });
  return button;
}

function describeReorderView(snapshot, SORT, SORT_DIRECTION) {
  const isStoredOrder = snapshot.sort === SORT.CUSTOM && snapshot.direction === SORT_DIRECTION.ASCENDING;
  const hiddenRowCount = snapshot.rows.filter(isRowFilteredOut).length;
  const clauses = [];
  if (!isStoredOrder) {
    clauses.push(`This view is not in ascending Custom order. Saving will replace the stored order of all ${snapshot.rows.length} entries with the table's current order, including the move.`);
  }
  if (hiddenRowCount > 0) {
    clauses.push(`${hiddenRowCount} ${hiddenRowCount === 1 ? 'entry is' : 'entries are'} hidden by filters. The saved order also includes those hidden entries, whose positions relative to the moved row are not visible.`);
  }
  return clauses.join(' ');
}

async function confirmReorder(message) {
  const { Popup, POPUP_RESULT } = globalThis.SillyTavern?.getContext?.() ?? {};
  if (typeof Popup?.show?.confirm !== 'function' || !POPUP_RESULT) {
    console.warn('[WorldInfoDrawer] Popup is unavailable; aborting the row reorder.');
    globalThis.toastr?.error('Could not show the confirmation dialog. The row order was not changed.');
    return false;
  }
  return (await Popup.show.confirm('Save this row order?', message, {
    okButton: 'Save order',
    cancelButton: 'Cancel',
  })) === POPUP_RESULT.AFFIRMATIVE;
}

// jQuery UI Sortable snapshots the physical siblings at drag start. A virtual
// table recycles them while the pointer remains down. Keep a stable source and
// compute the insertion neighbour from the current cumulative height index.
function wireWindowDrag({ model, tbody, delay, begin, finish, cancel }) {
  const controller = new AbortController();
  const listen = (el, type, fn) => el.addEventListener(type, fn, { signal: controller.signal });
  let drag;
  let frame;
  const clearIndicator = () => {
    drag.indicator?.classList.remove('stwid--drop-before', 'stwid--drop-after');
    drag.indicator = undefined;
  };
  const stop = (accepted = false) => {
    if (!drag) return;
    clearTimeout(drag.timer);
    cancelAnimationFrame(frame);
    clearIndicator();
    const { source, snapshot, target, after, pointerId } = drag;
    drag = null;
    if (tbody.hasPointerCapture(pointerId)) tbody.releasePointerCapture(pointerId);
    if (!snapshot) return;
    source.row?.classList.remove('stwid--drag-source');
    model.dragSource = null;
    model.window?.schedule();
    if (accepted && target && target !== source) {
      void finish(snapshot, () => model.move(source, target, after));
    } else cancel(snapshot);
  };
  const update = () => {
    if (!drag?.snapshot) return;
    if (!model.current() || !model.window || model.revision !== drag.snapshot.revision) return stop();
    const rect = model.root.getBoundingClientRect();
    const top = Math.max(rect.top, tbody.previousElementSibling.getBoundingClientRect().bottom);
    const bottom = rect.bottom;
    const edge = Math.min(64, (bottom - top) / 4);
    const y = Math.max(top, Math.min(bottom - 1, drag.y));
    const speed = Math.max(0, y - bottom + edge) - Math.max(0, top + edge - y);
    if (speed && drag.moved) {
      model.root.scrollTop += speed * 0.75;
      model.window.refresh();
    }
    const target = model.matching[model.window.at(y)];
    const bounds = target?.row?.getBoundingClientRect();
    const after = bounds && y > bounds.top + bounds.height / 2;
    if (target !== drag.target || after !== drag.after || target?.row !== drag.indicator) {
      clearIndicator();
      drag.target = target;
      drag.after = after;
      if (bounds && target !== drag.source) {
        drag.indicator = target.row;
        drag.indicator.classList.add(after ? 'stwid--drop-after' : 'stwid--drop-before');
      }
    }
    frame = requestAnimationFrame(update);
  };
  listen(tbody, 'pointerdown', event => {
    if (!model.virtual || event.button !== 0 || drag || event.isPrimary === false) return;
    const handle = event.target.closest('.stwid--sortable-handle');
    const source = handle?.closest('tr')?.stwidRecord;
    if (!source) return;
    if (handle.hasAttribute('data-stwid-pending')) {
      const bounds = handle.getBoundingClientRect();
      const fraction = (event.clientY - bounds.top) / bounds.height;
      // A pending touch cell shows the grip above the Move button.
      if (window.matchMedia?.('(max-width: 1000px)').matches
        ? fraction >= 0.5 : fraction < 1 / 3 || fraction > 2 / 3) return;
    }
    event.preventDefault();
    tbody.setPointerCapture(event.pointerId);
    drag = { source, start: event.clientY, y: event.clientY, pointerId: event.pointerId };
    drag.timer = setTimeout(() => {
      if (!model.current() || !source.row || source.filtered) return stop();
      drag.snapshot = begin();
      if (!drag.snapshot) return stop();
      model.dragSource = source;
      source.row.classList.add('stwid--drag-source');
      update();
    }, delay);
  });
  listen(tbody, 'pointermove', event => {
    if (drag?.pointerId !== event.pointerId) return;
    drag.y = event.clientY;
    drag.moved ||= Math.abs(drag.y - drag.start) > 3;
  });
  listen(tbody, 'pointerup', event => {
    if (drag?.pointerId !== event.pointerId) return;
    if (drag.snapshot) {
      cancelAnimationFrame(frame);
      drag.y = event.clientY;
      update();
    }
    stop(true);
  });
  for (const type of ['pointercancel', 'lostpointercapture']) listen(tbody, type, event => {
    if (drag?.pointerId === event.pointerId) stop();
  });
  listen(window, 'keydown', event => { if (event.key === 'Escape') stop(); });
  listen(window, 'blur', () => stop());
  return () => { stop(); controller.abort(); };
}

export function setupEntryManagerSorting({
  tbody,
  dom,
  cache,
  entryManagerState,
  isRenderCurrent = () => true,
  enqueueSave,
  setEntryManagerSort,
  SORT,
  SORT_DIRECTION,
  getSortableDelay,
  $,
}) {
  let disposed = false;
  let activeOperation = null;
  let dragSnapshot = null;
  const model = dom.order.model;
  const isCurrent = () => !disposed && dom.order.tbody === tbody && isRenderCurrent();
  // The sortable placeholder is a tr too. Only real logical rows belong to an
  // order snapshot; deferred cells and offscreen rows are deliberately included.
  const getMountedRows = () => [...tbody.querySelectorAll('tr')]
    .filter((row) => row.hasAttribute('data-book') && row.hasAttribute('data-uid'));
  const getRows = () => model ? model.rows.slice() : getMountedRows();
  const getVisibleEntryManagerRows = () => {
    return isCurrent() ? getRows().filter((row) => !isRowFilteredOut(row)) : [];
  };

  const captureOrder = () => {
    const rows = getRows();
    return {
      rows,
      revision: model?.revision,
      expectedRows: rows,
      sort: entryManagerState?.sort,
      direction: entryManagerState?.direction,
      entries: rows.map((row) => ({
        book: bookOf(row),
        uid: uidOf(row),
        filtered: isRowFilteredOut(row),
        entry: cache[bookOf(row)]?.entries?.[uidOf(row)],
      })),
    };
  };
  const ownsOrder = (snapshot) => {
    if (!isCurrent() || entryManagerState?.sort !== snapshot.sort || entryManagerState?.direction !== snapshot.direction) return false;
    const rows = getRows();
    return rows.length === snapshot.rows.length
      && (model ? model.revision === snapshot.revision : snapshot.rows.every((row) => row.parentElement === tbody))
      && rows.every((row, index) => row === snapshot.expectedRows[index]);
  };
  const isSnapshotCurrent = (snapshot) => ownsOrder(snapshot) && snapshot.rows.every((row, index) => {
    const previous = snapshot.entries[index];
    return bookOf(row) === previous.book
      && uidOf(row) === previous.uid
      && isRowFilteredOut(row) === previous.filtered
      && cache[previous.book]?.entries?.[previous.uid] === previous.entry;
  });
  const restoreOrder = (snapshot) => {
    // Never append old nodes into a new render or overwrite a newer sort. A
    // filter change can safely roll a drag back while invalidating its save.
    if (!ownsOrder(snapshot)) return;
    if (model) model.render();
    else tbody.append(...snapshot.rows);
  };

  const saveCustomOrder = async () => {
    setEntryManagerSort(SORT.CUSTOM, SORT_DIRECTION.ASCENDING);
    const rows = getRows();
    const byBook = new Map();
    for (const row of rows) {
      const bookName = bookOf(row);
      const uid = uidOf(row);
      if (!bookName || !uid) continue;
      if (!cache[bookName]?.entries) continue;
      const entry = cache[bookName].entries[uid];
      if (!entry) continue;
      if (!byBook.has(bookName)) byBook.set(bookName, []);
      byBook.get(bookName).push({ uid, entry });
    }
    for (const [bookName, group] of byBook) {
      if (!isCurrent()) return;
      if (dom.order.canSaveBook?.(bookName) === false ||
          group.some(({ uid, entry }) => cache[bookName]?.entries?.[uid] !== entry)) continue;
      let changed = false;
      for (const [index, { entry }] of group.entries()) {
        if (entry.extensions?.display_index === index) continue;
        entry.extensions ??= {};
        entry.extensions.display_index = index;
        mirrorEntryFieldsToOriginalData(cache[bookName], entry, ['displayIndex']);
        changed = true;
      }
      if (changed) await enqueueSave(bookName);
    }
  };

  const finishReorder = async (snapshot, moveRows) => {
    let writesStarted = false;
    try {
      const message = describeReorderView(snapshot, SORT, SORT_DIRECTION);
      if (message && !(await confirmReorder(message))) {
        restoreOrder(snapshot);
        return;
      }
      if (!isSnapshotCurrent(snapshot)) {
        restoreOrder(snapshot);
        return;
      }
      moveRows?.();
      writesStarted = true;
      await saveCustomOrder();
    } catch (error) {
      if (!writesStarted) restoreOrder(snapshot);
      console.error('[WorldInfoDrawer] Could not reorder entries:', error);
      globalThis.toastr?.error('Could not reorder entries. Please refresh the Entry Manager and try again.');
    } finally {
      if (activeOperation === snapshot) activeOperation = null;
    }
  };

  const updateCustomOrderFromDom = async (moveRows) => {
    if (!isCurrent() || activeOperation) return;
    const snapshot = captureOrder();
    activeOperation = snapshot;
    await finishReorder(snapshot, moveRows);
  };

  const sortable = $(tbody);
  const delay = getSortableDelay();
  const disposeWindowDrag = model && wireWindowDrag({
    model, tbody, delay,
    begin() {
      if (activeOperation || !isCurrent()) return null;
      activeOperation = captureOrder();
      return activeOperation;
    },
    finish: finishReorder,
    cancel(snapshot) {
      if (snapshot === activeOperation) activeOperation = null;
    },
  });
  sortable.sortable({
    delay,
    items: '> tr[data-book]',
    cancel: 'input,textarea,button,select,option,.stwid--windowed .stwid--sortable-handle',
    handle: '.stwid--sortable-handle',
    start: () => {
      if (!isCurrent() || activeOperation || model?.virtual) return false;
      dragSnapshot = captureOrder();
      activeOperation = dragSnapshot;
    },
    update: async () => {
      const snapshot = dragSnapshot;
      dragSnapshot = null;
      if (!snapshot || !isCurrent()) return;
      if (model) {
        const order = getMountedRows().map(row => row.stwidRecord);
        if (order.length !== snapshot.rows.length || order.some(row => !row)) {
          restoreOrder(snapshot);
          activeOperation = null;
          return;
        }
        return finishReorder(snapshot, () => {
          model.rows = order;
          model.flush();
        });
      }
      snapshot.expectedRows = getRows();
      await finishReorder(snapshot);
    },
    stop: () => {
      // A drag that returns to its original position emits no update.
      if (dragSnapshot && activeOperation === dragSnapshot) activeOperation = null;
      dragSnapshot = null;
    },
  });

  const disposeSorting = () => {
    if (disposed) return;
    disposed = true;
    disposeWindowDrag?.();
    activeOperation = null;
    dragSnapshot = null;
    if (sortable.sortable('instance')) sortable.sortable('destroy');
  };
  return { getVisibleEntryManagerRows, updateCustomOrderFromDom, disposeSorting };
}
