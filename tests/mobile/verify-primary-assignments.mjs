// Only the disposable compatibility profile. No provider requests or generation.
import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { closeSheet, loadHost, openSheet, reloadHost, openDrawer, book, readBook, sheet } from './helpers.mjs';

const host = new URL(process.env.ST_BASE_URL);
assert.ok(host.protocol === 'http:' && host.hostname === '127.0.0.1' && Number(host.port) >= 8001,
  'Use ST_BASE_URL for a disposable loopback profile on port 8001 or higher');
const origin = host.origin;
const prefix = 'Assignment QA ' + Date.now();
const primary = prefix + ' Primary';
const extra = prefix + ' Additional';
const target = prefix + ' Target';
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  baseURL: origin, serviceWorkers: 'block', isMobile: true, hasTouch: true,
  viewport: { width: 430, height: 932 },
  userAgent: 'Mozilla/5.0 (Linux; Android 15; Mobile QA) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Mobile Safari/537.36',
});
await context.route('**/*', route => {
  const url = new URL(route.request().url());
  if (url.origin !== origin) return route.abort();
  if (url.pathname.startsWith('/api/horde/')) {
    return route.fulfill({ json: url.pathname.endsWith('/status') ? { ok: false } : [] });
  }
  if (/^\/(?:proxy\/|api\/(?:backends|openai|generate|kobold|novelai|plugins|extensions\/update)\b)/.test(url.pathname)) return route.abort();
  return route.continue();
});
const page = await context.newPage();
page.setDefaultTimeout(18000);
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.on('response', response => {
  if (response.status() >= 400 && /\/api\/(?:characters|chats|settings|worldinfo)\//.test(response.url())) {
    errors.push(response.status() + ' ' + response.url());
  }
});

async function selectTarget(avatar) {
  await page.evaluate(async avatar => {
    const host = await import('/script.js');
    const id = host.characters.findIndex(c => c.avatar === avatar);
    if (id < 0) throw Error('Missing synthetic target');
    await host.selectCharacterById(id);
    if (SillyTavern.getContext().characters[SillyTavern.getContext().characterId]?.avatar !== avatar) {
      throw Error('Wrong active card');
    }
    host.select_selected_character(id);
  }, avatar);
  await expect(page.locator('#avatar_url_pole')).toHaveValue(avatar);
}

async function checkHidden() {
  await openDrawer(page);
  await openSheet(page, 'tools');
  await expect(page.locator('#stwid-show-primary-lorebooks')).toBeVisible();
  await expect(page.locator('#stwid-show-primary-lorebooks')).not.toBeChecked();
  await expect(page.locator('#hide-primary-lorebooks-show')).not.toBeChecked();
  for (const name of [primary, extra]) {
    await expect(book(page, name)).toHaveCount(1);
    await expect(book(page, name)).toBeHidden();
    await expect(book(page, name)).toHaveClass(/stwid--filter-visibility/);
    await expect(page.locator('#hide-primary-lorebooks-editor option').filter({ hasText: name })).toHaveCount(0);
  }
  await closeSheet(page);
  await page.locator('.stwid--drawer-close').click();
  await expect(page.locator('.stwid--body[data-extension-src]')).toBeHidden();
}

async function moveAssignedBooks() {
  await openDrawer(page);
  await openSheet(page, 'tools');
  await page.locator('#stwid-show-primary-lorebooks').check();
  await closeSheet(page);
  await book(page, primary).getByRole('button', { name: 'Book menu' }).tap();
  await page.locator('.stwid--context-menu').getByRole('button', { name: 'Select book', exact: true }).tap();
  await book(page, extra).getByRole('checkbox', { name: 'Select book ' + extra, exact: true }).tap();
  const bar = page.locator('.stwid--book-selection');
  await bar.getByRole('button', { name: 'Move to folder' }).tap();
  const modal = sheet(page, 'move-books');
  const create = modal.getByRole('button', { name: 'New folder', exact: true });
  await expect(modal).toBeVisible();
  if (await create.isVisible()) await create.tap();
  const folder = prefix + ' Folder';
  await modal.getByRole('textbox', { name: 'New folder name' }).fill(folder);
  await modal.getByRole('button', { name: 'Move 2 books', exact: true }).tap();
  await expect(bar).toHaveCount(0);
  for (const name of [primary, extra]) assert.equal((await readBook(page, name)).metadata.folder, folder);
}

