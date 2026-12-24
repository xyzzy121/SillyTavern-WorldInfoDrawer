import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deleteFolderAction,
  entryManagerFolderAction,
  exportFolderAction,
  renameFolderAction,
} from '../src/book-browser/book-list/book-folders/book-folders.folder-actions.js';

const results = { AFFIRMATIVE: 1, CUSTOM1: 2 };
function fixture(t) {
  const hidden = new Set(['Primary']);
  const writes = [];
  const warnings = [];
  const prompts = [];
  let refreshes = 0;
  const previous = globalThis.toastr;
  globalThis.toastr = { warning: (message) => warnings.push(message) };
  t.after(() => { globalThis.toastr = previous; });
  const menuActions = {
    cache: {
      Visible: { metadata: { folder: 'Target' } },
      Primary: { metadata: { folder: 'target' } },
      Other: { metadata: { folder: 'Elsewhere' } },
    },
    getBookVisibilityScope: () => ['Visible', 'Primary', 'Other'],
    isPrimaryBookHidden: (name) => hidden.has(name),
    POPUP_RESULT: results,
    Popup: { show: { confirm: async (...args) => { prompts.push(args); return results.AFFIRMATIVE; } } },
    refreshList: async () => { refreshes++; },
    setBookFolder: async (name, folder) => { writes.push([name, folder]); },
    deleteBook: async (name, options) => { writes.push([name, options]); },
  };
  return {
    args: { folderName: 'Target', menuActions },
    menuActions, hidden, writes, warnings, prompts,
    get refreshes() { return refreshes; },
  };
}

test('folder Manager retains its origin and limits broad or empty scopes to eligible folder books', (t) => {
  const { args, menuActions, hidden } = fixture(t);
  const calls = [];
  menuActions.openEntryManager = (...params) => calls.push(params);
  entryManagerFolderAction(args);
  hidden.clear();
  entryManagerFolderAction(args);
  menuActions.getBookVisibilityScope = () => [];
  entryManagerFolderAction(args);
  assert.deepEqual(calls, [
    [null, ['Visible'], { folderName: 'Target' }],
    [null, ['Visible', 'Primary'], { folderName: 'Target' }],
    [null, [], { folderName: 'Target' }],
  ]);
});

test('whole-folder export and rename retain hidden members', async (t) => {
  const { args, menuActions, writes } = fixture(t);
  let exported;
  menuActions.download = (payload) => { exported = JSON.parse(payload); };
  menuActions.buildSavePayload = (name) => ({ name });
  exportFolderAction(args);
  assert.deepEqual(Object.keys(exported.books), ['Visible', 'Primary']);
  menuActions.Popup.show.input = async () => 'Renamed';
  await renameFolderAction(args);
  assert.deepEqual(writes, [['Visible', 'Renamed'], ['Primary', 'Renamed']]);
});

test('one folder confirmation counts all and hidden members, then moves the entire folder out', async (t) => {
  const h = fixture(t);
  await deleteFolderAction(h.args);
  assert.equal(h.prompts.length, 1);
  const [, message, options] = h.prompts[0];
  assert.match(message, /2 books, including 1 hidden primary lorebook/);
  assert.equal(options.defaultResult, results.AFFIRMATIVE);
  assert.equal(options.customButtons[0].result, results.CUSTOM1);
  assert.deepEqual(h.writes, [['Visible', null], ['Primary', null]]);
  assert.equal(h.refreshes, 1);
});

test('delete books keeps partial failure reporting and accepts reordered membership', async (t) => {
  const h = fixture(t);
  const { menuActions } = h;
  menuActions.Popup.show.confirm = async () => {
    menuActions.cache = Object.fromEntries(Object.entries(menuActions.cache).reverse());
    return results.CUSTOM1;
  };
  menuActions.deleteBook = async (name, options) => {
    h.writes.push([name, options]);
    return name !== 'Primary';
  };
  await deleteFolderAction(h.args);
  assert.deepEqual(h.writes, [['Visible', { skipConfirm: true }], ['Primary', { skipConfirm: true }]]);
  assert.match(h.warnings[0], /1\/2 books deleted.*Folder was kept/);
  assert.equal(h.refreshes, 1);
});

test('folder actions abort on changed membership or hidden identities with equal counts', async (t) => {
  const h = fixture(t);
  const { menuActions, hidden } = h;
  menuActions.Popup.show.confirm = async () => {
    hidden.clear();
    hidden.add('Visible');
    return results.AFFIRMATIVE;
  };
  await deleteFolderAction(h.args);
  menuActions.Popup.show.confirm = async () => {
    menuActions.cache.Primary.metadata.folder = 'Elsewhere';
    menuActions.cache.Other.metadata.folder = 'Target';
    return results.CUSTOM1;
  };
  await deleteFolderAction(h.args);
  assert.deepEqual(h.writes, []);
  assert.equal(h.refreshes, 0);
  assert.equal(h.warnings.length, 2);
});

test('cancelling a folder confirmation leaves all books untouched with compatibility disabled', async (t) => {
  const h = fixture(t);
  delete h.menuActions.isPrimaryBookHidden;
  h.menuActions.Popup.show.confirm = async (_title, message) => {
    assert.match(message, /2 books, including 0 hidden primary lorebooks/);
    return null;
  };
  await deleteFolderAction(h.args);
  assert.deepEqual(h.writes, []);
  assert.equal(h.refreshes, 0);
});
