import { test, expect } from '@playwright/test';
import {
  MAIN_BOOK, LONG_FOLDER, assertRuntimeErrors, book, openDrawer, openSheet, readBook, reloadHost,
  seedFixtures, sheet, tools,
} from './helpers.mjs';

const numbered = i => 'Mobile QA — Book ' + String(i).padStart(2, '0');
const empty = 'Mobile empty folder';
const bar = page => page.locator('.stwid--book-selection');
const dialog = page => sheet(page, 'move-books');
const group = page => page.locator('.stwid--folder').filter({
  has: page.locator('.stwid--folder-label', { hasText: LONG_FOLDER }),
});
const check = (page, name) => book(page, name).getByRole('checkbox', { name: 'Select book ' + name, exact: true });
const button = (root, name) => root.getByRole('button', { name, exact: true });
const move = page => button(bar(page), 'Move to folder');
const confirmMove = page => dialog(page).locator('.stwid--move-confirm');
const folder = (page, name) => dialog(page).getByRole('radio', { name, exact: true });
const registry = page => page.evaluate(() => JSON.parse(localStorage.getItem('stwid--folder-registry')));
const query = page => page.getByRole('searchbox', { name: 'Search books', exact: true, includeHidden: true });
const touch = () => test.info().project.use.hasTouch;
const press = async locator => touch() ? locator.tap() : locator.click();

async function start(page, name) {
  if (name) {
    await press(button(book(page, name), 'Book menu'));
    await press(button(page.locator('.stwid--context-menu'), 'Select book'));
  } else {
    if (await tools(page).isVisible()) await openSheet(page, 'tools');
    else await page.locator('.stwid--icon-tab__bar button[data-tab-id="folders"]:visible').first().click();
    await press(button(page, 'Select books'));
  }
  await expect(bar(page)).toBeVisible();
  await expect(bar(page)).toHaveAttribute('aria-busy', 'false');
}

test.beforeEach(async ({ page }) => {
  await seedFixtures(page);
  await openDrawer(page);
});
test.afterEach(async ({ page }, info) => { await assertRuntimeErrors(page, info); });

test('select books across folders, cancel, skip books already there and persist only metadata', async ({ page }, info) => {
  const moved = [numbered(2), numbered(4)];
  const before = await Promise.all(moved.map(name => readBook(page, name)));
  const writes = [];
  page.on('request', request => {
    if (request.url().endsWith('/api/worldinfo/edit')) writes.push(request.postDataJSON().name);
  });
  await start(page);
  await expect(move(page)).toBeDisabled();
  const groupCheck = group(page).locator('.stwid--check-folder');
  if (await book(page).isVisible()) await press(group(page).locator('.stwid--folder-toggle'));
  await press(groupCheck);
  await expect(groupCheck).toBeChecked();
  await expect(group(page).locator('.stwid--book-group-count')).toHaveText('2 of 2');
  await press(check(page, moved[0]));
  await press(book(page, moved[1]).locator('.stwid--head > .stwid--title'));
  await expect(bar(page).locator('output')).toHaveText('4 selected');
  await page.screenshot({ path: info.outputPath('selected.png') });
  await press(move(page));
  await expect(confirmMove(page)).toBeDisabled();
  await dialog(page).getByRole('searchbox').fill('empty');
  await press(folder(page, empty));
  await expect(confirmMove(page)).toHaveText('Move 4 books');
  await press(button(dialog(page), 'Cancel'));
  await expect(bar(page).locator('output')).toHaveText('4 selected');
  expect(writes).toEqual([]);
  await press(move(page));
  await press(folder(page, LONG_FOLDER));
  await expect(confirmMove(page)).toHaveText('Move 2 books');
  await expect(dialog(page).locator('.stwid--move-stats')).toContainText('2 already here');
  await press(dialog(page).locator('summary'));
  await expect(dialog(page).locator('li')).toHaveCount(4);
  await page.screenshot({ path: info.outputPath('review.png') });
  await press(confirmMove(page));
  await expect(bar(page)).toHaveCount(0);
  expect(writes).toEqual(moved);
  await reloadHost(page);
  await openDrawer(page);
  for (const [index, name] of moved.entries()) {
    await expect(group(page).locator('.stwid--head > .stwid--title', { hasText: name })).toHaveCount(1);
    const original = before[index];
    expect(await readBook(page, name)).toEqual({ ...original, metadata: { ...original.metadata, folder: LONG_FOLDER } });
  }
});

