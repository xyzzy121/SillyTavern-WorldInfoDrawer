import { closeContextMenu } from './context-menu.js';
import { closeOpenMultiselectDropdownMenus } from './multiselect-dropdown.js';

export const MOBILE_LAYOUT = '(max-width: 1000px)';

export const mobileButton = (label, icon, className, onClick) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'stwid--touch-button ' + className;
  if (icon) {
    const glyph = document.createElement('i');
    glyph.className = 'fa-solid fa-fw ' + icon;
    glyph.setAttribute('aria-hidden', 'true');
    button.append(glyph);
  }
  if (label) button.append(label);
  button.addEventListener('click', onClick);
  return button;
};

let current = null;

export const closeMobileSheet = (owner) => {
  if (!owner || current?.owner === owner) current?.close();
};

// Move the live controls, including their listeners and any unapplied values.
// A marker also preserves order when several siblings move into the same sheet.
const borrowControl = (node, target, restore) => {
  const marker = document.createComment('stwid sheet');
  node.replaceWith(marker);
  target.append(node);
  restore.push(() => marker.replaceWith(node));
};

// Some mobile browsers pan the visual viewport above the software keyboard
// while leaving dvh unchanged. Keep Back and the selection actions reachable.
// Let the browser handle pinch zoom without changing the document layout.
export function followDrawerViewport(drawer) {
  const viewport = window.visualViewport;
  if (!drawer || !viewport) return () => {};
  const media = window.matchMedia(MOBILE_LAYOUT);
  const reset = () => {
    drawer.style.removeProperty('--stwid-viewport-top');
    drawer.style.removeProperty('--stwid-viewport-height');
  };
  const resize = () => {
    if (!media.matches || viewport.scale > 1.01 || viewport.height <= 0 ||
        (!viewport.offsetTop && viewport.height >= window.innerHeight)) return reset();
    drawer.style.setProperty('--stwid-viewport-top', viewport.offsetTop + 'px');
    drawer.style.setProperty('--stwid-viewport-height', viewport.height + 'px');
  };
  media.addEventListener('change', resize);
  viewport.addEventListener('resize', resize);
  viewport.addEventListener('scroll', resize);
  resize();
  return () => {
    media.removeEventListener('change', resize);
    viewport.removeEventListener('resize', resize);
    viewport.removeEventListener('scroll', resize);
    reset();
  };
}

const followViewport = (dialog, signal) => {
  const viewport = window.visualViewport;
  const resize = () => {
    const height = viewport?.height ?? window.innerHeight;
    dialog.style.setProperty('--sheet-top', (viewport?.offsetTop ?? 0) + 'px');
    dialog.style.setProperty('--sheet-left', (viewport?.offsetLeft ?? 0) + 'px');
    dialog.style.setProperty('--sheet-height', height + 'px');
    dialog.style.setProperty('--sheet-width', (viewport?.width ?? window.innerWidth) + 'px');
    dialog.classList.toggle('stwid--sheet-compact', height < 540 || height < window.innerHeight - 80);
  };
  resize();
  window.addEventListener('resize', resize, { signal });
  viewport?.addEventListener('resize', resize, { signal });
  viewport?.addEventListener('scroll', resize, { signal });
};

