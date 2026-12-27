import { initBookSourceLinks } from './src/book-browser/book-list/book-list.book-source-links.js';
import { initDrawer } from './src/drawer.js';
import { refreshList, waitForListRefreshIdle, refreshSearchFilter, invalidateSearchFilter, remapEntryUids } from './src/book-browser/book-browser.js';
import { entryState, renderEntry } from './src/book-browser/book-list/book-list.world-entry.js';
import { initWIUpdateHandler, registerUiRefreshHooks } from './src/shared/wi-update-handler.js';
import { Settings } from './src/shared/settings.js';
import { initHostCompatibility } from './src/shared/host-compat.js';

const NAME = new URL(import.meta.url).pathname.split('/').at(-2);
const DISPLAY_STYLE_PROPERTY = 'display';
const HIDDEN_TAB_SETTINGS = Object.freeze([
  { id: 'settings', selector: '#stwid-hidden-tab-settings' },
  { id: 'lorebooks', selector: '#stwid-hidden-tab-lorebooks' },
  { id: 'folders', selector: '#stwid-hidden-tab-folders' },
  { id: 'visibility', selector: '#stwid-hidden-tab-visibility' },
  { id: 'sorting', selector: '#stwid-hidden-tab-sorting' },
  { id: 'search', selector: '#stwid-hidden-tab-search' },
]);

let cleanupCssWatch = null;

const watchCss = async () => {
  cleanupCssWatch?.();
  cleanupCssWatch = null;
  if (new URL(import.meta.url).pathname.split('/').includes('reload')) return;
  try {
    const FilesPluginApi = (await import('../SillyTavern-FilesPluginApi/api.js')).FilesPluginApi;

    const style = document.createElement('style');
    document.body.append(style);
    const path = ['~', 'extensions', NAME, 'style.css'].join('/');
    const cssWatchEventSource = await FilesPluginApi.watch(path);

    const onCssMessage = async (exists) => {
      if (!exists) return;
      style.innerHTML = await (await FilesPluginApi.get(path)).text();
      document.querySelector(`#third-party_${NAME}-css`)?.remove();
    };
    cssWatchEventSource.addEventListener('message', onCssMessage);
    cleanupCssWatch = () => {
      cssWatchEventSource.removeEventListener('message', onCssMessage);
      style.remove();
    };
  } catch (error) {
    console.debug('[STWID] CSS watch disabled', error);
  }
};
watchCss();

initHostCompatibility();

/** @type {Record<string, { dom?: Record<string, Record<string, { root?: HTMLElement }> }}>} */
const cache = {};

let currentEditor = null;
let listPanelApi;
let editorPanelApi;
let featureSettingsRoot = null;

const setCurrentEditor = (value) => {
  currentEditor = value;
  // Clearing a removed editor can happen inside atomic reconciliation. Wait
  // until that task commits before releasing its book's row references.
  setTimeout(() => {
    void listPanelApi?.updateEntryDemand?.().catch((error) => {
      console.warn('[STWID] Failed to update entry rendering after navigation.', error);
    });
  }, 0);
};

const deactivateToggle = (toggleButton) => {
  if (toggleButton?.classList.contains('stwid--active')) {
    toggleButton.click();
  }
};

const bindFeatureCheckbox = (checkbox, settingKey) => {
  if (!(checkbox instanceof HTMLInputElement)) {
    return;
  }
  checkbox.checked = Boolean(Settings.instance[settingKey]);
  checkbox.addEventListener('change', () => {
    Settings.instance[settingKey] = checkbox.checked;
    Settings.instance.save();
    applyFeatureVisibility();
  });
};

const mountSettingsPanel = async () => {
  const context = SillyTavern.getContext();
  const settingsContainer = document.querySelector('#extensions_settings');
  if (!(settingsContainer instanceof HTMLElement)) {
    console.warn('[STWID] Could not find #extensions_settings to mount extension settings.');
    return null;
  }

  featureSettingsRoot?.remove();
  const wrapper = document.createElement('div');
  wrapper.classList.add('stwid--settings-panel');
  wrapper.innerHTML = await renderSettingsTemplateHtml(context);
  settingsContainer.append(wrapper);
  featureSettingsRoot = wrapper;
  return wrapper;
};

