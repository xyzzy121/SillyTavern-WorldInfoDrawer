import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBookBatch, importPayload, parseLorebook } from '../src/book-browser/book-import.js';
import { importFolderAction } from '../src/book-browser/book-list/book-folders/book-folders.folder-actions.js';

const book = (content, metadata) => ({
  entries: { 0: { uid: 0, key: ['key'], content, displayIndex: 22 } },
  ...(metadata && { metadata }),
});
const file = (name, data = book('new')) => new File([JSON.stringify(data)], name + '.json');
const statuses = batch => batch.items.map(item => item.status);

function setup(initial = {}, overrides = {}) {
  const store = new Map(Object.entries(initial));
  const prompts = [];
  const writes = [];
  const refreshes = [];
  const saved = [];
  const api = {
    names: async () => Array.from(store.keys()),
    sanitize: async name => name,
    read: async name => structuredClone(store.get(name)),
    write: async (name, payload) => {
      writes.push(name);
      store.set(name, JSON.parse(payload));
    },
    confirm: async name => { prompts.push(name); return true; },
    choose: () => { throw new Error('Unexpected duplicate'); },
    isDirty: () => false,
    waitForSaves: async () => {},
    commit: (_, work) => work(),
    saved: name => saved.push(name),
    refresh: names => refreshes.push(names),
    ...overrides,
  };
  const start = (files, folder = null) => createBookBatch(files, folder, api);
  return { store, api, start, prompts, writes, refreshes, saved };
}

test('folder menu passes the target directly to the same picker with no polling', () => {
  let destination;
  importFolderAction({ folderName: 'Maps', menuActions: { openImportDialog: name => { destination = name; } } });
  assert.equal(destination, 'Maps');
});

test('existing assignments remain tied to the original name and only folder and local sort carry over', () => {
  const sort = { sort: 'title', direction: 'descending' };
  const old = book('old', { folder: 'Current', stwid: { sort, other: 'old' }, marker: 'old' });
  const incoming = { ...book('new', { folder: 'From file', stwid: { sort: { sort: 'uid' }, other: 'new' }, flag: true }), extras: [44] };
  const next = importPayload(incoming, old, null);
  assert.deepEqual(next, { ...incoming, metadata: { folder: 'Current', stwid: { sort, other: 'new' }, flag: true } });
  assert.equal(importPayload(incoming, old, 'Override').metadata.folder, 'Override');
  assert.equal(importPayload(incoming, null, 'Override').metadata.folder, 'Override');
  assert.deepEqual(importPayload(incoming, null, null), incoming);
  assert.deepEqual(importPayload(incoming, book('old'), null).metadata, { stwid: { other: 'new' }, flag: true });
  assert.equal(incoming.metadata.folder, 'From file');
  assert.equal(old.entries[0].content, 'old');
});

test('accept native empty and BOM files, reject damaged entries, bundles and converter formats', () => {
  assert.deepEqual(parseLorebook('\uFEFF{"entries":{}}'), { entries: {} });
  for (const bad of [null, {}, { entries: [] }, { entries: { 0: null } }, { entries: { 0: { uid: 1 } } },
    { entries: { 0: { uid: 0, key: 'oops' } } }, { books: {} }, { entries: {}, lorebookVersion: 1 },
    { entries: {}, type: 'risu' }, { entries: {}, kind: 'memory' }, { entries: {}, metadata: [] },
    { entries: {}, metadata: { stwid: 'broken' } }]) {
    assert.throws(() => parseLorebook(JSON.stringify(bad)), error => error.permanent);
  }
  assert.throws(() => parseLorebook('<bad>'), /Invalid JSON/);
});

test('waiting confirmations never hold upload slots, even if the first six files already exist', async () => {
  const originals = Array.from({ length: 6 }, (_, i) => 'Old' + i);
  const fresh = Array.from({ length: 7 }, (_, i) => 'New' + i);
  const { api, start, prompts, writes, refreshes } = setup(Object.fromEntries(originals.map(name => [name, book('old')])));
  const decision = Promise.withResolvers();
  const parallel = Promise.withResolvers();
  const writing = Promise.withResolvers();
  let active = 0;
  let peak = 0;
  const write = api.write;
  api.write = async (...args) => {
    peak = Math.max(peak, ++active);
    if (active === 4) parallel.resolve();
    await writing.promise;
    await write(...args);
    active--;
  };
  api.confirm = async name => {
    prompts.push(name);
    if (prompts.length === 1) await decision.promise;
    return name !== 'Old3';
  };
  const batch = start([...originals, ...fresh].map(name => file(name)));
  const running = batch.run();
  await parallel.promise;
  await batch.run(); // A double click never starts a second run.
  assert.equal(prompts.length, 1);
  assert.equal(peak, 4);
  writing.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(writes.toSorted(), fresh);
  assert.equal(prompts.length, 1);
  decision.resolve();
  await running;
  assert.deepEqual(prompts.toSorted(), originals);
  assert.equal(writes.length, 12);
  assert.equal(writes.includes('Old3'), false);
  assert.equal(refreshes.length, 1);
  assert.equal(batch.waiting, 0);
  assert.ok(batch.items.every(item => !item.file && !item.attempt));
});

