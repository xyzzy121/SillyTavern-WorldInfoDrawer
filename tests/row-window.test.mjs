import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { RowHeights } from '../src/shared/row-window.js';
import { Settings } from '../src/shared/settings.js';

test('row offsets and their inverse are exact at fractional row boundaries', () => {
  const keys = ['a', 'b', 'c', 'd', 'e'];
  const heights = new RowHeights(keys, new Map([['b', 250.25]]), 40);
  assert.equal(heights.offset(5), 410.25);
  assert.equal(heights.at(-1), 0);
  assert.equal(heights.at(40), 1);
  assert.equal(heights.at(290.24), 1);
  assert.equal(heights.at(290.25), 2);
  assert.equal(heights.at(500), 4);
  heights.measure(1, 39.75);
  heights.measure(3, 0);
  assert.equal(heights.offset(5), 199.75);
  assert.equal(heights.at(79.75), 2);
  assert.equal(new RowHeights([], new Map(), 40).at(0), -1);
});

test('height corrections remain consistent through a large mixed-height list', () => {
  const sizes = Array(4000).fill(70);
  const heights = new RowHeights(sizes, new Map(), 70);
  for (let i = 0; i < sizes.length; i += 5) heights.measure(i, sizes[i] = 125 + i % 139);
  let sum = 0;
  sizes.forEach((size, i) => {
    assert.equal(heights.offset(i), sum);
    assert.equal(heights.at(sum), i);
    assert.equal(heights.at(sum + size - 0.01), i);
    sum += size;
  });
  assert.equal(heights.offset(sizes.length), sum);
});

test('500 expanded books share one viewport measurement across mount and rotation', async () => {
  let width = 390;
  let reads = 0;
  let onResize;
  class Observer {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  class Container extends EventTarget {
    classList = { add() {}, remove() {} };
    style = {};
    setAttribute() {}
    contains() { return false; }
    remove() {}
    insertBefore(node, before) {
      node.parentNode = this;
      node.nextSibling = before;
    }
  }
  // Keep all books outside the intersection buffer. Only spacers should
  // mount, and the number of viewport reads must not grow with the library.
  const context = vm.createContext({
    AbortController, ResizeObserver: Observer, IntersectionObserver: Observer,
    get innerWidth() { assert.fail('Reading the layout width can stall Expand All'); },
    matchMedia(query) {
      assert.equal(query, '(max-width: 1000px)');
      reads++;
      return { matches: width <= 1000 };
    },
    window: {
      addEventListener(name, listener) { if (name === 'resize') onResize = listener; },
      removeEventListener() {},
    },
    document: { createElement: () => new Container() },
    requestAnimationFrame: () => 1, cancelAnimationFrame() {}, clearTimeout,
  });
  const source = await readFile(new URL('../src/shared/row-window.js', import.meta.url), 'utf8');
  const module = new vm.SourceTextModule(source, { context });
  await module.link(() => assert.fail('Unexpected dependency'));
  await module.evaluate();
  const root = new Container();
  const windows = Array.from({ length: 500 }, (_, index) => {
    let parent = index === 0 ? null : root;
    const view = module.namespace.createRowWindow({
      container: new Container(), root: () => parent, estimate: 41, mobileEstimate: 54, mount: assert.fail,
    });
    view.setKeys(['0', '1', '2', '3']);
    if (!parent) {
      parent = root;
      view.refresh();
    }
    return view;
  });
  assert.ok(windows.every(view => view.height() === 216));
  assert.equal(reads, 1, '500 windows should share one initial breakpoint check');
  width = 1001;
  onResize();
  for (const view of windows) view.refresh();
  assert.ok(windows.every(view => view.height() === 164));
  assert.equal(reads, 2, 'only the scrollport should check the breakpoint again on resize');
  for (const view of windows) view.dispose();
});

test('rendering preferences validate independently and survive serialization', t => {
  const extensionSettings = { worldInfoDrawer: { managerRendering: 'full', drawerRendering: 'invalid', showAllRows: true } };
  globalThis.SillyTavern = { getContext: () => ({ extensionSettings }) };
  t.after(() => { delete globalThis.SillyTavern; });
  const saved = JSON.parse(JSON.stringify(new Settings()));
  assert.equal(saved.managerRendering, 'full');
  assert.equal(saved.drawerRendering, 'auto');
  assert.equal('showAllRows' in saved, false);
  extensionSettings.worldInfoDrawer = { ...saved, drawerRendering: 'full' };
  assert.equal(new Settings().drawerRendering, 'full');
});
