import { mountMobileTools } from './mobile-tools.js';
import { createSearchRow, mountSearchTabContent } from './browser-tabs.search-tab.js';
import {
  BOOK_VISIBILITY_MODES,
  createVisibilitySlice,
  setupPrimaryVisibility,
  mountVisibilityTabContent,
} from './browser-tabs.visibility-tab.js';
import { mountSortingTabContent } from './browser-tabs.sorting-tab.js';
import { Settings } from '../../shared/settings.js';
import {
  closeOpenMultiselectDropdownMenus,
  setMultiselectDropdownOptionCheckboxState,
} from '../../shared/multiselect-dropdown.js';

const CSS_VISIBILITY_CHIP = 'stwid--visibility-chip';
const TAB_IDS = Object.freeze({
  SETTINGS: 'settings',
  LOREBOOKS: 'lorebooks',
  FOLDERS: 'folders',
  VISIBILITY: 'visibility',
  SORTING: 'sorting',
  SEARCH: 'search',
});
const KNOWN_TAB_IDS = Object.freeze(Object.values(TAB_IDS));

const ensureValidBookVisibilityMode = (listPanelState) => {
  if (!Object.values(BOOK_VISIBILITY_MODES).includes(listPanelState.bookVisibilityMode)) {
    listPanelState.bookVisibilityMode = BOOK_VISIBILITY_MODES.ALL_BOOKS;
  }
};

const createTabButton = ({ tab, onClick }) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.classList.add('stwid--icon-tab__button');
  button.dataset.tabId = tab.id;
  button.setAttribute('role', 'tab');
  button.setAttribute('aria-label', tab.label);
  button.setAttribute('aria-selected', 'false');
  button.title = `${tab.label} tab`;

  const icon = document.createElement('i');
  icon.setAttribute('aria-hidden', 'true');
  icon.classList.add('fa-solid', 'fa-fw', tab.icon);
  button.append(icon);

  const text = document.createElement('span');
  text.textContent = tab.label;
  button.append(text);

  button.addEventListener('click', () => onClick(tab.id));
  return button;
};

const createTabPanel = ({ tabId }) => {
  const content = document.createElement('div');
  content.classList.add('stwid--icon-tab__content');
  content.dataset.tabId = tabId;
  content.setAttribute('role', 'tabpanel');
  return content;
};

const appendRuntimeTabContent = (tabContentsById, tabId, runtimeDomNode) => {
  const tabContent = tabContentsById.get(tabId);
  if (tabContent && runtimeDomNode instanceof HTMLElement) {
    tabContent.append(runtimeDomNode);
  }
};

const mountRuntimeTabContent = ({
  tabContentsById,
  runtimeState,
  visibilityRow,
  sortingRow,
  searchRow,
}) => {
  appendRuntimeTabContent(
    tabContentsById,
    TAB_IDS.LOREBOOKS,
    runtimeState?.dom?.lorebooksTabContent,
  );
  appendRuntimeTabContent(tabContentsById, TAB_IDS.FOLDERS, runtimeState?.dom?.foldersTabContent);
  appendRuntimeTabContent(tabContentsById, TAB_IDS.SETTINGS, runtimeState?.dom?.settingsTabContent);
  mountVisibilityTabContent({ tabContentsById, visibilityRow });
  mountSortingTabContent({ tabContentsById, sortingRow });
  mountSearchTabContent({ tabContentsById, searchRow });
};

const createIconTabStateController = ({
  tabButtons,
  tabContents,
  tabButtonsById,
  tabContentsById,
}) => {
  const setActivePlaceholderTab = (tabId) => {
    for (const button of tabButtons) {
      const isActive = button.dataset.tabId === tabId;
      button.classList.toggle('active', isActive);
      button.setAttribute('aria-selected', isActive ? 'true' : 'false');
    }
    for (const content of tabContents) {
      const isActive = content.dataset.tabId === tabId;
      content.classList.toggle('active', isActive);
    }
  };

  const applyTabHidden = (tabId, hidden) => {
    const button = tabButtonsById.get(tabId);
    const content = tabContentsById.get(tabId);
    if (button) {
      button.hidden = hidden;
    }
    if (content) {
      content.hidden = hidden;
    }
    // Invariant: whenever any tab is visible, some visible tab is active. The
    // check covers both directions of `hidden`, so hiding the active tab and
    // restoring tabs into an otherwise dead strip both end with content shown.
    // With every tab hidden, no visible button exists and the empty strip
    // stays faithful to the setting.
    const hasVisibleActiveTab = tabButtons.some(
      (tabButton) => !tabButton.hidden && tabButton.classList.contains('active'),
    );
    if (!hasVisibleActiveTab) {
      const firstVisibleButton = tabButtons.find((tabButton) => !tabButton.hidden);
      if (firstVisibleButton) {
        setActivePlaceholderTab(firstVisibleButton.dataset.tabId);
      }
    }
  };

  return { setActivePlaceholderTab, applyTabHidden };
};

