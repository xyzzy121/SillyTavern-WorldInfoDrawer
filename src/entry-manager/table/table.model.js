// A row lives for the lifetime of its table scope. Its element can come and go.
// Always dereference the cache, including when a save echo replaced an otherwise
// identical book and the host did not emit a field-change notification.
export const managerKey = (book, uid) => JSON.stringify([book, String(uid)]);

export function createManagerModel({ order, cache, current, counter, filter }) {
  const byKey = new Map();
  let pending;
  const model = {
    rows: [],
    matching: [],
    current,
    revision: 0,
    get: (book, uid) => byKey.get(managerKey(book, uid)),
    getByKey: key => byKey.get(key),
    restartBuild() {
      for (const record of model.rows) counter.remove(record);
      byKey.clear();
      model.rows = [];
      model.changedDuringBuild = false;
    },
    add(book, uid, applyFilter = filter) {
      const key = managerKey(book, uid);
      const record = {
        key, book, uid: String(uid), row: null, model,
        selected: order.memory?.selectionFor(key) ?? true,
        filtered: false,
        flags: {},
        get data() { return cache[book]?.entries?.[this.uid]; },
      };
      const matches = order.filter?.root?.stwidScriptMatches;
      if (matches && !matches.has(key)) record.flags.stwidFilterScript = 'true';
      byKey.set(key, record);
      model.rows.push(record);
      counter.setSelected(record, record.selected);
      applyFilter(record, record.data);
      return record;
    },
    select(record, selected) {
      if (record.selected === selected) return;
      record.selected = selected;
      counter.setSelected(record, selected);
    },
    filter(record, filtered) {
      if (record.filtered === filtered) return;
      record.filtered = filtered;
      counter.setFiltered(record, filtered);
      if (model.render) model.schedule();
    },
    // A single frame covers an entire column-filter pass, or a time slice of
    // a script. The target predicate and selection counters change immediately.
    schedule() {
      if (pending == null) pending = requestAnimationFrame(model.flush);
    },
    flush() {
      model.cancel();
      if (!current()) return;
      model.matching = model.rows.filter(record => !record.filtered);
      model.revision++;
      model.render?.();
      order.refreshSelectionCount?.();
      order.refreshFind?.();
    },
    cancel() {
      if (pending != null) cancelAnimationFrame(pending);
      pending = undefined;
    },
    sort(entries) {
      model.rows = entries.map(({ book, data }) => model.get(book, data.uid)).filter(Boolean);
      model.flush();
    },
    move(source, target, after) {
      if (source === target || !model.rows.includes(source) || !model.rows.includes(target)) return;
      const rows = model.rows.filter(record => record !== source);
      rows.splice(rows.indexOf(target) + Number(after), 0, source);
      model.rows = rows;
      model.flush();
    },
    remove(record) {
      byKey.delete(record.key);
      if (order.findOrigin?.key === record.key) delete order.findOrigin;
      counter.remove(record);
      order.memory?.forget(record.key);
      order.filter?.root?.stwidScriptMatches?.delete(record.key);
      // Host changes are batched. The owner supplies the new sorted sequence
      // once, after every addition and removal has been accounted for.
      model.release?.(record);
    },
    remap(book, uidMap) {
      const changes = [];
      const matches = order.filter?.root?.stwidScriptMatches;
      for (const [oldUid, newUid] of uidMap) {
        const record = model.get(book, oldUid);
        if (!record) continue;
        const from = record.key;
        changes.push({ record, from, to: managerKey(book, newUid), uid: String(newUid),
          matched: matches?.has(from), found: order.findKey === from, origin: order.findOrigin?.key === from });
        byKey.delete(from);
        matches?.delete(from);
      }
      // A selected UID may be reused by a different selected entry. Two passes
      // preserve identity, including pins and height measurements in the view.
      for (const { record, to, uid, matched, found, origin } of changes) {
        record.key = to;
        record.uid = uid;
        byKey.set(to, record);
        if (matched) matches.add(to);
        if (found) order.findKey = to;
        if (origin) order.findOrigin.key = to;
      }
      order.memory?.remap(changes);
      model.revision++;
      order.refreshFind?.();
    },
  };
  return model;
}