test('Cancel remaining stops new jobs and prompts but completes a request already sent', async () => {
  const { start, api, writes } = setup({ A: book('old'), B: book('old') });
  const submission = Promise.withResolvers();
  const answer = Promise.withResolvers();
  let count = 0;
  api.confirm = async (_name, _file, stop) => {
    count++;
    await submission.promise;
    stop();
    answer.resolve();
    return true;
  };
  api.write = async name => {
    writes.push(name);
    submission.resolve();
    await answer.promise;
  };
  const batch = start([file('A'), file('B'), file('C')]);
  await batch.run();
  assert.equal(count, 1);
  assert.deepEqual(writes, ['C']);
  assert.deepEqual(statuses(batch), ['cancelled', 'cancelled', 'imported']);
  assert.equal(batch.cancelled, true);
  await batch.run();
  assert.deepEqual(writes, ['C']);
});

test('version choice precedes confirmation, accepts index zero and can skip every version', async () => {
  for (const index of [0, 1, undefined]) {
    const { start, store, writes, prompts } = setup({ 'Café': book('old') }, {
      choose: async (name, choices) => {
        assert.equal(name, 'Café');
        assert.deepEqual(choices.map(c => [c.file.name, c.count]), [['CAFE.json', 1], ['Café.json', 1]]);
        assert.deepEqual(writes, []);
        assert.deepEqual(prompts, []);
        return index;
      },
    });
    const batch = start([file('CAFE', book('one')), file('Café', book('two'))]);
    await batch.run();
    assert.deepEqual(prompts, index === undefined ? [] : ['Café']);
    assert.deepEqual(writes, prompts);
    assert.equal(store.get('Café').entries[0].content, ['one', 'two'][index] ?? 'old');
    assert.equal(batch.items.filter(item => item.status === 'skipped').length, index === undefined ? 2 : 1);
  }
});

test('two new files targeting one name create just the chosen version, without an overwrite prompt', async () => {
  const { start, writes, prompts } = setup({}, { choose: () => 1 });
  const batch = start([file('cafe'), file('Café')], 'Target');
  await batch.run();
  assert.deepEqual(writes, ['Café']);
  assert.deepEqual(prompts, []);
  assert.deepEqual(statuses(batch), ['skipped', 'imported']);
});

test('ambiguous destination, unsupported and invalid files fail individually before confirmation', async () => {
  const { start, prompts, writes } = setup({ cafe: book('1'), CAFÉ: book('2'), Broken: book('old') });
  const batch = start([file('café'), file('Broken', { books: {} }), file('bad', { lorebookVersion: 1 }),
    new File(['png'], 'novel.png'), file('constructor'), new File(['{"entries":{}}'], 'Empty.lorebook'), file('cafe')]);
  await batch.run();
  assert.deepEqual(statuses(batch), ['failed','failed','failed','failed','failed','imported','replaced']);
  assert.deepEqual(prompts, ['cafe']);
  assert.deepEqual(writes.toSorted(), ['Empty', 'cafe']);
  assert.ok(batch.items.every(item => !item.retryable));
});

test('failure keeps the original, retries only its transfer, and reuses only unchanged approvals', async () => {
  for (const scenario of ['unchanged', 'updated', 'lost response', 'removed']) {
    const { start, api, store, prompts, writes } = setup({ A: book('old', { folder: 'Here' }) });
    const write = api.write;
    api.write = async (name, payload) => {
      if (name === 'A') {
        if (scenario === 'lost response') store.set(name, JSON.parse(payload));
        throw new Error('Network error');
      }
      await write(name, payload);
    };
    const batch = start([file('A'), file('B')]);
    await batch.run();
    assert.deepEqual(statuses(batch), ['failed', 'imported']);
    assert.equal(batch.items[0].retryable, true);
    assert.ok(batch.items[0].file);
    if (scenario !== 'lost response') assert.equal(store.get('A').entries[0].content, 'old');
    if (scenario === 'updated') store.set('A', book('newer', { folder: 'Elsewhere' }));
    if (scenario === 'removed') store.delete('A');
    api.write = write;
    await batch.run();
    assert.deepEqual(prompts, scenario === 'updated' ? ['A','A'] : ['A']);
    assert.deepEqual(writes, ['unchanged','updated'].includes(scenario) ? ['B','A'] : ['B']);
    if (scenario === 'removed') {
      assert.equal(store.has('A'), false);
      assert.equal(batch.items[0].status, 'failed');
    } else {
      assert.deepEqual(statuses(batch), ['replaced','imported']);
      assert.equal(store.get('A').metadata.folder, scenario === 'updated' ? 'Elsewhere' : 'Here');
    }
  }
});

