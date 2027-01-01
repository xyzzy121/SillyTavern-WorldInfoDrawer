import { getSanitizedFilename, importWorldInfo, worldInfoCache } from '../shared/st-host.js';
import { mobileButton, openMobileSheet } from '../shared/mobile-sheet.js';
import { createBookBatch, needsConversion } from './book-import.js';

const element = (tag, text) => {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return node;
};

function importPrompts(context, isCancelled) {
  const { Popup, POPUP_TYPE, POPUP_RESULT } = context;
  const show = async (content, stop, versions = null) => {
    // The user can be in chat or an unrelated sheet. Never stack confirmations.
    while (document.querySelector('dialog[open]') && !isCancelled()) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    if (isCancelled()) return;
    content.className = 'stwid--import-prompt';
    const popup = new Popup(content, POPUP_TYPE.CONFIRM, null, {
      okButton: versions ? false : 'Replace',
      cancelButton: versions ? 'Skip versions' : 'Skip',
      defaultResult: POPUP_RESULT.NEGATIVE,
      customButtons: stop ? [{ text: 'Cancel remaining', result: POPUP_RESULT.CUSTOM1, appendAtEnd: true }] : [],
      onClosing: current => {
        if (current.result === POPUP_RESULT.CUSTOM1) stop?.();
        return true;
      },
    });
    let choice;
    versions?.forEach(({ file, count }, index) => {
      const button = element('button');
      button.type = 'button';
      button.className = 'menu_button stwid--import-version';
      const date = file.lastModified ? new Date(file.lastModified).toLocaleString() : '';
      const size = file.size.toLocaleString() + ' bytes';
      button.append(element('strong', file.name), element('small',
        [count + (count === 1 ? ' entry' : ' entries'), size, date].filter(Boolean).join(' · ')));
      button.addEventListener('click', () => {
        choice = index;
        void popup.complete(POPUP_RESULT.AFFIRMATIVE);
      });
      content.append(button);
    });
    const result = await popup.show();
    if (result !== POPUP_RESULT.AFFIRMATIVE) return;
    return versions ? choice : true;
  };
  return {
    confirm(name, filename, stop) {
      const content = element('div');
      content.append(element('h3', 'World Info Import'),
        element('p', 'A lorebook with this name already exists.'), element('strong', name),
        element('p', 'Do you want to overwrite it with ' + filename + '?'));
      return show(content, stop);
    },
    choose(name, choices, stop) {
      const content = element('div');
      content.append(element('h3', 'Choose a version for ' + name),
        element('p', 'These files match the same lorebook. Choose one to import.'));
      return show(content, stop, choices);
    },
  };
}

