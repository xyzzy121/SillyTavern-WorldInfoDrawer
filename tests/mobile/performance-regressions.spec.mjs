import { test, expect } from '@playwright/test';
import { openSheet, closeSheet, tableScroller, seedFixtures, openDrawer, book, readBook, reloadHost, assertRuntimeErrors } from './helpers.mjs';

// These fixtures belong to the isolated mobile profile. No live lorebooks or
// model providers are used. Run this file separately from the small-screen matrix.
const NAME = 'Performance QA — deferred rows';
const COUNT = 1000;
const manager = page => page.locator('.stwid--editor > .stwid--entry-manager');
const rows = page => manager(page).locator('.stwid--order-table tbody > tr[data-uid]');
async function extensionRoot(page) {
  return page.evaluate(() => {
    const root = document.querySelector('.stwid--body[data-extension-src]').dataset.extensionSrc.split('/src/')[0];
    return root;
  });
}

async function jump(page, uid) {
  const root = await extensionRoot(page);
  return page.evaluate(async ({ root, name, uid }) => (await import(`${root}/index.js`)).jumpToEntry(name, uid), { root, name: NAME, uid });
}

async function openManager(page) {
  await book(page, NAME).getByLabel('Book menu', { exact: true }).click();
  await page.locator('.stwid--blocker .stwid--entry-manager').click();
  await expect(manager(page)).toBeVisible();
  await expect(manager(page).locator('tbody')).toHaveClass(/stwid--windowed/);
  await expect(rows(page).first()).toBeVisible();
  expect(await rows(page).count()).toBeLessThan(80);
}

test.beforeEach(async ({ page }, info) => {
  await page.addInitScript(() => {
    const NativeObserver = window.IntersectionObserver;
    window.stwidActiveHydrationObservers = 0;
    window.IntersectionObserver = class extends NativeObserver {
      constructor(callback, options) {
        super(callback, options);
        this.stwidTracked = options?.rootMargin === '600px 0px';
        if (this.stwidTracked) window.stwidActiveHydrationObservers++;
      }
      disconnect() {
        if (this.stwidTracked) window.stwidActiveHydrationObservers--;
        this.stwidTracked = false;
        super.disconnect();
      }
    };
  });
  if (info.title.includes('first interaction')) {
    // Hold only this extension's viewport callback. Real click/focus/keyboard
    // events must still edit a cell before scheduled hydration has happened.
    await page.addInitScript(() => {
      const NativeObserver = window.IntersectionObserver;
      const held = [];
      window.stwidDeliverHeldObservers = () => { for (const deliver of held.splice(0)) deliver(); };
      window.IntersectionObserver = class extends NativeObserver {
        constructor(callback, options) {
          super((records, observer) => {
            if (options?.rootMargin === '600px 0px') {
              window.stwidSuppressedObserver = true;
              held.push(() => callback(records, observer));
              return;
            }
            callback(records, observer);
          }, options);
        }
      };
    });
  }
  await seedFixtures(page);
  await page.evaluate(async ({ name, count }) => {
    const wi = await import('/scripts/world-info.js');
    const entries = Object.fromEntries(Array.from({ length: count }, (_, uid) => [uid, {
      ...structuredClone(wi.newWorldInfoEntryTemplate), uid, characterFilter: [],
      comment: `Deferred ${String(uid).padStart(4, '0')}`,
      key: [`deferred-key-${uid}`], content: `Synthetic entry ${uid}.`,
      order: uid, probability: 100,
      extensions: { display_index: uid },
    }]));
    const response = await fetch('/api/worldinfo/edit', { method: 'POST', headers: SillyTavern.getContext().getRequestHeaders(),
      body: JSON.stringify({ name, data: { entries, metadata: { performanceQaMarker: 'preserve' } } }) });
    if (!response.ok) throw new Error(`Synthetic fixture save failed: ${response.status}`);
  }, { name: NAME, count: COUNT });
  await reloadHost(page);
  await openDrawer(page);
});

