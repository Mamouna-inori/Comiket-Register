import { initializeApp } from 'firebase/app';
import { getDatabase, onValue, ref, set, type Database } from 'firebase/database';
import { EventInfo, Item, LedgerEntry, ModeId } from './types';

export const isDemo =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('demo') === '1';

const firebaseConfig = {
  apiKey: 'AIzaSyBaINc_03wcdyNKNmf6jKgLCCXTXkQPUlI',
  authDomain: 'register-1109b.firebaseapp.com',
  databaseURL: 'https://register-1109b-default-rtdb.firebaseio.com',
  projectId: 'register-1109b',
  storageBucket: 'register-1109b.firebasestorage.app',
  messagingSenderId: '102387116110',
  appId: '1:102387116110:web:a6eaa89a09259f15663b1f',
};

export function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

interface PendingWrite {
  path: string;
  value: unknown;
  ts: number;
}

const PENDING_KEY = 'comiket-register-pending-v1';
const CACHE_PREFIX = 'comiket-register-cache-v1:';
const DEMO_KEY = 'comiket-register-demo-v1';

type Listener = () => void;
const listeners = new Set<Listener>();
function notify() {
  for (const l of listeners) l();
}
export function subscribeStore(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

// ---------- demo data ----------
interface DemoData {
  events: Record<ModeId, Record<string, EventInfo>>;
  items: Record<string, Record<string, Item>>;
  ledger: Record<string, Record<string, LedgerEntry>>;
}

function seedDemo(): DemoData {
  const now = Date.now();
  const evMaku: EventInfo = {
    id: 'demo-maku-1',
    name: 'C109（デモ）',
    date: '2026-12-31',
    createdAt: now,
    createdBy: 'まもうな',
  };
  const evYakiri: EventInfo = {
    id: 'demo-yakiri-1',
    name: 'C109（デモ）',
    date: '2026-12-31',
    createdAt: now,
    createdBy: 'ミチザワ',
  };
  const items: Record<string, Item> = {
    'demo-item-1': {
      id: 'demo-item-1', name: '新刊「方向幕データベース」', price: 1000, stock: 55,
      recipient: 'まもうな', updatedAt: now, updatedBy: 'まもうな',
    },
    'demo-item-2': {
      id: 'demo-item-2', name: '既刊セット', price: 1500, stock: 20,
      recipient: 'Azusa', updatedAt: now, updatedBy: 'Azusa',
    },
    'demo-item-3': {
      id: 'demo-item-3', name: 'ステッカー', price: 300, stock: null,
      recipient: 'TS583', updatedAt: now, updatedBy: 'TS583',
    },
    'demo-item-4': {
      id: 'demo-item-4', name: '無料ペーパー', price: 0, stock: 100,
      recipient: '方向幕量産者', updatedAt: now, updatedBy: '方向幕量産者',
    },
  };
  const ledger: Record<string, LedgerEntry> = {
    'demo-entry-1': {
      id: 'demo-entry-1', type: 'reserve', createdAt: now - 3600_000, actor: 'まもうな',
      target: 'まもうな', counts: { '1000': 10, '500': 10, '100': 20 },
      note: '準備金（デモ）',
    },
    'demo-entry-2': {
      id: 'demo-entry-2', type: 'sale', createdAt: now - 1800_000, actor: 'Azusa',
      items: [
        { itemId: 'demo-item-1', name: '新刊「方向幕データベース」', price: 1000, qty: 2, recipient: 'まもうな' },
        { itemId: 'demo-item-3', name: 'ステッカー', price: 300, qty: 1, recipient: 'TS583' },
      ],
      total: 2300, received: { '5000': 1 }, change: { '1000': 2, '500': 1, '100': 2 },
    },
  };
  return {
    events: {
      maku: { [evMaku.id]: evMaku },
      yakiri: { [evYakiri.id]: evYakiri },
    },
    items: { [evMaku.id]: items, [evYakiri.id]: {} },
    ledger: { [evMaku.id]: ledger, [evYakiri.id]: {} },
  };
}

let demoData: DemoData | null = null;
function loadDemo(): DemoData {
  if (demoData) return demoData;
  try {
    const raw = localStorage.getItem(DEMO_KEY);
    if (raw) {
      demoData = JSON.parse(raw) as DemoData;
      return demoData;
    }
  } catch { /* ignore */ }
  demoData = seedDemo();
  saveDemo();
  return demoData;
}
function saveDemo() {
  try {
    localStorage.setItem(DEMO_KEY, JSON.stringify(demoData));
  } catch { /* ignore */ }
}
export function resetDemo() {
  demoData = seedDemo();
  saveDemo();
  notify();
}

// ---------- pending queue / cache ----------
function loadPending(): PendingWrite[] {
  try {
    return JSON.parse(localStorage.getItem(PENDING_KEY) ?? '[]') as PendingWrite[];
  } catch {
    return [];
  }
}
let pending: PendingWrite[] = isDemo ? [] : loadPending();
function savePending() {
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify(pending));
  } catch { /* ignore */ }
}
export function pendingCount(): number {
  return pending.length;
}