function createStatusBar(body, retry, dismiss, cancel) {
  const bar = element('div');
  bar.className = 'stwid--import-bar';
  const meter = element('progress');
  meter.setAttribute('aria-label', 'Lorebook import progress');
  const title = element('strong');
  const message = element('div');
  message.setAttribute('role', 'status');
  message.setAttribute('aria-atomic', 'true');
  const info = element('div');
  info.className = 'stwid--import-info';
  info.append(title, message, meter);
  let items = [];
  const review = mobileButton('Review', '', 'stwid--import-review', () => {
    openMobileSheet({
      owner: bar, trigger: review, kind: 'import-results', title: 'Import results', adaptive: true,
      build({ body, footer, close }) {
        for (const item of items) {
          const row = element('div');
          row.className = 'stwid--import-result';
          row.dataset.status = item.status;
          row.append(element('strong', item.filename),
            element('span', [item.status, item.detail].filter(Boolean).join(' · ')));
          body.append(row);
        }
        if (!again.hidden) footer.append(mobileButton('Retry failed', '', 'stwid--import-retry', () => {
          close();
          retry();
        }));
      },
    });
  });
  review.setAttribute('aria-haspopup', 'dialog');
  const again = mobileButton('Retry failed', '', 'stwid--import-retry', retry);
  const done = mobileButton('Dismiss', '', 'stwid--import-dismiss', dismiss);
  const stop = mobileButton('Cancel remaining', '', 'stwid--import-cancel', cancel);
  const note = element('small');
  const controls = element('div');
  controls.className = 'stwid--import-controls';
  controls.append(note, stop);
  const actions = element('div');
  actions.className = 'stwid--import-actions';
  actions.append(done, review, again);
  bar.append(info, controls, actions);
  bar.hidden = true;
  body.before(bar);
  return {
    bar,
    update(batch) {
      bar.hidden = !batch;
      if (!batch) {
        items = [];
        return;
      }
      items = batch.items;
      const count = status => items.filter(item => item.status === status).length;
      const finished = items.length - count('pending');
      meter.hidden = !batch.busy;
      controls.hidden = !batch.busy || batch.cancelled || items.length === 1;
      actions.hidden = batch.busy;
      again.hidden = batch.busy || !items.some(item => item.retryable);
      if (batch.busy) {
        title.textContent = batch.cancelled ? 'Finishing uploads' :
          items.length === 1 ? 'Importing lorebook' : 'Importing lorebooks';
        message.textContent = finished + ' of ' + items.length + ' finished';
        meter.max = items.length;
        meter.value = finished;
        meter.setAttribute('aria-valuetext', message.textContent);
        note.textContent = batch.waiting
          ? batch.waiting + (batch.waiting === 1 ? ' book needs a decision' : ' books need a decision')
          : 'Uploads continue in chat.';
      } else {
        title.textContent = count('cancelled') ? 'Import cancelled' :
          count('failed') === items.length ? 'Import failed' : 'Import complete';
        message.replaceChildren();
        for (const status of ['imported', 'replaced', 'skipped', 'cancelled', 'failed']) {
          const total = count(status);
          if (!total) continue;
          const counter = element('span', total + ' ' + status);
          if (message.childNodes.length) counter.prepend(element('span', ' · '));
          message.append(counter);
        }
      }
    },
  };
}

function importApi({ dom, cache, getCurrentEditor, editorPanelApi, enqueueBookSave, wiHandlerApi,
  getListPanelApi }, context, writing, isCancelled) {
  const { getRequestHeaders, loadWorldInfo, updateWorldInfoList } = context;
  const post = async (url, data) => {
    const upload = data instanceof FormData;
    const response = await fetch(url, {
      method: 'POST', cache: 'no-store', headers: getRequestHeaders({ omitContentType: upload }),
      body: upload ? data : JSON.stringify(data),
    });
    if (!response.ok) throw new Error('SillyTavern returned HTTP ' + response.status + '.');
    return response.json();
  };
  const waitForSaves = async name => {
    await dom.order.saveQueue?.whenIdle?.(name);
    await dom.waitForBookSave(name);
  };
  // A failed refresh is not a failed upload. Never send an already committed
  // replacement again just because the view or the connection went away.
  const warnRefresh = error => {
    console.warn('[STWID] Failed to display saved lorebook import.', error);
    toastr.warning('Lorebook saved. Reload SillyTavern to refresh the list.');
  };
  return {
    ...importPrompts(context, isCancelled),
    sanitize: getSanitizedFilename,
    async names() {
      // /worldinfo/get alone cannot distinguish a missing book from an empty one.
      const { world_names } = await post('/api/settings/get', {});
      if (!Array.isArray(world_names)) throw new Error('Could not check existing lorebooks.');
      return world_names;
    },
    async read(name) {
      const book = await post('/api/worldinfo/get', { name });
      if (!book?.entries || typeof book.entries !== 'object' || Array.isArray(book.entries)) {
        throw new Error('Could not verify the original.');
      }
      return book;
    },
    waitForSaves,
    isDirty(name) {
      const current = getCurrentEditor();
      return current?.name === name && editorPanelApi.isDirty(name, current.uid);
    },
    async commit(name, save) {
      await waitForSaves(name);
      return enqueueBookSave(name, async () => {
        const root = cache[name]?.dom?.root;
        const editor = getCurrentEditor()?.name === name ? dom.editor : null;
        const locked = [root, editor].filter(node => node && !node.inert);
        writing.add(name);
        for (const node of locked) node.inert = true;
        try {
          await save();
        } finally {
          writing.delete(name);
          for (const node of locked) node.inert = false;
        }
      });
    },
    async write(name, payload) {
      const form = new FormData();
      form.append('avatar', new Blob([payload], { type: 'application/json' }), name + '.json');
      const result = await post('/api/worldinfo/import', form);
      if (result?.name !== name) throw new Error('Check the saved name before retrying.');
    },
    async saved(name, uploaded) {
      let data;
      try {
        worldInfoCache.delete(name);
        // Load through the host for its migrations and cache. Independent books
        // warm in parallel instead of loading serially when the list changes.
        data = await loadWorldInfo(name);
        if (!data) throw new Error('No book returned after upload.');
      } catch (error) {
        warnRefresh(error);
      }
      if (!cache[name]) return;
      try {
        // Even offline, keep the editor from submitting the pre-import book.
        await wiHandlerApi.updateWIChange(name, data ?? uploaded);
        getListPanelApi().placeImportedBook(name);
      } catch (error) {
        warnRefresh(error);
      }
    },
    async refresh(names) {
      try {
        if (names.some(name => !cache[name])) {
          await updateWorldInfoList();
          await wiHandlerApi.updateWIChange();
          if (names.some(name => !cache[name])) throw new Error('Library refresh incomplete.');
        }
        getListPanelApi().updateFolderActiveToggles();
      } catch (error) {
        warnRefresh(error);
      }
    },
  };
}

