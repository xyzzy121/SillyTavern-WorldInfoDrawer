import { test, expect } from '@playwright/test';
import { openSheet, closeSheet, seedFixtures, openDrawer, reloadHost, book, readBook, assertRuntimeErrors } from './helpers.mjs';

const NAME = 'Mobile QA — Book 12';
const COUNT = 1000;
const drawer = page => page.locator('.stwid--list');
const rows = page => book(page, NAME).locator('.stwid--entry[data-uid]');
const row = (page, uid) => book(page, NAME).locator(`.stwid--entry[data-uid="${uid}"]`);
const title = page => book(page, NAME).locator('.stwid--head > .stwid--title');

async function startSelection(page) {
  await row(page, 0).locator('.stwid--selector').click();
  const help = page.locator('#toast-container .toast').filter({ has: page.locator('.stwid--help-toast') });
  await expect(page.locator('.stwid--selection-bar')).toBeVisible();
  await expect(help).toHaveCount(0);
}

async function scrollToEdge(page, edge) {
  const list = book(page, NAME).locator('.stwid--entry-list');
  // Focused checkboxes are pinned. Move focus off the selected row so we
  // exercise eviction and restoration, including in pointer-enabled browsers.
  await list.evaluate(list => {
    if (list.contains(document.activeElement)) document.activeElement.blur();
  });
  // Search clearing can restore preceding headers and push this book entirely
  // outside the viewport. Wait for its reserved space before scrolling back.
  await expect.poll(() => list.evaluate(node => node.offsetHeight)).toBeGreaterThan(1000);
  await list.evaluate((list, edge) => {
    const scroller = list.closest('.stwid--books');
    scroller.scrollTop += list.getBoundingClientRect()[edge] - scroller.getBoundingClientRect()[edge];
  }, edge);
  await expect(row(page, edge === 'top' ? 0 : COUNT - 1)).toBeInViewport();
  await expect(row(page, edge === 'top' ? COUNT - 1 : 0)).toHaveCount(0);
  expect(await rows(page).count()).toBeLessThan(150);
}

test.beforeEach(async ({ page }) => {
  await seedFixtures(page);
  await page.evaluate(async ({ name, count }) => {
    const wi = await import('/scripts/world-info.js');
    const entries = Object.fromEntries(Array.from({ length: count }, (_, uid) => [uid, {
      ...structuredClone(wi.newWorldInfoEntryTemplate), uid, characterFilter: [],
      comment: `Viewport ${String(uid).padStart(4, '0')}`, key: [uid === 0 || uid === count - 1 ? 'book-boundary' : `word-${uid}`],
      content: `Drawer viewport test ${uid}`,
    }]));
    const response = await fetch('/api/worldinfo/edit', {
      method: 'POST', headers: SillyTavern.getContext().getRequestHeaders(),
      body: JSON.stringify({ name, data: { entries, metadata: { stwid: { sort: { sort: 'uid', direction: 'ascending' } } } } }),
    });
    if (!response.ok) throw new Error(`Synthetic fixture save failed (${response.status})`);
  }, { name: NAME, count: COUNT });
  await reloadHost(page);
  await openDrawer(page);
  await title(page).click();
  await scrollToEdge(page, 'top');
});
test.afterEach(async ({ page }, info) => { await assertRuntimeErrors(page, info); });

test('Expand All after clearing search paints the first screen before any scrolling', async ({ page }) => {
  const list = drawer(page).locator('.stwid--books');
  const tools = await openSheet(page, 'tools');
  await tools.getByRole('button', { name: 'Collapse All Books', exact: true }).tap();
  await expect(rows(page)).toHaveCount(0);
  const query = drawer(page).getByRole('searchbox', { name: 'Search books' });
  await query.fill('Book 12');
  await expect(book(page, 'Mobile QA — Book 03')).toBeHidden();
  await drawer(page).getByRole('button', { name: 'Clear search' }).tap();
  await expect(book(page, 'Mobile QA — Book 03')).toBeVisible();
  await list.evaluate(el => { el.scrollTop = 0; });
  await openSheet(page, 'tools');
  await tools.getByRole('button', { name: 'Expand All Books', exact: true }).tap();
  await expect(tools).toHaveCount(0);
  await expect.poll(() => list.locator('.stwid--windowed').count()).toBeGreaterThan(10);
  await expect.poll(() => list.evaluate(root => {
    const viewport = root.getBoundingClientRect();
    return [...root.querySelectorAll('.stwid--entry[data-uid]')].some(el => {
      const rect = el.getBoundingClientRect();
      return rect.bottom > viewport.top && rect.top < viewport.bottom;
    });
  })).toBe(true);
  expect(await list.locator('.stwid--entry[data-uid]').count()).toBeLessThan(150);
});

