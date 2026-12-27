import { test, expect } from '@playwright/test';
import { seedFixtures, openDrawer, reloadHost, book, readBook, assertRuntimeErrors } from './helpers.mjs';

const NAME = 'Mobile QA — Book 12';
const COUNT = 1000;
const drawer = page => page.locator('.stwid--list');
const rows = page => book(page, NAME).locator('.stwid--entry[data-uid]');
const row = (page, uid) => book(page, NAME).locator(`.stwid--entry[data-uid="${uid}"]`);
const title = page => book(page, NAME).locator('.stwid--head > .stwid--title');
const tab = (page, id) => drawer(page).locator(`[role=tab][data-tab-id="${id}"]`);

async function startSelection(page) {
  await row(page, 0).locator('.stwid--selector').click();
  const help = page.locator('#toast-container .toast').filter({ has: page.locator('.stwid--help-toast') });
  await help.click();
  await expect(help).toHaveCount(0);
}

async function scrollToEdge(page, edge) {
  const list = book(page, NAME).locator('.stwid--entry-list');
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
  await tab(page, 'lorebooks').click();
  const all = drawer(page).getByRole('checkbox', { name: 'Show all rows', exact: true });
  await all.check();
  await expect(book(page, NAME).locator('.stwid--entry.stwid--state-selected')).toHaveCount(COUNT);
  await page.evaluate(() => document.querySelector('#WI-SP-button .drawer-toggle').click());
  await expect(drawer(page)).toBeHidden();
  await openDrawer(page);
  await expect(all).not.toBeChecked();
  await scrollToEdge(page, 'bottom');
  await expect(row(page, COUNT - 1)).toHaveClass(/stwid--state-selected/);
});

test('range across search matches includes filtered entries and reports only query-hidden targets', async ({ page }) => {
  await tab(page, 'search').click();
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
  await tab(page, 'search').click();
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
