import { test, expect } from '@playwright/test';
import { openSheet, closeSheet, tableScroller, LONG_FOLDER, book, seedFixtures, openDrawer, readBook, assertRuntimeErrors } from './helpers.mjs';

test.beforeEach(async ({ page }) => {
  await seedFixtures(page);
  await openDrawer(page);
  await expect(book(page)).toBeAttached();
  if (!await book(page).isVisible()) {
    const folder = page.locator('.stwid--folder').filter({
      has: page.locator('.stwid--folder-label', { hasText: LONG_FOLDER }),
    }).first();
    await folder.getByLabel('Collapse or expand this folder', { exact: true }).click();
  }
  await expect(book(page)).toBeVisible();
});

test.afterEach(async ({ page }, info) => { await assertRuntimeErrors(page, info); });

test('hidden manager columns reveal current values in order on visible and offscreen rows', async ({ page }) => {
  await book(page).getByRole('button', { name: 'Book menu', exact: true }).click();
  await page.locator('.stwid--context-menu').getByRole('button', { name: 'Entry Manager', exact: true }).click();
  const manager = page.locator('.stwid--editor > .stwid--entry-manager');
  const table = manager.locator('.stwid--order-table');
  const rows = table.locator('tbody > tr');
  await expect(rows).toHaveCount(32);
  const initial = ['select', 'drag', 'enabled', 'entry', 'strategy', 'position', 'depth', 'outlet', 'order', 'trigger'];
  const rowColumns = () => rows.evaluateAll(list => list.map(row => Array.from(row.cells, cell => cell.dataset.col)));
  expect(await rowColumns()).toEqual(Array(32).fill(initial));

  await openSheet(page, 'bulk-editor');
  const sticky = manager.locator('[data-field="sticky"]');
  await sticky.locator('input[type="number"]').fill('17');
  await sticky.getByLabel('Apply this sticky value to all selected entries', { exact: true }).click();
  await expect.poll(async () => Object.values((await readBook(page)).entries).every(entry => entry.sticky === 17)).toBe(true);
  await expect(rows.locator('td[data-col="sticky"]')).toHaveCount(0);

  await closeSheet(page);
  await tableScroller(page).evaluate(node => { node.scrollTop = 0; });
  await openSheet(page, 'display');
  const columns = manager.locator('.stwid--column-visibility');
  const trigger = columns.getByLabel('Choose which columns are visible', { exact: true });
  const stickyOption = columns.locator('label').filter({ hasText: /^Sticky$/ });
  await trigger.click();
  // Enable adjacent columns in reverse order to catch append-only insertion.
  await columns.locator('label').filter({ hasText: /^Cooldown$/ }).click();
  await expect(table.locator('th[data-col="cooldown"]')).toBeVisible();
  await stickyOption.click();
  const stickyHeader = table.locator('th[data-col="sticky"]');
  await expect(stickyHeader).toBeVisible();
  const revealed = [...initial.slice(0, -1), 'sticky', 'cooldown', 'trigger'];
  expect(await rowColumns()).toEqual(Array(32).fill(revealed));
  await expect(rows.first().locator('input[name="sticky"]')).toHaveValue('17');
  const last = rows.last();
  await expect(last).not.toBeInViewport();
  await expect(last.locator('td[data-col="sticky"][data-stwid-pending]')).toHaveText('17');

  await stickyOption.click();
  await expect(stickyHeader).toBeHidden();
  await stickyOption.click();
  await expect(stickyHeader).toBeVisible();
  await trigger.click();
  await closeSheet(page);
  expect(await rowColumns()).toEqual(Array(32).fill(revealed));
  await expect(rows.first().locator('input[name="sticky"]')).toHaveValue('17');

  // The scroll root changes from the manager to the table wrapper on desktop.
  await page.setViewportSize({ width: 1280, height: 700 });
  await last.scrollIntoViewIfNeeded();
  const lastInput = last.locator('input[name="sticky"]');
  await expect(lastInput).toHaveValue('17');
  await lastInput.fill('23');
  await lastInput.press('Tab');
  await expect.poll(async () => (await readBook(page)).entries[31].sticky).toBe(23);
  expect((await readBook(page)).entries[0].sticky).toBe(17);
});

test('title and chevron remount a populated list with working edits and range selection', async ({ page }) => {
  const root = book(page);
  const title = root.locator('.stwid--head > .stwid--title');
  const chevron = root.getByRole('button', { name: 'Collapse or expand this book', exact: true });
  const rows = root.locator('.stwid--entry-list > .stwid--entry[data-uid]');
  const original = await root.locator('.stwid--entry-list').elementHandle();
  await title.click();
  await expect(rows).toHaveCount(32);
  expect(await original.evaluate(list => list.isConnected)).toBe(false);
  await chevron.click();
  await expect(rows).toHaveCount(0);
  await title.click();
  await expect(rows).toHaveCount(32);
  await title.click();
  await expect(rows).toHaveCount(0);
  await chevron.click();
  await expect(rows).toHaveCount(32);
  await expect(root.locator('.stwid--entry-list')).not.toHaveAttribute('aria-busy', 'true');

  const enabled = rows.first().locator('.stwid--enabled');
  await enabled.click();
  await expect(enabled).toHaveAttribute('aria-checked', 'false');
  await expect.poll(async () => (await readBook(page)).entries[0].disable).toBe(true);
  await rows.first().locator('.stwid--selector').click();
  await rows.nth(3).locator('.stwid--selector').click({ modifiers: ['Shift'] });
  const selected = root.locator('.stwid--entry.stwid--state-selected');
  await expect(selected).toHaveCount(4);
  expect(await selected.evaluateAll(items => items.map(row => row.dataset.uid))).toEqual(['0', '1', '2', '3']);
});
