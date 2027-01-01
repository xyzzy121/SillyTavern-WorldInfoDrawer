import {
  getFolderFromMetadata, sanitizeFolderMetadata, setFolderInMetadata,
} from './book-list/book-folders/book-folders.lorebook-folders.js';

// Match the host's equalsIgnoreCaseAndAccents. Keep exact names distinct when
// both spellings already exist on a case-sensitive server.
const nameKey = name => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const invalid = message => Object.assign(new Error(message), { permanent: true });
const MAX_TRANSFERS = 4;

export const needsConversion = data =>
  data?.lorebookVersion !== undefined || data?.kind === 'memory' || data?.type === 'risu';

export function parseLorebook(text) {
  let data;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw invalid('Invalid JSON. Check the file and select it again.');
  }
  if (needsConversion(data)) throw invalid('Import this format one file at a time.');
  if (!record(data?.entries)) {
    throw invalid(record(data?.books) ? 'Use Import Folder for a folder export.' : 'Missing SillyTavern entries.');
  }
  for (const [uid, entry] of Object.entries(data.entries)) {
    if (!record(entry) || !/^\d+$/.test(uid) || String(entry.uid) !== uid ||
        (entry.key != null && !Array.isArray(entry.key)) ||
        (entry.keysecondary != null && !Array.isArray(entry.keysecondary))) {
      throw invalid('Invalid lorebook entry. Check the file and select it again.');
    }
  }
  if ((data.metadata != null && !record(data.metadata)) ||
      (data.metadata?.stwid != null && !record(data.metadata.stwid))) {
    throw invalid('Invalid lorebook metadata.');
  }
  return data;
}

// Only these local preferences survive a replacement. Entry positions, unknown
// fields and other metadata belong to the incoming version.
export function importPayload(incoming, original, folder) {
  const metadata = { ...incoming.metadata };
  if (original) {
    const local = original.metadata?.stwid?.sort;
    const stwid = { ...metadata.stwid };
    if (local == null) delete stwid.sort;
    else stwid.sort = local;
    if (Object.keys(stwid).length) metadata.stwid = stwid;
    else delete metadata.stwid;
  }
  if (folder != null || original) {
    const destination = folder ?? getFolderFromMetadata(original.metadata);
    if (!setFolderInMetadata(metadata, destination).ok) throw invalid('Invalid destination folder.');
  } else sanitizeFolderMetadata(metadata);
  if (!incoming.metadata && !Object.keys(metadata).length) return incoming;
  return { ...incoming, metadata };
}

function indexNames(names) {
  const exact = new Set(names);
  const folded = new Map();
  for (const name of exact) {
    const key = nameKey(name);
    folded.set(key, folded.has(key) ? null : name);
  }
  return name => {
    if (exact.has(name)) return name;
    const match = folded.get(nameKey(name));
    if (match === null) throw invalid('Several books match. Rename the file to match one exactly.');
    return match;
  };
}

