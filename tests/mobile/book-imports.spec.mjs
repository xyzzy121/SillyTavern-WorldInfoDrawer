import { test, expect } from '@playwright/test';
import {
  MAIN_BOOK, LONG_FOLDER, assertRuntimeErrors, book, openDrawer, openEntry, openSheet, readBook, reloadHost,
  seedFixtures, sheet, tools,
} from './helpers.mjs';

const other = 'Mobile QA — Book 02';
const folder = 'Mobile empty folder';
const group = page => page.locator('.stwid--folder').filter({ has: page.locator('.stwid--folder-label', { hasText: folder }) });
const bar = page => page.locator('.stwid--import-bar');
const prompt = page => page.locator('dialog[open]').filter({ has: page.locator('.stwid--import-prompt') });
const file = (name, data) => ({ name: name + '.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
const press = locator => test.info().project.use.hasTouch ? locator.tap() : locator.click();

async function expectBarFits(page, labels) {
  const panel = bar(page);
  await expect(panel).toBeInViewport({ ratio: 0.99 });
  // A button can be "visible" but clipped by a nested scroll area. Check it
  // before clicking or taking a locator screenshot, which would scroll it in.
  const overflow = await panel.evaluate(el => Math.max(
    el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth,
  ));
  expect(overflow).toBeLessThanOrEqual(1);
  for (const name of labels) {
    const button = panel.getByRole('button', { name, exact: true });
    await expect(button).toBeInViewport({ ratio: 0.99 });
    if (test.info().project.use.hasTouch) expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
    if (name === 'Review' || name === 'Dismiss') {
      const lines = await button.evaluate(el => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getClientRects().length;
      });
      expect(lines, name + ' should not break mid-word').toBe(1);
    }
  }
}

const pick = async (page, intoFolder = false) => {
  let action;
  if (intoFolder) {
    await press(group(page).locator('.stwid--folder-menu'));
    action = page.locator('.stwid--context-menu .stwid--import');
  } else {
    if (await tools(page).isVisible()) await openSheet(page, 'tools');
    else await page.locator('.stwid--icon-tab__bar button[data-tab-id="lorebooks"]:visible').first().click();
    action = page.locator('[aria-label="Import Book"]:visible');
  }
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), press(action)]);
  expect(chooser.isMultiple()).toBe(true);
  return chooser;
};
const answer = async (page, label) => {
  await expect(prompt(page)).toHaveCount(1);
  await press(prompt(page).getByText(label, { exact: true }));
};
const unique = page => {
  const name = 'Mobile QA — Import ' + crypto.randomUUID();
  page.importFixtures.push(name);
  return name;
};
const savedActive = page => page.evaluate(async () => {
  const response = await fetch('/api/settings/get', {
    method: 'POST', headers: SillyTavern.getContext().getRequestHeaders(), body: '{}', cache: 'no-store',
  });
  if (!response.ok) throw new Error('Could not read the saved selection.');
  const data = JSON.parse((await response.json()).settings);
  return (data.world_info_settings?.world_info?.globalSelect ?? []).sort();
});
async function updated(page, label) {
  const data = await readBook(page, other);
  data.entries[0].comment = label;
  data.entries[0].displayIndex = 99;
  data.metadata = { folder: 'File folder', stwid: { sort: { sort: 'unused' }, custom: 'from file' } };
  return data;
}

test.beforeEach(async ({ page }) => {
  page.importFixtures = [];
  await seedFixtures(page);
  await openDrawer(page);
});
test.afterEach(async ({ page }, info) => {
  // Clean up only this test's generated names, even on a shared test profile.
  if (page.restoreActive) {
    await page.unroute('**/api/settings/get');
    await page.evaluate(async restore => {
      const wi = await import('/scripts/world-info.js');
      for (const option of document.querySelector('#world_info').options) option.selected = restore.includes(option.textContent);
      wi.onWorldInfoChange('__notSlashCommand__');
    }, page.restoreActive);
    // World Info copies the selection into settings on its own debounce.
    // An immediate saveSettings() alone would still save the test selection.
    await expect.poll(() => savedActive(page)).toEqual(page.restoreActive.toSorted());
  }
  await page.evaluate(async names => {
    const { getRequestHeaders, getWorldInfoNames } = SillyTavern.getContext();
    for (const name of names) {
      if (!getWorldInfoNames().includes(name)) continue;
      await fetch('/api/worldinfo/delete', { method: 'POST', headers: getRequestHeaders(), body: JSON.stringify({ name }) });
    }
  }, page.importFixtures);
  await assertRuntimeErrors(page, info);
});