test.afterEach(async ({ page }, info) => { await assertRuntimeErrors(page, info); });

test('collapsed books search cached data, accept updates, and navigate to UID zero', async ({ page }) => {
  const entryRows = book(page, NAME).locator('.stwid--entry[data-uid]');
  await expect(entryRows).toHaveCount(0);
  await page.locator('.stwid--search-entries input').check();
  await page.getByRole('searchbox', { name: 'Search books', exact: true }).fill('deferred-key-999');
  await expect(book(page, NAME)).toBeVisible();
  await expect(entryRows).toHaveCount(0);
  await page.getByRole('searchbox', { name: 'Search books', exact: true }).fill('');
  await page.evaluate(async name => {
    const wi = await import('/scripts/world-info.js');
    const data = await wi.loadWorldInfo(name);
    data.entries[0].comment = 'Updated while no rows existed';
    await wi.saveWorldInfo(name, data, true);
  }, NAME);
  expect(await jump(page, 0)).toBe(true);
  await expect(page.locator('.stwid--editor textarea[name="comment"]')).toHaveValue('Updated while no rows existed');
  await page.locator('.stwid--mobile-back-btn').click();
  await book(page, NAME).locator('.stwid--head > .stwid--title').click();
  await expect(entryRows).toHaveCount(0);
  expect(await jump(page, 'missing')).toBe(false);
});

test('direct jumps reach distant entries and leave filtered targets out of the list', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const root = book(page, NAME);
  const entry = uid => root.locator(`.stwid--entry[data-uid="${uid}"]`);
  const comment = page.locator('.stwid--editor textarea[name="comment"]');
  const requests = [];
  page.on('request', request => {
    if (/\/api\/worldinfo\/(get|edit)$/.test(request.url())) requests.push(request.url());
  });
  expect(await jump(page, 999)).toBe(true);
  await expect(comment).toHaveValue('Deferred 0999');
  await expect(entry(999)).toHaveClass(/stwid--state-active/);
  await expect(entry(999)).toBeInViewport();
  await expect(entry(0)).toHaveCount(0);
  expect(await jump(page, 0)).toBe(true);
  await expect(entry(0)).toBeInViewport();
  await expect(entry(999)).toHaveCount(0);
  await page.locator('.stwid--list [role=tab][data-tab-id="search"]').click();
  await page.locator('.stwid--search-entries input').check();
  const search = page.getByRole('searchbox', { name: 'Search books', exact: true });
  await search.fill('deferred-key-999');
  await expect(entry(0)).toHaveCount(0);
  await expect(entry(999)).toBeAttached();
  const scroller = page.locator('.stwid--list .stwid--books');
  const position = await scroller.evaluate(el => el.scrollTop);
  expect(await jump(page, 500)).toBe(true);
  await expect(comment).toHaveValue('Deferred 0500');
  await expect(entry(500)).toHaveCount(0);
  await expect(search).toHaveValue('deferred-key-999');
  expect(await scroller.evaluate(el => el.scrollTop)).toBe(position);
  expect(requests).toEqual([]);
});

