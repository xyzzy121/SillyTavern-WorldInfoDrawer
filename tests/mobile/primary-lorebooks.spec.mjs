import { expect, test } from '@playwright/test';
import { openSheet, closeSheet, assertRuntimeErrors, book, LONG_FOLDER, MAIN_BOOK, openDrawer, readBook, reloadHost, seedFixtures } from './helpers.mjs';

const PRIMARY = 'Mobile QA — Book 02';
const OTHER = 'Mobile QA — Book 03';
const companion = 'script[src*="HidePrimaryLorebooks" i]';
const hostToggle = '#hide-primary-lorebooks-show';
const drawerToggle = '#stwid-show-primary-lorebooks';
const switchView = '#WorldInfo h3 > span[data-i18n="Worlds/Lorebooks"]';
const option = (page, select) => page.locator(`${select} option`).filter({ hasText: PRIMARY });

async function linkPrimary(page) {
  await openDrawer(page);
  const mobile = page.viewportSize().width <= 1000;
  if (mobile) await openSheet(page, 'tools');
  else await page.locator('.stwid--icon-tab__button[data-tab-id="visibility"]').click();
  await expect(page.locator(drawerToggle)).toBeVisible();
  await expect(book(page, PRIMARY)).toBeVisible();
  await page.evaluate(async name => {
    const { characters, eventSource, eventTypes } = SillyTavern.getContext();
    const id = characters.push({
      avatar: 'primary-test.png', name: 'Primary QA',
      data: { name: 'Primary QA', extensions: { world: name } },
    }) - 1;
    window.jQuery('#set_character_world').data('chid', id);
    await eventSource.emit(eventTypes.CHARACTER_PAGE_LOADED);
  }, PRIMARY);
  await expect(book(page, PRIMARY)).toBeHidden();
  await expect(book(page, OTHER)).toBeVisible();
  if (mobile) await closeSheet(page);
}

test.beforeEach(async ({ page }) => {
  await seedFixtures(page);
  test.skip(!await page.locator(companion).count(), 'Requires Hide Primary Lorebooks on the isolated host');
  await linkPrimary(page);
});

test.afterEach(async ({ page }, info) => { await assertRuntimeErrors(page, info); });

test('a change in primary ownership updates open destinations and clears a hidden source without writing', async ({ page }) => {
  const writes = [];
  page.on('request', request => {
    if (request.url().endsWith('/api/worldinfo/edit')) writes.push(request.postDataJSON().name);
  });
  const setPrimary = name => page.evaluate(async name => {
    const { characters, eventSource, eventTypes } = SillyTavern.getContext();
    characters.find(c => c.avatar === 'primary-test.png').data.extensions.world = name;
    await eventSource.emit(eventTypes.CHARACTER_PAGE_LOADED);
  }, name);
  await book(page, OTHER).locator('.stwid--head > .stwid--title').tap();
  await book(page, OTHER).locator('.stwid--selector').first().tap();
  const bar = page.locator('.stwid--selection-bar');
  await bar.getByRole('button', { name: 'Move' }).tap();
  const modal = page.locator('dialog[data-sheet="destination"]');
  const destination = modal.getByRole('button', { name: PRIMARY, exact: true });
  await expect(modal).toBeVisible();
  await expect(destination).toHaveCount(0);
  await modal.getByRole('searchbox').fill('Book 02');
  await setPrimary('');
  await expect(destination).toBeVisible();
  await setPrimary(PRIMARY);
  await expect(destination).toHaveCount(0);
  await expect(modal.getByRole('searchbox')).toHaveValue('Book 02');
  await setPrimary(OTHER);
  await expect(modal).toHaveCount(0);
  await expect(bar).toBeHidden();
  expect(writes).toEqual([]);
});

