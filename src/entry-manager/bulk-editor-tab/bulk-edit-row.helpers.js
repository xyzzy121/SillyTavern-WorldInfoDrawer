import { setTooltip } from '../entry-manager.utils.js';
import { ENTRY_MANAGER_RECURSION_OPTIONS } from '../../shared/constants.js';
import { maybeYieldToEventLoop } from '../../shared/utils.js';
import { mirrorEntryFieldsToOriginalData } from '../../shared/original-data.js';
import { reloadBooksFromDisk } from '../../shared/book-reload.js';

export const BULK_APPLY_BATCH_SIZE = 200;
export const APPLY_DIRTY_CLASS = 'stwid--apply-dirty';
export const NON_NEGATIVE_PLACEHOLDER = '0+';

export function createLabeledBulkContainer(fieldKey, labelText, hintText) {
  const container = document.createElement('div');
  container.classList.add('stwid--field-group');
  container.dataset.field = fieldKey;
  const label = document.createElement('span');
  label.classList.add('stwid--bulk-edit-label');
  label.textContent = labelText;
  const hint = document.createElement('i');
  hint.classList.add('fa-solid', 'fa-fw', 'fa-circle-question', 'stwid--bulk-edit-label-hint');
  setTooltip(hint, hintText);
  label.append(hint);
  container.append(label);
  return container;
}

export function createApplyButton(
  tooltip,
  runApply,
  applyRegistry,
  { registerInApplyAll = true } = {},
) {
  const applyButtonEl = document.createElement('div');
  applyButtonEl.classList.add('menu_button', 'interactable', 'fa-solid', 'fa-fw', 'fa-check');
  setTooltip(applyButtonEl, tooltip);
  applyButtonEl.addEventListener('click', () => runApply());
  if (registerInApplyAll) {
    applyRegistry.push({
      isDirty: () => applyButtonEl.classList.contains(APPLY_DIRTY_CLASS),
      runApply,
    });
  }
  return applyButtonEl;
}

export function buildPersistedNumberInput({
  labelText,
  tooltipText,
  storageKey,
  defaultValue,
  minValue = '1',
  maxValue,
  onDirty,
}) {
  const label = document.createElement('label');
  label.classList.add('stwid--input-wrap');
  setTooltip(label, tooltipText);
  label.append(`${labelText}: `);

  const inputEl = document.createElement('input');
  inputEl.classList.add('stwid--cell-input', 'text_pole');
  inputEl.type = 'number';
  inputEl.min = minValue;
  inputEl.max = maxValue;
  inputEl.value = localStorage.getItem(storageKey) ?? defaultValue;
  inputEl.addEventListener('change', () => {
    localStorage.setItem(storageKey, inputEl.value);
    if (typeof onDirty === 'function') {
      onDirty();
    }
  });

  label.append(inputEl);
  return { label, inputEl };
}

export function buildDirectionRadio(
  groupName,
  value,
  labelText,
  hint,
  directionStorageKey,
  applyButton,
) {
  const directionRow = document.createElement('label');
  directionRow.classList.add('stwid--input-wrap');
  setTooltip(directionRow, hint);

  const radioInput = document.createElement('input');
  radioInput.type = 'radio';
  radioInput.name = groupName;
  radioInput.value = value;
  radioInput.checked = (localStorage.getItem(directionStorageKey) ?? 'down') === value;
  radioInput.addEventListener('change', () => {
    if (!radioInput.checked) return;
    localStorage.setItem(directionStorageKey, value);
  });
  radioInput.addEventListener('change', () => applyButton.classList.add(APPLY_DIRTY_CLASS));
  directionRow.append(radioInput);
  directionRow.append(labelText);
  return { directionRow, radioInput };
}

export function buildRecursionCheckboxRow(value, label, recursionCheckboxes) {
  const recursionRow = document.createElement('label');
  recursionRow.classList.add('stwid--option-check-row');

  const recursionCheckbox = document.createElement('input');
  recursionCheckbox.type = 'checkbox';
  recursionCheckbox.classList.add('checkbox');
  setTooltip(recursionCheckbox, label);
  recursionCheckboxes.set(value, recursionCheckbox);
  recursionRow.append(recursionCheckbox);
  recursionRow.append(label);
  return recursionRow;
}

