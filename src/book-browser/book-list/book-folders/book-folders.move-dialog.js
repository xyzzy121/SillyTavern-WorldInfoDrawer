import { mobileButton, openMobileSheet } from '../../../shared/mobile-sheet.js';
import { createFolderAssignmentBatch, sameFolder } from './book-folders.bulk-selection.js';
import {
  getFolderFromMetadata, getFolderRegistry, registerFolderName, validateFolderName,
} from './book-folders.lorebook-folders.js';

const folderNames = cache => {
  const unique = new Map();
  // With grouping disabled only the metadata may know about an imported folder.
  const names = [...getFolderRegistry(),
    ...Object.values(cache).map(book => getFolderFromMetadata(book.metadata))];
  for (const name of names) {
    if (name && !unique.has(name.toLowerCase())) unique.set(name.toLowerCase(), name);
  }
  return [...unique.values()].sort((a, b) => a.localeCompare(b));
};

const field = (type, label, className) => {
  const input = document.createElement('input');
  input.type = type;
  input.placeholder = label;
  input.setAttribute('aria-label', label);
  input.className = 'text_pole ' + className;
  return input;
};

const folderErrors = {
  empty: 'Enter a folder name.',
  invalid: 'Folder names cannot contain “/”.',
  duplicate: 'That folder already exists. Choose it from the list.',
  storage: 'The folder could not be saved in browser storage.',
};

function makeReview(entries, failed) {
  const list = document.createDocumentFragment();
  for (const { name, folder, already, hidden } of entries) {
    const row = document.createElement('li');
    const source = document.createElement('small');
    source.className = 'stwid--move-source';
    source.textContent = source.title = folder || 'No folder';
    row.append(name, source);
    const flags = [failed.has(name) && 'Save failed', already && 'Already here', hidden && 'Hidden by filters']
      .filter(Boolean);
    if (flags.length) {
      const note = document.createElement('small');
      if (failed.has(name)) note.className = 'stwid--move-failed';
      note.textContent = flags.join(' · ');
      row.append(note);
    }
    list.append(row);
  }
  return list;
}

