import { closeMobileSheet, MOBILE_LAYOUT, mobileButton, openMobileSheet } from '../shared/mobile-sheet.js';

const groups = [
  ['Activation and insertion', ['activeState', 'strategy', 'position', 'depth', 'outlet', 'probability']],
  ['Recursion and budget', ['recursion', 'budget']],
  ['Timing', ['sticky', 'cooldown', 'bulkDelay']],
  ['Matching', ['characterFilter']],
  ['Order and identifiers', ['order', 'uid']],
];

const arrangeBulkFields = (panel, count, { borrow, footer, signal }) => {
  const wrap = panel.querySelector('.stwid--row-content-wrap');
  const fields = new Map(Array.from(wrap.querySelectorAll('[data-field]'), el => [el.dataset.field, el]));
  for (const [key, field] of fields) {
    const apply = field.querySelector('.menu_button.fa-check');
    if (!apply) continue;
    const name = field.querySelector('.stwid--bulk-edit-label').textContent.trim();
    apply.dataset.actionLabel = key === 'applyAll' ? name : 'Apply ' + name;
  }
  for (const [label, keys] of groups) {
    const section = document.createElement('section');
    const heading = document.createElement('h4');
    heading.textContent = label;
    section.append(heading);
    for (const key of keys) {
      const field = fields.get(key);
      if (field) borrow(field, section);
    }
    wrap.append(section);
    signal.addEventListener('abort', () => section.remove(), { once: true });
  }
  borrow(count, footer);
  borrow(fields.get('applyAll'), footer);
};

const showMoveOptions = ({ trigger, row, rows, move }) => {
  const index = rows.indexOf(row.stwidRecord ?? row);
  if (index < 0) return;
  const title = row.querySelector('.stwid--comment-link')?.textContent || 'Entry ' + row.dataset.uid;
  openMobileSheet({
    owner: row.closest('.stwid--entry-manager'), trigger, kind: 'move', title: 'Move ' + title,
    build({ body, close }) {
      for (const [label, icon, direction, mode] of [
        ['Move up', 'fa-arrow-up', 'up', 'step'],
        ['Move down', 'fa-arrow-down', 'down', 'step'],
        ['Move to first', 'fa-angles-up', 'up', 'jump'],
        ['Move to last', 'fa-angles-down', 'down', 'jump'],
      ]) {
        const button = mobileButton(label, icon, '', () => {
          close();
          // A scope change can rebuild the table under the open sheet.
          if (row.isConnected) move(direction, mode);
        });
        button.disabled = direction === 'up' ? index === 0 : index === rows.length - 1;
        body.append(button);
      }
    },
  });
};

export function installMobileManager({ root, dock, tabs, filter }) {
  const media = window.matchMedia(MOBILE_LAYOUT);
  const count = document.createElement('output');
  count.className = 'stwid--manager-count';
  count.setAttribute('aria-live', 'polite');
  dock.append(count);
  const bar = dock.querySelector('.stwid--icon-tab__bar');
  const triggers = [...bar.querySelectorAll('[data-tab-id]')];
  const setLayout = () => {
    bar.setAttribute('role', media.matches ? 'group' : 'tablist');
    bar.setAttribute('aria-label', media.matches ? 'Entry Manager actions' : 'Entry Manager tabs');
    for (const button of triggers) {
      const bulk = button.dataset.tabId === 'bulk-editor';
      const label = bulk ? (media.matches ? 'Bulk Edit' : 'Bulk Editor') : 'Display';
      button.querySelector('span').textContent = label;
      button.setAttribute('aria-label', label);
      button.title = media.matches ? label : label + ' tab';
      if (media.matches) {
        button.removeAttribute('role');
        button.removeAttribute('aria-selected');
        button.setAttribute('aria-haspopup', 'dialog');
        button.setAttribute('aria-expanded', 'false');
      } else {
        button.setAttribute('role', 'tab');
        button.setAttribute('aria-selected', String(button.classList.contains('active')));
        button.removeAttribute('aria-haspopup');
        button.removeAttribute('aria-expanded');
      }
    }
  };

  const onToolbarClick = event => {
    if (!media.matches) return;
    const trigger = event.target.closest('button[data-tab-id]');
    if (!trigger) return;
    // Preserve the desktop active tab across a layout change.
    event.stopPropagation();
    const kind = trigger.dataset.tabId;
    const panel = tabs.querySelector(`[data-tab-id="${kind}"]`);
    openMobileSheet({
      owner: root, trigger, title: trigger.getAttribute('aria-label'), kind,
      build(sheet) {
        sheet.borrow(panel);
        panel.setAttribute('role', 'group');
        sheet.signal.addEventListener('abort', () => panel.setAttribute('role', 'tabpanel'), { once: true });
        if (kind === 'display') sheet.borrow(filter);
        else arrangeBulkFields(panel, count, sheet);
      },
    });
  };
  setLayout();
  media.addEventListener('change', setLayout);
  bar.addEventListener('click', onToolbarClick, true);
  return {
    showMoveOptions,
    setCount(selected, total) {
      count.textContent = `${selected} of ${total} matching entries selected`;
    },
    dispose() {
      closeMobileSheet(root);
      media.removeEventListener('change', setLayout);
      bar.removeEventListener('click', onToolbarClick, true);
    },
  };
}