async function targetName(filename, sanitize) {
  if (!/\.(json|lorebook)$/i.test(filename)) throw invalid('Import this format one file at a time.');
  const stem = filename.slice(0, filename.lastIndexOf('.'));
  if (!stem.trim()) throw invalid('Missing lorebook name.');
  // Leave room for ".json" in the server's 255-byte sanitized filename.
  // Truncating it could silently redirect an upload to a different book.
  if (new TextEncoder().encode(stem).length > 250) throw invalid('Choose a shorter filename.');
  // Common filenames need no extra round trip. Delegate punctuation, trailing
  // spaces and reserved device names to the host's filename rules.
  const plain = /^[\p{L}\p{N} _(),'\u2013\u2014-]+$/u.test(stem) && !stem.endsWith(' ') &&
    !/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(stem);
  const name = plain ? stem : await sanitize(stem);
  if (!name || Object.hasOwn(Object.prototype, name)) throw invalid('Choose a different filename.');
  return name;
}

// Limit actual I/O, never a task waiting for the user. A run of replacements at
// the front of the file picker must leave capacity for unrelated new books.
function limit(concurrency) {
  const queue = [];
  let active = 0;
  return async work => {
    if (active === concurrency) await new Promise(resolve => queue.push(resolve));
    else active++;
    try {
      return await work();
    } finally {
      if (queue.length) queue.shift()();
      else active--;
    }
  };
}

export function createBookBatch(files, folder, api, onChange = () => {}) {
  const items = files.map(file => ({ file, filename: file.name, status: 'pending' }));
  const io = limit(MAX_TRANSFERS);
  // Keep only a few parsed files in memory on phones. Prepare the next
  // decision while one is visible, without blocking the independent stream.
  const independent = limit(MAX_TRANSFERS);
  const review = limit(2);
  const dialog = limit(1);
  let busy = false;
  let cancelled = false;
  let waiting = 0;
  const cancel = () => {
    cancelled = true;
    onChange();
  };
  const ask = async prompt => {
    waiting++;
    onChange();
    try {
      return await dialog(async () => {
        if (cancelled) return;
        const answer = await prompt(items.length > 1 ? cancel : null);
        return cancelled ? undefined : answer;
      });
    } finally {
      waiting--;
      onChange();
    }
  };
  const finish = (item, status, detail = '', retryable = false) => {
    Object.assign(item, { status, detail, retryable });
    if (!retryable) {
      // The results view needs only a filename, not the original File or JSON.
      delete item.file;
      delete item.attempt;
    }
    onChange();
  };
  const fail = (item, error) => finish(item, 'failed', error.message || 'Import failed.', !error.permanent);
  const checkEdits = name => {
    if (api.isDirty(name)) throw new Error('Finish editing this book, then retry.');
  };

  // A second tab may have created a new book while Android was reading a
  // file. Share only in-flight lookups, never a result from before a prompt.
  let checkingNames;
  async function checkTarget(item) {
    checkingNames ??= api.names().then(indexNames).finally(() => { checkingNames = null; });
    const current = (await checkingNames)(item.name);
    if (current !== item.existing) throw new Error('The destination changed. Check the library and retry.');
  }

  async function save(item, data) {
    const { existing } = item;
    const name = existing ?? item.name;
    const previous = item.attempt;
    if (previous?.original && !existing) {
      throw new Error('The original book is missing. Check the library before retrying.');
    }
    if (previous && previous.name !== name) throw invalid('Destination changed. Select the file again.');
    let original;
    let snapshot;
    if (existing) {
      original = await io(async () => {
        if (cancelled) return;
        await api.waitForSaves(name);
        checkEdits(name);
        return api.read(name);
      });
      if (cancelled) return;
      snapshot = JSON.stringify(original);
      if (previous?.payload === snapshot) {
        await api.saved(name, original);
        finish(item, previous.original ? 'replaced' : 'imported', 'Already saved.');
        return;
      }
    }
    const next = importPayload(data, original, folder);
    const payload = JSON.stringify(next);
    if (existing && (previous?.original !== snapshot || previous?.payload !== payload)) {
      const approved = await ask(stop => api.confirm(name, item.filename, stop));
      if (cancelled) return;
      if (!approved) return finish(item, 'skipped', 'Replacement declined.');
    }
    if (cancelled) return;
    // Remember the approved original even if the connection goes away
    // between confirmation and submission. Only failed transfers retain it.
    item.attempt = { name, payload, original: snapshot };
    await io(async () => {
      if (cancelled) return;
      // A dialog may have been open for minutes. Recheck the actual server
      // before writing, then serialize with Drawer saves to this same book.
      await checkTarget(item);
      if (cancelled) return;
      await api.commit(name, async () => {
        if (cancelled) return;
        if (existing) {
          checkEdits(name);
          const latest = await api.read(name);
          if (JSON.stringify(latest) !== snapshot) {
            throw new Error('Book changed while awaiting approval. Review it and retry.');
          }
        }
        if (cancelled) return;
        checkEdits(name);
        await api.write(name, payload);
        await api.saved(name, next);
        finish(item, existing ? 'replaced' : 'imported');
      });
    });
  }

  async function processGroup(group) {
    const valid = [];
    for (const item of group) {
      if (cancelled) return;
      try {
        const data = await io(async () => {
          if (cancelled) return;
          return parseLorebook(await item.file.text());
        });
        if (data) valid.push({ item, data });
      } catch (error) {
        fail(item, error);
      }
    }
    if (cancelled || !valid.length) return;
    let selected = valid[0];
    if (valid.length > 1) {
      const options = valid.map(({ item, data }) => ({
        file: item.file, count: Object.keys(data.entries).length,
      }));
      const index = await ask(stop => api.choose(selected.item.existing ?? selected.item.name, options, stop));
      if (cancelled) return;
      selected = valid[index];
      for (const candidate of valid) {
        if (candidate !== selected) finish(candidate.item, 'skipped', selected ? 'Another version selected.' : 'No version selected.');
      }
    }
    if (selected) await save(selected.item, selected.data);
  }

  async function run() {
    if (busy) return;
    const pending = items.filter(item => item.status === 'pending' || item.retryable);
    if (!pending.length) return;
    busy = true;
    cancelled = false;
    for (const item of pending) Object.assign(item, { status: 'pending', detail: '', retryable: false });
    onChange();
    try {
      const resolveName = indexNames(await api.names());
      // Resolve all filenames before any write, including case/accent collisions.
      await Promise.all(pending.map(item => io(async () => {
        if (cancelled) return;
        try {
          item.name = await targetName(item.filename, api.sanitize);
          item.existing = resolveName(item.name);
        } catch (error) {
          fail(item, error);
        }
      })));
      const groups = new Map();
      for (const item of pending) {
        if (cancelled || item.status !== 'pending') continue;
        const key = item.existing ? 'existing:' + item.existing : 'new:' + nameKey(item.name);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(item);
      }
      await Promise.all([...groups.values()].map(async group => {
        try {
          const schedule = group.length > 1 || group[0].existing ? review : independent;
          await schedule(() => processGroup(group));
        } catch (error) {
          for (const item of group) if (item.status === 'pending') fail(item, error);
        }
      }));
    } catch (error) {
      for (const item of pending) if (item.status === 'pending') fail(item, error);
    } finally {
      for (const item of pending) {
        if (item.status === 'pending') finish(item, 'cancelled', 'Cancelled before upload.');
      }
      const saved = pending.filter(item => ['imported', 'replaced'].includes(item.status));
      try {
        if (saved.length) await api.refresh(saved.map(item => item.existing ?? item.name));
      } finally {
        busy = false;
        onChange();
      }
    }
  }
  return {
    items, run, cancel,
    get busy() { return busy; },
    get waiting() { return waiting; },
    get cancelled() { return cancelled; },
  };
}
