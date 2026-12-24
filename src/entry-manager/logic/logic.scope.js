import { getFolderBookNames } from '../../book-browser/book-list/book-folders/book-folders.lorebook-folders.js';

// Remember what the user opened, independently of the current set of matches.
// In particular, an empty folder must never fall back to all active books.
export function resolveManagerBooks({ book, folderName }, visible, cache, panel) {
  const eligible = (name) => Object.hasOwn(cache, name) && !panel?.isPrimaryBookHidden?.(name);
  if (book) return eligible(book) ? [book] : [];
  const names = new Set(visible);
  const candidates = folderName ? getFolderBookNames(cache, folderName).filter(name => names.has(name)) : [...names];
  return candidates.filter(eligible).sort();
}

export const entryManagerRowKey = (row) => JSON.stringify([row.getAttribute('data-book'), row.getAttribute('data-uid')]);

// Live for one open manager only. Keep a draft until the field's change
// handler commits it. Replacing a table must never dispatch input or change.
export function createScopeMemory() {
  const selections = new Map();
  let selectNew = true;
  const drafts = new Map();
  const track = ({ target, type }) => {
    if (!target.matches('input[type="text"], input[type="number"]')) return;
    const cell = target.closest('td[data-col]');
    if (!cell) return;
    const key = entryManagerRowKey(cell.closest('tr'));
    if (type === 'change') {
      drafts.get(key)?.delete(cell.dataset.col);
      if (!drafts.get(key)?.size) drafts.delete(key);
    } else {
      if (!drafts.has(key)) drafts.set(key, new Map());
      drafts.get(key).set(cell.dataset.col, { name: target.name, value: target.value });
    }
  };
  return {
    watch(tbody, isCurrent) {
      const guard = (event) => {
        if (!isCurrent() || !tbody.isConnected) return event.stopImmediatePropagation();
        if (event.type !== 'click') track(event);
      };
      for (const type of ['input', 'change', 'click']) tbody.addEventListener(type, guard, true);
    },
    capture(rows, isSelected) {
      for (const row of rows) {
        const key = entryManagerRowKey(row);
        selections.set(key, isSelected(row));
      }
      // A partial selection should never expand to previously unseen books.
      selectNew = ![...selections.values()].includes(false);
    },
    restore(row, setSelected, setFilter, scriptMatches) {
      const key = entryManagerRowKey(row);
      if (!(selections.get(key) ?? selectNew)) setSelected(row, false);
      // User scripts may have side effects. Keep untested rows out of bulk
      // edits until the user reruns the filter or explicitly clears it.
      if (scriptMatches && !scriptMatches.has(key)) setFilter(row, 'stwidFilterScript', true);
      for (const [col, { name, value }] of drafts.get(key) ?? []) {
        const input = row.stwidHydrateCell(col)?.querySelector('input');
        if (input?.name === name) input.value = value;
      }
    },
  };
}
