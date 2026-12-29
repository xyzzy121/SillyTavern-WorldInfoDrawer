import { closeMobileSheet, MOBILE_LAYOUT, mobileButton, openMobileSheet } from '../../shared/mobile-sheet.js';

const TOOL_TABS = ['lorebooks', 'folders', 'visibility', 'sorting', 'settings'];

// The desktop tabs own their state. While Tools is open, borrow their common
// parent so the two fallback checkboxes still follow live hidden-tab changes.
export function mountMobileTools({ filter, iconTab, tabContentsById, searchControls, runtime, listPanelState }) {
  const { search, searchRow, searchEntriesCheckbox } = searchControls;
  const searchTab = tabContentsById.get('search');
  const media = window.matchMedia(MOBILE_LAYOUT);
  const setLayout = () => {
    for (const panel of tabContentsById.values()) {
      panel.setAttribute('role', media.matches ? (panel === searchTab ? 'search' : 'group') : 'tabpanel');
    }
  };
  setLayout();
  media.addEventListener('change', setLayout);
  const clear = mobileButton('', 'fa-xmark', 'stwid--search-clear', () => {
    search.value = '';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    search.focus({ preventScroll: true });
  });
  clear.setAttribute('aria-label', 'Clear search');
  search.after(clear);

  const openTools = () => openMobileSheet({
    owner: filter,
    trigger: tools,
    title: 'Tools',
    kind: 'tools',
    build({ body, borrow, close, signal }) {
      borrow(searchTab, filter);
      borrow(iconTab);
      // Match the visual order for keyboard and screen reader navigation.
      borrow(tabContentsById.get('settings'), iconTab);
      // Actions which navigate or open a host dialog need focus back in the
      // drawer before their original click handlers run. Filters stay open.
      body.addEventListener('click', event => {
        const action = event.target.closest('.menu_button');
        if (!action || action.closest('[data-tab-id="visibility"]')) return;
        if (action.closest('[data-tab-id="sorting"]') &&
            !action.classList.contains('stwid--clear-book-sorts')) return;
        close();
      }, { capture: true, signal });
    },
  });
  const tools = mobileButton('Tools', 'fa-sliders', 'stwid--tools-open', openTools);
  tools.setAttribute('aria-haspopup', 'dialog');
  tools.setAttribute('aria-expanded', 'false');
  const indicator = document.createElement('span');
  indicator.className = 'stwid--filter-count';
  tools.append(indicator);
  filter.append(tools);

  const update = () => {
    const primary = runtime.primaryLorebooks;
    const count = Number(Boolean(search.value)) + Number(listPanelState.bookVisibilityMode !== 'allBooks')
      + Number(Boolean(primary?.hiddenCount));
    clear.hidden = search.value.length === 0;
    searchRow.classList.toggle('stwid--has-query', !clear.hidden);
    indicator.hidden = !count;
    indicator.textContent = String(count);
    tools.setAttribute('aria-label', count ? `Tools, ${count} active filter${count === 1 ? '' : 's'}` : 'Tools');
    if (runtime.bookSelection) {
      tools.hidden = tabContentsById.get('visibility').hidden && !iconTab.querySelector(':scope > .stwid--show-primary');
    } else {
      tools.hidden = TOOL_TABS.every(id => tabContentsById.get(id).hidden)
        && !iconTab.querySelector(':scope > :is(.stwid--show-primary, .stwid--show-all-rows):not([hidden])');
    }
  };
  search.addEventListener('input', update);
  searchEntriesCheckbox.setAttribute('aria-description', 'Include titles and keywords with two or more search characters');
  runtime.dom.updateTools = update;
  const unsubscribe = runtime.primaryLorebooks?.subscribe(update);
  update();
  return () => {
    closeMobileSheet(filter);
    media.removeEventListener('change', setLayout);
    unsubscribe?.();
    search.removeEventListener('input', update);
    delete runtime.dom.updateTools;
  };
}