test('book menu, range, hidden count, select all matching, clear and inline folder creation', async ({ page }) => {
  await start(page, numbered(2));
  await expect(check(page, numbered(2))).toBeChecked();
  if (touch()) {
    await press(button(bar(page), 'Range'));
    await press(check(page, numbered(5)));
  } else {
    await check(page, numbered(5)).click({ modifiers: ['Shift'] });
  }
  const count = bar(page).locator('output');
  await expect(count).toHaveText('4 selected');
  await query(page).fill('Book 1');
  await expect(count).toHaveText('4 selected · 4 hidden');
  await press(button(bar(page), 'Select all'));
  await expect(count).toHaveText('7 selected · 4 hidden');
  await press(button(bar(page), 'Clear selection'));
  await expect(count).toHaveText('0 selected');
  await press(button(bar(page), 'Select all'));
  await expect(count).toHaveText('3 selected');
  await press(move(page));
  await press(dialog(page).locator('.stwid--move-create'));
  const input = dialog(page).getByRole('textbox', { name: 'New folder name' });
  for (const invalid of [' ', 'a/b', empty.toUpperCase()]) {
    await input.fill(invalid);
    await expect(confirmMove(page)).toBeDisabled();
  }
  const dest = "New <QA> & O'Brien 東京";
  await input.fill('  ' + dest + ' ');
  await expect(confirmMove(page)).toBeEnabled();
  expect(await registry(page)).not.toContain(dest);
  await press(confirmMove(page));
  await expect(bar(page)).toHaveCount(0);
  await expect(query(page)).toHaveValue('Book 1');
  expect(await registry(page)).toContain(dest);
  for (const i of [10, 11, 12]) expect((await readBook(page, numbered(i))).metadata.folder).toBe(dest);
  expect((await readBook(page, numbered(2))).metadata.folder).toBe('');
});

test('failed save keeps only the failed book, blocks dismissal while writing and retries once', async ({ page }, info) => {
  const first = numbered(2), second = numbered(3), last = numbered(4);
  const writes = [];
  let resume;
  const gate = new Promise(resolve => { resume = resolve; });
  await page.route('**/api/worldinfo/edit', async route => {
    const name = route.request().postDataJSON().name;
    writes.push(name);
    if (writes.length === 1) await gate;
    if (name === second && writes.length === 2) return route.abort('failed');
    return route.continue();
  });
  await start(page, first);
  for (const name of [second, last]) await press(check(page, name));
  await press(move(page));
  await press(folder(page, empty));
  try {
    await press(confirmMove(page));
    await expect(dialog(page)).toHaveAttribute('aria-busy', 'true');
    await expect(dialog(page).getByRole('status')).toContainText('Moving 1 of 3');
    await expect(confirmMove(page)).toBeDisabled();
    await expect(button(dialog(page), 'Cancel')).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeVisible();
    await expect.poll(() => writes).toEqual([first]);
  } finally {
    resume();
  }
  await expect(dialog(page).getByRole('status')).toHaveText('2 moved, 0 skipped, 1 failed.');
  await expect(folder(page, empty)).toBeChecked();
  const remaining = dialog(page).locator('li');
  await expect(remaining).toHaveCount(1);
  await expect(remaining).toContainText(second);
  await expect(remaining).toContainText('Save failed');
  await expect(confirmMove(page)).toHaveText('Retry selected');
  expect((await readBook(page, second)).metadata.folder).toBe('');
  await page.screenshot({ path: info.outputPath('retry.png') });
  await press(confirmMove(page));
  await expect(bar(page)).toHaveCount(0);
  expect(writes).toEqual([first, second, last, second]);
  for (const name of [first, second, last]) expect((await readBook(page, name)).metadata.folder).toBe(empty);
});