function cacheGet<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
function cacheSet(key: string, value: unknown) {
  try {
    localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(value));
  } catch { /* ignore */ }
}

// ---------- firebase ----------
let db: Database | null = null;
function getDb(): Database {
  if (!db) {
    const app = initializeApp(firebaseConfig);
    db = getDatabase(app);
  }
  return db;
}

let connected = isDemo;
export function isConnected(): boolean {
  return connected;
}

let flushing = false;
async function flushPending() {
  if (isDemo || flushing || pending.length === 0) return;
  flushing = true;
  try {
    while (pending.length > 0) {
      const head = pending[0];
      // set は冪等（UUID キー）。オフライン時は接続復帰まで解決しないため、
      // 解決するまでキューに残す（再読み込みしても localStorage から再送される）。
      await set(ref(getDb(), head.path), head.value);
      pending = pending.filter((p) => p !== head);
      savePending();
      notify();
    }
  } catch {
    // 失敗時はキューに残して次回リトライ
  } finally {
    flushing = false;
  }
}

if (!isDemo && typeof window !== 'undefined') {
  window.addEventListener('online', () => void flushPending());
  setInterval(() => void flushPending(), 15000);
  onValue(ref(getDb(), '.info/connected'), (snap) => {
    connected = snap.val() === true;
    notify();
    if (connected) void flushPending();
  });
  void flushPending();
}

function enqueue(path: string, value: unknown) {
  // 同一パスへの未送信書き込みは最新で置き換える
  pending = pending.filter((p) => p.path !== path);
  pending.push({ path, value, ts: Date.now() });
  savePending();
  notify();
  void flushPending();
}

/** サーバースナップショットに未送信書き込みを重ねる */
function mergePending<T extends { id: string }>(
  server: Record<string, T>,
  pathPrefix: string,
): Record<string, T> {
  const merged = { ...server };
  for (const p of pending) {
    if (p.path.startsWith(pathPrefix)) {
      const id = p.path.slice(pathPrefix.length);
      if (id && !id.includes('/')) {
        if (p.value === null) delete merged[id];
        else merged[id] = p.value as T;
      }
    }
  }
  return merged;
}

// ---------- public API ----------
export interface EventsState {
  events: EventInfo[];
  loaded: boolean;
}
export interface EventDataState {
  items: Item[];
  entries: LedgerEntry[];
  loaded: boolean;
}

// サブスクリプション状態（モジュール内に保持し、notify で再描画）
const eventsCache = new Map<ModeId, Record<string, EventInfo>>();
const eventsLoaded = new Set<ModeId>();
const itemsCache = new Map<string, Record<string, Item>>();
const ledgerCache = new Map<string, Record<string, LedgerEntry>>();
const dataLoaded = new Set<string>();
const activeSubs = new Set<string>();