test('the checkbox follows the Visibility tab setting and folder lists track shared ownership', async ({ page }) => {
  await openSheet(page, 'tools');
  const setting = page.locator('#stwid-hidden-tab-visibility');
  const checkbox = page.locator(drawerToggle);
  const visibilityTab = page.locator('.stwid--icon-tab__content[data-tab-id="visibility"]');
  const folder = page.locator('.stwid--folder').filter({ has: page.locator('.stwid--folder-label', { hasText: LONG_FOLDER }) }).first();
  const badge = page.locator('.stwid--filter-count');
  await expect(badge).toHaveText('1');
  await expect(visibilityTab.locator(drawerToggle)).toBeVisible();
  await setting.evaluate(el => el.click());
  await expect(visibilityTab.locator(drawerToggle)).toHaveCount(0);
  await expect(checkbox).toBeVisible();
  await checkbox.focus();
  await page.keyboard.press('Space');
  await expect(book(page, PRIMARY)).toBeVisible();
  await expect(badge).toBeHidden();
  await checkbox.uncheck();
  await setting.evaluate(el => el.click());
  await expect(visibilityTab.locator(drawerToggle)).toHaveCount(1);
  await expect(checkbox).toHaveCount(1);
  await closeSheet(page);

  const menu = folder.getByRole('button', { name: 'Folder menu', exact: true });
  await menu.click();
  await page.locator('.stwid--blocker').getByRole('button', { name: /Add Lorebooks…$/ }).click();
  const picker = page.locator('dialog.stwid--add-lorebooks-dialog[open]');
  const candidate = picker.locator('.stwid--add-lorebooks-name').filter({ hasText: PRIMARY });
  await expect(candidate).toHaveCount(0);
  await page.evaluate(async main => {
    const { characters, eventSource, eventTypes } = SillyTavern.getContext();
    const owner = characters.find(c => c.avatar === 'primary-test.png');
    characters.push({ ...structuredClone(owner), avatar: 'second-test.png' });
    owner.data.extensions.world = main;
    await eventSource.emit(eventTypes.CHARACTER_PAGE_LOADED);
  }, MAIN_BOOK);
  await expect(candidate).toHaveCount(0);
  await page.evaluate(async () => {
    const { characters, eventSource, eventTypes } = SillyTavern.getContext();
    characters.find(c => c.avatar === 'second-test.png').data.extensions.world = '';
    await eventSource.emit(eventTypes.CHARACTER_PAGE_LOADED);
  });
  await expect(candidate).toHaveCount(1);
  await picker.getByRole('button', { name: 'Cancel' }).click();
  await menu.click();
  await page.locator('.stwid--blocker').getByRole('button', { name: /Delete Folder$/i }).click();
  const prompt = page.locator('dialog[open]').filter({ hasText: 'Delete folder' });
  await expect(prompt).toContainText('2 books, including 1 hidden primary lorebook');
  await prompt.locator('.popup-button-cancel').click();
  await expect(prompt).toHaveCount(0);
  expect((await readBook(page)).metadata.folder).toBe(LONG_FOLDER);
});

// Exercise the host's actual assignment dialogs. Inspect options without
// submitting a change, since the synthetic character only exists in memory.
async function checkAssignments(page) {
  for (const kind of ['chat', 'persona', 'character']) {
    await page.evaluate(async kind => {
      const $ = window.jQuery;
      if (kind === 'chat') {
        const { assignLorebookToChat } = await import('/scripts/world-info.js');
        void assignLorebookToChat({ shiftKey: true });
      } else if (kind === 'persona') {
        const { user_avatar } = await import('/scripts/personas.js');
        SillyTavern.getContext().powerUserSettings.personas[user_avatar] ||= 'Primary QA';
        $('#persona_lore_button').trigger($.Event('click', { shiftKey: true }));
      } else {
        $('#world_button').trigger($.Event('click', { shiftKey: true }));
      }
    }, kind);
    const select = `dialog[open] .${kind}_world_info_selector`;
    await expect(option(page, select)).toBeEnabled();
    if (kind === 'character') {
      await expect(option(page, select)).toHaveJSProperty('selected', true);
      await expect(option(page, 'dialog[open] .character_extra_world_info_selector')).toBeEnabled();
    }
    await page.locator('dialog[open] .popup-button-ok').click();
    await expect(page.locator(select)).toHaveCount(0);
  }
}

test('native pickers keep assignments and direct jumps available when primary books are hidden', async ({ page }) => {
  const editor = '#hide-primary-lorebooks-editor';
  const global = '#hide-primary-lorebooks-global';
  await expect(page.locator(editor)).toHaveCount(1);
  await expect(page.locator(global)).toHaveCount(1);
  await expect(option(page, editor)).toHaveCount(0);
  await expect(option(page, global)).toHaveCount(0);
  await checkAssignments(page);
  await openSheet(page, 'tools');
  await page.locator(drawerToggle).check();
  await closeSheet(page);
  await expect(page.locator(hostToggle)).toBeChecked();
  await expect(book(page, PRIMARY)).toBeVisible();
  await expect(option(page, editor)).toHaveCount(1);
  await expect(option(page, global)).toHaveCount(1);
  await page.locator(switchView).click();
  // Simulate already-selected globals without saving host settings.
  await option(page, '#world_info').evaluate(item => { item.selected = true; });
  await page.locator(hostToggle).uncheck();
  await expect(option(page, global)).toHaveJSProperty('selected', true);
  await expect(option(page, editor)).toHaveCount(0);
  await page.locator(switchView).click();
  await expect(page.locator(drawerToggle)).not.toBeChecked();
  await expect(book(page, PRIMARY)).toBeHidden();

  expect(await page.evaluate(async name => {
    const root = document.querySelector('.stwid--body[data-extension-src]').dataset.extensionSrc.split('/src/')[0];
    return (await import(`${root}/index.js`)).jumpToEntry(name, 0);
  }, PRIMARY)).toBe(true);
  await expect(page.locator('.stwid--editor textarea[name="comment"]')).toHaveValue('Entry 00 — Fixture');
  await expect(book(page, PRIMARY).locator('.stwid--entry[data-uid]')).toHaveCount(0);
  await page.locator('.stwid--mobile-back-btn').click();
  await expect(book(page, OTHER)).toBeVisible();
  await expect(book(page, PRIMARY)).toBeHidden();
});