test('mixed folder selection follows the filter and restores expansion, keyboard focus and scroll', async ({ page }) => {
  if (!await book(page).isVisible()) await press(group(page).locator('.stwid--folder-toggle'));
  await press(book(page).locator('.stwid--head > .stwid--title'));
  const rows = book(page).locator('.stwid--entry');
  await expect(rows.first()).toBeVisible();
  const list = page.locator('.stwid--books');
  await start(page);
  await expect(rows).toHaveCount(0);
  const toggle = group(page).locator('.stwid--check-folder');
  await check(page, MAIN_BOOK).focus();
  await page.keyboard.press('Space');
  await expect(toggle).toHaveAttribute('aria-checked', 'mixed');
  await query(page).fill('Book 01');
  await expect(group(page).locator('.stwid--book-group-count')).toHaveText('0 of 1');
  await press(toggle);
  await expect(bar(page).locator('output')).toHaveText('2 selected · 1 hidden');
  await press(toggle);
  await expect(bar(page).locator('output')).toHaveText('1 selected · 1 hidden');
  await query(page).fill('');
  await expect(toggle).toHaveAttribute('aria-checked', 'mixed');
  await press(group(page).locator('.stwid--folder-toggle'));
  await expect(book(page)).toBeHidden();
  await press(move(page));
  await press(folder(page, LONG_FOLDER));
  await expect(confirmMove(page)).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(move(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(bar(page)).toHaveCount(0);
  await expect(rows.first()).toBeVisible();
  await expect(list.locator('.stwid--book-check')).toHaveCount(0);
  await list.evaluate(el => { el.scrollTop = 320; });
  const top = await list.evaluate(el => el.scrollTop);
  await start(page);
  await press(button(bar(page), 'Done'));
  await expect(rows.first()).toBeVisible();
  expect(top).toBeGreaterThan(0);
  await expect.poll(async () => Math.abs(await list.evaluate(el => el.scrollTop) - top)).toBeLessThanOrEqual(2);
});

test('selection and draft destination survive rotation, breakpoint changes and Escape without writes', async ({ page }) => {
  const requests = [];
  page.on('request', request => {
    if (/\/api\/worldinfo\/(?:edit|get|delete)$/.test(request.url())) requests.push(request.url());
  });
  await start(page, numbered(2));
  const checkBox = check(page, numbered(3));
  if (touch()) {
    for (const locator of [checkBox, group(page).locator('.stwid--check-folder'), move(page),
      ...['Range', 'Select all', 'Clear selection', 'Done'].map(name => button(bar(page), name))]) {
      const { width, height } = await locator.boundingBox();
      expect(width).toBeGreaterThanOrEqual(44);
      expect(height).toBeGreaterThanOrEqual(44);
    }
  }
  const original = page.viewportSize();
  const rotated = { width: original.height, height: original.width };
  await page.setViewportSize(rotated);
  await press(checkBox);
  await expect(bar(page).locator('output')).toHaveText('2 selected');
  await press(move(page));
  await press(button(dialog(page), 'New folder'));
  const input = dialog(page).getByRole('textbox', { name: 'New folder name' });
  await input.fill('My draft');
  for (const size of [{ width: 1000, height: 660 }, { width: 1001, height: 660 }, original]) {
    await page.setViewportSize(size);
    await expect(input).toHaveValue('My draft');
    await expect(confirmMove(page)).toBeInViewport();
    if (size.width === 1000) {
      // The desktop splitter clears its inline width after a debounce.
      // Check the first mobile frame with narrow and wide saved panels
      // even when this browser has already delivered its resize callback.
      const widths = await bar(page).evaluate(el => {
        const list = el.parentElement;
        const original = list.style.width;
        try {
          return ['', '320px', '1160px'].map(width => {
            list.style.width = width;
            return el.clientWidth;
          });
        } finally {
          list.style.width = original;
        }
      });
      expect(widths).toEqual([widths[0], widths[0], widths[0]]);
    }
    for (const layout of [bar(page), dialog(page), dialog(page).locator('.stwid--sheet-body')]) {
      expect(await layout.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    }
  }
  await page.keyboard.press('Escape');
  await expect(bar(page).locator('output')).toHaveText('2 selected');
  expect(await registry(page)).not.toContain('My draft');
  if (touch()) {
    await page.setViewportSize({ width: 610, height: 320 });
    await press(button(bar(page), 'Range'));
    await bar(page).evaluate(el => { el.style.fontSize = '23px'; });
    const output = bar(page).locator('output');
    await expect(output).toContainText('Tap the last book');
    expect(await output.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect(await page.locator('.stwid--books').evaluate(el => el.clientHeight)).toBeGreaterThanOrEqual(44);
    await press(button(bar(page), 'Range'));
  }
  await press(button(bar(page), 'Done'));
  await expect(bar(page)).toHaveCount(0);
  expect(requests).toEqual([]);
});

test('entry selection requires confirmation, survives cancel, and clears only on approval', async ({ page }) => {
  const name = numbered(2);
  await press(book(page, name).locator('.stwid--head > .stwid--title'));
  const selected = book(page, name).locator('.stwid--selector').first();
  await press(selected);
  await expect(selected).toHaveAttribute('aria-checked', 'true');
  const prompt = page.locator('dialog[open]:not(.stwid--sheet)').filter({ hasText: 'Clear the current entry selection' });
  for (const cancel of [true, false]) {
    await press(button(book(page, name), 'Book menu'));
    await press(button(page.locator('.stwid--context-menu'), 'Select book'));
    await expect(prompt).toBeVisible();
    await press(prompt.locator(cancel ? '.popup-button-cancel' : '.popup-button-ok'));
    if (cancel) {
      await expect(selected).toHaveAttribute('aria-checked', 'true');
      await expect(bar(page)).toHaveCount(0);
    }
  }
  await expect(check(page, name)).toBeChecked();
  await press(button(bar(page), 'Done'));
  await expect(selected).toHaveAttribute('aria-checked', 'false');
});

test('entry search and visibility narrow select all without changing active lorebooks', async ({ page }) => {
  const active = () => page.evaluate(async () => [...(await import('/scripts/world-info.js')).selected_world_info]);
  const original = await active();
  await start(page);
  await query(page).fill('keyword29');
  await expect(button(bar(page), 'Select all')).toBeDisabled();
  await press(page.locator('.stwid--search-entries'));
  await press(button(bar(page), 'Select all'));
  await expect(bar(page).locator('output')).toHaveText('1 selected');
  if (touch()) {
    const modal = await openSheet(page, 'tools');
    await expect(modal.locator('.stwid--icon-tab__content[data-tab-id="folders"]')).toBeHidden();
    await expect(button(modal, 'New Book')).toHaveCount(0);
  } else {
    await page.getByRole('tab', { name: 'Visibility', exact: true }).click();
  }
  const trigger = button(page, 'Visibility filters');
  for (const [mode, count] of [['allActive', '1 selected · 1 hidden'], ['allBooks', '1 selected']]) {
    if (await trigger.getAttribute('aria-expanded') !== 'true') await press(trigger);
    await press(page.locator(`button[data-mode="${mode}"]`));
    await expect(bar(page).locator('output')).toHaveText(count);
  }
  if (touch()) await press(sheet(page, 'tools').locator('.stwid--sheet-close'));
  await press(move(page));
  await press(folder(page, empty));
  await press(confirmMove(page));
  await expect(bar(page)).toHaveCount(0);
  expect(await active()).toEqual(original);
  expect((await readBook(page)).metadata.folder).toBe(empty);
  expect((await readBook(page, numbered(1))).metadata.folder).toBe(LONG_FOLDER);
});

test('a hidden primary book leaves review and an external jump releases selection without saving', async ({ page }) => {
  test.skip(!await page.locator('script[src*="HidePrimaryLorebooks" i]').count(), 'Requires the companion extension');
  const writes = [];
  page.on('request', request => {
    if (request.url().endsWith('/api/worldinfo/edit')) writes.push(request.postDataJSON().name);
  });
  const hidden = numbered(3);
  await start(page, numbered(2));
  await press(check(page, hidden));
  await press(move(page));
  await press(folder(page, empty));
  await press(dialog(page).locator('summary'));
  await expect(dialog(page).locator('li')).toHaveCount(2);
  await page.evaluate(async name => {
    const { characters, eventSource, eventTypes } = SillyTavern.getContext();
    characters.push({ avatar: 'book-move.png', name: 'Book move QA',
      data: { name: 'Book move QA', extensions: { world: name } } });
    await eventSource.emit(eventTypes.CHARACTER_PAGE_LOADED);
  }, hidden);
  await expect(dialog(page).locator('li')).toHaveCount(1);
  await expect(dialog(page).locator('li')).toContainText(numbered(2));
  await expect(confirmMove(page)).toHaveText('Move 1 book');
  await expect(book(page, hidden)).toBeHidden();
  expect(await page.evaluate(async name => {
    const root = document.querySelector('.stwid--body[data-extension-src]').dataset.extensionSrc.split('/src/')[0];
    return (await import(root + '/index.js')).jumpToEntry(name, 0);
  }, hidden)).toBe(true);
  await expect(dialog(page)).toHaveCount(0);
  await expect(bar(page)).toHaveCount(0);
  await expect(page.locator('.stwid--editor textarea[name="comment"]')).toHaveValue('Entry 00 — Fixture');
  expect(writes).toEqual([]);
});

test('book menu moves work without folder grouping or the Folders tab', async ({ page }) => {
  const grouping = page.locator('#stwid-feature-folder-grouping');
  const hidden = page.locator('#stwid-hidden-tab-folders');
  const set = (control, value) => control.evaluate((input, checked) => {
    if (input.checked !== checked) input.click();
  }, value);
  try {
    await set(hidden, true);
    await set(grouping, false);
    await expect(group(page)).toBeHidden();
    await expect(page.locator('.stwid--books > .stwid--book .stwid--head > .stwid--title', { hasText: MAIN_BOOK })).toBeVisible();
    await expect(book(page)).toBeVisible();
    await start(page, MAIN_BOOK);
    await press(check(page, numbered(5)));
    await press(move(page));
    await press(folder(page, empty));
    await press(confirmMove(page));
    await expect(bar(page)).toHaveCount(0);
    expect((await readBook(page)).metadata.folder).toBe(empty);
    expect((await readBook(page, numbered(5))).metadata.folder).toBe(empty);
  } finally {
    await set(grouping, true);
    await set(hidden, false);
    await page.evaluate(async () => {
      const { saveSettings, saveSettingsDebounced } = await import('/script.js');
      (await import('/scripts/utils.js')).cancelDebounce(saveSettingsDebounced);
      await saveSettings();
    });
  }
  await expect(group(page)).toBeVisible();
});

test('a desktop draft is safe when book selection is requested', async ({ page }) => {
  if (touch()) await page.setViewportSize({ width: 1180, height: 800 });
  const name = numbered(1);
  if (!await book(page, name).isVisible()) await group(page).locator('.stwid--folder-toggle').click();
  await book(page, name).locator('.stwid--head > .stwid--title').click();
  await book(page, name).locator('.stwid--entry .stwid--comment').first().click();
  const field = page.locator('.stwid--editor textarea[name="comment"]');
  // The host automatically saves after a debounce. Keep that request
  // pending for the guard check, independently of machine or browser speed.
  let resume;
  const gate = new Promise(resolve => { resume = resolve; });
  const writes = [];
  await page.route('**/api/worldinfo/edit', async route => {
    writes.push(route.request().postDataJSON().name);
    await gate;
    await route.continue();
  });
  const saved = page.waitForResponse(response => response.url().endsWith('/api/worldinfo/edit'));
  const original = await readBook(page, name);
  try {
    await field.fill('Unsaved draft');
    await expect.poll(() => writes).toEqual([name]);
    await button(book(page, name), 'Book menu').click();
    await button(page.locator('.stwid--context-menu'), 'Select book').click();
    await expect(page.locator('#toast-container')).toContainText('Save or discard entry edits');
    await expect(bar(page)).toHaveCount(0);
    await expect(field).toHaveValue('Unsaved draft');
    expect(await readBook(page, name)).toEqual(original);
  } finally {
    resume();
  }
  expect((await saved).ok()).toBe(true);
  const updated = await readBook(page, name);
  expect(updated.entries[0].comment).toBe('Unsaved draft');
  expect(updated.metadata).toEqual(original.metadata);
  expect(writes).toEqual([name]);
});

test('a range includes a collapsed folder and opens with the right checks, including after a cancelled move', async ({ page }) => {
  // Put one endpoint in the earlier folder. The two books in the later
  // folder must be included even though neither checkbox has mounted.
  const first = numbered(2);
  await page.evaluate(async ({ name, folder }) => {
    const wi = await import('/scripts/world-info.js');
    const data = await wi.loadWorldInfo(name);
    data.metadata.folder = folder;
    await wi.saveWorldInfo(name, data, true);
  }, { name: first, folder: empty });
  await reloadHost(page);
  await openDrawer(page);
  const before = page.locator('.stwid--folder').filter({
    has: page.locator('.stwid--folder-label', { hasText: empty }),
  });
  if (!await book(page, first).isVisible()) await press(before.locator('.stwid--folder-toggle'));
  await start(page, first);
  const middle = group(page);
  if (await book(page).isVisible()) await press(middle.locator('.stwid--folder-toggle'));
  await expect(middle.locator('.stwid--check-book:visible')).toHaveCount(0);
  const last = check(page, numbered(3));
  if (touch()) {
    await press(button(bar(page), 'Range'));
    await press(last);
  } else {
    await last.click({ modifiers: ['Shift'] });
  }
  await expect(bar(page).locator('output')).toHaveText('4 selected');
  await expect(middle.locator('.stwid--check-folder')).toBeChecked();
  await press(move(page));
  await press(button(dialog(page), 'Cancel'));
  await press(middle.locator('.stwid--folder-toggle'));
  await expect(check(page, MAIN_BOOK)).toBeChecked();
  await expect(check(page, numbered(1))).toBeChecked();
  await press(button(bar(page), 'Done'));
  await expect(book(page)).toBeHidden();
  await expect(book(page, first)).toBeVisible();
  await expect(book(page, first).locator('.stwid--head > .stwid--title')).toHaveAttribute('draggable', 'true');
});

test('books that become hidden while a previous save is in flight are skipped', async ({ page }) => {
  test.skip(!await page.locator('script[src*="HidePrimaryLorebooks" i]').count(), 'Requires the companion extension');
  const writes = [];
  let resume;
  const gate = new Promise(resolve => { resume = resolve; });
  await page.route('**/api/worldinfo/edit', async route => {
    writes.push(route.request().postDataJSON().name);
    if (writes.length === 1) await gate;
    await route.continue();
  });
  await start(page, numbered(2));
  await press(check(page, numbered(3)));
  await press(check(page, numbered(4)));
  await press(move(page));
  await press(folder(page, empty));
  try {
    await press(confirmMove(page));
    await expect.poll(() => writes).toEqual([numbered(2)]);
    await page.evaluate(async name => {
      const { characters, eventSource, eventTypes } = SillyTavern.getContext();
      characters.push({ avatar: 'mid-save.png', name: 'Save QA',
        data: { name: 'Save QA', extensions: { world: name } } });
      await eventSource.emit(eventTypes.CHARACTER_PAGE_LOADED);
    }, numbered(3));
    await expect(book(page, numbered(3))).toBeHidden();
  } finally {
    resume();
  }
  await expect(bar(page)).toHaveCount(0);
  expect(writes).toEqual([numbered(2), numbered(4)]);
  expect((await readBook(page, numbered(3))).metadata.folder).toBe('');
});

test('an entry save in progress blocks starting book selection without interrupting the save', async ({ page }) => {
  const name = numbered(2);
  const root = book(page, name);
  await press(root.locator('.stwid--head > .stwid--title'));
  const enabled = root.locator('.stwid--entry[data-uid="0"] .stwid--enabled');
  let resume;
  const gate = new Promise(resolve => { resume = resolve; });
  await page.route('**/api/worldinfo/edit', async route => {
    await gate;
    await route.continue();
  });
  const saved = page.waitForResponse(response => response.url().endsWith('/api/worldinfo/edit'));
  try {
    await press(enabled);
    await press(button(root, 'Book menu'));
    await press(button(page.locator('.stwid--context-menu'), 'Select book'));
    await expect(page.locator('#toast-container')).toContainText('Finish the current operation');
    await expect(bar(page)).toHaveCount(0);
  } finally {
    resume();
  }
  expect((await saved).ok()).toBe(true);
  await expect(enabled).toBeEnabled();
  expect((await readBook(page, name)).entries[0].disable).toBe(true);
  await start(page, name);
  await expect(check(page, name)).toBeChecked();
  await press(button(bar(page), 'Done'));
});

test('a removed destination or refused folder creation leaves books untouched and the selection available', async ({ page }) => {
  const writes = [];
  page.on('request', request => {
    if (request.url().endsWith('/api/worldinfo/edit')) writes.push(request.postDataJSON().name);
  });
  await start(page, numbered(2));
  await press(check(page, numbered(3)));
  await press(move(page));
  await press(folder(page, empty));
  await page.evaluate(folder => {
    localStorage.setItem('stwid--folder-registry', JSON.stringify([folder]));
  }, LONG_FOLDER);
  await press(confirmMove(page));
  await expect(dialog(page).getByRole('status')).toContainText('no longer available');
  await expect(confirmMove(page)).toBeDisabled();
  await expect(folder(page, empty)).toHaveCount(0);
  await press(button(dialog(page), 'New folder'));
  await dialog(page).getByRole('textbox', { name: 'New folder name' }).fill('Unavailable storage');
  // Only this disposable page's folder registry rejects a write.
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'stwid--folder-registry') {
        Storage.prototype.setItem = original;
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      }
      return original.call(this, key, value);
    };
  });
  await press(confirmMove(page));
  await expect(dialog(page).getByRole('alert')).toContainText('could not be saved');
  expect(await registry(page)).not.toContain('Unavailable storage');
  await press(button(dialog(page), 'Cancel'));
  await expect(bar(page).locator('output')).toHaveText('2 selected');
  await press(button(bar(page), 'Done'));
  expect(writes).toEqual([]);
});