/**
 * The sorted records (including unmounted entries), or null during a rebuild.
 *
 * @param {object} entryManagerDom
 * @param {object} [options]
 * @param {boolean} [options.warn] Tell the user the table is not ready. On by
 *   default: an Apply that silently did nothing is worse than a toast. Off for a
 *   read that is not the user asking for anything — populating a dropdown from
 *   the current selection, say — where a toast would be noise.
 * @returns {object[]|null}
 */
export function getSafeTbodyRows(entryManagerDom, { warn = true } = {}) {
  const tbody = entryManagerDom.order?.tbody;
  if (!(tbody instanceof HTMLElement) || tbody.isConnected === false) {
    if (warn) toastr.warning('Entry Manager table is not ready yet.');
    return null;
  }
  return entryManagerDom.order.model?.rows ?? [...tbody.children].filter((child) => child instanceof HTMLElement);
}

export function getBulkTargets(rows, cache, isEntryManagerRowSelected, { reverse = false } = {}) {
  const orderedRows = reverse ? [...rows].reverse() : rows;
  const targets = [];
  let skippedInvalidRow = false;
  for (const rowEl of orderedRows) {
    const record = rowEl.model ? rowEl : null;
    if (record ? !record.model.current() || record.filtered :
      rowEl.isConnected === false || rowEl.classList.contains('stwid--state-filtered')) continue;
    if (!isEntryManagerRowSelected(rowEl)) continue;
    const bookName = record?.book ?? rowEl.getAttribute('data-book');
    const entryUid = record?.uid ?? rowEl.getAttribute('data-uid');
    if (!bookName || entryUid === null) {
      skippedInvalidRow = true;
      continue;
    }
    const entryData = cache?.[bookName]?.entries?.[entryUid];
    if (!entryData) {
      skippedInvalidRow = true;
      continue;
    }
    // Do not retain a mounted element across confirmation, saving or yielding.
    targets.push({ record, tr: record ? null : rowEl, bookName, uid: entryUid, entryData });
  }
  if (skippedInvalidRow) {
    console.warn('STWID: skipped one or more bulk-edit rows due to missing book/entry data.');
  }
  return targets;
}

// Confirmation dialogs and long batches can outlive the rows they targeted.
// A replacement table must never inherit an earlier Apply action.
export function isBulkTargetCurrent({ record, tr, bookName, uid, entryData }, cache) {
  if (cache[bookName]?.entries?.[uid] !== entryData) return false;
  if (!record) return tr.isConnected !== false;
  return record.model.current() && record.model.get(bookName, uid) === record &&
    record.selected && !record.filtered;
}

// Once a save is submitted, WORLDINFO_UPDATED can replace the entire entry map
// between UI batches, even when every value is identical. Keep the strict
// identity check for writes, but refresh surviving rows from their live values.
function refreshTargetData(target, cache) {
  const { record, tr, bookName, uid } = target;
  if (record) {
    if (!record.model.current() || record.model.get(bookName, uid) !== record) return false;
    target.tr = record.row;
  } else if (tr.isConnected === false || tr.getAttribute('data-book') !== bookName ||
      tr.getAttribute('data-uid') !== uid) return false;
  const entry = cache[bookName]?.entries?.[uid];
  if (!entry) return false;
  target.entryData = entry;
  return true;
}