async function useNativeImport(file) {
  if (/\.png$/i.test(file.name)) return true;
  try {
    return needsConversion(JSON.parse(await file.text()));
  } catch {
    return false;
  }
}

export function createBookImporter(runtime) {
  const context = SillyTavern.getContext();
  const writing = new Set();
  let batch;
  let selecting;
  let starting = false;
  let view;
  let frame;
  let disposed = false;
  const update = () => {
    if (frame || disposed) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      view?.update(batch);
    });
  };
  const dismiss = () => {
    if (batch?.busy) return;
    batch = null;
    view?.update(null);
  };
  const api = importApi(runtime, context, writing, () => disposed || batch?.cancelled);
  const run = async () => {
    try {
      await batch.run();
      const [single] = batch.items;
      if (batch.items.length === 1 && single.status !== 'failed') {
        if (['replaced', 'imported'].includes(single.status)) toastr.success('World Info imported successfully.');
        dismiss();
      }
    } catch (error) {
      console.error('[STWID] Import failed.', error);
      toastr.error('Could not complete the import.');
    }
  };
  const start = async (files, folder) => {
    starting = true;
    try {
      dismiss();
      // Keep the host's converters for individual NovelAI, Agnai, Risu and PNG files.
      if (files.length === 1 && await useNativeImport(files[0])) {
        await importWorldInfo(files[0]);
        return;
      }
      if (disposed) return;
      view ??= createStatusBar(runtime.dom.drawer.body, run, dismiss, () => batch?.cancel());
      batch = createBookBatch(files, folder, api, update);
      await run();
    } catch (error) {
      console.error('[STWID] Could not start import.', error);
      toastr.error('Could not import the selected file.');
    } finally {
      starting = false;
    }
  };
  const open = (folder = null) => {
    if (disposed) return;
    if (starting || batch?.busy) {
      toastr.info('An import is already running.');
      return;
    }
    // Stay in the user's click handler for mobile Safari and Android. The host
    // input imports files[0] immediately, so it cannot own a multi-selection.
    const picker = element('input');
    picker.type = 'file';
    picker.accept = '.json,.lorebook,.png,application/json,image/png';
    picker.multiple = true;
    selecting = picker;
    picker.addEventListener('change', () => {
      if (selecting !== picker || disposed || starting || batch?.busy) return;
      selecting = null;
      const files = Array.from(picker.files);
      if (files.length) void start(files, folder);
    }, { once: true });
    picker.addEventListener('cancel', () => {
      if (selecting === picker) selecting = null;
    }, { once: true });
    picker.click();
  };
  return {
    open, writing,
    get busy() { return starting || Boolean(batch?.busy); },
    dispose() {
      disposed = true;
      selecting = null;
      batch?.cancel();
      cancelAnimationFrame(frame);
      view?.bar.remove();
    },
  };
}