test('mobile Back returns to the last direct jump with independent Drawer and Manager rendering settings', async ({ page }) => {
  const root = book(page, NAME);
  const setMode = (view, mode) => page.locator(`#stwid-${view}-rendering`).evaluate((select, value) => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }, mode);
  const comment = page.locator('.stwid--editor textarea[name="comment"]');
  const back = page.locator('.stwid--mobile-back-btn');
  await setMode('manager', 'auto');
  for (const mode of ['auto', 'full']) {
    await setMode('drawer', mode);
    const tools = await openSheet(page, 'tools');
    expect(await jump(page, 0)).toBe(true);
    await expect(tools).toHaveCount(0);
    await expect(comment).toHaveValue('Deferred 0000');
    expect(await jump(page, 999)).toBe(true);
    await expect(comment).toHaveValue('Deferred 0999');
    await back.click();
    await expect(root.locator('.stwid--entry[data-uid="999"]')).toBeInViewport();
    if (mode === 'auto') await expect(root.locator('.stwid--entry[data-uid="0"]')).toHaveCount(0);
    else await expect(root.locator('.stwid--entry[data-uid]')).toHaveCount(COUNT);
  }
  await openManager(page);
  await setMode('manager', 'full');
  await expect(rows(page)).toHaveCount(COUNT);
  // The profile outlives the page. Do not leave either renderer in Full
  // mode for the next test while the host's save is still debounced.
  const restored = page.waitForResponse(response => {
    if (!response.ok() || !response.url().endsWith('/api/settings/save')) return false;
    const settings = response.request().postDataJSON()?.extension_settings?.worldInfoDrawer;
    return settings?.managerRendering === 'auto' && settings?.drawerRendering === 'auto';
  });
  await setMode('drawer', 'auto');
  await expect(rows(page)).toHaveCount(COUNT);
  await setMode('manager', 'auto');
  await expect(manager(page).locator('tbody')).toHaveClass(/stwid--windowed/);
  await back.click();
  await expect(root.locator('.stwid--entry[data-uid]')).not.toHaveCount(COUNT);
  await restored;
  await reloadHost(page);
  await expect(page.locator('#stwid-manager-rendering')).toHaveValue('auto');
  await expect(page.locator('#stwid-drawer-rendering')).toHaveValue('auto');
});

test('collapse releases selected rows and remount restores their logical selection', async ({ page }) => {
  const root = book(page, NAME);
  const title = root.locator('.stwid--head > .stwid--title');
  await title.click();
  const first = root.locator('.stwid--entry[data-uid="0"]');
  await first.locator('.stwid--selector').click();
  await root.locator('.stwid--entry[data-uid="3"] .stwid--selector').click({ modifiers: ['Shift'] });
  await expect(root.locator('.stwid--entry.stwid--state-selected')).toHaveCount(4);
  await title.click();
  await expect(root.locator('.stwid--entry[data-uid]')).toHaveCount(0);
  await title.click();
  await expect(first).toHaveClass(/stwid--state-selected/);
  for (let uid = 0; uid < 4; uid++) {
    await root.locator(`.stwid--entry[data-uid="${uid}"] .stwid--selector`).click();
  }
  await title.click();
  await expect(root.locator('.stwid--entry[data-uid]')).toHaveCount(0);
});