test('move into the first folder with the Drawer installed on its own', async ({ page }) => {
  // Expose two ungrouped fixtures on the next page. No extension or
  // library settings outside this browser context need to be changed.
  const names = [numbered(2), numbered(3)];
  const dest = 'First folder';
  await page.route('**/api/extensions/discover', async route => {
    const response = await route.fetch();
    const extensions = await response.json();
    await route.fulfill({ response, json: extensions.filter(item =>
      item.name.split('/').pop() !== 'SillyTavern-HidePrimaryLorebooks') });
  });
  await page.route('**/api/settings/get', async route => {
    const response = await route.fetch();
    const data = await response.json();
    await route.fulfill({ response, json: { ...data, world_names: names } });
  });
  await page.evaluate(() => localStorage.removeItem('stwid--folder-registry'));
  await reloadHost(page);
  await openDrawer(page);
  await expect(page.locator('#hide-primary-lorebooks-show')).toHaveCount(0);
  await expect(page.locator('.stwid--folder')).toHaveCount(0);
  const writes = [];
  page.on('request', request => {
    if (request.url().endsWith('/api/worldinfo/edit')) writes.push(request.postDataJSON().name);
  });
  await start(page);
  await press(button(bar(page), 'Select all'));
  await expect(bar(page).locator('output')).toHaveText('2 selected');
  await press(move(page));
  const input = dialog(page).getByRole('textbox', { name: 'New folder name' });
  await expect(input).toBeVisible();
  await expect(dialog(page).getByRole('searchbox')).toBeHidden();
  await expect(confirmMove(page)).toBeDisabled();
  await input.fill(dest);
  await press(button(dialog(page), 'Cancel'));
  expect(writes).toEqual([]);
  expect((await registry(page)) ?? []).toEqual([]);
  await press(move(page));
  await input.fill(dest);
  await press(confirmMove(page));
  await expect(bar(page)).toHaveCount(0);
  expect(writes.sort()).toEqual(names);
  expect(await registry(page)).toEqual([dest]);
  await reloadHost(page);
  await openDrawer(page);
  await expect(page.locator('.stwid--folder-label')).toHaveText(dest);
  await expect(page.locator('.stwid--folder .stwid--book')).toHaveCount(2);
  for (const name of names) expect((await readBook(page, name)).metadata.folder).toBe(dest);
});