test('two independent overwrite prompts leave new uploads running', async ({ page }) => {
  const first = await readBook(page, MAIN_BOOK);
  const second = await readBook(page, other);
  const incoming = await updated(page, 'Incoming version');
  const fresh = unique(page);
  const requests = [];
  page.on('request', request => {
    if (/\/api\/worldinfo\/(import|delete)$/.test(request.url())) requests.push(new URL(request.url()).pathname);
  });
  const chooser = await pick(page);
  await chooser.setFiles([file(MAIN_BOOK, incoming), file(other, incoming), file(fresh, incoming)]);
  await expect(prompt(page)).toHaveCount(1);
  await expect(prompt(page).locator('.popup-button-ok')).not.toBeFocused();
  const name = await prompt(page).locator('strong').innerText();
  expect([MAIN_BOOK, other]).toContain(name);
  const skipped = name === MAIN_BOOK ? other : MAIN_BOOK;
  await expect.poll(async () => (await readBook(page, fresh)).entries[0]?.comment).toBe('Incoming version');
  expect(requests).toEqual(['/api/worldinfo/import']);
  expect(await readBook(page, MAIN_BOOK)).toEqual(first);
  expect(await readBook(page, other)).toEqual(second);
  await answer(page, 'Replace');
  await expect(prompt(page).locator('strong')).toHaveText(skipped);
  await answer(page, 'Skip');
  await expect(bar(page)).toContainText('1 imported · 1 replaced · 1 skipped');
  expect(requests).toEqual(['/api/worldinfo/import', '/api/worldinfo/import']);
  const saved = await readBook(page, name);
  expect(saved.entries[0].comment).toBe('Incoming version');
  expect(saved.entries[0].displayIndex).toBe(99);
  expect(saved.metadata.stwid).toEqual({ custom: 'from file' });
  expect(saved.metadata.folder).toBe(name === MAIN_BOOK ? LONG_FOLDER : undefined);
  expect(await readBook(page, skipped)).toEqual(skipped === MAIN_BOOK ? first : second);
  await expect(book(page, fresh)).toHaveCount(1);
  await press(bar(page).getByText('Review'));
  await expect(sheet(page, 'import-results').locator('.stwid--import-result')).toHaveCount(3);
  await press(sheet(page, 'import-results').locator('.stwid--sheet-close'));
  await press(bar(page).getByText('Dismiss'));
  await expect(bar(page)).toBeHidden();
});

test('folder import redirects replacements and new books without a second save', async ({ page }) => {
  const fresh = unique(page);
  const incoming = await updated(page, 'Moved during import');
  const updates = [];
  page.on('request', request => {
    if (/\/api\/worldinfo\/(edit|delete|import)$/.test(request.url())) updates.push(new URL(request.url()).pathname);
  });
  const chooser = await pick(page, true);
  await chooser.setFiles([file(other, incoming), file(fresh, incoming)]);
  await expect(prompt(page).locator('strong')).toHaveText(other);
  await answer(page, 'Replace');
  await expect(bar(page)).toContainText('1 imported · 1 replaced');
  expect(updates).toEqual(['/api/worldinfo/import', '/api/worldinfo/import']);
  for (const name of [fresh, other]) {
    expect((await readBook(page, name)).metadata.folder).toBe(folder);
    await expect(group(page).locator('.stwid--book').filter({ hasText: name })).toHaveCount(1);
  }
  await reloadHost(page);
  await openDrawer(page);
  for (const name of [fresh, other]) {
    await expect(group(page).locator('.stwid--book').filter({ hasText: name })).toHaveCount(1);
  }
});