const bindFeatureSettingControls = (wrapper) => {
  const folderGroupingCheckbox = wrapper.querySelector('#stwid-feature-folder-grouping');
  const amsCheckbox = wrapper.querySelector('#stwid-feature-additional-matching-sources');

  bindFeatureCheckbox(folderGroupingCheckbox, 'featureFolderGrouping');
  bindFeatureCheckbox(amsCheckbox, 'featureAdditionalMatchingSources');
  for (const view of ['manager', 'drawer']) {
    const select = wrapper.querySelector(`#stwid-${view}-rendering`);
    if (!select) continue;
    const key = `${view}Rendering`;
    select.value = Settings.instance[key];
    select.addEventListener('change', () => {
      Settings.instance[key] = select.value === 'full' ? 'full' : 'auto';
      Settings.instance.save();
      window.dispatchEvent(new CustomEvent('stwid-rendering-change', { detail: view }));
    });
  }
};

const bindHiddenTabControls = (wrapper) => {
  for (const { id: tabId, selector } of HIDDEN_TAB_SETTINGS) {
    const checkbox = wrapper.querySelector(selector);
    if (!(checkbox instanceof HTMLInputElement)) {
      continue;
    }
    checkbox.checked = Settings.instance.hiddenTabs.includes(tabId);
    checkbox.addEventListener('change', () => {
      const nextHiddenTabs = checkbox.checked
        ? [...Settings.instance.hiddenTabs, tabId]
        : Settings.instance.hiddenTabs.filter((hiddenTabId) => hiddenTabId !== tabId);
      Settings.instance.hiddenTabs = [...new Set(nextHiddenTabs)];
      Settings.instance.save();
      applyHiddenTabsVisibility();
    });
  }
};

const bookSourceLinksApi = initBookSourceLinks({
  getListPanelApi: () => listPanelApi,
});

// Must run before initWIUpdateHandler() so the handler's UI hooks are never
// called before they exist — no WORLDINFO_UPDATED event can reach it earlier,
// since event listeners are only registered inside initWIUpdateHandler below.
registerUiRefreshHooks({ refreshList, renderEntry, entryState, waitForListRefreshIdle, refreshSearchFilter, invalidateSearchFilter, remapEntryUids });

const wiHandlerApi = initWIUpdateHandler({
  cache,
  getCurrentEditor: () => currentEditor,
  setCurrentEditor,
  getListPanelApi: () => listPanelApi,
  getEditorPanelApi: () => editorPanelApi,
  getRefreshBookSourceLinks: () => bookSourceLinksApi.refreshBookSourceLinks,
});

const drawerApi = initDrawer({
  cache,
  getCurrentEditor: () => currentEditor,
  setCurrentEditor,
  wiHandlerApi,
  bookSourceLinksApi,
});
listPanelApi = drawerApi.listPanelApi;
editorPanelApi = drawerApi.editorPanelApi;

// The startup list already reads this setting. Mounting the settings panel
// must not cancel that load or request a second pass when it finishes later.
let lastAppliedFolderGroupingVisibility = Boolean(Settings.instance.featureFolderGrouping);

const applyFolderGroupingVisibility = (enabled) => {
  const visible = Boolean(enabled);
  drawerApi.setFolderControlsVisibility?.(visible);
  // The list owns folder visibility, including folders hidden by search.
  listPanelApi?.setFolderGroupingVisibility?.(visible);
  if (lastAppliedFolderGroupingVisibility === visible) {
    return;
  }
  lastAppliedFolderGroupingVisibility = visible;
  void listPanelApi?.refreshList?.().catch((error) => {
    console.error('[STWID] Failed to refresh list after folder grouping toggle', error);
  });
};

