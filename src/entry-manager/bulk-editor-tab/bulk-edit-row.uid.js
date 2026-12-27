import { maybeYieldToEventLoop } from '../../shared/utils.js';
import {
  BULK_APPLY_BATCH_SIZE,
  APPLY_DIRTY_CLASS,
  createLabeledBulkContainer,
  createApplyButton,
  buildPersistedNumberInput,
  getSafeTbodyRows,
  getBulkTargets,
  isBulkTargetCurrent,
  saveUpdatedBooks,
  withApplyButtonLock,
} from './bulk-edit-row.helpers.js';
import { remapEntryUidsInOriginalData } from '../../shared/original-data.js';
import { remapCharacterFilterCells } from '../table/table.body.character-filter.js';
import { notifyEntryUidsRemapped } from '../../shared/wi-update-handler.js';

const MAX_UID_INPUT = '100000';
const UID_START_STORAGE_KEY = 'stwid--uid-start';

export function groupTargetsByBook(targets) {
  const byBook = new Map();
  for (const target of targets) {
    if (!byBook.has(target.bookName)) {
      byBook.set(target.bookName, []);
    }
    byBook.get(target.bookName).push(target);
  }
  return byBook;
}

export function findUidCollisions(byBook, cache, startValue) {
  const collisions = [];
  for (const [bookName, bookTargets] of byBook) {
    const selectedOldUids = new Set(bookTargets.map((target) => target.uid));
    const retainedUids = new Set(
      Object.keys(cache?.[bookName]?.entries ?? {}).filter((uid) => !selectedOldUids.has(uid)),
    );
    const collidingUids = [];
    for (let i = 0; i < bookTargets.length; i++) {
      const newUid = String(startValue + i);
      if (retainedUids.has(newUid)) {
        collidingUids.push(newUid);
      }
    }
    if (collidingUids.length > 0) {
      collisions.push({ bookName, collidingUids });
    }
  }
  return collisions;
}

// Exported for tests only — the UID write path is the one place where a wrong
// key silently destroys an entry, so it is covered directly. Callers inside the
// extension still go through createRunApplyUid(), which refuses on collisions.
export async function rebuildBookUids(byBook, cache, startValue, dom, saveBook) {
  for (const [bookName, bookTargets] of byBook) {
    if (!cache[bookName] || dom?.order?.canSaveBook?.(bookName) === false) return false;
    const selectedOldUids = new Set(bookTargets.map((target) => target.uid));
    const existingEntries = cache[bookName].entries;
    const freshEntries = {};
    for (const [uid, entryData] of Object.entries(existingEntries)) {
      if (!selectedOldUids.has(uid)) {
        freshEntries[uid] = entryData;
      }
    }
    // Collected rather than mirrored per entry: a renumber can move one
    // selected entry onto another selected entry's old uid, so the shadow copy
    // has to be repointed in one pass at the end, never entry by entry.
    const uidMap = new Map();
    const stagedEntries = [];
    for (let i = 0; i < bookTargets.length; i++) {
      const { entryData } = bookTargets[i];
      const newUid = startValue + i;
      uidMap.set(entryData.uid, newUid);
      stagedEntries.push([newUid, entryData]);
      if ((i + 1) % BULK_APPLY_BATCH_SIZE === 0) await maybeYieldToEventLoop(i, BULK_APPLY_BATCH_SIZE);
    }
    // Stage with yields, then publish identities atomically. A concurrent lazy
    // browser render must never see old cache keys containing already-new UIDs.
    if (dom?.order?.canSaveBook?.(bookName) === false || cache[bookName].entries !== existingEntries ||
        findUidCollisions(new Map([[bookName, bookTargets]]), cache, startValue).length ||
        bookTargets.some(target => !isBulkTargetCurrent(target, cache))) return false;
    for (const [newUid, entryData] of stagedEntries) {
      entryData.uid = newUid;
      freshEntries[String(newUid)] = entryData;
    }
    cache[bookName].entries = freshEntries;
    remapEntryUidsInOriginalData(cache[bookName], uidMap);
    // Repoint all keys together: a selected UID can move onto another selected
    // entry's former UID. Incremental delete-and-insert would lose that row.
    const remapRows = (rows) => {
      if (!rows) return;
      const moved = [...uidMap].map(([oldUid, newUid]) => [newUid, rows[oldUid]]);
      for (const oldUid of uidMap.keys()) delete rows[oldUid];
      for (const [uid, row] of moved) {
        if (!row) continue;
        rows[uid] = row;
        row.stwidRemapUid?.(uid);
        row.root?.setAttribute?.('data-uid', uid);
      }
    };
    remapRows(dom?.order?.entries?.[bookName]);
    remapRows(cache[bookName].dom?.entry);
    remapCharacterFilterCells(bookName, uidMap);
    dom?.order?.model?.remap(bookName, uidMap);
    // Start saving this book before a notification or the next book can yield.
    await Promise.all([saveBook?.(bookName), notifyEntryUidsRemapped(bookName, uidMap)]);
  }
}