test('both approvals work over chat and preserve local sort, activation and the chat draft', async ({ page }) => {
  const incoming = await updated(page, 'Imported over chat');
  const sort = { sort: 'uid', direction: 'descending' };
  const active = () => page.evaluate(async () => [...(await import('/scripts/world-info.js')).selected_world_info]);
  page.restoreActive = await active();
  await page.evaluate(async ({ name, sort }) => {
    const wi = await import('/scripts/world-info.js');
    const data = await wi.loadWorldInfo(name);
    data.metadata.stwid = { sort };
    await wi.saveWorldInfo(name, data, true);
    const option = [...document.querySelector('#world_info').options].find(o => o.textContent === name);
    option.selected = true;
    wi.onWorldInfoChange('__notSlashCommand__');
  }, { name: other, sort });
  const before = await active();
  expect(before).toContain(other);
  await expect.poll(() => savedActive(page)).toEqual(before.toSorted());
  const gate = Promise.withResolvers();
  await page.route('**/api/settings/get', async route => {
    await gate.promise;
    await route.continue();
  });
  const chooser = await pick(page);
  await chooser.setFiles([file(MAIN_BOOK, incoming), file(other, incoming)]);
  await press(page.locator(test.info().project.use.hasTouch ? '.stwid--drawer-close' : '#WI-SP-button .drawer-toggle'));
  await expect(page.locator('.stwid--body[data-extension-src]')).toBeHidden();
  const draft = page.locator('#send_textarea');
  await draft.fill('Unsent chat draft');
  gate.resolve();
  const approvals = [];
  for (let i = 0; i < 2; i++) {
    const current = prompt(page).locator('strong');
    if (i) await expect(current).not.toHaveText(approvals[0]);
    await expect(current).toBeVisible();
    approvals.push(await current.innerText());
    await expect(prompt(page).locator('.popup-button-ok')).not.toBeFocused();
    await answer(page, 'Replace');
  }
  expect(approvals.toSorted()).toEqual([MAIN_BOOK, other].toSorted());
  await expect(prompt(page)).toHaveCount(0);
  await expect(draft).toHaveValue('Unsent chat draft');
  await openDrawer(page);
  await expect(bar(page)).toContainText('2 replaced');
  expect(await active()).toEqual(before);
  expect(await savedActive(page)).toEqual(before.toSorted());
  expect((await readBook(page, other)).metadata.stwid.sort).toEqual(sort);
  for (const name of [MAIN_BOOK, other]) {
    expect((await readBook(page, name)).entries[0].comment).toBe('Imported over chat');
    expect(await page.evaluate(async name => (await SillyTavern.getContext().loadWorldInfo(name)).entries[0].comment, name))
      .toBe('Imported over chat');
  }
});

test('choosing a version never authorizes an overwrite or writes the unused file', async ({ page }) => {
  const before = await readBook(page, other);
  const old = await updated(page, 'Older');
  const chosen = await updated(page, 'Chosen');
  delete chosen.entries[1];
  let writes = 0;
  page.on('request', r => { if (r.url().endsWith('/api/worldinfo/import')) writes++; });
  const chooser = await pick(page);
  await chooser.setFiles([file(other.toLowerCase(), old), file(other, chosen)]);
  const versions = prompt(page).locator('.stwid--import-version');
  await expect(versions).toHaveCount(2);
  await expect(versions.nth(1)).toContainText('1 entry');
  await press(versions.nth(1));
  await expect(versions).toHaveCount(0);
  await expect(prompt(page).locator('strong')).toHaveText(other);
  expect(writes).toBe(0);
  expect(await readBook(page, other)).toEqual(before);
  await answer(page, 'Replace');
  await expect(bar(page)).toContainText('1 replaced · 1 skipped');
  expect(writes).toBe(1);
  expect((await readBook(page, other)).entries[0].comment).toBe('Chosen');
});

test('failure and cancelled picker retain retry, and an unchanged original needs no second approval', async ({ page }) => {
  const before = await readBook(page, other);
  const incoming = await updated(page, 'Retried');
  let attempts = 0;
  await page.route('**/api/worldinfo/import', route => {
    if (++attempts === 1) return route.fulfill({ status: 503, body: 'Synthetic import failure' });
    return route.continue();
  });
  const chooser = await pick(page, true);
  await chooser.setFiles([file(other, incoming), file('Damaged', { books: {} })]);
  await answer(page, 'Replace');
  await expect(bar(page)).toContainText('2 failed');
  const expectedFailure = e => e.kind === 'http' && e.url.endsWith('/api/worldinfo/import') && e.status === 503;
  expect(page.mobileQaEvents.filter(expectedFailure)).toHaveLength(1);
  page.mobileQaEvents = page.mobileQaEvents.filter(e => !expectedFailure(e));
  expect(await readBook(page, other)).toEqual(before);
  const cancelled = await pick(page);
  await cancelled.setFiles([]);
  await press(bar(page).getByText('Review'));
  const details = sheet(page, 'import-results');
  await expect(details).toContainText('Use Import Folder');
  await expect(details).toContainText('HTTP 503');
  await press(details.getByText('Retry failed'));
  await expect(details).toHaveCount(0);
  await expect(bar(page)).toContainText('1 replaced · 1 failed');
  await expect(bar(page).getByText('Retry failed')).toBeHidden();
  await expect(prompt(page)).toHaveCount(0);
  expect(attempts).toBe(2);
  const saved = await readBook(page, other);
  expect(saved.metadata.folder).toBe(folder);
  expect(saved.entries[0].comment).toBe('Retried');
});

