import { strict as assert } from 'node:assert';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { connectPrimaryLorebooks } from '../src/book-browser/primary-lorebooks.js';
import { createVisibilitySlice } from '../src/book-browser/browser-tabs/browser-tabs.visibility-tab.js';

const available = 'hide-primary-lorebooks:api';
const request = 'hide-primary-lorebooks:request-api';

function companion(primaryNames) {
  const callbacks = new Set();
  const state = { showPrimary: false, primaryNames };
  const publish = () => callbacks.forEach(fn => fn(state));
  return {
    version: 1,
    callbacks,
    getState: () => state,
    setShowPrimary(show) { state.showPrimary = show; publish(); },
    rename(names) { state.primaryNames = names; publish(); },
    subscribe(fn) { callbacks.add(fn); return () => callbacks.delete(fn); },
  };
}

test('the Drawer can connect to an already active provider and detach exactly once', () => {
  const events = new EventEmitter();
  const api = companion(['Atlas']);
  events.on(request, () => events.emit(available, api));
  const view = connectPrimaryLorebooks(events);
  assert.equal(view.connected, true);
  assert.equal(view.isHidden('Atlas'), true);
  assert.equal(view.isHidden('atlas'), false);
  const changes = [];
  const stop = view.subscribe(change => changes.push([...change.revealed]));
  events.emit(available, api);
  assert.equal(api.callbacks.size, 1);
  api.rename(['Atlas']);
  api.rename(['Harbor']);
  view.setShowPrimary(true);
  assert.equal(api.getState().showPrimary, true);
  api.rename(['Market']);
  assert.deepEqual(changes, [['Atlas'], ['Harbor']]);
  api.setShowPrimary(false);
  assert.equal(view.isHidden('Market'), true);
  stop();
  view.cleanup();
  assert.equal(events.listenerCount(available), 0);
  assert.equal(api.callbacks.size, 0);
});

test('absent, older, late and replaced providers leave no stale visibility state', () => {
  const events = new EventEmitter();
  const view = connectPrimaryLorebooks(events);
  assert.equal(view.connected, false);
  events.emit(available, { version: 2 });
  assert.equal(view.connected, false);
  const api = companion(['A']);
  events.emit(available, api);
  const staleUpdate = [...api.callbacks][0];
  events.emit(available, companion(['B']));
  staleUpdate(api.getState());
  assert.equal(view.isHidden('A'), false);
  assert.equal(view.isHidden('B'), true);
  assert.equal(api.callbacks.size, 0);
  events.emit(available, null);
  assert.equal(view.connected, false);
  assert.equal(view.isHidden('B'), false);
  const queued = events.listeners(available)[0];
  view.cleanup();
  queued(api);
  assert.equal(api.callbacks.size, 0, 'late announcements cannot reattach disposed views');
});

test('primary filtering intersects every source mode without changing active or cached books', () => {
  const events = new EventEmitter();
  const primary = connectPrimaryLorebooks(events);
  const active = ['Atlas', 'Map'];
  const cache = { Atlas: {}, Map: {}, Extra: {}, Inactive: {} };
  const listPanelState = { bookVisibilityMode: 'allBooks', bookVisibilitySelections: new Set() };
  const { getBookVisibilityScope: scope } = createVisibilitySlice({
    listPanelState, setApplyActiveFilter() {},
    runtime: {
      cache, primaryLorebooks: primary, isPrimaryBookHidden: primary.isHidden,
      getSelectedWorldInfo: () => active,
      getBookSourceLinks: name => ({ character: name === 'Extra' || name === 'Atlas', chat: name === 'Atlas' }),
    },
  });
  assert.deepEqual(scope(), Object.keys(cache));
  events.emit(available, companion(['Atlas']));
  assert.deepEqual(scope(), ['Map', 'Extra', 'Inactive']);
  listPanelState.bookVisibilityMode = 'allActive';
  assert.deepEqual(scope(), ['Map', 'Extra']);
  listPanelState.bookVisibilityMode = 'custom';
  listPanelState.bookVisibilitySelections.add('chat');
  assert.deepEqual(scope(), []);
  listPanelState.bookVisibilitySelections.add('character');
  assert.deepEqual(scope(), ['Extra']);
  primary.setShowPrimary(true);
  assert.deepEqual(scope(), ['Atlas', 'Extra']);
  assert.deepEqual(active, ['Atlas', 'Map']);
  assert.deepEqual(Object.keys(cache), ['Atlas', 'Map', 'Extra', 'Inactive']);
  primary.cleanup();
});