const applyAdditionalMatchingSourcesVisibility = (enabled) => {
  const visible = Boolean(enabled);
  document.body.classList.toggle('stwid--ams-disabled', !visible);

  const amsDrawers = new Set();
  for (const header of document.querySelectorAll(
    '.stwid--editor .userSettingsInnerExpandable, .stwid--editor .inline-drawer.stwid--ams',
  )) {
    if (!(header instanceof HTMLElement)) continue;
    const drawer = header.closest('.inline-drawer');
    if (drawer instanceof HTMLElement) {
      amsDrawers.add(drawer);
    }
  }

  for (const drawer of amsDrawers) {
    if (visible) drawer.style.removeProperty(DISPLAY_STYLE_PROPERTY);
    else drawer.style.setProperty(DISPLAY_STYLE_PROPERTY, 'none', 'important');
    if (!visible) {
      drawer.classList.remove('stwid--ams-open');
      drawer.classList.remove('openDrawer');
    }
  }

  // Recovery: remove stale inline hide from non-AMS drawers.
  for (const drawer of document.querySelectorAll('.stwid--editor .inline-drawer')) {
    if (!(drawer instanceof HTMLElement)) continue;
    if (amsDrawers.has(drawer)) continue;
    if (drawer.style.getPropertyValue(DISPLAY_STYLE_PROPERTY) === 'none') {
      drawer.style.removeProperty(DISPLAY_STYLE_PROPERTY);
    }
  }
};

const applyHiddenTabsVisibility = () => {
  listPanelApi?.applyHiddenTabs?.(Settings.instance.hiddenTabs);
};

const FEATURE_REGISTRY = Object.freeze([
  {
    settingKey: 'featureFolderGrouping',
    applyFn: (enabled) => applyFolderGroupingVisibility(enabled),
  },
  {
    settingKey: 'featureAdditionalMatchingSources',
    applyFn: (enabled) => applyAdditionalMatchingSourcesVisibility(enabled),
  },
  {
    settingKey: 'hiddenTabs',
    applyFn: () => applyHiddenTabsVisibility(),
  },
]);

const applyFeatureVisibility = () => {
  for (const { settingKey, applyFn } of FEATURE_REGISTRY) {
    applyFn(Settings.instance[settingKey]);
  }
};

const renderSettingsTemplateHtml = async (context) => {
  const candidates = [`third-party/${NAME}`, NAME];
  let lastError = null;
  for (const extensionId of candidates) {
    try {
      return await context.renderExtensionTemplateAsync(extensionId, 'settings');
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError ?? new Error('Failed to render settings template.');
};

const initSettingsPanel = async () => {
  const wrapper = await mountSettingsPanel();
  if (!(wrapper instanceof HTMLElement)) {
    return;
  }

  bindFeatureSettingControls(wrapper);
  bindHiddenTabControls(wrapper);

  applyFeatureVisibility();
};

void initSettingsPanel().catch((error) => {
  console.error('[STWID] Failed to initialize extension settings panel', error);
  toastr.warning('WorldInfo Drawer: settings panel failed to load. Check the console for details.');
});

void refreshList()
  .then(() => {
    applyFeatureVisibility();
  })
  .catch((error) => {
    console.error('[STWID] Startup list load failed', error);
    toastr.warning('WorldInfo Drawer: failed to load book list. Check the console for details.');
  });

export const jumpToEntry = async (name, uid) => {
  if (uid === null || uid === undefined || !cache[name]?.entries?.[uid]) return false;

  if (currentEditor && editorPanelApi?.isDirty?.(currentEditor.name, currentEditor.uid)) {
    return false;
  }

  const activationToggle = drawerApi.getActivationToggle();
  deactivateToggle(activationToggle);
  const orderToggle = drawerApi.getOrderToggle();
  deactivateToggle(orderToggle);
  return listPanelApi.openEntry(name, uid);
};
