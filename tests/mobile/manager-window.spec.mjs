import { test, expect } from '@playwright/test';
import { openSheet, closeSheet, tableScroller, sheet, seedFixtures, openDrawer, book, readBook, reloadHost, assertRuntimeErrors } from './helpers.mjs';

const NAME = 'Performance QA — manager window';
const COUNT = 1000;
const manager = page => page.locator('.stwid--editor > .stwid--entry-manager');
const row = (page, uid) => manager(page).locator(`tbody > tr[data-uid="${uid}"]`);

async function openWindowedFixture(page, count) {
  await page.evaluate(async ({ name, count }) => {
    const wi = await import('/scripts/world-info.js');
    const entries = Object.fromEntries(Array.from({ length: count }, (_, uid) => [uid, {
      ...structuredClone(wi.newWorldInfoEntryTemplate), uid, characterFilter: [],
      comment: `Record ${String(uid).padStart(4, '0')}`,
      key: [`entry-${uid}`], order: uid, extensions: { display_index: uid },
    }]));
    const response = await fetch('/api/worldinfo/edit', { method: 'POST', headers: SillyTavern.getContext().getRequestHeaders(),
      body: JSON.stringify({ name, data: { entries } }) });
    if (!response.ok) throw new Error(`Synthetic fixture save failed: ${response.status}`);
    localStorage.setItem('stwid--entry-manager-sort', JSON.stringify({ sort: 'custom', direction: 'ascending' }));
  }, { name: NAME, count });
  await reloadHost(page);
  await openDrawer(page);
  await book(page, NAME).getByLabel('Book menu', { exact: true }).click();
  await page.locator('.stwid--blocker .stwid--entry-manager').click();
  await expect(manager(page).locator('table')).toHaveAttribute('aria-rowcount', String(count + 1));
}

test.beforeEach(async ({ page }) => seedFixtures(page));
test.afterEach(async ({ page }, info) => assertRuntimeErrors(page, info));

test('long drag, edge jump and overlapping UID renumber use all 1000 logical rows', async ({ page }) => {
  await openWindowedFixture(page, COUNT);
  const view = manager(page);
  const table = view.locator('tbody');
  const rows = table.locator('tr[data-uid]');
  await expect(table).toHaveClass(/stwid--windowed/);
  const source = row(page, 0);
  const grip = source.locator('[data-col="drag"] .stwid--sortable-handle');
  await expect(grip).toBeVisible();
  await grip.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  const box = await grip.boundingBox();
  const x = box.x + box.width / 2;
  const bottom = await view.evaluate(root => root.getBoundingClientRect().bottom);
  await page.mouse.move(x, box.y + box.height / 2);
  await page.mouse.down();
  try {
    await page.waitForTimeout(820); // Host mobile long-press delay is 750 ms.
    await page.mouse.move(x, bottom - 3, { steps: 5 });
    await expect.poll(() => rows.evaluateAll(items => Math.max(...items.map(el => Number(el.dataset.uid)))),
      { timeout: 20000 }).toBeGreaterThan(75);
    await expect(source).toBeAttached();
    expect(await rows.count()).toBeLessThan(80);
  } finally {
    await page.mouse.up();
  }
  const storedIndex = async uid => (await readBook(page, NAME)).entries[uid].extensions.display_index;
  await expect.poll(() => storedIndex(0)).toBeGreaterThan(40);
  const order = Object.values((await readBook(page, NAME)).entries).sort((a, b) => a.extensions.display_index - b.extensions.display_index);
  expect(order.filter(entry => entry.uid !== 0).map(entry => entry.uid)).toEqual(Array.from({ length: COUNT - 1 }, (_, i) => i + 1));
  expect(order.map(entry => entry.extensions.display_index)).toEqual(Array.from({ length: COUNT }, (_, i) => i));

  await tableScroller(page).evaluate(root => { root.scrollTop = 0; });
  const second = row(page, 1);
  await second.getByRole('button', { name: 'Move', exact: true }).tap();
  await sheet(page, 'move').getByRole('button', { name: 'Move to last' }).tap();
  await expect.poll(() => storedIndex(1)).toBe(COUNT - 1);
  await expect(second).toBeInViewport();
  await expect(second).toHaveAttribute('aria-rowindex', String(COUNT + 1));
  await openSheet(page, 'bulk-editor');
  const renumber = view.locator('[data-field="uid"]');
  await renumber.locator('input[type="number"]').fill('1');
  await renumber.getByLabel(/^Renumber selected entries/).click();
  await expect.poll(async () => (await readBook(page, NAME)).entries[COUNT]?.comment).toBe('Record 0001');
  const saved = (await readBook(page, NAME)).entries;
  expect(Object.keys(saved)).toHaveLength(COUNT);
  expect(saved[0]).toBeUndefined();
  expect(saved[1].comment).toBe('Record 0002');
  await closeSheet(page);
  await page.keyboard.press('Control+Shift+f');
  await view.getByRole('searchbox', { name: 'Find in matching entries' }).fill('uid:1000');
  await expect(row(page, COUNT).locator('.stwid--comment-link')).toHaveText('Record 0001');
  expect(await rows.count()).toBeLessThan(80);
});

