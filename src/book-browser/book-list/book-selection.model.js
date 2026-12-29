// Only the Drawer owns this selection. A book can be filtered out of the
// current scope and still be selected, but may never outlive its identity.
export function createBookSelection() {
  const selected = new Set();
  const groups = new Map();
  const matches = new Map();
  const order = [];
  let anchor = null;
  let matchedCount = 0;

  const rebuild = records => {
    matches.clear();
    groups.clear();
    order.length = 0;
    matchedCount = 0;
    const eligible = new Set();
    for (const { name, folder, matching } of records) {
      if (eligible.has(name)) continue;
      eligible.add(name);
      if (!matching) continue;
      let group;
      if (folder != null) {
        if (!groups.has(folder)) groups.set(folder, { folder, names: [], count: 0 });
        group = groups.get(folder);
        group.names.push(name);
        if (selected.has(name)) group.count++;
      }
      matches.set(name, { index: order.length, group });
      order.push(name);
      if (selected.has(name)) matchedCount++;
    }
    for (const name of selected) {
      if (!eligible.has(name)) selected.delete(name);
    }
    if (!matches.has(anchor) || !selected.size) anchor = null;
  };

  const set = (names, value) => {
    const changed = [];
    for (const name of names) {
      if (selected.has(name) === value) continue;
      if (value) selected.add(name);
      else selected.delete(name);
      const record = matches.get(name);
      if (record) {
        const delta = value ? 1 : -1;
        matchedCount += delta;
        if (record.group) record.group.count += delta;
      }
      changed.push(name);
    }
    if (!selected.size) anchor = null;
    return changed;
  };

  return {
    selected, matches, groups, rebuild,
    get anchor() { return anchor; },
    get hiddenCount() { return selected.size - matchedCount; },
    get allChecked() { return order.length === matchedCount; },
    toggle(name, range = false) {
      if (!matches.has(name)) return [];
      const start = matches.get(anchor)?.index;
      const end = matches.get(name).index;
      anchor = name;
      if (range && start != null) return set(order.slice(Math.min(start, end), Math.max(start, end) + 1), true);
      return set([name], !selected.has(name));
    },
    toggleFolder(folder) {
      const group = groups.get(folder);
      return group ? set(group.names, group.count !== group.names.length) : [];
    },
    selectAll: () => set(order, true),
    discard: name => set([name], false),
    clear: () => set(selected, false),
  };
}
