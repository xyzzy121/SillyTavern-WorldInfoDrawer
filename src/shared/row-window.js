// Tune independently. Include the cost of revisiting the top after an
// end-to-end scroll, where the Full renderer retains its controls.
export const MANAGER_THRESHOLD = 500;
export const DRAWER_THRESHOLD = 500;

// Fenwick tree of row heights. Prefix sums are exclusive. A measurement
// changes one leaf, never all the offsets of the rows that follow it.
export class RowHeights {
  constructor(keys, measured, estimate) {
    this.values = Float64Array.from(keys, key => measured.get(key) ?? estimate);
    this.tree = new Float64Array(keys.length + 1);
    for (let i = 1; i < this.tree.length; i++) {
      this.tree[i] += this.values[i - 1];
      const parent = i + (i & -i);
      if (parent < this.tree.length) this.tree[parent] += this.tree[i];
    }
  }

  measure(index, height) {
    if (!(height > 0 && Number.isFinite(height)) || index == null) return;
    const delta = height - this.values[index];
    this.values[index] = height;
    for (let i = index + 1; i < this.tree.length; i += i & -i) this.tree[i] += delta;
  }

  offset(end) {
    let total = 0;
    for (let i = end; i > 0; i -= i & -i) total += this.tree[i];
    return total;
  }

  at(y) {
    let index = 0;
    for (let step = 2 ** Math.floor(Math.log2(this.values.length)); step >= 1; step >>= 1) {
      const next = index + step;
      if (next < this.tree.length && this.tree[next] <= y) {
        index = next;
        y -= this.tree[next];
      }
    }
    return Math.min(index, this.values.length - 1);
  }
}

// All expanded books share a scrollport. Only nearby lists subscribe to
// scrolling, so an expanded library doesn't need a layout read per book.
const roots = new WeakMap();
// Read the current breakpoint once per scrollport, including a direct jump
// before the resize event. Reading innerWidth after expanding hundreds of
// headers can force the mobile browser to lay out all of them synchronously.
const compactLayout = () => globalThis.matchMedia?.('(max-width: 1000px)').matches ?? false;
function observeRoot(root, container, update, resize, visible, paint) {
  let group = roots.get(root);
  if (!group) {
    const lists = new Map();
    const active = new Set();
    const queued = new Set();
    let frame = 0;
    let previousScroll = 0;
    const setVisible = (target, value) => {
      const list = lists.get(target);
      if (!list || active.has(list) === value) return;
      if (value) active.add(list);
      else active.delete(list);
      list.visible(value);
    };
    // An abrupt scrollbar move can skip the entire intersection buffer.
    // Locate the new books in document order before the next paint. Normal
    // scrolling continues to use the much smaller set from the observer.
    const findViewport = viewport => {
      const ordered = root.getElementsByClassName('stwid--windowed');
      const top = root.getBoundingClientRect().top + root.clientTop;
      let lo = 0;
      let hi = ordered.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (ordered[mid].getBoundingClientRect().bottom < top - viewport) lo = mid + 1;
        else hi = mid;
      }
      const next = new Set();
      for (let i = lo; i < ordered.length; ++i) {
        const target = ordered[i];
        if (target.getBoundingClientRect().top > top + 2 * viewport) break;
        next.add(target);
        setVisible(target, true);
      }
      for (const list of active) if (!next.has(list.container)) setVisible(list.container, false);
    };
    const scroll = () => {
      if (lists.size > 1) {
        const y = root.scrollTop;
        const viewport = root.clientHeight;
        if (viewport && Math.abs(y - previousScroll) > viewport / 2) findViewport(viewport);
        previousScroll = y;
      }
      for (const list of active) list.update();
    };
    // Read geometry for all nearby books before any window changes the DOM.
    // Interleaved reads and writes force a layout pass for each short book.
    const enqueue = target => {
      queued.add(target);
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const viewport = root.clientHeight;
        const top = root.getBoundingClientRect().top + root.clientTop;
        const batch = [];
        for (const item of queued) {
          const list = lists.get(item);
          if (list) batch.push([list, active.has(list) ? top - item.getBoundingClientRect().top : 0]);
        }
        queued.clear();
        for (const [list, offset] of batch) list.paint({ offset, viewport });
      });
    };
    const intersection = new IntersectionObserver(entries => {
      for (const entry of entries) setVisible(entry.target, entry.isIntersecting);
    }, { root, rootMargin: '100% 0px' });
    const invalidate = () => {
      group.compact = compactLayout();
      for (const list of lists.values()) list.resize();
    };
    let width;
    const observer = new ResizeObserver(() => {
      const changed = width !== undefined && width !== root.clientWidth;
      width = root.clientWidth;
      if (changed) invalidate();
      else scroll();
    });
    document.fonts?.addEventListener('loadingdone', invalidate);
    window.addEventListener('resize', invalidate);
    observer.observe(root);
    root.addEventListener('scroll', scroll, { passive: true });
    group = { lists, active, intersection, observer, invalidate, scroll, enqueue, setVisible, compact: compactLayout(),
      remove: target => queued.delete(target), stop: () => cancelAnimationFrame(frame) };
    roots.set(root, group);
  }
  const list = { container, update, resize, visible, paint };
  group.lists.set(container, list);
  if (container.tagName === 'TBODY') group.active.add(list);
  else group.intersection.observe(container);
  return () => {
    group.intersection.unobserve(container);
    group.remove(container);
    group.active.delete(list);
    group.lists.delete(container);
    if (group.lists.size) return;
    group.stop();
    group.intersection.disconnect();
    group.observer.disconnect();
    document.fonts?.removeEventListener('loadingdone', group.invalidate);
    window.removeEventListener('resize', group.invalidate);
    root.removeEventListener('scroll', group.scroll);
    roots.delete(root);
  };
}

