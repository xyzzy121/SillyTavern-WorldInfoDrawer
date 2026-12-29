import { mirrorEntryFieldsToOriginalData } from '../../shared/original-data.js';

import { beginEntryNavigation } from '../../shared/entry-navigation.js';
import { applyEntryToggleA11y, syncEntryToggleChecked } from '../../shared/entry-toggle-a11y.js';

let context = null;

// Cache only the inert, host-derived shell. A clone never carries another
// entry's UID, labels, selection, listeners or pending state. Retry when
// either host template was unavailable during early startup.
let rowTemplate;
function createRowShell() {
  if (rowTemplate) {
    const entry = rowTemplate.cloneNode(true);
    const controls = entry.children[2].children;
    return { entry, isEnabled: controls[0], strategySelect: controls[1] };
  }
  const div = className => {
    const node = document.createElement('div');
    node.className = className;
    return node;
  };
  const entry = div('stwid--entry');
  entry.setAttribute('role', 'listitem');
  const selector = div('stwid--selector');
  selector.title = 'Select entry';
  selector.setAttribute('role', 'checkbox');
  selector.setAttribute('aria-checked', 'false');
  selector.setAttribute('aria-label', 'Select entry');
  selector.tabIndex = 0;
  selector.append(div('stwid--icon fa-solid fa-square'));
  const body = div('stwid--body');
  body.append(div('stwid--comment'), div('stwid--key'));
  const status = div('stwid--status');
  const isEnabled = document.querySelector('#entry_edit_template [name="entryKillSwitch"]')?.cloneNode(true);
  if (isEnabled) {
    isEnabled.classList.add('stwid--enabled');
    isEnabled.title = 'Enable/disable this entry';
    isEnabled.setAttribute('aria-label', 'Enable or disable this entry');
    status.append(isEnabled);
  }
  const strategySelect = document.querySelector('#entry_edit_template [name="entryStateSelector"]')?.cloneNode(true);
  if (strategySelect) {
    strategySelect.classList.add('stwid--strategy');
    strategySelect.title = 'Entry strategy';
    strategySelect.setAttribute('aria-label', 'Entry strategy');
    status.append(strategySelect);
  }
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'stwid--entry-more stwid--touch-button fa-solid fa-ellipsis-vertical';
  more.setAttribute('aria-label', 'More entry actions');
  more.setAttribute('aria-haspopup', 'dialog');
  entry.append(selector, body, status, more);
  if (isEnabled && strategySelect) rowTemplate = entry.cloneNode(true);
  return { entry, isEnabled, strategySelect };
}

export const setWorldEntryContext = (value) => {
  context = value;
};

export const entryState = function (entry) {
  if (entry.constant === true) {
    return 'constant';
  } else if (entry.vectorized === true) {
    return 'vectorized';
  } else {
    return 'normal';
  }
};

function buildSelectionHelpToast() {
  const help = document.createElement('ul');
  help.classList.add('stwid--help-toast');
  const lines = [
    'Hold [SHIFT] while clicking to select a range of entries',
    'Drag the selected entries onto another book to move them to that book',
    'Hold [CTRL] while dragging entries to copy them to the targeted book',
    'Hold [CTRL] while dragging entries onto the same book to duplicate them',
    'Press [DEL] to delete the selected entries',
  ];
  for (const line of lines) {
    const li = document.createElement('li');
    li.textContent = line;
    help.append(li);
  }
  return help;
}

// Keep membership checks constant-time when a large selection remounts.
// Replacing the array (failed moves, UID remaps, host deletion) invalidates it.
const selectionSets = new WeakMap();
const selectedUids = () => {
  const list = context.selectList;
  if (!selectionSets.has(list)) selectionSets.set(list, new Set(list));
  return selectionSets.get(list);
};

export function selectEntryRange(startUid, endUid, world, matches = null) {
  const { order, positions } = world.rowRender;
  const start = positions?.get(String(startUid));
  const end = positions?.get(String(endUid));
  if (start == null || end == null) return;
  const selected = selectedUids();
  for (let i = Math.min(start, end); i <= Math.max(start, end); i++) {
    const uid = order[i];
    if (selected.has(uid) || (matches && !matches(uid))) continue;
    const row = world.dom.entry[uid]?.root;
    if (row) context.selectAdd(row);
    context.selectList.push(uid);
    selected.add(uid);
  }
}

const liveEntry = (name, row) => {
  const world = context.cache[name];
  const uid = row.dataset.uid;
  return world?.dom?.entry?.[uid]?.root === row ? world.entries[uid] : null;
};

// A collapse, search or mode switch can evict the row during a queued save.
// Keep the lock on the entry and reconcile only the live controls on failure.
const savingEntries = new WeakSet();

function applyEnabledIcon(toggle, disabled) {
  if (!toggle) return;
  toggle.classList.toggle('fa-toggle-off', Boolean(disabled));
  toggle.classList.toggle('fa-toggle-on', !Boolean(disabled));
  syncEntryToggleChecked(toggle);
}

