import {
  closeMobileSheet, MOBILE_LAYOUT, mobileButton, openMobileSheet,
} from '../../shared/mobile-sheet.js';

const strategies = [
  ['constant', 'Constant', '🔵'],
  ['normal', 'Normal', '🟢'],
  ['vectorized', 'Vectorized', '🔗'],
];

const openEntryActions = ({ entry, trigger, strategy, title, select, edit }) => {
  openMobileSheet({
    owner: entry.closest('.stwid--list'),
    trigger,
    title,
    kind: 'entry',
    build({ body, close }) {
      const action = (name, icon, run) => mobileButton(name, icon, '', () => {
        close();
        if (entry.isConnected) run();
      });
      body.append(action('Edit entry', 'fa-pen', edit), action('Select entry', 'fa-square-check', select));
      if (!strategy) return;
      const heading = document.createElement('strong');
      heading.textContent = 'Strategy';
      body.append(heading);
      for (const [value, label, glyph] of strategies) {
        const choice = action(glyph + ' ' + label, '', () => {
          if (strategy.value === value || strategy.disabled || entry.stwidSaving) return;
          strategy.value = value;
          strategy.dispatchEvent(new Event('change', { bubbles: true }));
        });
        choice.disabled = Boolean(strategy.disabled || entry.stwidSaving);
        choice.setAttribute('aria-pressed', String(strategy.value === value));
        choice.setAttribute('aria-label', label);
        body.append(choice);
      }
    },
  });
};

const selectionLabel = count => count + (count === 1 ? ' entry' : ' entries');

function chooseDestination({ owner, trigger, action, getNames, primary, total, onChoose }) {
  openMobileSheet({
    owner, trigger, title: `${action} ${selectionLabel(total)} to…`, kind: 'destination',
    build({ body, close, signal }) {
      const search = document.createElement('input');
      search.type = 'search';
      search.className = 'text_pole stwid--destination-search';
      search.placeholder = 'Search lorebooks';
      search.setAttribute('aria-label', 'Search destination lorebooks');
      const results = document.createElement('div');
      results.className = 'stwid--destinations';
      let names = [];
      const render = () => {
        const query = search.value.trim().toLowerCase();
        const options = document.createDocumentFragment();
        for (const name of names) {
          if (!name.toLowerCase().includes(query)) continue;
          const option = mobileButton(name, 'fa-book', '', choose);
          option.dataset.book = name;
          options.append(option);
        }
        if (!options.childElementCount) {
          options.append(names.length ? 'No matching lorebooks' : 'No other lorebooks available');
        }
        results.replaceChildren(options);
        body.scrollTop = 0;
      };
      const choose = event => {
        const name = event.currentTarget.dataset.book;
        close();
        void onChoose(name);
      };
      const refresh = () => {
        names = getNames().sort((a, b) => a.localeCompare(b));
        render();
      };
      signal.addEventListener('abort', primary.subscribe(refresh), { once: true });
      search.addEventListener('input', render);
      body.append(search, results);
      refresh();
    },
  });
}

// The list owns the selected UIDs. This view only owns the pending Range
// gesture and the lock shared by touch, keyboard delete and drag-and-drop.
export function mountMobileSelection({ list, selection, api, primary, Popup }) {
  const bar = document.createElement('div');
  bar.className = 'stwid--selection-bar';
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'Selected entries');
  const summary = document.createElement('div');
  summary.className = 'stwid--selection-summary';
  summary.setAttribute('role', 'status');
  const media = window.matchMedia(MOBILE_LAYOUT);
  let rangePending = false;
  let busy = false;
  let onDelete;
  const done = mobileButton('Done', 'fa-check', 'stwid--selection-done', () => api.selectEnd());
  const range = mobileButton('Range', '', 'stwid--selection-range', () => {
    rangePending = !rangePending;
    update();
  });
  const move = mobileButton('Move', '', '', () => transfer(move, false));
  const copy = mobileButton('Copy', '', '', () => transfer(copy, true));
  const remove = mobileButton('Delete', '', 'stwid--selection-delete', () => onDelete?.());
  bar.append(summary, done, range, move, copy, remove);
  list.append(bar);

  const transfer = (trigger, isCopy) => {
    const source = selection.selectFrom;
    if (busy || source == null || primary.isHidden(source)) return;
    const selected = [...selection.selectList];
    const action = isCopy ? 'Copy' : 'Move';
    chooseDestination({
      owner: list, trigger, action, primary, total: selected.length,
      getNames: () => api.getWorldNames().filter(name => (isCopy || name !== source) && !primary.isHidden(name)),
      async onChoose(name) {
        if (busy) return;
        setBusy(true);
        try {
          const hidden = selected.filter(uid => !api.matchesEntry(source, uid)).length;
          if (hidden) {
            // The host inserts the confirmation header as HTML.
            const destination = document.createElement('span');
            destination.textContent = name;
            const confirmed = await Popup.show.confirm(
              `${hidden} selected ${hidden === 1 ? 'entry is' : 'entries are'} hidden by filters. ` +
              `${action} all ${selectionLabel(selected.length)} to “${destination.innerHTML}”?`,
            );
            if (!confirmed) return;
          }
          if (selection.selectFrom !== source || selected.length !== selection.selectList?.length ||
              selected.some((uid, i) => selection.selectList[i] !== uid)) return;
          await api.moveOrCopySelectedEntriesToBook(name, isCopy);
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const update = () => {
    const count = selection.selectList?.length ?? 0;
    const active = media.matches && Boolean(count);
    bar.hidden = !active;
    list.classList.toggle('stwid--selecting', active);
    if (!active || selection.selectLast == null) rangePending = false;
    if (!active) return;
    const hidden = selection.selectList.filter(uid => !api.matchesEntry(selection.selectFrom, uid)).length;
    const text = `${count} selected` + (hidden ? ` · ${hidden} hidden` : '')
      + (rangePending ? ' · Tap the last entry' : '');
    if (summary.textContent !== text) summary.textContent = text;
    for (const button of [done, range, move, copy, remove]) button.disabled = busy;
    range.disabled ||= selection.selectLast == null;
    range.setAttribute('aria-pressed', String(rangePending));
  };

  const setBusy = value => {
    busy = value;
    update();
  };
  const handleLayoutChange = () => {
    if (media.matches && selection.selectToast) {
      toastr.clear(selection.selectToast);
      selection.selectToast = null;
    }
    update();
  };
  const unsubscribe = primary.subscribe(() => {
    if (selection.selectFrom != null && primary.isHidden(selection.selectFrom)) {
      closeMobileSheet(list);
      api.selectEnd();
    }
  });
  media.addEventListener('change', handleLayoutChange);
  update();
  return {
    get mobile() { return media.matches; },
    get busy() { return busy; },
    setBusy,
    setDeleteAction(handler) { onDelete = handler; },
    openEntryActions,
    matches: api.matchesEntry,
    consumeRange() {
      const pending = rangePending;
      rangePending = false;
      return pending;
    },
    update,
    cleanup() {
      unsubscribe();
      media.removeEventListener('change', handleLayoutChange);
      closeMobileSheet(list);
      bar.remove();
    },
  };
}
