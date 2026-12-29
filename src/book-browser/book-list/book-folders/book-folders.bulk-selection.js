import { getFolderFromMetadata } from './book-folders.lorebook-folders.js';

export const sameFolder = (left, right) =>
  typeof left === 'string' && typeof right === 'string' && left.toLowerCase() === right.toLowerCase();

// Names are identities, never normalized or used as selectors/HTML.
export function createFolderBookSelection({ folderName, getWorldNames, cache, isPrimaryBookHidden }) {
  const selected = new Set();
  const names = [...new Set(getWorldNames())].sort((a, b) => a.localeCompare(b));
  const getEntry = (name) => {
    const available = Object.hasOwn(cache, name);
    const folder = available ? getFolderFromMetadata(cache[name]?.metadata) : null;
    return { name, folder, available, inDestination: sameFolder(folder, folderName) };
  };
  const entries = (query = '') => {
    const search = query.toLowerCase();
    return names.filter((name) => !isPrimaryBookHidden?.(name)).map(getEntry).filter(({ name, folder }) =>
      name.toLowerCase().includes(search) || (folder ?? '').toLowerCase().includes(search));
  };
  const select = (name, checked) => {
    if (!names.includes(name) || isPrimaryBookHidden?.(name)) return;
    const entry = getEntry(name);
    if (checked && entry.available && !entry.inDestination) selected.add(name);
    else selected.delete(name);
  };
  return {
    entries,
    selected,
    discard: name => selected.delete(name),
    select,
    removeHiddenSelections() {
      for (const name of selected) {
        if (isPrimaryBookHidden?.(name)) selected.delete(name);
      }
    },
    selectVisible(query) {
      for (const entry of entries(query)) {
        if (entry.available && !entry.inDestination) selected.add(entry.name);
      }
    },
    clear: () => selected.clear(),
  };
}

export function createFolderAssignmentBatch({
  folderName, selection, getWorldNames, cache, setBookFolder, refreshList, isPrimaryBookHidden,
  isDirtyCheck = () => false, isCurrent = () => true, onProgress,
}) {
  let busy = false;
  // Also run this guard inside the book's save queue. A previous write or
  // a slow load can give a different character time to become active.
  const check = (name, metadata, live) => {
    if (!isCurrent() || isDirtyCheck()) return 'blocked';
    if (!selection.selected.has(name) || isPrimaryBookHidden?.(name) ||
        !(live ? live.has(name) : getWorldNames().includes(name)) ||
        sameFolder(getFolderFromMetadata(metadata), folderName)) {
      return 'skipped';
    }
    return null;
  };
  return {
    get busy() { return busy; },
    async submit() {
      if (busy) return null;
      const result = { moved: [], skipped: [], failed: [], blocked: false, refreshDeferred: false, refreshError: null };
      if (!isCurrent()) return null;
      if (isDirtyCheck()) {
        result.blocked = true;
        return result;
      }
      busy = true;
      let attempted = false;
      try {
        const selectedNames = [];
        const live = new Set(getWorldNames());
        for (const name of selection.selected) {
          if (check(name, cache[name]?.metadata, live) === 'skipped') {
            selection.discard(name);
            result.skipped.push(name);
          } else selectedNames.push(name);
        }
        for (const [index, name] of selectedNames.entries()) {
          const guard = (metadata) => check(name, metadata);
          const reason = guard(cache[name]?.metadata);
          if (reason === 'blocked') {
            result.blocked = true;
            break;
          }
          if (reason === 'skipped') {
            selection.discard(name);
            result.skipped.push(name);
            continue;
          }
          onProgress?.(index + 1, selectedNames.length);
          attempted = true;
          try {
            const saved = await setBookFolder(name, folderName, { guard });
            if (saved?.error === 'blocked') {
              result.blocked = true;
              break;
            }
            if (saved?.error === 'skipped') {
              selection.discard(name);
              result.skipped.push(name);
            } else if (saved === false || saved?.ok === false) {
              result.failed.push(name);
            } else {
              selection.discard(name);
              result.moved.push(name);
            }
          } catch (error) {
            console.warn('[STWID] Failed to add lorebook to folder.', { name, folderName, error });
            result.failed.push(name);
          }
        }
        if (attempted && isCurrent()) {
          // Refreshing rebuilds the editor; never discard a draft created while saving.
          if (isDirtyCheck()) result.refreshDeferred = true;
          else {
            try { await refreshList?.(); }
            catch (error) { result.refreshError = error; }
          }
        }
        return result;
      } finally {
        busy = false;
      }
    },
  };
}