function wireEntrySelector(entry, name) {
  const selectorButton = entry.children[0];
  selectorButton.addEventListener('keydown', evt => {
    if (evt.key !== 'Enter' && evt.key !== ' ') return;
    evt.preventDefault();
    evt.stopPropagation();
    if (!evt.repeat) selectorButton.click();
  });
  selectorButton.addEventListener('click', (evt) => {
    const selection = context.dom?.mobileSelection;
    const rowUid = entry.dataset.uid;
    evt.preventDefault();
    evt.stopPropagation();
    if (selection?.busy || !liveEntry(name, entry) ||
        (context.selectFrom !== null && context.selectFrom !== name)) return;
    const touchRange = selection?.consumeRange();
    if (context.selectLast != null && (evt.shiftKey || touchRange)) {
      selectEntryRange(context.selectLast, rowUid, context.cache[name],
        touchRange ? uid => selection.matches(name, uid) : null);
      context.selectLast = rowUid;
      selection?.update();
      return;
    }

    if (context.selectFrom === null) {
      context.selectFrom = name;
      context.selectList = [];
      if (!selection?.mobile) {
        context.selectToast = toastr.info($(buildSelectionHelpToast()), 'WorldInfo Drawer', {
          timeOut: 0,
          extendedTimeOut: 0,
          escapeHtml: false,
        });
      }
    }

    if (selectedUids().delete(rowUid)) {
      context.selectRemove(entry);
      context.selectList.splice(context.selectList.indexOf(rowUid), 1);
      if (context.selectLast === rowUid && !selection?.mobile) context.selectLast = null;
      if (selection?.mobile) context.selectLast = rowUid;
      selection?.update();
      if (context.selectList.length === 0) {
        context.selectEnd();
      }
      return;
    }

    context.selectAdd(entry);
    selectedUids().add(rowUid);
    context.selectList.push(rowUid);
    context.selectLast = rowUid;
    selection?.update();
  });
}

function wireEntryStatusControls({ entry, isEnabled, strategySelect }, entryName, worldEntry) {
  const status = entry.children[2];
  status.addEventListener('click', (evt) => {
    evt.stopPropagation();
  });

  const markSaving = (cachedEntry, saving) => {
    if (saving) savingEntries.add(cachedEntry);
    else savingEntries.delete(cachedEntry);
    entry.stwidSaving = saving;
    if (!saving) context.cache[entryName]?.rowRender?.window?.schedule();
  };
  const saveEntryState = () =>
    typeof context.enqueueEntryStateSave === 'function'
      ? context.enqueueEntryStateSave(entryName)
      : context.saveWorldInfo(entryName, context.buildSavePayload(entryName), true);

  if (isEnabled) {
    applyEnabledIcon(isEnabled, worldEntry.disable);
    isEnabled.addEventListener('click', async () => {
      const cachedEntry = liveEntry(entryName, entry);
      if (!cachedEntry || entry.stwidSaving || savingEntries.has(cachedEntry)) return;
      const prevDisabled = cachedEntry.disable;
      const nextDisabled = !prevDisabled;
      cachedEntry.disable = nextDisabled;
      mirrorEntryFieldsToOriginalData(context.cache[entryName], cachedEntry, ['disable']);
      applyEnabledIcon(isEnabled, nextDisabled);
      markSaving(cachedEntry, true);
      isEnabled.disabled = true;
      try {
        await saveEntryState();
      } catch {
        const current = context.cache[entryName];
        if (current?.entries?.[cachedEntry.uid] === cachedEntry && cachedEntry.disable === nextDisabled) {
          cachedEntry.disable = prevDisabled;
          mirrorEntryFieldsToOriginalData(current, cachedEntry, ['disable']);
          applyEnabledIcon(current.dom.entry[cachedEntry.uid]?.isEnabled, prevDisabled);
        }
        toastr.error('Failed to save entry state. Changes were not persisted.');
      } finally {
        markSaving(cachedEntry, false);
        isEnabled.disabled = false;
      }
    });
    applyEntryToggleA11y(isEnabled);
  }

  if (strategySelect) {
    strategySelect.value = entryState(worldEntry);
    strategySelect.addEventListener('change', async () => {
      const cachedEntry = liveEntry(entryName, entry);
      if (!cachedEntry || entry.stwidSaving || savingEntries.has(cachedEntry)) return;
      const prevConstant = cachedEntry.constant;
      const prevVectorized = cachedEntry.vectorized;
      switch (strategySelect.value) {
        case 'constant': {
          cachedEntry.constant = true;
          cachedEntry.vectorized = false;
          break;
        }
        case 'normal': {
          cachedEntry.constant = false;
          cachedEntry.vectorized = false;
          break;
        }
        case 'vectorized': {
          cachedEntry.constant = false;
          cachedEntry.vectorized = true;
          break;
        }
      }
      mirrorEntryFieldsToOriginalData(context.cache[entryName], cachedEntry, [
        'constant',
        'vectorized',
      ]);
      const strategy = strategySelect.value;
      markSaving(cachedEntry, true);
      strategySelect.disabled = true;
      try {
        await saveEntryState();
      } catch {
        const current = context.cache[entryName];
        if (current?.entries?.[cachedEntry.uid] === cachedEntry && entryState(cachedEntry) === strategy) {
          cachedEntry.constant = prevConstant;
          cachedEntry.vectorized = prevVectorized;
          mirrorEntryFieldsToOriginalData(current, cachedEntry, ['constant', 'vectorized']);
          const select = current.dom.entry[cachedEntry.uid]?.strategy;
          if (select) select.value = entryState(cachedEntry);
        }
        toastr.error('Failed to save entry strategy. Changes were not persisted.');
      } finally {
        markSaving(cachedEntry, false);
        strategySelect.disabled = false;
      }
    });
  }
}