async function replaceAssignedBooks() {
  await openDrawer(page);
  const files = await Promise.all([primary, extra].map(async name => {
    const data = await readBook(page, name);
    data.entries[0].content = 'Replaced ' + name;
    delete data.metadata;
    return { name: name + '.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) };
  }));
  await openSheet(page, 'tools');
  await expect(page.locator('#stwid-show-primary-lorebooks')).not.toBeChecked();
  const [picker] = await Promise.all([
    page.waitForEvent('filechooser'), page.locator('[aria-label="Import Book"]:visible').tap(),
  ]);
  await picker.setFiles(files);
  const prompt = page.locator('dialog[open]:not([closing])').filter({ has: page.locator('.stwid--import-prompt') });
  const names = [];
  for (let i = 0; i < 2; i++) {
    names.push(await prompt.locator('strong').innerText());
    await prompt.locator('.popup-button-ok').tap();
  }
  assert.deepEqual(names.sort(), [primary, extra].sort());
  await expect(page.locator('.stwid--import-bar')).toContainText('2 replaced');
  for (const name of names) {
    const saved = await readBook(page, name);
    assert.equal(saved.entries[0].content, 'Replaced ' + name);
    assert.equal(saved.metadata.folder, prefix + ' Folder');
    await expect(book(page, name)).toHaveClass(/stwid--filter-visibility/);
  }
  await page.locator('.stwid--drawer-close').click();
}

async function assignment(type, name, verifyOnly = false) {
  await page.evaluate(async type => {
    if (type === 'chat') {
      const wi = await import('/scripts/world-info.js');
      void wi.assignLorebookToChat({ shiftKey: true });
    } else {
      const $ = window.jQuery;
      $(type === 'persona' ? '#persona_lore_button' : '#world_button').trigger($.Event('click', { shiftKey: true }));
    }
  }, type);
  const selector = type === 'additional' ? 'character_extra' : type;
  // The character picker binds its save handlers in onOpen, after the animation.
  const select = page.locator('dialog[open]:not([opening]) .' + selector + '_world_info_selector');
  await expect(select).toBeVisible();
  const option = select.locator('option').filter({ hasText: name });
  await expect(option).toBeEnabled();
  if (!verifyOnly) {
    await expect(option).toHaveJSProperty('selected', false);
    if (type === 'character') {
      await Promise.all([
        page.waitForResponse(response => new URL(response.url()).pathname === '/api/characters/edit'
          && response.request().method() === 'POST' && response.ok()),
        select.selectOption({ label: name }),
      ]);
    } else {
      await select.selectOption({ label: name });
    }
  }
  await expect(option).toHaveJSProperty('selected', true);
  await page.locator('dialog[open] .popup-button-ok').click();
  await expect(select).toHaveCount(0);
  console.log(type, verifyOnly ? 'reopened after reload' : 'selected', name);
}

// Read back independently from the server. Include only the synthetic fields in output.
async function readBack(avatar) {
  return page.evaluate(async avatar => {
    const { getRequestHeaders } = SillyTavern.getContext();
    async function post(path, data) {
      const response = await fetch('/api/' + path, {
        method: 'POST', headers: getRequestHeaders(), body: JSON.stringify(data), cache: 'no-store',
      });
      if (!response.ok) throw Error(path + ' returned ' + response.status);
      return response.json();
    }
    const card = await post('characters/get', { avatar_url: avatar });
    const chat = await post('chats/get', { avatar_url: avatar, ch_name: card.name, file_name: card.chat });
    const settings = JSON.parse((await post('settings/get', {})).settings);
    const auxiliaries = settings.world_info_settings?.world_info?.charLore || [];
    return {
      character: card.data.extensions.world,
      additional: auxiliaries.find(link => link.name === avatar.replace(/\.png$/, ''))?.extraBooks || [],
      chat: chat[0]?.chat_metadata?.world_info,
      persona: settings.power_user.persona_description_lorebook,
    };
  }, avatar);
}

let backup;
try {
  await loadHost(page);
  assert.equal(new URL(page.url()).origin, origin);
  await expect(page.locator('#hide-primary-lorebooks-show')).toHaveCount(1);
  const avatar = await page.evaluate(async ({ primary, extra, target, origin }) => {
    const ctx = SillyTavern.getContext();
    if (location.origin !== origin || !ctx.isMobile()) throw Error('Require the isolated mobile profile');
    if (ctx.name1 !== 'Mobile QA' && !ctx.getWorldInfoNames().includes('Mobile QA — Main')) throw Error('Missing QA profile marker');
    const wi = await import('/scripts/world-info.js');
    async function create(path, data) {
      const response = await fetch('/api/' + path, {
        method: 'POST', headers: ctx.getRequestHeaders(), body: JSON.stringify(data),
      });
      if (!response.ok) throw Error('Could not create fixture ' + path + ' (' + response.status + ')');
      return response.text();
    }
    for (const name of [primary, extra]) {
      const row = { ...structuredClone(wi.newWorldInfoEntryTemplate), uid: 0, characterFilter: [], key: ['qa'], comment: name, content: 'QA' };
      await create('worldinfo/edit', { name, data: { entries: { 0: row } } });
      await create('characters/create', { ch_name: name + ' Owner', world: name, first_mes: 'Synthetic.' });
    }
    return create('characters/create', { ch_name: target, first_mes: 'Synthetic.' });
  }, { primary, extra, target, origin });
  assert.ok(avatar.startsWith(target) && avatar.endsWith('.png'), 'Expected synthetic card filename');
  console.log('Created isolated fixtures', avatar);
  await reloadHost(page);
  await selectTarget(avatar);
  await checkHidden();
  await assignment('character', primary);
  await expect.poll(async () => (await readBack(avatar)).character, { timeout: 15000 }).toBe(primary);
  await assignment('additional', extra);
  await expect.poll(async () => (await readBack(avatar)).additional, { timeout: 15000 }).toEqual([extra]);
  await assignment('chat', primary);
  await expect.poll(async () => (await readBack(avatar)).chat, { timeout: 15000 }).toBe(primary);

  backup = await page.evaluate(async () => {
    const { user_avatar: id } = await import('/scripts/personas.js');
    const p = SillyTavern.getContext().powerUserSettings;
    const previous = { id, name: p.personas[id], description: p.persona_descriptions[id], lore: p.persona_description_lorebook };
    p.personas[id] ||= 'Mobile QA';
    return previous;
  });
  await assignment('persona', extra);
  const expected = { character: primary, additional: [extra], chat: primary, persona: extra };
  await expect.poll(() => readBack(avatar), { timeout: 15000 }).toEqual(expected);
  console.log('All four assignments persisted', JSON.stringify(expected));
  await moveAssignedBooks();
  assert.deepEqual(await readBack(avatar), expected);
  console.log('Moving both books preserved all four assignments.');
  await reloadHost(page);
  await selectTarget(avatar);
  await checkHidden();
  await replaceAssignedBooks();
  assert.deepEqual(await readBack(avatar), expected);
  console.log('Replacing both hidden books preserved folders and all four assignments.');
  await reloadHost(page);
  await selectTarget(avatar);
  await checkHidden();
  await assignment('chat', primary, true);
  await assignment('persona', extra, true);
  await assignment('character', primary, true);
  await assignment('additional', extra, true);
  assert.deepEqual(await readBack(avatar), expected);
  assert.deepEqual(errors, []);
  console.log('PASS: hidden primary books remained selectable, saved and reopened in all four host pickers.');
} finally {
  try {
    if (backup) {
      await page.evaluate(async ({ id, name, description, lore }) => {
        const p = SillyTavern.getContext().powerUserSettings;
        if (name === undefined) delete p.personas[id];
        else p.personas[id] = name;
        if (description === undefined) delete p.persona_descriptions[id];
        else p.persona_descriptions[id] = description;
        p.persona_description_lorebook = lore;
        await (await import('/script.js')).saveSettings();
      }, backup);
      console.log('Restored the previous synthetic persona settings.');
    }
  } finally {
    await browser.close();
  }
}
