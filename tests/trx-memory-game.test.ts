import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const GAME_SRC = readFileSync(path.resolve(import.meta.dirname, '../public/memory-game.js'), 'utf8');

interface FakeEl {
  tagName: string;
  id: string;
  className: string;
  textContent: string;
  innerHTML: string;
  value: string;
  disabled: boolean;
  dataset: Record<string, string>;
  children: FakeEl[];
  attributes: Record<string, string>;
  listeners: Record<string, Array<(e?: unknown) => void>>;
  classList: {
    _set: Set<string>;
    add: (c: string) => void;
    remove: (c: string) => void;
    contains: (c: string) => boolean;
  };
  appendChild: (child: FakeEl) => FakeEl;
  setAttribute: (k: string, v: string) => void;
  getAttribute: (k: string) => string | undefined;
  addEventListener: (type: string, fn: (e?: unknown) => void) => void;
  removeEventListener: (type: string, fn: (e?: unknown) => void) => void;
  dispatch: (type: string, event?: unknown) => void;
}

function makeEl(tagName = 'div', id = ''): FakeEl {
  const classes = new Set<string>();
  const el: FakeEl = {
    tagName,
    id,
    className: '',
    textContent: '',
    innerHTML: '',
    value: '',
    disabled: false,
    dataset: {},
    children: [],
    attributes: {},
    listeners: {},
    classList: {
      _set: classes,
      add(c) { classes.add(c); },
      remove(c) { classes.delete(c); },
      contains(c) { return classes.has(c); },
    },
    appendChild(child) {
      el.children.push(child);
      return child;
    },
    setAttribute(k, v) { el.attributes[k] = v; },
    getAttribute(k) { return el.attributes[k]; },
    addEventListener(type, fn) {
      (el.listeners[type] ??= []).push(fn);
    },
    removeEventListener(type, fn) {
      el.listeners[type] = (el.listeners[type] ?? []).filter((f) => f !== fn);
    },
    dispatch(type, event) {
      for (const fn of [...(el.listeners[type] ?? [])]) fn(event);
    },
  };
  return el;
}

function createHarness() {
  let now = 1_700_000_000_000;
  let nextId = 1;
  const intervals = new Map<number, { fn: () => void; ms: number }>();
  const timeouts = new Map<number, { fn: () => void; ms: number }>();
  const observers: Array<{ disconnectCount: number; trigger: (records?: Array<{ target?: FakeEl }>) => void }> = [];

  const area = makeEl('div', 'game_area');
  const cardsEl = makeEl('div', 'game_cards');
  const statusEl = makeEl('div', 'game_status');
  const progressEl = makeEl('span', 'game-progress');
  const submitBtn = makeEl('button', 'claimbtn');
  submitBtn.disabled = true;
  const readinessEl = makeEl('p', 'claim-readiness');
  const claimForm = makeEl('form', 'claimForm');
  const addressInput = makeEl('input', 'trxAddress');
  let turnstileInput: FakeEl | null = null;

  const byId: Record<string, FakeEl> = {
    game_area: area,
    game_cards: cardsEl,
    game_status: statusEl,
    'game-progress': progressEl,
    claimbtn: submitBtn,
    'claim-readiness': readinessEl,
    claimForm,
  };

  const docListeners: Record<string, Array<(e?: unknown) => void>> = {};
  const winListeners: Record<string, Array<(e?: unknown) => void>> = {};

  const document = {
    hidden: false,
    body: claimForm,
    getElementById: (id: string) => byId[id] ?? null,
    createElement: (tag: string) => makeEl(tag),
    querySelector: (sel: string) => {
      if (sel === 'input[name="address"]') return addressInput;
      if (sel === 'input[name="cf-turnstile-response"]') return turnstileInput;
      return null;
    },
    addEventListener: (type: string, fn: (e?: unknown) => void) => {
      (docListeners[type] ??= []).push(fn);
    },
    removeEventListener: (type: string, fn: (e?: unknown) => void) => {
      docListeners[type] = (docListeners[type] ?? []).filter((f) => f !== fn);
    },
    dispatch: (type: string) => {
      for (const fn of [...(docListeners[type] ?? [])]) fn();
    },
  };

  const windowObj: Record<string, unknown> = {
    document,
    addEventListener: (type: string, fn: (e?: unknown) => void) => {
      (winListeners[type] ??= []).push(fn);
    },
    removeEventListener: (type: string, fn: (e?: unknown) => void) => {
      winListeners[type] = (winListeners[type] ?? []).filter((f) => f !== fn);
    },
    dispatch: (type: string) => {
      for (const fn of [...(winListeners[type] ?? [])]) fn();
    },
  };

  class FakeMutationObserver {
    record: { disconnectCount: number; trigger: (records?: Array<{ target?: FakeEl }>) => void };
    constructor(cb: (records: Array<{ target?: FakeEl }>) => void) {
      this.record = {
        disconnectCount: 0,
        trigger: (records = [{ target: claimForm }]) => cb(records),
      };
      observers.push(this.record);
    }
    observe() {}
    disconnect() {
      this.record.disconnectCount += 1;
    }
  }

  const fakeDate = Object.assign(function () { return new Date(now); }, {
    now: () => now,
  });

  const sandbox = {
    window: windowObj,
    document,
    MutationObserver: FakeMutationObserver,
    Date: fakeDate,
    setInterval: (fn: () => void, ms: number) => {
      const id = nextId++;
      intervals.set(id, { fn, ms });
      return id;
    },
    clearInterval: (id: number) => {
      intervals.delete(id);
    },
    setTimeout: (fn: () => void, ms: number) => {
      const id = nextId++;
      timeouts.set(id, { fn, ms });
      return id;
    },
    clearTimeout: (id: number) => {
      timeouts.delete(id);
    },
  };

  vm.runInNewContext(GAME_SRC, sandbox, { filename: 'public/memory-game.js' });

  function tickIntervals(times = 1) {
    for (let i = 0; i < times; i += 1) {
      for (const { fn } of [...intervals.values()]) fn();
    }
  }

  function advanceMs(ms: number) {
    now += ms;
    tickIntervals(1);
  }

  function setTurnstile(token: string | null) {
    if (token === null) {
      turnstileInput = null;
    } else {
      turnstileInput = turnstileInput ?? makeEl('input');
      turnstileInput.value = token;
    }
    for (const obs of observers) obs.trigger();
  }

  function matchAllPairs() {
    const byEmoji = new Map<string, FakeEl[]>();
    for (const card of cardsEl.children) {
      const list = byEmoji.get(card.dataset.emoji) ?? [];
      list.push(card);
      byEmoji.set(card.dataset.emoji, list);
    }
    for (const [first, second] of byEmoji.values()) {
      first.dispatch('click', { currentTarget: first });
      second.dispatch('click', { currentTarget: second });
    }
  }

  return {
    window: windowObj as {
      trxTurnstileSolved: () => void;
      trxTurnstileExpired: () => void;
      trxMemoryGame: { state: { done: boolean }; checkReadyToClaim: () => void; render: () => void };
      dispatch: (type: string) => void;
    },
    document,
    claimForm,
    addressInput,
    submitBtn,
    readinessEl,
    intervals,
    timeouts,
    observers,
    tickIntervals,
    advanceMs,
    setTurnstile,
    matchAllPairs,
  };
}