test('scrollbar jumps between expanded books paint the destination even before intersection delivery', async ({ page }) => {
  // Reuse the disposable books. Together the ten lists cross the threshold,
  // while each book is small enough to fit the Full renderer on its own.
  const names = Array.from({ length: 10 }, (_, i) => `Mobile QA — Book ${String(i + 2).padStart(2, '0')}`);
  await page.evaluate(async ({ names, source }) => {
    const wi = await import('/scripts/world-info.js');
    const data = await wi.loadWorldInfo(source);
    const entries = Object.fromEntries(Object.entries(data.entries).slice(0, 60));
    for (const name of names) {
      const response = await fetch('/api/worldinfo/edit', {
        method: 'POST', headers: SillyTavern.getContext().getRequestHeaders(),
        body: JSON.stringify({ name, data: { entries } }),
      });
      if (!response.ok) throw new Error(`Multi-book fixture save failed (${response.status})`);
    }
  }, { names, source: NAME });
  await reloadHost(page);
  await openDrawer(page);
  // Deliberately hold the shared visibility observer so the test cannot
  // accidentally pass by receiving an early notification on a fast machine.
  await page.evaluate(() => {
    const Native = window.IntersectionObserver;
    window.IntersectionObserver = class extends Native {
      constructor(callback, options) {
        super(options?.rootMargin === '100% 0px' ? () => {} : callback, options);
      }
    };
  });
  for (const name of names) {
    const target = book(page, name);
    if (await target.locator('.stwid--entry-list.stwid--state-collapsed').count()) {
      await target.locator('.stwid--head > .stwid--title').evaluate(el => el.click());
    }
  }
  for (const name of [names[4], names[8], names[1], names[7]]) {
    const list = book(page, name).locator('.stwid--entry-list');
    await expect(list).toHaveClass(/stwid--windowed/);
    const painted = await list.evaluate(async node => {
      const root = node.closest('.stwid--books');
      root.scrollTop += node.getBoundingClientRect().top - root.getBoundingClientRect().top;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return Boolean(node.querySelector('.stwid--entry[data-uid]'));
    });
    expect(painted).toBe(true);
    await expect(list.locator('.stwid--entry[data-uid="0"]')).toBeInViewport();
  }
});

test('selected UIDs survive eviction, collapse, temporary Full rendering and a real drawer close', async ({ page }) => {
  await expect(row(page, 0)).toHaveAttribute('aria-setsize', String(COUNT));
  await startSelection(page);
  await scrollToEdge(page, 'bottom');
  await expect(row(page, COUNT - 1)).toHaveAttribute('aria-posinset', String(COUNT));
  await row(page, COUNT - 1).locator('.stwid--selector').click({ modifiers: ['Shift'] });
  await scrollToEdge(page, 'top');
  await expect(row(page, 1)).toHaveClass(/stwid--state-selected/);
  await title(page).click();
  await expect(rows(page)).toHaveCount(0);
  await title(page).click();
  await scrollToEdge(page, 'top');
  await expect(row(page, 1)).toHaveClass(/stwid--state-selected/);
  await openSheet(page, 'tools');
  const all = drawer(page).getByRole('checkbox', { name: 'Show all rows', exact: true });
  await all.check();
  await closeSheet(page);
  await expect(book(page, NAME).locator('.stwid--entry.stwid--state-selected')).toHaveCount(COUNT);
  await page.evaluate(() => document.querySelector('#WI-SP-button .drawer-toggle').click());
  await expect(drawer(page)).toBeHidden();
  await openDrawer(page);
  await openSheet(page, 'tools');
  await expect(all).not.toBeChecked();
  await closeSheet(page);
  await scrollToEdge(page, 'bottom');
  await expect(row(page, COUNT - 1)).toHaveClass(/stwid--state-selected/);
});