test('manager controls scale with viewport while bulk actions include untouched offscreen rows', async ({ page }, info) => {
  await openManager(page);
  const controls = manager(page).locator('tbody input, tbody select, tbody textarea');
  await expect.poll(() => controls.count()).toBeGreaterThan(0);
  const initialControls = await controls.count();
  expect(initialControls).toBeLessThan(COUNT);
  await expect(manager(page).locator('tbody [data-col="characterFilter"] input')).toHaveCount(0);
  await openSheet(page, 'bulk-editor');
  const probability = manager(page).locator('[data-field="probability"]');
  await probability.locator('input[type="number"]').fill('37');
  await probability.getByLabel('Apply this probability to all selected entries', { exact: true }).click();
  await expect.poll(async () => (await readBook(page, NAME)).entries[COUNT - 1].probability).toBe(37);
  const beforeScroll = await readBook(page, NAME);
  expect(Object.values(beforeScroll.entries).every(entry => entry.probability === 37)).toBe(true);
  expect(beforeScroll.metadata.performanceQaMarker).toBe('preserve');
  const position = manager(page).locator('[data-field="position"]');
  await position.locator('select').selectOption('1');
  const positionLabel = await position.locator('option[value="1"]').textContent();
  await position.getByLabel('Apply selected position to all selected entries', { exact: true }).click();
  await expect.poll(async () => (await readBook(page, NAME)).entries[COUNT - 1].position).toBe(1);
  await closeSheet(page);
  await tableScroller(page).evaluate(root => { root.scrollTop = root.scrollHeight; });
  const last = manager(page).locator('tbody > tr[data-uid="999"]');
  await expect(last.locator('select[name="position"]')).toHaveValue('1');
  await expect(last.locator('select[name="position"] option:checked')).toHaveText(positionLabel);
  expect(await rows(page).count()).toBeLessThan(80);
  await tableScroller(page).evaluate(root => { root.scrollTop = 0; });
  await openSheet(page, 'bulk-editor');
  await probability.locator('input[type="number"]').fill('43');
  await probability.getByLabel('Apply this probability to all selected entries', { exact: true }).click();
  await expect.poll(async () => (await readBook(page, NAME)).entries[COUNT - 1].probability).toBe(43);
  const afterScroll = await readBook(page, NAME);
  expect(Object.values(afterScroll.entries).every(entry => entry.probability === 43)).toBe(true);
  await closeSheet(page);
  await info.attach('deferred-control-counts', { body: JSON.stringify({ entries: COUNT, initialControls, afterScrollControls: await controls.count() }), contentType: 'application/json' });
  await page.locator('.stwid--mobile-back-btn').click();
  await expect(manager(page)).toHaveCount(0);
  expect(await page.evaluate(() => window.stwidActiveHydrationObservers)).toBe(0);
  await expect(book(page, NAME).locator('.stwid--entry[data-uid]')).toHaveCount(0);
  await openManager(page);
  await expect.poll(() => controls.count()).toBeGreaterThan(0);
  expect(await controls.count()).toBeLessThan(COUNT);
  expect(await page.evaluate(() => window.stwidActiveHydrationObservers)).toBe(1);
  for (let cycle = 0; cycle < 3; cycle++) {
    await page.locator('.stwid--mobile-back-btn').click();
    await expect(manager(page)).toHaveCount(0);
    expect(await page.evaluate(() => window.stwidActiveHydrationObservers)).toBe(0);
    await openManager(page);
    await expect.poll(() => controls.count()).toBeGreaterThan(0);
    expect(await controls.count()).toBeLessThan(COUNT);
    expect(await page.evaluate(() => window.stwidActiveHydrationObservers)).toBe(1);
  }
  await rows(page).first().locator('.stwid--comment-link').click();
  await expect(page.locator('.stwid--editor textarea[name="comment"]')).toHaveValue('Deferred 0000');
  await expect(manager(page)).toHaveCount(0);
  expect(await page.evaluate(() => window.stwidActiveHydrationObservers)).toBe(0);
  await page.locator('.stwid--mobile-back-btn').click();
  await expect(page.locator('.stwid--list')).toBeVisible();
});

test('manager Find traverses logical matches, preserves selection and resets temporary Full on close', async ({ page }) => {
  await openManager(page);
  const view = manager(page);
  const first = view.locator('tr[data-uid="0"]');
  await first.locator('.stwid--order-select').click();
  await expect(first).toHaveAttribute('aria-selected', 'false');
  // Escape must remount the original row and restore its Move button.
  const down = first.getByRole('button', { name: 'Move', exact: true });
  await down.focus();
  await expect(down).toBeFocused();
  await page.keyboard.press('Control+Shift+f');
  const field = view.getByRole('searchbox', { name: 'Find in matching entries' });
  await field.fill('UID:999');
  const result = view.locator('.stwid--find-match');
  await expect(result).toHaveAttribute('data-uid', '999');
  await expect(result).toHaveAttribute('aria-rowindex', '1001');
  await expect(result).toBeInViewport();
  await expect(first).toHaveCount(0);
  await field.fill('Deferred 099');
  await expect(view.locator('.stwid--manager-find output')).toHaveText('1 / 10');
  await field.press('Shift+Enter');
  await expect(result).toHaveAttribute('data-uid', '999');
  await field.press('Enter');
  await expect(result).toHaveAttribute('data-uid', '990');
  await field.fill('uid:0');
  await expect(first).toHaveAttribute('aria-selected', 'false');
  await field.fill('uid:999');
  await expect(first).toHaveCount(0);
  await field.press('Escape');
  await expect(field).toBeHidden();
  await expect(down).toBeFocused();
  await expect(down).toBeInViewport();
  await openSheet(page, 'display');
  const override = view.getByLabel('Show all rows');
  await override.check();
  await expect(rows(page)).toHaveCount(COUNT);
  await expect(first).toHaveAttribute('aria-selected', 'false');
  await closeSheet(page);
  await page.locator('.stwid--mobile-back-btn').click();
  await openManager(page);
  await openSheet(page, 'display');
  await expect(override).not.toBeChecked();
  await closeSheet(page);
});