function attachEntryInteractionHandlers({ entry, entryName }) {
  const open = async (navigation) => {
    if (!liveEntry(entryName, entry)) return false;
    const book = context.cache[entryName];
    const uid = entry.dataset.uid;
    const ownsNavigation = !navigation;
    navigation ??= beginEntryNavigation();
    try {
      // Clicking immediately after an inline save can overlap the host
      // acknowledgement. Retry the new map once, just like a direct jump.
      for (let attempt = 0; attempt < 2; ++attempt) {
        const entries = book.entries;
        if (!entries[uid] || !navigation.isCurrent() || context.cache[entryName] !== book ||
            entry.dataset.uid !== uid) return false;
        const opened = await context.editorPanel.openEntryEditor({
          entry: entries[uid],
          entryDom: entry,
          name: entryName,
          navigation,
          isTokenCurrent: navigation.isCurrent,
        });
        if (opened || book.entries === entries) return opened;
      }
      return false;
    } finally {
      if (ownsNavigation) navigation.finish();
    }
  };
  entry.stwidOpenEntry = open;
  entry.addEventListener('click', evt => {
    const selection = context.dom?.mobileSelection;
    if (selection?.mobile) {
      if (selection.busy) return;
      const select = () => entry.children[0].click();
      if (context.selectFrom != null) return select();
      const trigger = entry.children[3];
      if (trigger.contains(evt.target)) {
        const data = liveEntry(entryName, entry);
        if (!data) return;
        selection.openEntryActions({
          entry, trigger, select, edit: () => void open(),
          strategy: context.cache[entryName].dom.entry[entry.dataset.uid].strategy,
          title: data.comment || data.key?.join(', ') || 'Entry ' + entry.dataset.uid,
        });
        return;
      }
    }
    void open();
  });

  entry.addEventListener('pointerdown', (evt) => {
    if (evt.button !== 0 || evt.pointerType === 'touch') return;
    if (context.selectFrom !== entryName) return;
    if (!context.selectList?.includes?.(entry.dataset.uid)) return;
    entry.setAttribute('draggable', 'true');
  });
}

export const renderEntry = (worldEntry, name, before = null, options = {}) => {
  // Demand rendering builds a private row set and publishes it atomically.
  // Event handlers still resolve saved data through the canonical cache.
  const world = options.world ?? context.cache[name];
  const rowUid = String(worldEntry.uid);
  const shell = createRowShell();
  const { entry, isEnabled, strategySelect } = shell;
  const [comment, key] = entry.children[1].children;
  world.dom.entry[worldEntry.uid] = { root: entry, comment, key, isEnabled, strategy: strategySelect };
  comment.textContent = worldEntry.comment;
  key.textContent = worldEntry.key.join(', ');
  entry.dataset.uid = rowUid;
  entry.addEventListener('selectstart', (evt) => evt.preventDefault());
  entry.addEventListener('dragstart', (evt) => {
    if (context.selectFrom !== name || !selectedUids().has(entry.dataset.uid) || !liveEntry(name, entry)) {
      evt.preventDefault();
      return;
    }
    context.dom.books.classList.add('stwid--state-dragging');
    context.dom.books.stwidDragEntryBook = name;
    context.dom.books.stwidDragEntry = entry;
    evt.dataTransfer.setData('text/plain', entry.textContent);
  });
  entry.addEventListener('dragend', () => {
    context.dom.books.stwidDragEntryBook = null;
    context.dom.books.stwidDragEntry = null;
    context.cache[name]?.rowRender?.window?.schedule();
    context.dom.books.classList.remove('stwid--state-dragging');
    void context.updateEntryDemand?.();
  });
  wireEntrySelector(entry, name);
  wireEntryStatusControls(shell, name, worldEntry);
  attachEntryInteractionHandlers({ entry, entryName: name });

  if (context.selectFrom === name && context.selectList && selectedUids().has(rowUid)) {
    context.selectAdd(entry);
  }
  if (context.currentEditor?.name === name && String(context.currentEditor.uid) === rowUid) {
    entry.classList.add('stwid--state-active');
  }
  if (options.attach === false) return entry;
  if (before) before.insertAdjacentElement('beforebegin', entry);
  else world.dom.entryList.append(entry);
  return entry;
};