test.describe('desktop Select2', () => {
  test.use({
    isMobile: false, hasTouch: false, viewport: { width: 1440, height: 900 },
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
  });

  test('filtering a folder manager never edits hidden books or books outside the folder', async ({ page }) => {
    const folder = page.locator('.stwid--folder').filter({ has: page.locator('.stwid--folder-label', { hasText: LONG_FOLDER }) }).first();
    const manager = page.locator('.stwid--editor > .stwid--entry-manager');
    const rows = manager.locator('.stwid--order-table tbody > tr');
    const control = page.locator(drawerToggle);
    await control.check();
    await page.evaluate(async main => {
      const { characters, eventSource, eventTypes } = SillyTavern.getContext();
      characters.find(c => c.avatar === 'primary-test.png').data.extensions.world = main;
      await eventSource.emit(eventTypes.CHARACTER_PAGE_LOADED);
    }, MAIN_BOOK);
    await folder.getByRole('button', { name: 'Folder menu', exact: true }).click();
    await page.locator('.stwid--blocker').getByRole('button', { name: /Entry Manager \(Folder\)$/ }).click();
    await expect(rows).toHaveCount(34);
    await manager.locator('[role="tab"][data-tab-id="bulk-editor"]').click();
    const field = manager.locator('[data-field="probability"]');
    const input = field.locator('input[type="number"]');
    await input.fill('36');
    const writes = [];
    page.on('request', request => {
      if (request.url().endsWith('/api/worldinfo/edit')) writes.push(request.postDataJSON().name);
    });
    await control.uncheck();
    await expect(rows).toHaveCount(2);
    const trigger = page.getByRole('button', { name: 'Visibility filters', exact: true });
    for (const [mode, count] of [['allActive', 0], ['allBooks', 2]]) {
      if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
      await page.locator(`button[data-mode="${mode}"]`).click();
      await expect(rows).toHaveCount(count);
    }
    if (await trigger.getAttribute('aria-expanded') === 'true') await trigger.click();
    await expect(input).toHaveValue('36');
    expect(writes).toEqual([]);
    await field.getByLabel('Apply this probability to all selected entries', { exact: true }).click();
    await expect.poll(async () => (await readBook(page, 'Mobile QA — Book 01')).entries[0].probability).toBe(36);
    expect(writes).toEqual(['Mobile QA — Book 01']);
    expect((await readBook(page)).entries[0].probability).toBe(100);
    expect((await readBook(page, OTHER)).entries[0].probability).toBe(100);
    await control.check();
    await expect(rows).toHaveCount(34);
  });

  test('Select2 and Drawer share visibility through disable, reactivation and reload', async ({ page }) => {
    await page.locator(switchView).click();
    for (const show of [false, true]) {
      await page.locator(hostToggle).setChecked(show);
      for (const id of ['world_info', 'world_editor_select']) {
        await expect(option(page, `#${id}`)).toHaveCount(1);
        await page.evaluate(id => { window.jQuery(`#${id}`).select2('open'); }, id);
        const results = page.locator(`#select2-${id}-results .select2-results__option`);
        await expect(results.filter({ hasText: OTHER })).toHaveCount(1);
        await expect(results.filter({ hasText: PRIMARY })).toHaveCount(show ? 1 : 0);
        await page.evaluate(id => { window.jQuery(`#${id}`).select2('close'); }, id);
      }
    }
    await page.locator(switchView).click();
    await expect(page.locator(drawerToggle)).toBeChecked();
    await page.locator(drawerToggle).uncheck();
    await expect(book(page, PRIMARY)).toBeHidden();
    const script = page.locator(companion);
    await script.evaluate(async tag => (await import(tag.src)).onDisable());
    await expect(page.locator(hostToggle)).toHaveCount(0);
    await expect(page.locator(drawerToggle)).toBeHidden();
    await expect(book(page, PRIMARY)).toBeVisible();
    await script.evaluate(async tag => (await import(tag.src)).onActivate());
    await expect(page.locator(drawerToggle)).toBeVisible();
    await expect(book(page, PRIMARY)).toBeHidden();
    await page.locator(drawerToggle).check();
    await expect(page.locator(hostToggle)).toBeChecked();
    await reloadHost(page);
    await linkPrimary(page);
    await expect(page.locator(hostToggle)).not.toBeChecked();
    await expect(page.locator(drawerToggle)).not.toBeChecked();
  });
});