/**
 * Writes every book a bulk edit touched, one at a time.
 *
 * A book that fails to save does not stop the others: all of them are
 * attempted, the failures are named to the user through `toastr`, and each
 * failed book is reloaded from disk so the table stops showing a change that
 * never reached it. Books that saved keep their changes — there is no rollback.
 *
 * KNOWN LIMIT (host behaviour, read 15-08-2026 in
 * vendor/SillyTavern/public/scripts/world-info.js `_save`): the host posts to
 * /api/worldinfo/edit and never checks `response.ok`, so `saveWorldInfo` only
 * rejects when the request itself fails (server unreachable, connection lost,
 * request aborted). A save the server *answers* with 4xx/5xx resolves as if it
 * had worked, and nothing below can see it. Catching that class of failure
 * needs a decision this ticket does not own — re-reading each book after a save
 * to confirm it, or a host change — so it is recorded here rather than papered
 * over: a bulk save can still report success on a server-rejected write.
 *
 * @param {Iterable<string>} books - Book names to save.
 * @param {Function} saveWorldInfo - The host's `saveWorldInfo`.
 * @param {Function} buildSavePayload - Builds one book's save payload from the cache.
 * @param {object} [deps]
 * @param {Function} [deps.publishBook] - Synchronously validate and commit one book before sending.
 * @param {Function} [deps.refreshBook] - Refresh controls while the request is in flight.
 * @param {Function} [deps.reloadBooks] - Defaults to `reloadBooksFromDisk`.
 * @returns {Promise<{failedBooks: string[]}>}
 */
export async function saveUpdatedBooks(
  books,
  saveWorldInfo,
  buildSavePayload,
  { reloadBooks = reloadBooksFromDisk, publishBook, refreshBook } = {},
) {
  const failedBooks = [];
  const skippedBooks = [];
  for (const bookName of books) {
    if (publishBook && !publishBook(bookName)) {
      skippedBooks.push(bookName);
      continue;
    }
    try {
      // A scope change can revoke a target between sequential saves. Leave
      // the section dirty without treating a skipped book as a disk failure.
      const save = saveWorldInfo(bookName, buildSavePayload(bookName), true);
      const [result, refresh] = await Promise.allSettled([save, refreshBook?.(bookName)]);
      // A detached control failing to refresh must not trigger disk recovery
      // for a book the host successfully saved.
      if (refresh.status === 'rejected') console.error('STWID: bulk control refresh failed.', refresh.reason);
      if (result.status === 'rejected') throw result.reason;
      if (result.value === false) skippedBooks.push(bookName);
    } catch (error) {
      console.error(`STWID: failed to save book "${bookName}".`, error);
      failedBooks.push(bookName);
    }
  }

  if (failedBooks.length > 0) {
    // Reload first, then report what actually happened. Announcing "reloaded"
    // before the reload would state the table is showing the truth even when
    // the reload itself failed and it is still showing the rejected change.
    let reloadedBooks = [];
    try {
      reloadedBooks = (await reloadBooks(failedBooks)) ?? [];
    } catch (error) {
      console.error('STWID: failed to reload books after a failed bulk save.', error);
    }

    const bookList = failedBooks.map((bookName) => `"${bookName}"`).join(', ');
    const allReloaded = reloadedBooks.length === failedBooks.length;
    toastr.error(
      allReloaded
        ? `Failed to save ${bookList}. Reloaded from disk — changes to ${
            failedBooks.length === 1 ? 'that book' : 'those books'
          } were lost.`
        : `Failed to save ${bookList}, and could not reload ${
            failedBooks.length === 1 ? 'it' : 'them'
          } from disk. The table may still show changes that were never saved.`,
    );
  }

  return { failedBooks: failedBooks.concat(skippedBooks) };
}

function setApplyButtonBusy(button, isBusy) {
  button.dataset.stwidBusy = isBusy ? '1' : '0';
  button.style.pointerEvents = isBusy ? 'none' : '';
  button.classList.toggle('stwid--state-disabled', isBusy);
  button.setAttribute('aria-disabled', isBusy ? 'true' : 'false');
}

export async function withApplyButtonLock(button, callback) {
  if (button.isConnected === false || button.dataset.stwidBusy === '1') return;
  setApplyButtonBusy(button, true);
  try {
    await callback();
  } finally {
    setApplyButtonBusy(button, false);
  }
}