const createIconTabElements = ({
  panelTabs,
  iconTabBar,
  iconTab,
  onClick,
  tabButtons,
  tabContents,
  tabButtonsById,
  tabContentsById,
}) => {
  for (const tab of panelTabs) {
    const button = createTabButton({ tab, onClick });
    tabButtons.push(button);
    tabButtonsById.set(tab.id, button);
    iconTabBar.append(button);

    const content = createTabPanel({ tabId: tab.id });
    content.setAttribute('aria-label', tab.label);
    tabContents.push(content);
    tabContentsById.set(tab.id, content);
    iconTab.append(content);
  }
};

const buildIconTabBar = (runtimeState, visibilityRow, sortingRow, searchRow) => {
  const iconTab = document.createElement('div');
  iconTab.classList.add('stwid--icon-tab');
  const iconTabBar = document.createElement('div');
  iconTabBar.classList.add('stwid--icon-tab__bar');
  iconTabBar.setAttribute('role', 'tablist');
  iconTabBar.setAttribute('aria-label', 'List panel tabs');
  const panelTabs = [
    { id: TAB_IDS.SETTINGS, icon: 'fa-cog', label: 'Settings' },
    { id: TAB_IDS.LOREBOOKS, icon: 'fa-book', label: 'Lorebooks' },
    { id: TAB_IDS.FOLDERS, icon: 'fa-folder', label: 'Folders' },
    { id: TAB_IDS.VISIBILITY, icon: 'fa-eye', label: 'Visibility' },
    { id: TAB_IDS.SORTING, icon: 'fa-arrow-down-wide-short', label: 'Sorting' },
    { id: TAB_IDS.SEARCH, icon: 'fa-magnifying-glass', label: 'Search' },
  ];
  const tabButtons = [];
  const tabButtonsById = new Map();
  const tabContents = [];
  const tabContentsById = new Map();
  const { setActivePlaceholderTab, applyTabHidden } = createIconTabStateController({
    tabButtons,
    tabContents,
    tabButtonsById,
    tabContentsById,
  });

  createIconTabElements({
    panelTabs,
    iconTabBar,
    iconTab,
    onClick: setActivePlaceholderTab,
    tabButtons,
    tabContents,
    tabButtonsById,
    tabContentsById,
  });

  mountRuntimeTabContent({
    tabContentsById,
    runtimeState,
    visibilityRow,
    sortingRow,
    searchRow,
  });
  iconTab.prepend(iconTabBar);
  const defaultTabId = panelTabs[0]?.id ?? TAB_IDS.SETTINGS;
  setActivePlaceholderTab(defaultTabId);
  for (const tabId of Settings.instance.hiddenTabs) {
    applyTabHidden(tabId, true);
  }
  return { iconTab, tabContentsById, applyTabHidden, lorebooks: tabContentsById.get(TAB_IDS.LOREBOOKS) };
};

const createDocumentClickSubscription = () => {
  let handler = null;

  return {
    set(nextHandler) {
      if (handler) {
        document.removeEventListener('click', handler);
      }
      handler = typeof nextHandler === 'function' ? nextHandler : null;
      if (handler) {
        document.addEventListener('click', handler);
      }
    },
    cleanup() {
      if (handler) {
        document.removeEventListener('click', handler);
        handler = null;
      }
    },
  };
};

const createRenderingOverride = (runtime, { iconTab, lorebooks }) => {
  const label = document.createElement('label');
  label.className = 'stwid--show-all-rows';
  label.title = 'Render all entries in expanded lorebooks for browser Find until the Drawer closes';
  const input = document.createElement('input');
  runtime.dom.drawerShowAllRows = input;
  input.type = 'checkbox';
  input.autocomplete = 'off';
  input.addEventListener('change', () => { void runtime.updateEntryDemand(); });
  label.append(input, ' Show all rows');
  const update = () => {
    const target = lorebooks.hidden ? iconTab : lorebooks;
    if (label.parentElement !== target) target.append(label);
    label.hidden = Settings.instance.drawerRendering === 'full';
    runtime.dom.updateTools?.();
  };
  const reset = () => {
    if (!input.checked) return;
    input.checked = false;
    void runtime.updateEntryDemand();
  };
  const settingsChanged = event => {
    if (event.detail !== 'drawer') return;
    update();
    void runtime.updateEntryDemand();
  };
  window.addEventListener('stwid-rendering-change', settingsChanged);
  update();
  return {
    update,
    reset,
    cleanup: () => {
      window.removeEventListener('stwid-rendering-change', settingsChanged);
      delete runtime.dom.drawerShowAllRows;
      label.remove();
    },
  };
};

