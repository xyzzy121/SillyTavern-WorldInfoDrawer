import { test, expect } from '@playwright/test';
import {
  MAIN_BOOK, LONG_BOOK, LONG_FOLDER, assertRuntimeErrors, book, closeSheet, openDrawer,
  openEntry, openSheet, readBook, reloadHost, seedFixtures, sheet, tableScroller, tools,
} from './helpers.mjs';

const destination = 'Mobile QA — Book 03';
const bar = page => page.locator('.stwid--selection-bar');
const action = (page, name) => bar(page).getByRole('button', { name, exact: true });
const row = (page, uid) => book(page).locator(`.stwid--entry[data-uid="${uid}"]`);
const search = page => page.getByRole('searchbox', { name: 'Search books', exact: true });
const manager = page => page.locator('.stwid--editor > .stwid--entry-manager');
const hostPrompt = page => page.locator('dialog[open]:not(.stwid--sheet)');

async function revealBook(page) {
  if (!await book(page).isVisible()) {
    await page.locator('.stwid--folder').filter({
      has: page.locator('.stwid--folder-label', { hasText: LONG_FOLDER }),
    }).locator('.stwid--folder-toggle').tap();
  }
  await expect(book(page)).toBeVisible();
}

async function expand(page) {
  await revealBook(page);
  await book(page).locator('.stwid--head > .stwid--title').tap();
  await expect(row(page, 0)).toBeVisible();
}

async function openManager(page) {
  await revealBook(page);
  await book(page).getByRole('button', { name: 'Book menu', exact: true }).tap();
  await page.locator('.stwid--context-menu').getByRole('button', { name: 'Entry Manager' }).tap();
  await expect(tableScroller(page).locator('tr[data-uid]')).toHaveCount(32);
}

async function target(control) {
  await control.scrollIntoViewIfNeeded();
  const box = await control.evaluate(el => {
    const rect = el.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return { height: rect.height, width: rect.width, hit: el.contains(hit) };
  });
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.hit).toBe(true);
}

