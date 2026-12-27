import { ENTRY_MANAGER_CELL_ORDER, getEntryManagerCellText } from './table.body.cells.js';
import { Settings } from '../../shared/settings.js';
import { captureRowFocus, restoreRowFocus } from './table.focus.js';

// Use the same text as deferred cells. Building controls here would both
// defeat virtualization and omit matches for rows never visited.
export function findManagerRows(model, state, raw) {
  const query = raw.trim().toLowerCase();
  if (!query || !model) return [];
  const uid = /^uid:\s*(\d+)$/.exec(query)?.[1];
  if (uid != null) return model.matching.filter(record => record.uid === uid);
  const columns = ENTRY_MANAGER_CELL_ORDER.filter(col =>
    !['entry', 'select', 'drag'].includes(col) && state.columns[col] !== false);
  const matches = value => String(value ?? '').toLowerCase().includes(query);
  return model.matching.filter(({ data, book }) => data && (
    matches(book) || matches(data.comment) || (!state.hideKeys && matches(data.key?.join(', '))) ||
    columns.some(col => matches(getEntryManagerCellText(col, data, model)))
  ));
}

export function installManagerFind({
  dom, entryManagerState, entryManagerRootEl, entryManagerTabDockEl, displayToolbarEl,
}) {
  const order = dom.order;
  const override = document.createElement('label');
  override.className = 'stwid--show-all-rows';
  override.title = 'Render every row for browser Find until Entry Manager closes';
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.checked = Boolean(order.showAllRows);
  checkbox.addEventListener('change', () => {
    order.showAllRows = checkbox.checked;
    order.refreshRendering?.();
  });
  override.append(checkbox, ' Show all rows');
  displayToolbarEl.querySelector('.stwid--row-content-wrap').append(override);

  const button = (label, icon, onClick) => {
    const control = document.createElement('button');
    control.type = 'button';
    control.title = label;
    control.setAttribute('aria-label', label);
    control.className = 'stwid--icon-tab__button';
    const glyph = document.createElement('i');
    glyph.className = 'fa-solid fa-fw fa-' + icon;
    glyph.setAttribute('aria-hidden', 'true');
    control.append(glyph);
    control.addEventListener('click', onClick);
    return control;
  };
  const bar = document.createElement('div');
  bar.className = 'stwid--manager-find';
  bar.hidden = true;
  bar.setAttribute('role', 'search');
  const input = document.createElement('input');
  input.type = 'search';
  input.className = 'text_pole';
  input.placeholder = 'Find text or uid:123';
  input.setAttribute('aria-label', 'Find in matching entries');
  const count = document.createElement('output');
  count.setAttribute('aria-live', 'polite');
  let results = [];
  let selected = -1;
  let previousToolbarControl;
  const show = (index, scroll) => {
    const hit = results[index];
    entryManagerRootEl.querySelector('.stwid--find-match')?.classList.remove('stwid--find-match');
    order.findKey = hit?.key;
    selected = hit ? index : -1;
    count.textContent = `${selected + 1} / ${results.length}`;
    prev.disabled = next.disabled = !hit;
    if (!hit) return;
    if (scroll) order.model.reveal(hit.key);
    hit.row?.classList.add('stwid--find-match');
  };
  const refresh = (scroll = false) => {
    override.hidden = Settings.instance.managerRendering === 'full';
    if (bar.hidden) return;
    results = findManagerRows(order.model, entryManagerState, input.value);
    const index = scroll ? 0 : results.findIndex(row => row.key === order.findKey);
    show(Math.max(0, index), scroll);
  };
  const step = delta => {
    if (results.length) show((selected + delta + results.length) % results.length, true);
  };
  const close = () => {
    bar.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    results = [];
    show(-1, false);
    const origin = order.findOrigin;
    const toolbar = previousToolbarControl?.deref();
    delete order.findOrigin;
    previousToolbarControl = undefined;
    if (restoreRowFocus(order.model, origin, { reveal: true })) return;
    if (toolbar?.isConnected && entryManagerRootEl.contains(toolbar)) {
      toolbar.focus({ preventScroll: true });
      if (document.activeElement === toolbar) return;
    }
    toggle.focus({ preventScroll: true });
  };
  const open = () => {
    if (bar.hidden) {
      order.findOrigin = captureRowFocus(order.tbody);
      const active = document.activeElement;
      if (!order.findOrigin && active && entryManagerRootEl.contains(active)) {
        previousToolbarControl = new WeakRef(active);
      }
    }
    bar.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    input.focus({ preventScroll: true });
    input.select();
    refresh(true);
  };
  const prev = button('Previous match', 'chevron-up', () => step(-1));
  const next = button('Next match', 'chevron-down', () => step(1));
  bar.append(input, count, prev, next, button('Close Find', 'xmark', close));
  const toggle = button('Find entries', 'magnifying-glass', () => bar.hidden ? open() : close());
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-keyshortcuts', 'Control+Shift+F Meta+Shift+F');
  toggle.title = 'Find entries (Ctrl or Cmd + Shift + F)';
  const label = document.createElement('span');
  label.textContent = 'Find';
  toggle.append(label);
  entryManagerTabDockEl.append(toggle, bar);
  const shortcut = event => {
    if (event.isComposing || event.defaultPrevented) return;
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey &&
        event.key.toLowerCase() === 'f' && entryManagerRootEl.getClientRects().length &&
        !document.querySelector('dialog[open]')) {
      event.preventDefault();
      event.stopPropagation();
      open();
    } else if (!bar.hidden && bar.contains(event.target) &&
        (event.key === 'Escape' || (event.key === 'Enter' && event.target === input))) {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') close();
      else step(event.shiftKey ? -1 : 1);
    }
  };
  input.addEventListener('input', () => refresh(true));
  document.addEventListener('keydown', shortcut, true);
  const columns = new MutationObserver(() => refresh());
  columns.observe(entryManagerRootEl, { attributes: true, attributeFilter: ['class'] });
  order.refreshFind = () => refresh();
  window.addEventListener('stwid-rendering-change', order.refreshFind);
  refresh();
  return () => {
    window.removeEventListener('stwid-rendering-change', order.refreshFind);
    document.removeEventListener('keydown', shortcut, true);
    columns.disconnect();
    delete order.refreshFind;
    delete order.findKey;
    delete order.findOrigin;
  };
}