test('measuring a taller row above the viewport preserves the visible entry and horizontal pan', async ({ page }) => {
  await openWindowedFixture(page, COUNT);
  const view = manager(page);
  await page.keyboard.press('Control+Shift+f');
  const find = view.getByRole('searchbox', { name: 'Find in matching entries' });
  await find.fill('uid:500');
  const target = row(page, 500);
  await expect(target).toBeInViewport();
  await expect(target.locator('input[name="order"]')).toHaveValue('500');
  const wrap = view.locator('.stwid--order-table-wrap');
  await wrap.evaluate(element => { element.scrollLeft = 165; });
  const before = await view.evaluate(root => {
    const top = root.getBoundingClientRect().top;
    const above = Array.from(root.querySelectorAll('tbody > tr[data-uid]'))
      .filter(tr => tr.getBoundingClientRect().bottom < top).at(-1);
    const target = root.querySelector('tr[data-uid="500"]');
    const position = {
      left: root.querySelector('.stwid--order-table-wrap').scrollLeft,
      top: target.getBoundingClientRect().top,
      scroll: root.querySelector('.stwid--order-table-wrap').scrollTop,
    };
    // A theme or wrapped content can change a measured height after hydration.
    above.style.height = (above.getBoundingClientRect().height + 125) + 'px';
    return position;
  });
  expect(before.left).toBeGreaterThan(0);
  await expect.poll(() => wrap.evaluate(root => root.scrollTop)).toBeGreaterThan(before.scroll + 115);
  const after = await target.evaluate(tr => tr.getBoundingClientRect().top);
  expect(Math.abs(after - before.top)).toBeLessThan(3);
  expect(await wrap.evaluate(element => element.scrollLeft)).toBe(before.left);
  await find.fill('uid:999');
  await expect(row(page, 999)).toBeInViewport();
  await find.fill('uid:0');
  await expect(row(page, 0)).toBeInViewport();
});

test('host updates crossing the Auto threshold preserve selection and rows', async ({ page }) => {
  const threshold = await page.evaluate(async () => {
    const root = document.querySelector('.stwid--body[data-extension-src]').dataset.extensionSrc.split('/src/')[0];
    return (await import(`${root}/src/shared/row-window.js`)).MANAGER_THRESHOLD;
  });
  await openWindowedFixture(page, threshold - 1);
  const view = manager(page);
  const table = view.locator('tbody');
  const all = table.locator('tr[data-uid]');
  await expect(all).toHaveCount(threshold - 1);
  await row(page, 0).locator('.stwid--order-select').click();
  const mutate = added => page.evaluate(async ({ name, uid, added }) => {
    const wi = await import('/scripts/world-info.js');
    const data = await wi.loadWorldInfo(name);
    if (added) data.entries[uid] = { ...structuredClone(data.entries[0]), uid, comment: 'Newly added', extensions: { display_index: uid } };
    else delete data.entries[uid];
    await wi.saveWorldInfo(name, data, true);
  }, { name: NAME, uid: threshold - 1, added });
  await mutate(true);
  await expect(table).toHaveClass(/stwid--windowed/);
  await expect(view.locator('table')).toHaveAttribute('aria-rowcount', String(threshold + 1));
  await expect(row(page, 0)).toHaveAttribute('aria-selected', 'false');
  await page.keyboard.press('Control+Shift+f');
  await view.getByRole('searchbox', { name: 'Find in matching entries' }).fill('Newly added');
  await expect(row(page, threshold - 1)).toHaveAttribute('aria-selected', 'false');
  await mutate(false);
  await expect(table).not.toHaveClass(/stwid--windowed/);
  await expect(all).toHaveCount(threshold - 1);
  await expect(row(page, 0)).toHaveAttribute('aria-selected', 'false');
  await expect(view.locator('table')).toHaveAttribute('aria-rowcount', String(threshold));
});