function createRunApplyUid({
  dom,
  cache,
  isEntryManagerRowSelected,
  saveWorldInfo,
  buildSavePayload,
  applyUid,
}) {
  return async function runApplyUid() {
    const applyButton = typeof applyUid === 'function' ? applyUid() : applyUid;
    await withApplyButtonLock(applyButton, async () => {
      const startValue = Number.parseInt(dom.order.uid.start.value, 10);
      if (!Number.isInteger(startValue) || startValue < 0) {
        toastr.warning('Start must be a whole number of 0 or greater.');
        return;
      }

      const rows = getSafeTbodyRows(dom);
      if (!rows) return;

      const targets = getBulkTargets(rows, cache, isEntryManagerRowSelected);
      if (targets.length === 0) return;

      const byBook = groupTargetsByBook(targets);

      const collisions = findUidCollisions(byBook, cache, startValue);
      if (collisions.length > 0) {
        const details = collisions
          .map(
            ({ bookName, collidingUids }) =>
              `in "${bookName}" these UIDs are already used by unselected entries: ${collidingUids.join(', ')}`,
          )
          .join('; ');
        toastr.warning(`Cannot renumber: ${details}.`);
        return;
      }

      let allSaved = true;
      const completed = await rebuildBookUids(byBook, cache, startValue, dom, async (bookName) => {
        const { failedBooks } = await saveUpdatedBooks([bookName], saveWorldInfo, buildSavePayload);
        if (failedBooks.length) allSaved = false;
      });
      if (completed !== false && allSaved) applyButton.classList.remove(APPLY_DIRTY_CLASS);
    });
  };
}

export function buildBulkUidSection({
  dom,
  cache,
  isEntryManagerRowSelected,
  saveWorldInfo,
  buildSavePayload,
  applyRegistry,
}) {
  const uidContainer = createLabeledBulkContainer(
    'uid',
    'UID',
    'Renumber the UIDs of the selected entries sequentially, in table order, starting from the Start value. Blocked if it would duplicate an existing UID.',
  );

  let applyUid;
  const runApplyUid = createRunApplyUid({
    dom,
    cache,
    isEntryManagerRowSelected,
    saveWorldInfo,
    buildSavePayload,
    applyUid: () => applyUid,
  });

  applyUid = createApplyButton('Renumber selected entries’ UIDs', runApplyUid, applyRegistry, {
    registerInApplyAll: false,
  });

  const markApplyButtonDirty = () => applyUid.classList.add(APPLY_DIRTY_CLASS);
  const { label: startLabel, inputEl: startInputEl } = buildPersistedNumberInput({
    labelText: 'Start',
    tooltipText: 'Starting UID value',
    storageKey: UID_START_STORAGE_KEY,
    defaultValue: '1',
    minValue: '0',
    maxValue: MAX_UID_INPUT,
    onDirty: markApplyButtonDirty,
  });
  dom.order.uid = { start: startInputEl };
  uidContainer.append(startLabel);

  uidContainer.append(applyUid);
  return uidContainer;
}