export function createPersistedBulkNumberInput({
  container,
  storageKey,
  min,
  max,
  placeholder,
  tooltip,
}) {
  const input = document.createElement('input');
  input.classList.add('stwid--cell-input', 'text_pole');
  input.type = 'number';
  input.min = min;
  if (max !== undefined) input.max = max;
  input.placeholder = placeholder ?? '';
  setTooltip(input, tooltip);

  const storedValue = localStorage.getItem(storageKey);
  if (storedValue !== null) input.value = storedValue;

  input.addEventListener('change', () => {
    localStorage.setItem(storageKey, input.value);
  });
  container.append(input);
  return input;
}

// Only publish changes to one eligible book at a time. No await is allowed
// between changing the cache (including originalData) and submitting its save.
// Control updates can be expensive, so they still yield every 200 rows.
export async function applyBulkChanges({
  targets, dom, cache, saveWorldInfo, buildSavePayload, applyButton, commit, applyToTarget, afterTargetsUpdate,
}) {
  const tbody = dom.order.tbody;
  const byBook = new Map();
  for (const [index, target] of targets.entries()) {
    target.index = index; // Order numbering follows the whole table, including interleaved books.
    if (!byBook.has(target.bookName)) byBook.set(target.bookName, []);
    byBook.get(target.bookName).push(target);
  }
  const { failedBooks } = await saveUpdatedBooks(byBook.keys(), saveWorldInfo, buildSavePayload, {
    publishBook(bookName) {
      const group = byBook.get(bookName);
      if (dom.order.tbody !== tbody || dom.order.canSaveBook?.(bookName) === false ||
          group.some(target => !isBulkTargetCurrent(target, cache))) return false;
      for (const target of group) commit?.(target, target.index);
      return true;
    },
    async refreshBook(bookName) {
      const group = byBook.get(bookName);
      for (let i = 0; i < group.length; i++) {
        const target = group[i];
        if (dom.order.tbody !== tbody) return;
        if (refreshTargetData(target, cache)) {
          const result = applyToTarget(target, target.index);
          if (result && typeof result.then === 'function') await result;
          target.tr?.stwidRefreshPending?.();
          if (target.record) target.tr = null;
        }
        if ((i + 1) % BULK_APPLY_BATCH_SIZE === 0) await maybeYieldToEventLoop(i, BULK_APPLY_BATCH_SIZE);
      }
    },
  });
  if (dom.order.tbody !== tbody) return;
  afterTargetsUpdate?.(targets.filter(target => refreshTargetData(target, cache)));
  dom.order.refreshFind?.();
  dom.order.refreshSelectionCount?.();
  if (failedBooks.length === 0) applyButton.classList.remove(APPLY_DIRTY_CLASS);
}

/**
 * Shared apply skeleton for the bulk-edit sections whose per-entry work goes
 * beyond writing one numeric field: locks the apply button, runs the caller's
 * once-per-apply preparation, collects the target rows, applies each target
 * through `applyToTarget`, saves every touched book, and clears the dirty
 * marker only when no book failed.
 *
 * `prepare` runs inside the lock, where the hand-rolled validation of the
 * sections this generalizes used to run; returning `false` aborts the apply
 * before any entry is touched.
 *
 * @param {object} params
 * @param {HTMLElement} params.applyButton - The section's apply button element.
 * @param {object} params.dom - Entry Manager DOM map (`dom.order.tbody`).
 * @param {object} cache - Book cache keyed by book name.
 * @param {Function} params.isEntryManagerRowSelected - Row selection predicate.
 * @param {Function} params.saveWorldInfo - The host's `saveWorldInfo`.
 * @param {Function} params.buildSavePayload - Builds one book's save payload.
 * @param {Function} [params.prepare] - Once-per-apply gate run inside the lock
 *   before the table is read; return `false` to abort.
 * @param {Function} params.commit - Synchronous per-entry cache and shadow writes.
 * @param {Function} params.applyToTarget - `(target, index)` => update mounted controls.
 */