// Native modality keeps the underlying list inert, including when the host
// drawer has a transform or its own stacking context. The transparent part of
// the dialog is the tap target for the backdrop. A scroll never dismisses it.
export const openMobileSheet = ({
  owner, trigger, title, kind, build, adaptive = false, canDismiss = () => true,
}) => {
  closeMobileSheet();
  closeContextMenu();
  closeOpenMultiselectDropdownMenus();

  const dialog = document.createElement('dialog');
  dialog.className = 'stwid--sheet';
  dialog.dataset.sheet = kind;
  dialog.setAttribute('aria-label', title);
  const surface = document.createElement('div');
  surface.className = 'stwid--sheet-surface';
  const header = document.createElement('div');
  header.className = 'stwid--sheet-header';
  const heading = document.createElement('strong');
  heading.textContent = title;
  const body = document.createElement('div');
  body.className = 'stwid--sheet-body';
  const footer = document.createElement('div');
  footer.className = 'stwid--sheet-footer';
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const restore = [];
  const borrow = (node, parent = body) => borrowControl(node, parent, restore);
  const close = () => {
    if (signal.aborted) return;
    current = null;
    // Abort callbacks can remove whole groups of borrowed controls. Let
    // dropdowns release their document listeners before any group detaches.
    closeOpenMultiselectDropdownMenus(null, dialog);
    lifetime.abort();
    dialog.close();
    for (const putBack of restore.reverse()) putBack();
    dialog.remove();
    trigger.setAttribute('aria-expanded', 'false');
    if (trigger.isConnected && !trigger.disabled) trigger.focus({ preventScroll: true });
  };

  const requestClose = () => { if (canDismiss()) close(); };
  const dismiss = mobileButton('', 'fa-xmark', 'stwid--sheet-close', requestClose);
  dismiss.setAttribute('aria-label', 'Close ' + title);
  dismiss.autofocus = true;
  header.append(heading, dismiss);
  surface.append(header, body, footer);
  dialog.append(surface);
  current = { owner, close };
  trigger.setAttribute('aria-expanded', 'true');

  let backdrop = false;
  dialog.addEventListener('pointerdown', event => { backdrop = event.target === dialog; });
  dialog.addEventListener('pointercancel', () => { backdrop = false; });
  dialog.addEventListener('click', event => {
    if (backdrop && event.target === dialog) requestClose();
    backdrop = false;
  });
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    requestClose();
  });
  dialog.addEventListener('close', close);
  dialog.addEventListener('keydown', event => {
    if (event.defaultPrevented) return;
    // The host also synthesizes Enter on .menu_button at document level.
    // Native buttons already handle it. Give the host's div buttons a
    // single activation path for both Enter and Space while in the sheet.
    if (event.key === 'Enter' || event.key === ' ') {
      if (event.target.matches('button')) {
        event.stopPropagation();
      } else if (event.target.matches('div.menu_button[role="button"]')) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey &&
            !event.target.closest('.stwid--state-disabled, [aria-disabled="true"], .disabled')) {
          event.target.click();
        }
      }
      return;
    }
    // Keep keyboard navigation in the sheet even in browsers where a modal
    // dialog's last Tab stop leads to the address bar.
    if (event.key === 'Tab') {
      const candidates = dialog.querySelectorAll('button, input, select, textarea, a[href], summary, [tabindex]');
      const last = Array.from(candidates).findLast(el => el.tabIndex >= 0 &&
        !el.matches(':disabled') && el.getClientRects().length && getComputedStyle(el).visibility === 'visible');
      if (last && event.target === (event.shiftKey ? dismiss : last)) {
        event.preventDefault();
        (event.shiftKey ? last : dismiss).focus();
      }
      return;
    }
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    event.preventDefault();
    if (dialog.querySelector('.stwid--multiselect-dropdown__menu.stwid--state-active')) {
      closeOpenMultiselectDropdownMenus(null, dialog);
    } else requestClose();
  });
  if (!adaptive) window.matchMedia(MOBILE_LAYOUT).addEventListener('change', close, { signal });
  followViewport(dialog, signal);
  try {
    // Assemble offscreen. The host watches inserted subtrees for keyboard
    // controls, so publish the grouped fields in one insertion.
    build({ body, footer, close, borrow, signal, dismiss, dialog });
    for (const control of dialog.querySelectorAll('div.menu_button:not([role])')) {
      control.setAttribute('role', 'button');
      if (!control.hasAttribute('tabindex')) control.tabIndex = 0;
    }
    owner.append(dialog);
    dialog.showModal();
    const observer = new MutationObserver(() => {
      if (!trigger.isConnected || !dialog.isConnected) close();
    });
    observer.observe(owner.closest('.stwid--body') ?? owner, { childList: true, subtree: true });
    signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  } catch (error) {
    close();
    throw error;
  }
  return close;
};
