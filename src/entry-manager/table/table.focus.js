// Remember where the user was, without retaining an evicted row (or its scope).
// A column can contain several unnamed controls of the same kind, e.g. the
// two move buttons or the recursion checkboxes.
const siblings = (cell, focus) => Array.from(cell.querySelectorAll(focus.tag))
  .filter(el => el.getAttribute('name') === focus.name && el.getAttribute('type') === focus.type);

export function captureRowFocus(tbody) {
  const active = document.activeElement;
  if (!active || !tbody?.contains(active)) return null;
  const cell = active.closest('td[data-col]');
  const record = cell?.closest('tr')?.stwidRecord;
  if (!record || active === cell) return null;
  const focus = {
    key: record.key, column: cell.dataset.col, tag: active.localName,
    name: active.getAttribute('name'), type: active.getAttribute('type'),
    start: active.selectionStart, end: active.selectionEnd, direction: active.selectionDirection,
  };
  focus.index = siblings(cell, focus).indexOf(active);
  return focus;
}

export function restoreRowFocus(model, focus, { reveal = false } = {}) {
  if (!focus || !model?.current() || !model.reveal) return false;
  const record = model.getByKey(focus.key);
  if (!record?.data || record.filtered) return false;
  const row = reveal || !record.row?.isConnected ? model.reveal(record.key) : record.row;
  const cell = row?.stwidHydrateCell(focus.column);
  if (!cell) return false;
  const control = siblings(cell, focus)[focus.index];
  if (!control?.getClientRects().length || control.disabled) return false;
  control.focus({ preventScroll: true });
  if (document.activeElement !== control) return false;
  if (focus.start != null) control.setSelectionRange(focus.start, focus.end, focus.direction);
  if (reveal) control.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  return true;
}