test('Cancel remaining from a prompt stops queued replacements and lets an in-flight upload finish', async ({ page }) => {
  const initial = await readBook(page, other);
  const incoming = await updated(page, 'Still uploading');
  const fresh = unique(page);
  const gate = Promise.withResolvers();
  const submitted = Promise.withResolvers();
  let writes = 0;
  await page.route('**/api/worldinfo/import', async route => {
    writes++;
    submitted.resolve();
    await gate.promise;
    await route.continue();
  });
  const chooser = await pick(page);
  await chooser.setFiles([file(MAIN_BOOK, incoming), file(other, incoming), file(fresh, incoming)]);
  await submitted.promise;
  await answer(page, 'Cancel remaining');
  await expect(prompt(page)).toHaveCount(0);
  gate.resolve();
  await expect(bar(page)).toContainText('1 imported · 2 cancelled');
  expect(writes).toBe(1);
  expect((await readBook(page, fresh)).entries[0].comment).toBe('Still uploading');
  expect(await readBook(page, other)).toEqual(initial);
});

test('the progress bar can cancel queued files during parallel uploads', async ({ page }) => {
  const incoming = await updated(page, 'Parallel');
  const files = Array.from({ length: 7 }, () => file(unique(page), incoming));
  const release = Promise.withResolvers();
  let active = 0;
  await page.route('**/api/worldinfo/import', async route => {
    active++;
    await release.promise;
    await route.continue();
  });
  const chooser = await pick(page);
  await chooser.setFiles(files);
  try {
    // All four requests must start before any response reaches the browser.
    await expect.poll(() => active).toBe(4);
    await expect(bar(page).getByRole('progressbar')).toHaveAttribute('max', '7');
    await expectBarFits(page, ['Cancel remaining']);
    await press(bar(page).getByText('Cancel remaining'));
    await expect(bar(page)).toContainText('Finishing uploads');
  } finally {
    release.resolve();
  }
  await expect(bar(page)).toContainText('4 imported · 3 cancelled');
  await expectBarFits(page, ['Dismiss', 'Review']);
  expect(active).toBe(4);
});

async function expectPaintedProgress(page, meter, fraction) {
  // Inspect the rendered pixels, since a native progress control can have
  // a correct value but an invisible or incorrectly sized fill.
  const png = await meter.screenshot({ animations: 'disabled' });
  const [fill, before, after, track] = await page.evaluate(async ({ src, fraction }) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    return [0.15, fraction - 0.02, fraction + 0.02, 0.85].map(x =>
      Array.from(ctx.getImageData(Math.floor(x * image.width), Math.floor(image.height / 2), 1, 1).data));
  }, { src: 'data:image/png;base64,' + png.toString('base64'), fraction });
  expect(fill).not.toEqual(track);
  expect(before).toEqual(fill);
  expect(after).toEqual(track);
}