export function ensureEventsSubscription(mode: ModeId) {
  const key = `events:${mode}`;
  if (activeSubs.has(key)) return;
  activeSubs.add(key);
  if (isDemo) {
    eventsLoaded.add(mode);
    return;
  }
  const cached = cacheGet<Record<string, EventInfo>>(key);
  if (cached) eventsCache.set(mode, cached);
  onValue(ref(getDb(), `register/modes/${mode}/events`), (snap) => {
    const val = (snap.val() ?? {}) as Record<string, EventInfo>;
    eventsCache.set(mode, val);
    eventsLoaded.add(mode);
    cacheSet(key, val);
    notify();
  }, () => {
    // 読み取り拒否等でもキャッシュ表示で続行できるよう loaded 扱いにする
    eventsLoaded.add(mode);
    notify();
  });
}

export function getEvents(mode: ModeId): EventsState {
  ensureEventsSubscription(mode);
  const raw = isDemo
    ? loadDemo().events[mode]
    : mergePending(eventsCache.get(mode) ?? {}, `register/modes/${mode}/events/`);
  const events = Object.values(raw).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  return { events, loaded: isDemo || eventsLoaded.has(mode) || events.length > 0 };
}

export function ensureEventDataSubscription(eventId: string) {
  const key = `data:${eventId}`;
  if (activeSubs.has(key)) return;
  activeSubs.add(key);
  if (isDemo) {
    dataLoaded.add(eventId);
    return;
  }
  const cachedItems = cacheGet<Record<string, Item>>(`items:${eventId}`);
  const cachedLedger = cacheGet<Record<string, LedgerEntry>>(`ledger:${eventId}`);
  if (cachedItems) itemsCache.set(eventId, cachedItems);
  if (cachedLedger) ledgerCache.set(eventId, cachedLedger);
  onValue(ref(getDb(), `register/items/${eventId}`), (snap) => {
    const val = (snap.val() ?? {}) as Record<string, Item>;
    itemsCache.set(eventId, val);
    dataLoaded.add(eventId);
    cacheSet(`items:${eventId}`, val);
    notify();
  }, () => { dataLoaded.add(eventId); notify(); });
  onValue(ref(getDb(), `register/ledger/${eventId}`), (snap) => {
    const val = (snap.val() ?? {}) as Record<string, LedgerEntry>;
    ledgerCache.set(eventId, val);
    dataLoaded.add(eventId);
    cacheSet(`ledger:${eventId}`, val);
    notify();
  }, () => { dataLoaded.add(eventId); notify(); });
}

export function getEventData(eventId: string): EventDataState {
  ensureEventDataSubscription(eventId);
  const rawItems = isDemo
    ? loadDemo().items[eventId] ?? {}
    : mergePending(itemsCache.get(eventId) ?? {}, `register/items/${eventId}/`);
  const rawLedger = isDemo
    ? loadDemo().ledger[eventId] ?? {}
    : mergePending(ledgerCache.get(eventId) ?? {}, `register/ledger/${eventId}/`);
  return {
    items: Object.values(rawItems).sort((a, b) => a.name.localeCompare(b.name, 'ja')),
    entries: Object.values(rawLedger).sort((a, b) => a.createdAt - b.createdAt),
    loaded: isDemo || dataLoaded.has(eventId),
  };
}

export function writeEvent(mode: ModeId, event: EventInfo) {
  if (isDemo) {
    const d = loadDemo();
    d.events[mode][event.id] = event;
    saveDemo();
    notify();
    return;
  }
  enqueue(`register/modes/${mode}/events/${event.id}`, event);
}

export function writeItem(eventId: string, item: Item) {
  if (isDemo) {
    const d = loadDemo();
    if (!d.items[eventId]) d.items[eventId] = {};
    d.items[eventId][item.id] = item;
    saveDemo();
    notify();
    return;
  }
  enqueue(`register/items/${eventId}/${item.id}`, item);
}

export function writeEntry(eventId: string, entry: LedgerEntry) {
  if (isDemo) {
    const d = loadDemo();
    if (!d.ledger[eventId]) d.ledger[eventId] = {};
    d.ledger[eventId][entry.id] = entry;
    saveDemo();
    notify();
    return;
  }
  enqueue(`register/ledger/${eventId}/${entry.id}`, entry);
}

/** 頒布物コピー用: 別イベントの頒布物を取得（購読してキャッシュ経由で読む） */
export function getItemsOf(eventId: string): Item[] {
  return getEventData(eventId).items;
}