async function noOverflow(locator) {
  expect(await locator.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
}

async function pick(page, command, name) {
  await action(page, command).tap();
  const picker = sheet(page, 'destination');
  await expect(picker).toBeVisible();
  await expect(picker.getByRole('button', { name: MAIN_BOOK, exact: true })).toHaveCount(command === 'Copy' ? 1 : 0);
  await picker.getByRole('searchbox').fill(name.slice(-7));
  const choice = picker.getByRole('button', { name, exact: true });
  await target(choice);
  await choice.tap();
}

test.beforeEach(async ({ page }) => {
  await seedFixtures(page);
  await openDrawer(page);
});
test.afterEach(async ({ page }, info) => { await assertRuntimeErrors(page, info); });

test('Search and Tools preserve layout, focus and scroll across dismissal and breakpoint changes', async ({ page }) => {
  await target(tools(page));
  await target(search(page));
  await target(page.locator('.stwid--search-entries'));
  const badge = tools(page).locator('.stwid--filter-count');
  // Some profiles already hide the host's bundled primary character book.
  const initial = Number(await badge.textContent());
  expect([0, 1]).toContain(initial);
  await search(page).fill('Book');
  await expect(badge).toHaveText(String(initial + 1));
  const list = page.locator('.stwid--books');
  await expect(book(page)).toHaveClass(/stwid--filter-query/);
  await expect(book(page, LONG_BOOK)).toBeVisible();
  await list.evaluate(el => { el.scrollTop = el.scrollHeight; });
  const before = await list.evaluate(el => el.scrollTop);
  const modal = await openSheet(page, 'tools');
  const body = modal.locator('.stwid--sheet-body');
  await expect(body.locator('.stwid--icon-tab__content[role="group"]')).toHaveCount(5);
  await expect(body.locator('.stwid--icon-tab__content').last()).toHaveAccessibleName('Settings');
  await target(modal.locator('.stwid--sheet-close'));
  await expect(modal.locator('.stwid--sheet-close')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  expect(await modal.evaluate(el => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Tab');
  await expect(modal.locator('.stwid--sheet-close')).toBeFocused();
  await noOverflow(body);
  await body.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expect(modal).toBeVisible();
  expect(await list.evaluate(el => el.scrollTop)).toBe(before);
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  await expect(tools(page)).toBeFocused();
  await expect(search(page)).toHaveValue('Book');
  expect(await list.evaluate(el => el.scrollTop)).toBe(before);
  await openSheet(page, 'tools');
  await modal.tap({ position: { x: 2, y: 2 } });
  await expect(modal).toHaveCount(0);
  await expect(list).toBeVisible();
  await page.setViewportSize({ width: 1000, height: 640 });
  await openSheet(page, 'tools');
  await page.setViewportSize({ width: 1001, height: 640 });
  await expect(modal).toHaveCount(0);
  await expect(tools(page)).toBeHidden();
  await page.getByRole('tab', { name: 'Search', exact: true }).tap();
  await expect(search(page)).toHaveValue('Book');
  await page.setViewportSize({ width: 320, height: 568 });
  await target(page.getByRole('button', { name: 'Clear search' }));
  await noOverflow(page.locator('.stwid--filter'));
  await page.getByRole('button', { name: 'Clear search' }).tap();
  await expect(search(page)).toHaveValue('');
  await expect(badge).toHaveText(String(initial));
  if (!initial) await expect(badge).toBeHidden();
});

test('hidden Search and Lorebooks tabs leave Tools and the rendering override reachable', async ({ page }) => {
  const setHidden = async hidden => {
    for (const id of ['search', 'lorebooks']) {
      await page.locator('#stwid-hidden-tab-' + id).evaluate((el, value) => {
        if (el.checked !== value) el.click();
      }, hidden);
    }
  };
  try {
    await setHidden(true);
    await expect(search(page)).toHaveCount(0);
    await target(tools(page));
    const modal = await openSheet(page, 'tools');
    await expect(modal.locator('[data-tab-id="lorebooks"].stwid--icon-tab__content')).toBeHidden();
    const override = modal.getByRole('checkbox', { name: 'Show all rows' });
    await override.tap();
    await expect(override).toBeChecked();
    await closeSheet(page);
    await openSheet(page, 'tools');
    await expect(override).toBeChecked();
    await closeSheet(page);
  } finally {
    // Restore the shared profile before teardown. WebKit can otherwise
    // dispatch a pending debounced save after Playwright removes its routes.
    await setHidden(false);
    await page.evaluate(async () => {
      const { saveSettings, saveSettingsDebounced } = await import('/script.js');
      (await import('/scripts/utils.js')).cancelDebounce(saveSettingsDebounced);
      await saveSettings();
    });
  }
  await reloadHost(page);
  await openDrawer(page);
  await expect(search(page)).toBeVisible();
  const reset = await openSheet(page, 'tools');
  await expect(reset.locator('[data-tab-id="lorebooks"].stwid--icon-tab__content')).toBeVisible();
  await expect(reset.getByRole('checkbox', { name: 'Show all rows' })).not.toBeChecked();
  await closeSheet(page);
});

test('the drawer and an open sheet follow a shortened, offset visual viewport', async ({ page }) => {
  // Browser emulation has no software keyboard. Model the viewport events
  // independently from layout resize and check the content stays operable.
  const modal = await openSheet(page, 'tools');
  await page.evaluate(() => {
    const viewport = window.visualViewport;
    Object.defineProperties(viewport, {
      height: { configurable: true, value: 300 },
      offsetTop: { configurable: true, value: 28 },
    });
    viewport.dispatchEvent(new Event('resize'));
    viewport.dispatchEvent(new Event('scroll'));
  });
  const container = page.locator('#WorldInfo');
  for (const part of [container, modal]) {
    await expect.poll(async () => {
      const rect = await part.boundingBox();
      return [Math.round(rect.y), Math.round(rect.height)];
    }).toEqual([28, 300]);
  }
  await target(modal.locator('.stwid--sheet-close'));
  await closeSheet(page);
  await expand(page);
  await row(page, 0).locator('.stwid--selector').tap();
  await target(action(page, 'Copy'));
  const bottom = await bar(page).evaluate(el => el.getBoundingClientRect().bottom);
  expect(bottom).toBeLessThanOrEqual(328);
  await page.evaluate(() => {
    delete window.visualViewport.height;
    delete window.visualViewport.offsetTop;
    window.visualViewport.dispatchEvent(new Event('resize'));
  });
  await expect.poll(async () => Math.round((await container.boundingBox()).height)).toBe(page.viewportSize().height);
  await expect(bar(page)).toContainText('1 selected');
});

test('entry actions expose strategy and selection with visible touch targets', async ({ page }) => {
  await expand(page);
  const first = row(page, 0);
  for (const selector of ['.stwid--selector', '.stwid--enabled', '.stwid--entry-more']) {
    await target(first.locator(selector));
  }
  const more = first.getByRole('button', { name: 'More entry actions' });
  await more.tap();
  const panel = sheet(page, 'entry');
  await expect(panel.getByRole('button', { name: 'Constant' })).toHaveAttribute('aria-pressed', 'true');
  await panel.getByRole('button', { name: 'Normal' }).tap();
  await expect.poll(async () => (await readBook(page)).entries[0].constant).toBe(false);
  await more.tap();
  await panel.getByRole('button', { name: 'Select entry' }).tap();
  await row(page, 1).locator('.stwid--comment').tap();
  await expect(bar(page)).toContainText('2 selected');
  await expect(page.locator('.stwid--editor-panel')).toBeHidden();
  for (const label of ['Range', 'Copy', 'Move', 'Delete', 'Done']) await target(action(page, label));
  await action(page, 'Done').tap();
  await more.tap();
  await panel.getByRole('button', { name: 'Edit entry' }).tap();
  await expect(page.locator('.stwid--editor textarea[name="comment"]')).toHaveValue('Entry 00 — Main');
});

for (const command of ['Copy', 'Move', 'Delete']) {
  test(`${command} confirms hidden selections, cancellation keeps UIDs and success persists exactly once`, async ({ page }) => {
    await expand(page);
    await row(page, 0).locator('.stwid--selector').tap();
    await row(page, 1).locator('.stwid--comment').tap();
    await page.locator('.stwid--search-entries').tap();
    await search(page).fill('keyword0');
    await expect(bar(page)).toContainText('2 selected · 1 hidden');
    const writes = [];
    page.on('request', request => {
      if (request.url().endsWith('/api/worldinfo/edit')) writes.push(request.postDataJSON().name);
    });
    const request = async () => {
      if (command === 'Delete') await action(page, command).tap();
      else await pick(page, command, destination);
      await expect(hostPrompt(page)).toContainText('1 selected entry is');
      await expect(hostPrompt(page)).toContainText(command + ' all 2');
    };
    await request();
    await hostPrompt(page).locator('.popup-button-cancel').tap();
    await expect(bar(page)).toContainText('2 selected · 1 hidden');
    expect(writes).toEqual([]);
    await request();
    await hostPrompt(page).locator('.popup-button-ok').tap();
    await expect(bar(page)).toBeHidden();
    const source = await readBook(page);
    expect(Object.keys(source.entries)).toHaveLength(command === 'Copy' ? 32 : 30);
    expect(Boolean(source.entries[0])).toBe(command === 'Copy');
    expect(Boolean(source.entries[1])).toBe(command === 'Copy');
    expect(source.metadata.mobileQaMarker).toBe('preserve-me');
    const dest = await readBook(page, destination);
    expect(Object.keys(dest.entries)).toHaveLength(command === 'Delete' ? 2 : 4);
    if (command !== 'Delete') {
      expect(Object.values(dest.entries).map(x => x.comment)).toEqual(expect.arrayContaining(['Entry 00 — Main', 'Entry 01 — Main']));
    }
    expect(writes).toEqual(command === 'Move' ? [destination, MAIN_BOOK] : [command === 'Copy' ? destination : MAIN_BOOK]);
  });
}

test('same-book copy duplicates a single entry and deleting one visible entry still asks first', async ({ page }) => {
  await expand(page);
  await row(page, 0).locator('.stwid--selector').tap();
  await action(page, 'Delete').tap();
  await expect(hostPrompt(page)).toContainText('Delete the selected entry?');
  await hostPrompt(page).locator('.popup-button-cancel').tap();
  await pick(page, 'Copy', MAIN_BOOK);
  await expect(bar(page)).toBeHidden();
  await expect.poll(async () => Object.values((await readBook(page)).entries).filter(x => x.comment === 'Entry 00 — Main').length).toBe(2);
});

for (const command of ['Delete', 'Move']) {
  test(command + ' retains the selection after a failed save and a retry changes the data once', async ({ page }) => {
    await expand(page);
    await row(page, 0).locator('.stwid--selector').tap();
    const before = await readBook(page, destination);
    const attempts = [];
    let failed = false;
    await page.route('**/api/worldinfo/edit', route => {
      const { name } = route.request().postDataJSON();
      attempts.push(name);
      if (!failed && name === MAIN_BOOK) {
        failed = true;
        return route.abort('failed');
      }
      return route.continue();
    });
    const perform = async () => {
      if (command === 'Move') return pick(page, command, destination);
      await action(page, command).tap();
      await hostPrompt(page).locator('.popup-button-ok').tap();
    };
    await perform();
    await expect.poll(() => failed).toBe(true);
    await expect(action(page, command)).toBeEnabled();
    await expect(bar(page)).toContainText('1 selected');
    expect(attempts).toEqual(command === 'Move' ? [destination, MAIN_BOOK, destination] : [MAIN_BOOK]);
    expect((await readBook(page)).entries[0].comment).toBe('Entry 00 — Main');
    expect((await readBook(page, destination)).entries).toEqual(before.entries);
    await perform();
    await expect(bar(page)).toBeHidden();
    expect((await readBook(page)).entries[0]).toBeUndefined();
    const copies = Object.values((await readBook(page, destination)).entries)
      .filter(entry => entry.comment === 'Entry 00 — Main');
    expect(copies).toHaveLength(command === 'Move' ? 1 : 0);
  });
}

test('New Entry opens the host editor and saves exactly one entry to the chosen book', async ({ page }) => {
  await revealBook(page);
  await book(page).getByRole('button', { name: 'Book menu', exact: true }).tap();
  await page.locator('.stwid--context-menu').getByRole('button', { name: 'New Entry' }).tap();
  await expect(page.locator('.stwid--context-menu')).toHaveCount(0);
  await expect(page.locator('.stwid--editor textarea[name="comment"]')).toBeVisible();
  await expect.poll(async () => Object.keys((await readBook(page)).entries).length).toBe(33);
  expect((await readBook(page)).metadata.mobileQaMarker).toBe('preserve-me');
  expect(Object.keys((await readBook(page, destination)).entries)).toHaveLength(2);
});

test('editor sections retain native controls, summaries, focus mode and the visible Back button', async ({ page }) => {
  await openEntry(page);
  const editor = page.locator('.stwid--editor');
  const back = page.locator('.stwid--mobile-back-btn');
  const content = editor.locator('textarea[name="content"]');
  await expect(content).toBeInViewport();
  await expect(editor.locator('details.stwid--editor-section')).toHaveCount(4);
  await expect(editor.locator('details.stwid--editor-section[open]')).toHaveCount(0);
  for (const name of ['activation', 'matching', 'recursion', 'advanced']) {
    const section = editor.locator('details[data-section="' + name + '"]');
    const summary = section.locator('summary');
    await summary.tap();
    await summary.evaluate(el => el.scrollIntoView({ block: 'start' }));
    await expect(back).toBeInViewport({ ratio: 1 });
    await noOverflow(editor);
    if (name === 'activation') {
      await section.locator('[name="order"]').fill('412');
      await section.locator('[name="probability"]').tap();
      await expect.poll(async () => (await readBook(page)).entries[0].order).toBe(412);
    } else if (name === 'matching') {
      await expect(section.locator('[name="characterFilter"]')).toHaveCount(1);
      await expect(section.locator('[name="triggers"]')).toHaveCount(1);
      const ams = section.locator('.stwid--ams');
      await ams.locator('.userSettingsInnerExpandable').tap();
      await expect(ams.locator('[name="matchScenario"]')).toBeVisible();
      await ams.locator('.userSettingsInnerExpandable').tap();
      await expect(ams.locator('[name="matchScenario"]')).toBeHidden();
    } else if (name === 'recursion') {
      await expect(section.locator('[name="ignoreBudget"]')).toBeVisible();
    } else {
      await expect(section.locator('[name="group"]')).toBeVisible();
      await expect(section.locator('[name="automationId"]')).toBeVisible();
    }
    await summary.tap();
    if (name === 'activation') await expect(summary).toContainText('Order 412');
  }
  await editor.getByRole('button', { name: 'Focus', exact: true }).tap();
  await expect(content).toBeInViewport();
  await expect(back).toBeInViewport();
  await editor.getByRole('button', { name: 'Unfocus', exact: true }).tap();
  await back.tap();
  await expect(book(page)).toBeVisible();
});

test('Manager pins headers and entry names, preserves unapplied values and keeps Find accessible', async ({ page }) => {
  await openManager(page);
  const root = manager(page);
  const wrap = tableScroller(page);
  await expect(root.locator('.stwid--manager-count')).toHaveText('32 of 32 matching entries selected');
  const first = wrap.locator('tr[data-uid]').first();
  await expect(wrap.locator('th[data-col="strategy"] .stwid--column-header > div').first()).toBeInViewport({ ratio: 1 });
  await expect(first.locator('select.stwid--strategy')).toBeInViewport({ ratio: 1 });
  await target(first.locator('.stwid--manager-move'));
  const writes = [];
  page.on('request', request => {
    if (request.url().endsWith('/api/worldinfo/edit')) writes.push(request.url());
  });
  const panel = await openSheet(page, 'bulk-editor');
  const value = panel.locator('[data-field="probability"] input');
  await value.fill('27');
  await noOverflow(panel.locator('.stwid--sheet-body'));
  await closeSheet(page);
  await openSheet(page, 'bulk-editor');
  await expect(value).toHaveValue('27');
  const originalSize = page.viewportSize();
  await page.setViewportSize({ width: 1001, height: 754 });
  await expect(panel).toHaveCount(0);
  await root.getByRole('tab', { name: 'Bulk Editor', exact: true }).tap();
  await expect(root.locator('[data-field="probability"] input')).toHaveValue('27');
  await page.setViewportSize(originalSize);
  await openSheet(page, 'bulk-editor');
  await expect(value).toHaveValue('27');
  expect(writes).toEqual([]);
  const applyAll = panel.locator('.stwid--sheet-footer').getByRole('button', { name: 'Apply all containers with unsaved changes' });
  await target(applyAll);
  await applyAll.tap();
  await expect.poll(async () => Object.values((await readBook(page)).entries)
    .filter(entry => entry.probability === 27).length).toBe(32);
  await closeSheet(page);
  expect(writes).toHaveLength(1);
  await wrap.evaluate(el => { el.scrollTop = 665; el.scrollLeft = 430; });
  await expect.poll(() => wrap.evaluate(el => {
    const rect = el.getBoundingClientRect();
    const heading = el.querySelector('th[data-col="entry"]').getBoundingClientRect();
    const visible = [...el.querySelectorAll('tbody td[data-col="entry"]')].find(td => td.getBoundingClientRect().top >= heading.bottom);
    const entry = visible?.getBoundingClientRect();
    return Boolean(entry && entry.top < rect.bottom && Math.abs(entry.left - rect.left) < 3 &&
      entry.width < rect.width / 2 && Math.abs(heading.top - rect.top) < 4 &&
      visible.contains(document.elementFromPoint(entry.x + 10, entry.y + 10)));
  })).toBe(true);
  const find = root.getByRole('button', { name: 'Find entries', exact: true });
  await target(find);
  await find.tap();
  await root.getByRole('searchbox', { name: 'Find in matching entries' }).fill('uid:31');
  await expect(root.locator('.stwid--find-match [data-col="entry"]')).toBeInViewport();
  await root.getByRole('button', { name: 'Close Find', exact: true }).tap();
  await expect(root.locator('.stwid--manager-find')).toBeHidden();
});
