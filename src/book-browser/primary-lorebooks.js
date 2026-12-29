// HidePrimaryLorebooks owns this session's setting and character metadata.
// A missing provider (including v1.0.2) leaves the normal Drawer untouched.
const API_REQUEST = 'hide-primary-lorebooks:request-api';
const API_AVAILABLE = 'hide-primary-lorebooks:api';

export function connectPrimaryLorebooks(eventSource) {
  let provider = null;
  let disposed = false;
  let unsubscribe;
  let showPrimary = false;
  let hidden = new Set();
  const listeners = new Set();

  const update = (snapshot, connectionChanged = false) => {
    const show = snapshot?.showPrimary === true;
    const next = new Set(show ? [] : snapshot?.primaryNames);
    const revealed = new Set();
    for (const name of hidden) if (!next.has(name)) revealed.add(name);
    const visibilityChanged = revealed.size > 0 || next.size !== hidden.size;
    if (!connectionChanged && !visibilityChanged && show === showPrimary) return;
    hidden = next;
    showPrimary = show;
    for (const listener of listeners) listener({ visibilityChanged, revealed });
  };

  const connect = (api) => {
    if (disposed || api === provider) return;
    unsubscribe?.();
    unsubscribe = undefined;
    provider = null;
    if (api?.version === 1 && typeof api.getState === 'function' &&
        typeof api.setShowPrimary === 'function' && typeof api.subscribe === 'function') {
      provider = api;
      unsubscribe = api.subscribe((snapshot) => {
        if (provider === api) update(snapshot);
      });
    }
    update(provider?.getState(), true);
  };

  // Subscribe first so both early and late activation work without polling.
  eventSource.on(API_AVAILABLE, connect);
  void eventSource.emit(API_REQUEST);
  return {
    get connected() { return Boolean(provider); },
    get hiddenCount() { return hidden.size; },
    get showPrimary() { return showPrimary; },
    setShowPrimary: (value) => provider?.setShowPrimary(value),
    isHidden: (name) => hidden.has(name),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    cleanup() {
      disposed = true;
      eventSource.removeListener(API_AVAILABLE, connect);
      listeners.clear();
      provider = null;
      unsubscribe?.();
      unsubscribe = undefined;
      hidden.clear();
    },
  };
}