test('range across search matches includes filtered entries and reports only query-hidden targets', async ({ page }) => {
  await drawer(page).locator('.stwid--search-entries input').check();
  const search = drawer(page).getByRole('searchbox', { name: 'Search books', exact: true });
  await search.fill('book-boundary');
  await expect(rows(page)).toHaveCount(2);
  await startSelection(page);
  await row(page, COUNT - 1).locator('.stwid--selector').click({ modifiers: ['Shift'] });
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('Delete');
  const confirm = page.locator('dialog[open]').filter({ hasText: 'currently hidden by filters' });
  await expect(confirm).toContainText('998');
  await confirm.locator('.popup-button-cancel').click();
  await expect(confirm).toHaveCount(0);
  await search.fill('');
  await expect(search).toHaveValue('');
  await scrollToEdge(page, 'top');
  await expect(row(page, 1)).toHaveClass(/stwid--state-selected/);
  await scrollToEdge(page, 'bottom');
  await expect(row(page, 998)).toHaveClass(/stwid--state-selected/);
  expect(Object.keys((await readBook(page, NAME)).entries)).toHaveLength(COUNT);
});

test('unmounted edits and membership changes become searchable and remounted controls use current data', async ({ page }) => {
  await expect(row(page, 500)).toHaveCount(0);
  await page.evaluate(async name => {
    const wi = await import('/scripts/world-info.js');
    const data = await wi.loadWorldInfo(name);
    data.entries[500].key = ['offscreen-content'];
    data.entries[500].comment = 'Changed while away';
    delete data.entries[499];
    data.entries[1001] = { ...structuredClone(data.entries[500]), uid: 1001, comment: 'New entry' };
    await wi.saveWorldInfo(name, data, true);
  }, NAME);
  await drawer(page).locator('.stwid--search-entries input').check();
  const search = drawer(page).getByRole('searchbox', { name: 'Search books', exact: true });
  await search.fill('offscreen-content');
  await expect(rows(page)).toHaveCount(2);
  await expect(row(page, 500).locator('.stwid--comment')).toHaveText('Changed while away');
  await expect(row(page, 1001).locator('.stwid--comment')).toHaveText('New entry');
  await row(page, 500).locator('.stwid--enabled').click();
  await expect.poll(async () => (await readBook(page, NAME)).entries[500].disable).toBe(true);
  await search.fill('');
  await scrollToEdge(page, 'top');
  await expect(row(page, 500)).toHaveCount(0);
  await search.fill('offscreen-content');
  await expect(row(page, 500).locator('.stwid--enabled')).toHaveAttribute('aria-checked', 'false');
});

test('touch Range includes offscreen matches and preserves earlier selections across filters', async ({ page }) => {
  const bar = page.locator('.stwid--selection-bar');
  const range = bar.getByRole('button', { name: 'Range' });
  const search = drawer(page).getByRole('searchbox', { name: 'Search books' });
  await row(page, 1).locator('.stwid--selector').tap();
  await row(page, 0).locator('.stwid--comment').tap();
  await drawer(page).locator('.stwid--search-entries').tap();
  await search.fill('book-boundary');
  await expect(rows(page)).toHaveCount(2);
  await expect(bar).toContainText('2 selected · 1 hidden');
  await range.tap();
  await expect(range).toHaveAttribute('aria-pressed', 'true');
  await row(page, COUNT - 1).locator('.stwid--comment').tap();
  await expect(range).toHaveAttribute('aria-pressed', 'false');
  await expect(bar).toContainText('3 selected · 1 hidden');
  await drawer(page).getByRole('button', { name: 'Clear search' }).tap();
  await scrollToEdge(page, 'top');
  await expect(row(page, 1)).toHaveClass(/stwid--state-selected/);
  await expect(row(page, 2)).not.toHaveClass(/stwid--state-selected/);
  await range.tap();
  await row(page, 1).tap();
  await expect(bar).toContainText('1000 selected');
  await scrollToEdge(page, 'bottom');
  await expect(row(page, 998)).toHaveClass(/stwid--state-selected/);
  await bar.getByRole('button', { name: 'Done' }).tap();
  await expect(bar).toBeHidden();
  await expect(row(page, 998).locator('.stwid--selector')).toHaveAttribute('aria-checked', 'false');
});