export async function runBulkTargetsApply({
  applyButton,
  dom: entryManagerDom,
  cache,
  isEntryManagerRowSelected,
  saveWorldInfo,
  buildSavePayload,
  prepare,
  commit,
  applyToTarget,
  reverse = false,
  noTargetsWarning = 'No entries are selected. Select at least one entry first.',
}) {
  await withApplyButtonLock(applyButton, async () => {
    const tbody = entryManagerDom.order.tbody;
    if (typeof prepare === 'function') {
      const prepared = await prepare();
      if (prepared === false || tbody !== entryManagerDom.order.tbody) return;
    }

    const rows = getSafeTbodyRows(entryManagerDom);
    if (!rows) return;

    const targets = getBulkTargets(rows, cache, isEntryManagerRowSelected, { reverse });
    // An apply that matched nothing must not clear the dirty marker: it would
    // tell "Apply All Changes" this section was handled when nothing was written.
    if (targets.length === 0) {
      toastr.warning(noTargetsWarning);
      return;
    }
    await applyBulkChanges({
      targets, dom: entryManagerDom, cache, saveWorldInfo, buildSavePayload, applyButton, commit, applyToTarget,
    });
  });
}

/**
 * Shared apply skeleton for the bulk-edit sections that write one numeric
 * field: locks the apply button, collects the target rows, writes each target's
 * value through `resolveValue`, mirrors it into the originalData shadow copy,
 * updates the row's input, saves every touched book, and clears the dirty
 * marker only when no book failed.
 *
 * Input parsing and validation stay in each caller, before this runner is
 * called — so a caller's warnings fire even while another apply holds the
 * button lock, where the busy-guard would otherwise swallow them silently.
 *
 * @param {object} params
 * @param {Function} params.resolveValue - `(target, index)` => value to write.
 *   Constant-value callers return the parsed input; the Order section computes
 *   `startValue + index * stepValue`.
 * @param {string} params.entryField - camelCase entry field to write.
 * @param {string} params.rowInputName - `[name=…]` of the row input to update.
 * @param {string} params.noTargetsWarning - Toast shown when no rows match.
 * @param {boolean} [params.reverse] - Walk the table bottom-up (Order direction).
 * @param {object} params.dom - Entry Manager DOM map (`dom.order.tbody`).
 * @param {object} cache - Book cache keyed by book name.
 * @param {Function} params.isEntryManagerRowSelected - Row selection predicate.
 * @param {Function} params.saveWorldInfo - The host's `saveWorldInfo`.
 * @param {Function} params.buildSavePayload - Builds one book's save payload.
 * @param {HTMLElement} params.applyButton - The section's apply button element.
 */
export async function runBulkNumericFieldApply({
  resolveValue,
  entryField,
  rowInputName,
  noTargetsWarning,
  reverse = false,
  dom: entryManagerDom,
  cache,
  isEntryManagerRowSelected,
  saveWorldInfo,
  buildSavePayload,
  applyButton,
}) {
  await runBulkTargetsApply({
    applyButton, dom: entryManagerDom, cache, isEntryManagerRowSelected, saveWorldInfo, buildSavePayload,
    reverse, noTargetsWarning,
    commit(target, index) {
      const { bookName, entryData } = target;
      entryData[entryField] = resolveValue(target, index);
      mirrorEntryFieldsToOriginalData(cache[bookName], entryData, [entryField]);
    },
    applyToTarget({ tr, entryData }) {
      const rowInput = tr?.querySelector(`[name="${rowInputName}"]`);
      if (rowInput) rowInput.value = String(entryData[entryField]);
    },
  });
}

export function applyRecursionFlagsToRowInputs(domInputs, entryData) {
  let recursionInputIndex = 0;
  for (const { value } of ENTRY_MANAGER_RECURSION_OPTIONS) {
    if (domInputs[recursionInputIndex]) domInputs[recursionInputIndex].checked = entryData[value];
    recursionInputIndex++;
  }
}

/** The camelCase entry fields represented by the recursion checkboxes. */
export const RECURSION_ENTRY_FIELDS = ENTRY_MANAGER_RECURSION_OPTIONS.map((o) => o.value);