test('a lost response for a new book is resolved without a second write or prompt', async () => {
  const { start, api, writes, prompts } = setup();
  const write = api.write;
  api.write = async (...args) => { await write(...args); throw new Error('Disconnected'); };
  const batch = start([file('New')]);
  await batch.run();
  await batch.run();
  assert.deepEqual(writes, ['New']);
  assert.deepEqual(prompts, []);
  assert.deepEqual(statuses(batch), ['imported']);
});

test('an edit or new save while the prompt is open prevents a stale overwrite', async () => {
  for (const mode of ['dirty', 'changed', 'removed']) {
    const { start, api, store, writes } = setup({ A: book('before') });
    api.confirm = async () => {
      if (mode === 'dirty') api.isDirty = name => name === 'A';
      if (mode === 'changed') store.set('A', book('newer'));
      if (mode === 'removed') store.delete('A');
      return true;
    };
    const batch = start([file('A'), file('Independent')]);
    await batch.run();
    assert.deepEqual(writes, ['Independent']);
    assert.deepEqual(statuses(batch), ['failed','imported']);
    assert.equal(batch.items[0].retryable, true);
  }
});

test('ordinary names need no sanitizing request and special names collide before upload', async () => {
  const checked = [];
  const { start, writes, api } = setup({}, {
    sanitize: async name => {
      checked.push(name);
      return name === 'CON' ? '' : name.replaceAll(':', '');
    },
  });
  let choices = 0;
  api.choose = (name, versions) => {
    choices++;
    assert.equal(name, 'Town');
    assert.equal(versions.length, 2);
    return 1;
  };
  const batch = start([file('Town'), file('T:own'), file('CON'), file("L'été — 東京 (2)"), file('a'.repeat(251))]);
  await batch.run();
  assert.equal(choices, 1);
  assert.deepEqual(checked.toSorted(), ['CON', 'T:own']);
  assert.deepEqual(writes.toSorted(), ["L'été — 東京 (2)", 'Town']);
  assert.deepEqual(statuses(batch), ['skipped', 'imported', 'failed', 'imported', 'failed']);
});

test('files created by another user during preparation cannot be overwritten as new', async () => {
  const { start, api, prompts, store, writes } = setup();
  const added = book('created elsewhere');
  const files = [{ name: 'New.json', async text() {
    store.set('New', added);
    return JSON.stringify(book('upload'));
  } }, file('Other')];
  const batch = start(files);
  await batch.run();
  assert.deepEqual(statuses(batch), ['failed', 'imported']);
  assert.deepEqual(writes, ['Other']);
  assert.deepEqual(store.get('New'), added);
  api.confirm = name => { prompts.push(name); return false; };
  await batch.run();
  assert.deepEqual(prompts, ['New']);
  assert.deepEqual(statuses(batch), ['skipped', 'imported']);
  assert.deepEqual(writes, ['Other']);
});

test('retry asks again if even the selected file changed after approval', async () => {
  const { start, api, prompts, writes } = setup({ Update: book('original') });
  let contents = 'approved';
  const selected = { name: 'Update.json', text: async () => JSON.stringify(book(contents)) };
  const batch = start([selected]);
  api.write = async () => { throw new Error('Connection lost'); };
  await batch.run();
  contents = 'different';
  api.confirm = name => { prompts.push(name); return false; };
  await batch.run();
  assert.deepEqual(prompts, ['Update', 'Update']);
  assert.deepEqual(writes, []);
  assert.deepEqual(statuses(batch), ['skipped']);
});

test('a large selection only reads the files that can make progress and releases cancelled files', async () => {
  let reads = 0;
  const files = Array.from({ length: 100 }, (_, i) => ({
    name: 'Book ' + i + '.json',
    async text() { reads++; return '{"entries":{}}'; },
  }));
  const ready = Promise.withResolvers();
  const release = Promise.withResolvers();
  const { start, writes } = setup({}, {
    write: async name => {
      writes.push(name);
      if (writes.length === 4) ready.resolve();
      await release.promise;
    },
  });
  const batch = start(files);
  const running = batch.run();
  await ready.promise;
  assert.equal(reads, 4);
  batch.cancel();
  release.resolve();
  await running;
  assert.equal(reads, 4);
  assert.equal(writes.length, 4);
  assert.equal(batch.items.filter(item => item.status === 'cancelled').length, 96);
  assert.ok(batch.items.every(item => !item.file && !item.attempt));
});