test('manager holds a focused draft across fast scrolling, then releases distant controls', async ({ page }) => {
  await page.evaluate(() => Object.defineProperty(Element.prototype, 'moveBefore', { value: undefined }));
  await openManager(page);
  const view = manager(page);
  const row = view.locator('tr[data-uid="3"]');
  const order = row.locator('input[name="order"]');
  await order.fill('1122');
  for (const n of [0.25, 0.5, 0.75, 1]) {
    await tableScroller(page).evaluate((root, n) => { root.scrollTop = n * root.scrollHeight; }, n);
    await page.waitForTimeout(300);
    await expect(order).toBeFocused();
    await expect(order).toHaveValue('1122');
    expect(await rows(page).count()).toBeLessThan(80);
    expect(await rows(page).locator('input,select,textarea').count()).toBeLessThan(500);
  }
  await expect(view.locator('tr[data-uid="999"]')).toBeAttached();
  expect((await readBook(page, NAME)).entries[3].order).toBe(3);
  await order.blur();
  await expect.poll(async () => (await readBook(page, NAME)).entries[3].order).toBe(1122);
  await expect(row).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(view.locator('tr[data-uid="999"]')).toBeInViewport();
});

test('manager first interaction hydrates controls without losing a click or keyboard edit', async ({ page }) => {
  await openManager(page);
  await expect.poll(() => page.evaluate(() => window.stwidSuppressedObserver)).toBe(true);
  await tableScroller(page).evaluate(root => { root.scrollTop = root.scrollHeight; });
  const last = rows(page).filter({ has: page.locator('[data-col="entry"] .stwid--comment', { hasText: 'Deferred 0999' }) });
  await expect(last.locator('[data-col="order"]')).toHaveAttribute('data-stwid-pending', '');
  await last.locator('[data-col="order"]').focus();
  const order = last.locator('input[name="order"]');
  await expect(order).toBeFocused();
  await order.press('ArrowUp');
  await order.press('Tab');
  await expect.poll(async () => (await readBook(page, NAME)).entries[999].order).toBe(1000);
  const dragRow = manager(page).locator('tbody > tr[data-uid="996"]');
  const neighbor = manager(page).locator('tbody > tr[data-uid="995"]');
  const pendingDrag = dragRow.locator('[data-col="drag"]');
  const grip = pendingDrag;
  await expect(pendingDrag).toHaveAttribute('data-stwid-pending', '');
  await expect(grip).toHaveClass(/stwid--sortable-handle/);
  const tail = () => rows(page).evaluateAll(nodes => nodes.map(node => node.dataset.uid).filter(uid => Number(uid) >= 995));
  const beforeDrag = await tail();
  await tableScroller(page).evaluate(root => { root.scrollLeft = 0; });
  const pendingMove = last.locator('[data-col="drag"]');
  await expect(pendingMove).toHaveAttribute('data-stwid-pending', '');
  await pendingMove.tap({ position: { x: 22, y: 67 } });
  const moveSheet = page.locator('dialog[data-sheet="move"]');
  await expect(moveSheet.getByRole('button', { name: 'Move to last' })).toBeDisabled();
  await expect(moveSheet.getByRole('button', { name: 'Move to first' })).toBeEnabled();
  await closeSheet(page);
  expect(await tail()).toEqual(beforeDrag);
  await grip.click({ position: { x: 20, y: 20 } });
  // The grip is a drag target. A click must not replay a deferred up/down button.
  await page.waitForTimeout(300);
  expect(await tail()).toEqual(beforeDrag);
  await expect(pendingDrag).toHaveAttribute('data-stwid-pending', '');
  await neighbor.locator('[data-col="drag"]').scrollIntoViewIfNeeded();
  const gripBox = await grip.boundingBox();
  const neighborBox = await neighbor.boundingBox();
  await page.mouse.move(gripBox.x + gripBox.width / 2, gripBox.y + gripBox.height / 4);
  await page.mouse.down();
  // SillyTavern intentionally requires a 750ms press on mobile before sorting.
  await page.waitForTimeout(800);
  await page.mouse.move(gripBox.x + gripBox.width / 2, neighborBox.y + neighborBox.height / 4, { steps: 10 });
  await page.mouse.up();
  const reorderConfirmation = page.locator('dialog[open]').filter({ hasText: 'Save this row order?' });
  await expect(reorderConfirmation).toContainText('not in ascending Custom order');
  await reorderConfirmation.locator('.popup-button-ok').click();
  const afterDrag = beforeDrag.filter(uid => uid !== '996');
  afterDrag.splice(afterDrag.indexOf('995'), 0, '996');
  await expect.poll(tail).toEqual(afterDrag);
  await expect.poll(async () => (await readBook(page, NAME)).entries[996].extensions.display_index).toBe(995);
  const keyboardRow = rows(page).filter({ has: page.locator('[data-col="entry"] .stwid--comment', { hasText: 'Deferred 0998' }) });
  await expect(keyboardRow.locator('[data-col="enabled"]')).toHaveAttribute('data-stwid-pending', '');
  await keyboardRow.evaluate((row) => {
    row.dataset.keyboardToggleClicks = '0';
    row.addEventListener('click', (event) => {
      if (event.target.closest('.stwid--enabled')) row.dataset.keyboardToggleClicks = String(Number(row.dataset.keyboardToggleClicks) + 1);
    }, true);
  });
  // The title link immediately follows Enabled in the table's focus order.
  // Shift+Tab must hydrate that pending cell and preserve keyboard focus.
  await keyboardRow.locator('[data-col="entry"] .stwid--comment').focus();
  await page.keyboard.press('Shift+Tab');
  const keyboardEnabled = keyboardRow.locator('.stwid--enabled');
  await expect(keyboardEnabled).toBeFocused();
  await expect(keyboardEnabled).toHaveAttribute('role', 'button');
  await keyboardEnabled.press('Enter');
  await expect.poll(async () => (await readBook(page, NAME)).entries[998].disable).toBe(true);
  await expect(keyboardEnabled).toHaveAttribute('aria-pressed', 'false');
  await expect(keyboardRow).toHaveAttribute('data-keyboard-toggle-clicks', '1');
  await keyboardEnabled.press('Space');
  await expect.poll(async () => (await readBook(page, NAME)).entries[998].disable).toBe(false);
  await expect(keyboardEnabled).toHaveAttribute('aria-pressed', 'true');
  await expect(keyboardRow).toHaveAttribute('data-keyboard-toggle-clicks', '2');
  await expect(last.locator('[data-col="enabled"]')).toHaveAttribute('data-stwid-pending', '');
  const enabledCell = last.locator('[data-col="enabled"]');
  await enabledCell.scrollIntoViewIfNeeded();
  const box = await enabledCell.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.evaluate(() => window.stwidDeliverHeldObservers());
  await page.waitForTimeout(100);
  await expect(enabledCell).toHaveAttribute('data-stwid-pending', '');
  await page.mouse.up();
  await expect.poll(async () => (await readBook(page, NAME)).entries[999].disable).toBe(true);
  await expect(last.locator('[data-col="enabled"]')).not.toHaveAttribute('data-stwid-pending', '');
});