test('partial progress is painted at the correct width and the results fit at large text sizes', async ({ page, browserName }) => {
  const incoming = await updated(page, 'Partial progress');
  const release = Promise.withResolvers();
  // Hold the two replacement decisions until after inspecting the meter.
  const originals = [MAIN_BOOK, other];
  await page.route('**/api/worldinfo/get', async route => {
    if (originals.includes(route.request().postDataJSON().name)) await release.promise;
    await route.continue();
  });
  let sent = 0;
  await page.route('**/api/worldinfo/import', async route => {
    const number = ++sent;
    if (number > 2) await release.promise;
    // A missing receipt leaves a retryable item in the summary.
    if (number === 3) return route.fulfill({ json: {} });
    await route.continue();
  });
  const chooser = await pick(page);
  const names = [unique(page), unique(page), unique(page), ...originals];
  await chooser.setFiles(names.map(name => file(name, incoming)));
  const meter = bar(page).getByRole('progressbar', { name: 'Lorebook import progress' });
  try {
    await expect(meter).toHaveAttribute('aria-valuetext', '2 of 5 finished');
    await expect(meter).toHaveJSProperty('position', 0.4);
    await expectBarFits(page, ['Cancel remaining']);
    await expect(meter).toBeInViewport({ ratio: 0.99 });
    const bounds = await meter.boundingBox();
    expect(bounds.height).toBeGreaterThanOrEqual(5);
    if (page.viewportSize().width <= 640) {
      expect(bounds.width).toBeGreaterThan((await bar(page).boundingBox()).width * 0.85);
    }
    await expectPaintedProgress(page, meter, 0.4);
    if (browserName === 'chromium') {
      await page.emulateMedia({ forcedColors: 'active' });
      await expectPaintedProgress(page, meter, 0.4);
      await page.emulateMedia({ forcedColors: 'none' });
    }
    await page.locator('#WorldInfo').evaluate(root => { root.style.fontSize = '22px'; });
    await expectBarFits(page, ['Cancel remaining']);
    await expect(meter).toBeInViewport({ ratio: 0.99 });
  } finally {
    release.resolve();
  }
  await expect(bar(page)).toContainText('2 books need a decision');
  const first = await prompt(page).locator('strong').innerText();
  await answer(page, 'Replace');
  await expect(prompt(page).locator('strong')).toHaveText(originals.find(name => name !== first));
  await answer(page, 'Skip');
  await expect(bar(page)).toContainText('2 imported · 1 replaced · 1 skipped · 1 failed');
  await expect(meter).toBeHidden();
  await expectBarFits(page, ['Dismiss', 'Review', 'Retry failed']);
  await press(bar(page).getByText('Retry failed'));
  await expect(bar(page)).toContainText('3 imported · 1 replaced · 1 skipped');
  await expectBarFits(page, ['Dismiss', 'Review']);
  await press(bar(page).getByText('Dismiss'));
  await expect(bar(page)).toBeHidden();
});

test('a new import replaces failed results without another dialog, and one native file works alone', async ({ page }) => {
  const fresh = unique(page);
  const incoming = await updated(page, 'Single file');
  const first = await pick(page);
  await first.setFiles([file('Broken', {}), file('Novel', { lorebookVersion: 2, entries: [] })]);
  await expect(bar(page)).toContainText('2 failed');
  const second = await pick(page, true);
  await second.setFiles([file(fresh, incoming)]);
  await expect(book(page, fresh)).toHaveCount(1);
  await expect(bar(page)).toBeHidden();
  await expect(prompt(page)).toHaveCount(0);
  expect((await readBook(page, fresh)).metadata.folder).toBe(folder);
  expect(await page.locator('#world_import_file').evaluate(input => input.multiple)).toBe(false);
});

test('a pending editor save protects its own book while other files import', async ({ page }) => {
  const incoming = await updated(page, 'New file');
  const before = await readBook(page, MAIN_BOOK);
  const fresh = unique(page);
  const waiting = Promise.withResolvers();
  const saving = Promise.withResolvers();
  await page.route('**/api/settings/get', async route => {
    await waiting.promise;
    await route.continue();
  });
  const chooser = await pick(page);
  await chooser.setFiles([file(MAIN_BOOK, incoming), file(fresh, incoming)]);
  await openEntry(page);
  const field = page.locator('.stwid--editor textarea[name="comment"]');
  const writes = [];
  await page.route('**/api/worldinfo/edit', async route => {
    writes.push(route.request().postDataJSON().name);
    await saving.promise;
    await route.continue();
  });
  const saved = page.waitForResponse(response => response.url().endsWith('/api/worldinfo/edit'));
  try {
    await field.fill('Pending edit');
    await expect.poll(() => writes).toEqual([MAIN_BOOK]);
    waiting.resolve();
    await expect(bar(page)).toContainText('1 imported · 1 failed');
    await expect(prompt(page)).toHaveCount(0);
    await expect(field).toHaveValue('Pending edit');
    expect(await readBook(page, MAIN_BOOK)).toEqual(before);
    expect((await readBook(page, fresh)).entries[0].comment).toBe('New file');
  } finally {
    waiting.resolve();
    saving.resolve();
  }
  expect((await saved).ok()).toBe(true);
  await expect.poll(async () => (await readBook(page, MAIN_BOOK)).entries[0].comment).toBe('Pending edit');
  await press(bar(page).getByText('Retry failed'));
  await answer(page, 'Skip');
  await expect(bar(page)).toContainText('1 imported · 1 skipped');
  expect((await readBook(page, MAIN_BOOK)).entries[0].comment).toBe('Pending edit');
});