const createFilterBarSlice = ({
  listPanelState,
  runtime,
  updateFolderActiveToggles,
  setApplyActiveFilter,
  onBookVisibilityScopeChange,
}) => {
  ensureValidBookVisibilityMode(listPanelState);
  const visibilitySlice = createVisibilitySlice({
    listPanelState,
    runtime,
    updateFolderActiveToggles,
    onBookVisibilityScopeChange,
    setApplyActiveFilter,
    closeOpenMultiselectDropdownMenus,
    setMultiselectDropdownOptionCheckboxState,
    visibilityChipClass: CSS_VISIBILITY_CHIP,
  });
  const documentClickSubscription = createDocumentClickSubscription();
  let applyTabHidden = null;
  let primaryControl = null;
  let renderingOverride = null;
  let searchControls = null;
  let cleanupTools = null;
  const setupFilter = (bookListContainer) => {
    cleanupTools?.();
    searchControls?.cleanup();
    const filter = document.createElement('div');
    {
      searchControls = createSearchRow(listPanelState, runtime, updateFolderActiveToggles);
      const { searchRow } = searchControls;
      const visibilityRow = document.createElement('div');
      visibilityRow.classList.add('stwid--browser-row');
      const sortingRow =
        runtime?.dom?.sortingRow instanceof HTMLElement
          ? runtime.dom.sortingRow
          : document.createElement('div');
      if (!sortingRow.classList.contains('stwid--sortingRow')) {
        sortingRow.classList.add('stwid--sortingRow');
      }
      filter.classList.add('stwid--filter');
      const builtTabBar = buildIconTabBar(runtime, visibilityRow, sortingRow, searchRow);
      applyTabHidden = builtTabBar.applyTabHidden;
      const onDocClickCloseMenu = visibilitySlice.setupVisibilitySection(visibilityRow);
      documentClickSubscription.set(onDocClickCloseMenu);
      filter.append(builtTabBar.iconTab);
      renderingOverride?.cleanup();
      renderingOverride = createRenderingOverride(runtime, builtTabBar);
      primaryControl?.cleanup();
      if (runtime.primaryLorebooks) {
        primaryControl = setupPrimaryVisibility({
          primary: runtime.primaryLorebooks,
          visibilityRow,
          iconTab: builtTabBar.iconTab,
          onChange: (revealed) => {
            // Hidden books were skipped by search. Do not flash stale matches
            // while the current query is being checked against revealed books.
            for (const name of revealed) {
              runtime.cache[name]?.dom?.root?.classList.add('stwid--filter-query');
            }
            runtime.applyActiveFilter({ updateFolders: false });
            // Search cancels stale work and updates folders and row demand once.
            void searchControls.refreshSearchFilter(revealed).catch((error) => {
              console.error('[STWID] Failed to refresh primary lorebook visibility.', error);
              updateFolderActiveToggles();
            });
          },
        });
      }
      cleanupTools = mountMobileTools({ filter, ...builtTabBar, searchControls, runtime, listPanelState });
      runtime.applyActiveFilter?.();
      bookListContainer.append(filter);
    }
  };

  const applyHiddenTabs = (hiddenTabIds = []) => {
    const hiddenTabs = Array.isArray(hiddenTabIds) ? hiddenTabIds : [];
    for (const tabId of KNOWN_TAB_IDS) {
      applyTabHidden?.(tabId, hiddenTabs.includes(tabId));
    }
    primaryControl?.update();
    renderingOverride?.update();
    runtime.dom.updateTools?.();
  };

  return {
    cleanup: () => {
      cleanupTools?.();
      cleanupTools = null;
      primaryControl?.cleanup();
      primaryControl = null;
      renderingOverride?.cleanup();
      renderingOverride = null;
      searchControls?.cleanup();
      searchControls = null;
      documentClickSubscription.cleanup();
      applyTabHidden = null;
    },
    applyHiddenTabs,
    resetDrawerRendering: () => renderingOverride?.reset(),
    isSearchPending: () => Boolean(searchControls?.isSearchPending()),
    refreshSearchFilter: (bookNames) => searchControls?.refreshSearchFilter(bookNames) ?? Promise.resolve(false),
    invalidateSearchFilter: () => searchControls?.invalidateSearchFilter(),
    releaseSearchRows: (world) => searchControls?.releaseSearchRows(world),
    registerSearchRows: (world) => searchControls?.registerSearchRows(world),
    getBookVisibilityScope: (...args) => visibilitySlice.getBookVisibilityScope(...args),
    setEntryManagerToggleVisibility: (enabled) => {
      runtime?.dom?.setOrderToggleVisible?.(Boolean(enabled));
    },
    setupFilter,
  };
};

export { createFilterBarSlice };