export function openMoveBooks({
  owner, trigger, selection, actions, destination, onClose, onSaving, onComplete,
}) {
  let saving = false;
  let controller;
  openMobileSheet({
    owner, trigger, title: 'Move lorebooks', kind: 'move-books', adaptive: true,
    canDismiss: () => !saving,
    build({ body, footer, close, signal, dismiss, dialog }) {
      const choices = document.createElement('fieldset');
      const legend = document.createElement('legend');
      legend.textContent = 'Destination';
      const search = field('search', 'Search folders', 'stwid--folder-search');
      const list = document.createElement('div');
      list.className = 'stwid--move-folders';
      const input = field('text', 'New folder name', 'stwid--new-folder-name');
      const error = document.createElement('div');
      error.className = 'stwid--folder-error';
      error.setAttribute('role', 'alert');
      const create = mobileButton('', '', 'stwid--move-create', () => {
        creating = !creating;
        if (!failed.size) status.textContent = '';
        update();
        (creating ? input : search).focus();
      });
      const review = document.createElement('details');
      review.className = 'stwid--move-review';
      const expand = document.createElement('summary');
      expand.textContent = 'Review selected lorebooks';
      const contents = document.createElement('ul');
      review.append(expand, contents);
      const stats = document.createElement('div');
      stats.className = 'stwid--move-stats';
      const target = document.createElement('strong');
      const totals = document.createElement('div');
      stats.append(target, totals);
      const status = document.createElement('div');
      status.className = 'stwid--move-status';
      status.setAttribute('role', 'status');
      status.tabIndex = -1;
      const cancel = mobileButton('Cancel', '', 'stwid--move-cancel', close);
      const move = mobileButton('Move', '', 'stwid--move-confirm', submit);
      choices.append(legend, search, list, create, input, error);
      body.append(choices, stats, review);
      footer.append(status, cancel, move);
      let paused = false;
      let folders = folderNames(actions.cache);
      let creating = !folders.length;
      let picked = destination && folders.find(name => sameFolder(name, destination));
      let failed = new Set();
      let entries = [];

      function renderFolders() {
        const query = search.value.toLowerCase();
        const options = document.createDocumentFragment();
        for (const name of folders) {
          if (!name.toLowerCase().includes(query)) continue;
          const label = document.createElement('label');
          const radio = document.createElement('input');
          radio.type = 'radio';
          radio.name = 'stwid--destination-folder';
          radio.value = name;
          radio.checked = picked === name;
          const text = document.createElement('span');
          text.textContent = text.title = name;
          label.append(radio, text);
          options.append(label);
        }
        if (!options.childElementCount) options.append('No matching folders.');
        list.replaceChildren(options);
        list.scrollTop = 0;
      }

      function refreshChoices() {
        const next = folderNames(actions.cache);
        if (next.length === folders.length && next.every((name, i) => folders[i] === name)) return;
        folders = next;
        renderFolders();
      }

      function validate() {
        const { normalized, isValid } = validateFolderName(input.value);
        if (!normalized) return 'empty';
        if (!isValid) return 'invalid';
        if (folders.some(name => sameFolder(name, normalized))) return 'duplicate';
        return null;
      }

      function summary() {
        const issue = creating && validate();
        const folder = creating ? input.value.trim() : picked;
        error.textContent = issue && input.value ? folderErrors[issue] : '';
        input.setAttribute('aria-invalid', String(Boolean(error.textContent)));
        const already = creating ? 0 : entries.filter(item => item.already).length;
        const moving = entries.length - already;
        const valid = Boolean(folder && !issue);
        target.textContent = target.title = valid ? 'To “' + folder + '”' : 'Choose a destination';
        totals.textContent = [`${entries.length} selected`,
          valid && `${moving} will move`, already && `${already} already here`,
          selection.hiddenCount && `${selection.hiddenCount} hidden`].filter(Boolean).join(' · ');
        move.disabled = paused || saving || !valid || !moving;
        if (already && !moving) move.textContent = 'Already in folder';
        else if (failed.size && !creating && sameFolder(picked, destination)) move.textContent = 'Retry selected';
        else move.textContent = moving === 1 ? 'Move 1 book' : `Move ${moving} books`;
      }

      function update() {
        if (signal.aborted || saving) return;
        search.hidden = list.hidden = creating;
        input.hidden = !creating;
        create.hidden = !folders.length;
        create.setAttribute('aria-pressed', String(creating));
        create.textContent = creating ? 'Choose existing folder' : 'New folder';
        entries = Array.from(selection.selected, name => {
          const folder = getFolderFromMetadata(actions.cache[name]?.metadata);
          return { name, folder, already: !creating && sameFolder(folder, picked), hidden: !selection.matches.has(name) };
        });
        summary();
        if (review.open) contents.replaceChildren(makeReview(entries, failed));
      }

      function lock(value) {
        saving = value;
        dialog.setAttribute('aria-busy', String(value));
        // Keep Escape in the dialog. Disabling the focused submit button
        // would otherwise move focus to the host's drawer shortcuts.
        if (value) {
          status.textContent = 'Preparing to move lorebooks…';
          status.focus({ preventScroll: true });
        }
        choices.disabled = dismiss.disabled = cancel.disabled = move.disabled = value;
        onSaving(value, picked);
      }

      function report(result) {
        failed = new Set(result.failed.filter(name => selection.selected.has(name)));
        const counts = `${result.moved.length} moved, ${result.skipped.length} skipped, ${result.failed.length} failed.`;
        const warning = result.blocked || result.refreshDeferred
          ? 'Save or discard your edits before continuing.'
          : result.refreshError ? 'Refresh the Drawer to see saved changes.' : '';
        if (!selection.selected.size) {
          if (warning || result.failed.length) toastr.warning([counts, warning].filter(Boolean).join(' '));
          else toastr.success(counts);
          close();
          onComplete();
          return;
        }
        status.textContent = [counts, warning].filter(Boolean).join(' ');
        if (failed.size) {
          review.open = true;
          expand.textContent = 'Review remaining lorebooks';
        }
      }

      async function submit() {
        if (saving || paused || move.disabled || !selection.selected.size) return;
        if (actions.isDirtyCheck()) {
          status.textContent = 'Save or discard your entry edits before moving books.';
          return;
        }
        refreshChoices();
        if (creating) {
          const issue = validate();
          if (issue) {
            summary();
            error.textContent = folderErrors[issue];
            return;
          }
          const result = registerFolderName(input.value);
          if (!result.ok) {
            error.textContent = folderErrors[result.reason];
            return;
          }
          picked = result.folder;
          creating = false;
          search.value = '';
          folders = folderNames(actions.cache);
          renderFolders();
        } else if (!folders.includes(picked)) {
          picked = null;
          creating = !folders.length;
          update();
          status.textContent = 'Choose another folder. This one is no longer available.';
          return;
        }
        const batch = createFolderAssignmentBatch({
          ...actions, folderName: picked, selection,
          isCurrent: () => !signal.aborted,
          onProgress: (n, total) => { status.textContent = `Moving ${n} of ${total} lorebooks…`; },
        });
        destination = picked;
        lock(true);
        let result;
        try {
          result = await batch.submit();
        } catch (reason) {
          console.error('[STWID] Could not finish moving books.', reason);
          status.textContent = 'Could not finish moving books. Check the remaining selection.';
        } finally {
          if (!signal.aborted) lock(false);
        }
        if (signal.aborted) return;
        if (result) report(result);
        if (signal.aborted) return;
        update();
        if (failed.size) review.scrollIntoView({ block: 'start' });
        (move.disabled ? cancel : move).focus({ preventScroll: true });
      }

      list.addEventListener('change', event => {
        picked = event.target.value;
        if (!failed.size) status.textContent = '';
        update();
      });
      input.addEventListener('input', summary);
      search.addEventListener('input', renderFolders);
      review.addEventListener('toggle', () => {
        if (review.open) {
          contents.replaceChildren(makeReview(entries, failed));
          // Show a short review in full, or start at the first book if the
          // whole selection cannot fit above the fixed action buttons.
          const bounds = review.getBoundingClientRect();
          const viewport = body.getBoundingClientRect();
          body.scrollTop += Math.max(0, Math.min(bounds.bottom - viewport.bottom, bounds.top - viewport.top));
        } else contents.replaceChildren();
      });
      signal.addEventListener('abort', onClose, { once: true });
      controller = {
        pause() {
          paused = true;
          move.disabled = true;
        },
        update() {
          paused = false;
          refreshChoices();
          if (!folders.includes(picked)) picked = null;
          if (!folders.length) creating = true;
          update();
        },
      };
      renderFolders();
      update();
    },
  });
  return controller;
}