test('replacement waits for a pending Manager edit and then updates the open table', async ({ page }) => {
  const fresh = unique(page);
  const incoming = await updated(page, 'Imported into open Manager');
  const lookup = Promise.withResolvers();
  const edit = Promise.withResolvers();
  await page.route('**/api/settings/get', async route => {
    await lookup.promise;
    await route.continue();
  });
  const chooser = await pick(page);
  await chooser.setFiles([file(MAIN_BOOK, incoming), file(fresh, incoming)]);
  if (!await book(page).isVisible()) {
    await press(page.locator('.stwid--folder').filter({ has: page.locator('.stwid--folder-label', { hasText: LONG_FOLDER }) })
      .locator('.stwid--folder-toggle'));
  }
  await press(book(page).getByLabel('Book menu', { exact: true }));
  await press(page.locator('.stwid--blocker .stwid--entry-manager'));
  const manager = page.locator('.stwid--editor > .stwid--entry-manager');
  const rows = manager.locator('.stwid--order-table tbody > tr[data-uid]');
  await expect(rows).toHaveCount(32);
  const requests = [];
  await page.route('**/api/worldinfo/edit', async route => {
    requests.push(route.request().postDataJSON().name);
    await edit.promise;
    await route.continue();
  });
  try {
    await press(manager.locator('button[data-tab-id="bulk-editor"]:visible').first());
    const probability = manager.locator('[data-field="probability"]');
    await probability.locator('input[type="number"]').fill('37');
    await press(probability.getByLabel('Apply this probability to all selected entries', { exact: true }));
    await expect.poll(() => requests).toEqual([MAIN_BOOK]);
    if (await sheet(page, 'bulk-editor').isVisible()) await press(sheet(page, 'bulk-editor').locator('.stwid--sheet-close'));
    lookup.resolve();
    await expect.poll(async () => (await readBook(page, fresh)).entries[0]?.comment).toBe('Imported into open Manager');
    await expect(prompt(page)).toHaveCount(0);
  } finally {
    lookup.resolve();
    edit.resolve();
  }
  await expect(prompt(page).locator('strong')).toHaveText(MAIN_BOOK);
  expect((await readBook(page)).entries[0].probability).toBe(37);
  await answer(page, 'Replace');
  await expect(bar(page)).toContainText('1 imported · 1 replaced');
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: 'Imported into open Manager' })).toHaveCount(1);
  expect(requests).toEqual([MAIN_BOOK]);
});

test('lost upload receipt is reconciled without writing the approved replacement twice', async ({ page }) => {
  const incoming = await updated(page, 'Stored despite failure');
  let writes = 0;
  page.on('request', request => { if (request.url().endsWith('/api/worldinfo/import')) writes++; });
  // Let the browser send the original multipart body. Playwright's WebKit
  // interception cannot reliably replay File uploads through route.fetch().
  await page.evaluate(() => {
    const send = window.fetch;
    window.fetch = async (...args) => {
      const result = await send(...args);
      if (result.ok && result.url.endsWith('/api/worldinfo/import')) {
        window.fetch = send;
        throw new TypeError('Lost the upload response');
      }
      return result;
    };
  });
  const chooser = await pick(page);
  await chooser.setFiles([file(other, incoming)]);
  await expect(prompt(page).getByText('Cancel remaining')).toHaveCount(0);
  await answer(page, 'Replace');
  await expect(bar(page)).toContainText('1 failed');
  expect((await readBook(page, other)).entries[0].comment).toBe('Stored despite failure');
  await press(bar(page).getByText('Retry failed'));
  await expect(bar(page)).toBeHidden();
  await expect(prompt(page)).toHaveCount(0);
  expect(writes).toBe(1);
  expect(await page.evaluate(async name => (await SillyTavern.getContext().loadWorldInfo(name)).entries[0].comment, other))
    .toBe('Stored despite failure');
});

test('a single foreign book still goes through the SillyTavern converter', async ({ page }) => {
  const fresh = unique(page);
  const chooser = await pick(page);
  await chooser.setFiles([file(fresh, { kind: 'memory', entries: [
    { keywords: ['one'], name: 'Converted', entry: 'Foreign entry', enabled: true, weight: 20 },
  ] })]);
  await expect(book(page, fresh)).toHaveCount(1);
  expect((await readBook(page, fresh)).entries[0]).toMatchObject({ comment: 'Converted', content: 'Foreign entry' });
  await expect(bar(page)).toBeHidden();
});