export function createRowWindow({
  container, root, estimate: desktopEstimate, mobileEstimate = desktopEstimate,
  columns, mount, unmount = () => {}, pinned = () => false, onRender,
}) {
  // Wait until connect() registers the shared scrollport before measuring.
  let estimate = desktopEstimate;
  const table = container.tagName === 'TBODY';
  const rows = new Map();
  const identities = new WeakMap();
  const measured = new Map();
  const pending = new Map();
  const gaps = [];
  let keys = [];
  let positions = new Map();
  let heights = new RowHeights(keys, measured, estimate);
  let disposed = false;
  let frame = 0;
  let nearby = table;
  let scrollport;
  let disconnect;
  let pointer;
  let composing;
  let releasing;
  let resetSizes = false;
  let requested;
  let host = container;
  let lastTop;
  let settle;
  let fast = false;
  container.classList.add('stwid--windowed');

  const schedule = () => {
    if (disposed || frame) return;
    const group = roots.get(scrollport);
    if (!table && group?.lists.size > 1) {
      group.enqueue(container);
      return;
    }
    frame = requestAnimationFrame(() => {
      frame = 0;
      refresh();
    });
  };
  const invalidate = () => {
    resetSizes = true;
    schedule();
  };
  const resize = new ResizeObserver(records => {
    for (const { target, borderBoxSize } of records) {
      if (!identities.has(target)) continue;
      const size = borderBoxSize?.[0]?.blockSize ?? target.getBoundingClientRect().height;
      if (size > 0) pending.set(target, size);
    }
    if (pending.size) schedule();
  });
  const connect = () => {
    const next = root();
    if (!next || next === scrollport) return;
    disconnect?.();
    scrollport = next;
    disconnect = observeRoot(next, container, schedule, invalidate, active => {
      nearby = active;
      schedule();
    }, geometry => refresh(undefined, geometry));
  };
  const remove = (key, row) => {
    resize.unobserve(row);
    pending.delete(row);
    identities.delete(row);
    rows.delete(key);
    unmount(key, row);
    row.remove();
  };

  const spacer = (ordinal, height) => {
    let gap = gaps[ordinal];
    if (!gap) {
      gap = document.createElement(table ? 'tr' : 'div');
      gap.className = 'stwid--row-gap';
      gap.setAttribute('aria-hidden', 'true');
      gap.inert = true;
      if (table) gap.append(document.createElement('td'));
      gaps.push(gap);
    }
    if (table) {
      const count = typeof columns === 'function' ? columns() : columns;
      if (gap.firstChild.colSpan !== count) gap.firstChild.colSpan = count;
    }
    const size = height + 'px';
    if (gap.style.height !== size) gap.style.height = size;
    return gap;
  };

  const reconcile = (start, end) => {
    const indices = [];
    for (const [key, row] of rows) {
      const index = positions.get(key);
      if (index >= start && index < end) continue;
      if (index != null && (row === pointer || row === composing ||
          row.contains(document.activeElement) || pinned(key, row))) {
        indices.push(index);
      } else remove(key, row);
    }
    for (let i = start; i < end; ++i) indices.push(i);
    indices.sort((a, b) => a - b);
    // The host keyboard observer scans each inserted subtree. A completely
    // new viewport can be published as a single subtree. Keep overlapping
    // windows in place, including every pinned control.
    const replace = !table && !rows.size && indices.length > 0;
    if (replace) {
      host = document.createElement('div');
      host.setAttribute('role', 'presentation');
    }
    let used = 0;
    let previous = 0;
    const nodes = [];
    const fillGap = end => {
      if (end > previous) nodes.push(spacer(used++, heights.offset(end) - heights.offset(previous)));
    };
    for (const index of indices) {
      fillGap(index);
      const key = keys[index];
      let row = rows.get(key);
      if (!row) {
        row = mount(key, index);
        rows.set(key, row);
        identities.set(row, key);
        resize.observe(row, { box: 'border-box' });
      }
      const set = (attribute, value) => {
        if (row.getAttribute(attribute) !== String(value)) row.setAttribute(attribute, value);
      };
      if (table) set('aria-rowindex', index + 2);
      else {
        set('aria-posinset', index + 1);
        set('aria-setsize', keys.length);
      }
      nodes.push(row);
      previous = index + 1;
    }
    fillGap(keys.length);
    while (gaps.length > used) gaps.pop().remove();
    // Insert only missing or reordered nodes. Never detach a focused input,
    // an active pointer target or a composition to move a spacer past it.
    const place = (node, before) => {
      if (node.parentNode !== host || node.nextSibling !== before) {
        if (node.parentNode === host && host.moveBefore && host.isConnected) {
          host.moveBefore(node, before);
        } else host.insertBefore(node, before);
      }
    };
    // insertBefore detaches its argument even inside the same document.
    // Work outwards from the active row on engines lacking moveBefore.
    const pivot = !host.moveBefore && !replace
      ? nodes.indexOf(composing ?? (host.contains(document.activeElement) ? owner(document.activeElement) : pointer))
      : -1;
    if (pivot >= 0) {
      for (let i = pivot + 1; i < nodes.length; i++) {
        if (nodes[i - 1].nextSibling !== nodes[i]) place(nodes[i], nodes[i - 1].nextSibling);
      }
    }
    let before = nodes[pivot] ?? null;
    for (let i = (pivot < 0 ? nodes.length : pivot) - 1; i >= 0; --i) {
      place(nodes[i], before);
      before = nodes[i];
    }
    if (replace) container.replaceChildren(host);
    onRender?.();
  };

  const localTop = () => scrollport.getBoundingClientRect().top + scrollport.clientTop -
    container.getBoundingClientRect().top;
  const at = clientY => heights.at(clientY - container.getBoundingClientRect().top);
  function refresh(nextKeys, geometry) {
    if (disposed) return;
    // Recheck on attachment and after breakpoint changes, never force a
    // layout read on every inactive Drawer list during initial registration.
    const previousRoot = scrollport;
    if (!scrollport || resetSizes || table) connect();
    const active = nearby && scrollport?.isConnected && container.isConnected;
    const currentTop = active ? geometry?.offset ?? localTop() : 0;
    // At the mobile breakpoint the new vertical scroller starts at zero.
    // Use the last offset in list coordinates before remeasuring the rows.
    const switched = previousRoot && previousRoot !== scrollport && lastTop > 0;
    let top = switched ? lastTop : currentTop;
    const viewport = active ? geometry?.viewport ?? scrollport.clientHeight : 0;
    const length = heights.offset(keys.length);
    const anchored = active && top >= 0 && top < length;
    let anchor = anchored ? heights.at(top) : -1;
    const oldOffset = anchor < 0 ? 0 : heights.offset(anchor);
    const oldKeys = keys;
    if (resetSizes || previousRoot !== scrollport) {
      const currentEstimate = roots.get(scrollport)?.compact ? mobileEstimate : desktopEstimate;
      if (currentEstimate !== estimate && keys.length) resetSizes = true;
      estimate = currentEstimate;
    }
    if (resetSizes) {
      measured.clear();
      pending.clear();
      for (const row of rows.values()) {
        resize.unobserve(row);
        resize.observe(row, { box: 'border-box' });
      }
    }
    for (const [row, height] of pending) {
      const key = identities.get(row);
      measured.set(key, height);
      heights.measure(positions.get(key), height);
    }
    pending.clear();
    if (nextKeys) {
      keys = nextKeys;
      positions = new Map();
      keys.forEach((key, i) => positions.set(key, i));
      for (const key of measured.keys()) if (!positions.has(key)) measured.delete(key);
      if (anchor >= 0) {
        // Prefer the next surviving row, then the previous one.
        let survivor = anchor;
        while (survivor < oldKeys.length && !positions.has(oldKeys[survivor])) survivor++;
        if (survivor === oldKeys.length) {
          survivor = anchor - 1;
          while (survivor >= 0 && !positions.has(oldKeys[survivor])) survivor--;
        }
        anchor = positions.get(oldKeys[survivor]) ?? -1;
      }
    }
    if (nextKeys || resetSizes) heights = new RowHeights(keys, measured, estimate);
    let delta = anchor < 0 ? 0 : heights.offset(anchor) - oldOffset;
    // At the bottom, the browser already clamps scrollTop as shorter rows
    // paint. Subtracting those measurements twice pushes the last row away.
    if (delta < 0 && !resetSizes && !nextKeys && active && viewport &&
        rows.has(keys.at(-1)) && scrollport.scrollTop + viewport >= scrollport.scrollHeight - 1) {
      delta = 0;
    }
    resetSizes = false;
    if (requested != null && positions.has(requested.key)) {
      const index = positions.get(requested.key);
      const inset = requested.align === 'start' ? 0 : (viewport - heights.values[index]) / 2;
      delta = heights.offset(index) - inset - top;
    }
    top += delta;
    // During scrollbar jumps paint the visible rows first. Restore the
    // normal viewport-sized buffer as soon as the burst ends.
    if (!table && active && viewport && !requested && !nextKeys &&
        lastTop != null && Math.abs(top - lastTop) > viewport) {
      fast = true;
      clearTimeout(settle);
      settle = setTimeout(() => { fast = false; schedule(); }, 120);
    }
    lastTop = active ? top : undefined;
    const margin = fast && !requested ? estimate * 2 : viewport;
    let start = 0;
    let end = 0;
    if (active && keys.length && top + 2 * viewport >= 0 && top - viewport < heights.offset(keys.length)) {
      start = heights.at(top - margin);
      end = Math.min(keys.length, heights.at(top + viewport + margin) + 1);
    } else if (table && !active) {
      end = Math.min(keys.length, Math.ceil(2 * window.innerHeight / estimate));
    }
    const correction = top - currentTop;
    const scroll = active && Math.abs(correction) >= 0.5 ? scrollport.scrollTop + correction : null;
    reconcile(start, end);
    if (scroll != null) {
      scrollport.scrollTop = scroll;
      schedule(); // A clamped jump at either edge can expose more rows.
    }
  }

  function reveal(key, align = 'center') {
    if (disposed || !positions.has(key)) return null;
    if (!table) roots.get(scrollport)?.setVisible(container, true);
    nearby = true;
    requested = { key, align };
    refresh();
    requested = undefined;
    const row = rows.get(key);
    if (row && scrollport && row.isConnected) {
      const rect = row.getBoundingClientRect();
      const inset = align === 'start' ? 0 : (scrollport.clientHeight - rect.height) / 2;
      scrollport.scrollTop += rect.top - scrollport.getBoundingClientRect().top - scrollport.clientTop - inset;
    }
    return row ?? null;
  }

  const events = new AbortController();
  const listen = (target, type, callback) => target.addEventListener(type, callback, { signal: events.signal });
  const owner = node => {
    while (node && node.parentNode !== host) node = node.parentNode;
    return node;
  };
  listen(container, 'pointerdown', event => {
    clearTimeout(releasing);
    pointer = owner(event.target);
    const release = () => {
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
      releasing = setTimeout(() => { pointer = null; schedule(); }, 0);
    };
    listen(window, 'pointerup', release);
    listen(window, 'pointercancel', release);
  });
  listen(container, 'compositionstart', event => { composing = owner(event.target); });
  listen(container, 'compositionend', () => { composing = null; schedule(); });
  listen(container, 'focusout', schedule);
  // A pinned control may be far from the current viewport. Mount its logical
  // neighbour before native Tab chooses a target, including for Shift+Tab.
  listen(container, 'keydown', event => {
    if (event.key !== 'Tab' || event.defaultPrevented) return;
    const key = identities.get(owner(event.target));
    const index = positions.get(key);
    if (index == null) return;
    const next = keys[index + (event.shiftKey ? -1 : 1)];
    if (next !== undefined && !rows.has(next)) reveal(key);
  });

  return {
    rows, at, reveal, schedule, invalidate, refresh,
    height: () => heights.offset(keys.length),
    remap(mapping) {
      const rename = key => mapping.get(key) ?? key;
      keys = keys.map(rename);
      positions.clear();
      keys.forEach((key, index) => positions.set(key, index));
      // Take complete snapshots first, since the destination may also be a
      // source (e.g. rotating IDs within one book).
      for (const registry of [rows, measured]) {
        const snapshot = Array.from(registry);
        registry.clear();
        for (const [key, value] of snapshot) registry.set(rename(key), value);
      }
      for (const [key, row] of rows) identities.set(row, key);
    },
    setKeys: keys => refresh(keys),
    dispose() {
      if (disposed) return;
      disposed = true;
      events.abort();
      clearTimeout(releasing);
      clearTimeout(settle);
      cancelAnimationFrame(frame);
      resize.disconnect();
      disconnect?.();
      for (const [key, row] of rows) remove(key, row);
      for (const gap of gaps) gap.remove();
      if (host !== container) host.remove();
      container.classList.remove('stwid--windowed');
      measured.clear();
      positions.clear();
      keys = [];
    },
  };
}