test('memory-game stops polling once Turnstile is solved and claim readiness stays accurate', () => {
  const h = createHarness();
  assert.equal(h.submitBtn.disabled, true);
  assert.ok(h.intervals.size <= 1, 'at most one polling interval while waiting for Turnstile');

  // Late Turnstile token arrives via DOM + callback: claim stays disabled until address + game done.
  h.setTurnstile('tok-abc');
  h.window.trxTurnstileSolved();
  assert.equal(h.submitBtn.disabled, true);
  assert.equal(h.intervals.size, 0, 'polling must stop once Turnstile token is present');

  // Address entered + game solved enables submit without restarting polling.
  h.addressInput.value = 'TNPeeaaFB7K9cmo4uQpcU32zGK8G1NYqeL';
  h.addressInput.dispatch('input');
  h.matchAllPairs();
  assert.equal(h.window.trxMemoryGame.state.done, true);
  assert.equal(h.submitBtn.disabled, false);
  assert.equal(h.intervals.size, 0, 'no interval remains active after completion');

  // Token expiry immediately disables submit again via callback.
  h.setTurnstile('');
  h.window.trxTurnstileExpired();
  assert.equal(h.submitBtn.disabled, true);
  assert.match(h.readinessEl.textContent, /security check/);
});

test('memory-game clears polling interval and observer on submit and pagehide', () => {
  const submitHarness = createHarness();
  assert.equal(submitHarness.intervals.size, 1);
  // A cancelled submit (e.g. validation error) must leave listeners/polling intact.
  submitHarness.claimForm.dispatch('submit', { defaultPrevented: true });
  assert.equal(submitHarness.intervals.size, 1, 'prevented submit must not stop polling');
  assert.equal(submitHarness.observers.every((o) => o.disconnectCount === 0), true, 'prevented submit must keep observer');

  submitHarness.claimForm.dispatch('submit');
  assert.equal(submitHarness.intervals.size, 0, 'submit must stop polling');
  assert.equal(submitHarness.observers.every((o) => o.disconnectCount >= 1), true, 'submit must disconnect observer');

  const hideHarness = createHarness();
  assert.equal(hideHarness.intervals.size, 1);
  hideHarness.window.dispatch('pagehide');
  assert.equal(hideHarness.intervals.size, 0, 'pagehide must stop polling');
  assert.equal(hideHarness.observers.every((o) => o.disconnectCount >= 1), true, 'pagehide must disconnect observer');
});

test('memory-game pauses when tab is hidden and stops after bounded timeout', () => {
  const h = createHarness();
  assert.equal(h.intervals.size, 1);

  h.document.hidden = true;
  h.document.dispatch('visibilitychange');
  assert.equal(h.intervals.size, 0, 'hidden tab must pause polling');

  h.document.hidden = false;
  h.document.dispatch('visibilitychange');
  assert.equal(h.intervals.size, 1, 'visible incomplete tab resumes bounded polling');

  // Advance past the bounded timeout (2 minutes + 1 ms).
  h.advanceMs(2 * 60 * 1000 + 1);
  assert.equal(h.intervals.size, 0, 'polling must stop after bounded timeout');

  // Even after timeout stops polling, explicit events still update claim readiness.
  h.addressInput.value = 'TNPeeaaFB7K9cmo4uQpcU32zGK8G1NYqeL';
  h.matchAllPairs();
  h.setTurnstile('tok-late');
  h.window.trxTurnstileSolved();
  assert.equal(h.submitBtn.disabled, false);
});
