import { initializeApp } from 'firebase/app';
import { get, getDatabase, onValue, ref, set, type Database } from 'firebase/database';
import { EventInfo, Item, LedgerEntry, ModeId, UserInfo } from './types';
import {
  normalizePreviousNames,
  normalizeUser,
  renameInEntry,
  renameInEvent,
  renameInItem,
  seedUsers,
  sortUsers,
} from './users';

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
  users: Record<ModeId, Record<string, UserInfo>>;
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
  const seedRecord = (mode: ModeId) =>
    Object.fromEntries(seedUsers(mode).map((u) => [u.id, u]));
  return {
    users: { maku: seedRecord('maku'), yakiri: seedRecord('yakiri') },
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
      // 旧デモデータ（users 無し）への移行
      if (!demoData.users) {
        const seedRecord = (mode: ModeId) =>
          Object.fromEntries(seedUsers(mode).map((u) => [u.id, u]));
        demoData.users = { maku: seedRecord('maku'), yakiri: seedRecord('yakiri') };
        saveDemo();
      }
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
export interface UsersState {
  users: UserInfo[];
  loaded: boolean;
}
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
const usersCache = new Map<ModeId, Record<string, UserInfo>>();
const usersLoaded = new Set<ModeId>();
const seededModes = new Set<ModeId>();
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

export function ensureUsersSubscription(mode: ModeId) {
  const key = `users:${mode}`;
  if (activeSubs.has(key)) return;
  activeSubs.add(key);
  if (isDemo) {
    usersLoaded.add(mode);
    return;
  }
  const cached = cacheGet<Record<string, UserInfo>>(key);
  if (cached) usersCache.set(mode, cached);
  onValue(ref(getDb(), `register/modes/${mode}/users`), (snap) => {
    const val = (snap.val() ?? {}) as Record<string, UserInfo>;
    if (Object.keys(val).length === 0) {
      // users ノードが無い既存DB向け初期化。決定的ID・同内容なので
      // 複数端末が同時に書いても冪等。サーバー確認後にだけ書くことで、
      // オフライン端末の古い初期値が改名を上書きする事故を避ける。
      if (!seededModes.has(mode)) {
        seededModes.add(mode);
        for (const u of seedUsers(mode)) {
          enqueue(`register/modes/${mode}/users/${u.id}`, u);
        }
      }
    } else {
      usersCache.set(mode, val);
      cacheSet(key, val);
    }
    usersLoaded.add(mode);
    notify();
  }, () => {
    usersLoaded.add(mode);
    notify();
  });
}

export function getUsers(mode: ModeId): UsersState {
  ensureUsersSubscription(mode);
  const raw = isDemo
    ? loadDemo().users[mode]
    : mergePending(usersCache.get(mode) ?? {}, `register/modes/${mode}/users/`);
  let users = sortUsers(Object.values(raw).map(normalizeUser));
  // オフライン初回起動・初期化送信前でも選択画面が使えるようデフォルトを表示
  if (users.length === 0) users = seedUsers(mode);
  return { users, loaded: isDemo || usersLoaded.has(mode) };
}

export function writeUser(mode: ModeId, user: UserInfo) {
  if (isDemo) {
    const d = loadDemo();
    d.users[mode][user.id] = user;
    saveDemo();
    notify();
    return;
  }
  enqueue(`register/modes/${mode}/users/${user.id}`, user);
}

/** モードのイベント一覧を可能な限り最新で取得する（改名伝播の対象漏れ防止） */
async function fetchEventsFresh(mode: ModeId): Promise<EventInfo[]> {
  ensureEventsSubscription(mode);
  if (!isDemo) {
    try {
      const snap = await Promise.race([
        get(ref(getDb(), `register/modes/${mode}/events`)),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('timeout')), 4000),
        ),
      ]);
      const val = (snap.val() ?? {}) as Record<string, EventInfo>;
      eventsCache.set(mode, val);
      eventsLoaded.add(mode);
      cacheSet(`events:${mode}`, val);
    } catch {
      // オフライン・タイムアウト時はキャッシュ＋未送信キューで伝播する
    }
  }
  return getEvents(mode).events;
}

/** イベントの頒布物・台帳を可能な限り最新で取得する（オフライン時はキャッシュ＋未送信分） */
async function fetchEventDataFresh(
  eventId: string,
): Promise<{ items: Item[]; entries: LedgerEntry[] }> {
  ensureEventDataSubscription(eventId);
  if (!isDemo) {
    const withTimeout = <T,>(promise: Promise<T>): Promise<T> =>
      Promise.race([
        promise,
        new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), 4000)),
      ]);
    try {
      const [itemsSnap, ledgerSnap] = await Promise.all([
        withTimeout(get(ref(getDb(), `register/items/${eventId}`))),
        withTimeout(get(ref(getDb(), `register/ledger/${eventId}`))),
      ]);
      const items = (itemsSnap.val() ?? {}) as Record<string, Item>;
      const ledger = (ledgerSnap.val() ?? {}) as Record<string, LedgerEntry>;
      itemsCache.set(eventId, items);
      ledgerCache.set(eventId, ledger);
      cacheSet(`items:${eventId}`, items);
      cacheSet(`ledger:${eventId}`, ledger);
    } catch {
      // オフライン・タイムアウト時はキャッシュ＋未送信キューで伝播する
    }
  }
  const data = getEventData(eventId);
  return { items: data.items, entries: data.entries };
}

/**
 * ユーザー改名。ユーザー本体を書き換えたうえで、そのモードの全イベントについて
 * 頒布物・台帳エントリ・イベント作成者内の旧名参照を新名へ書き換える書き込みを
 * キューに積む。戻り値は書き換えたレコード数（ユーザー本体を除く）。
 */
export async function renameUser(
  mode: ModeId,
  target: UserInfo,
  newName: string,
  actor: string,
): Promise<{ rewritten: number }> {
  const oldName = target.name;
  if (oldName === newName) return { rewritten: 0 };
  const previousNames = [
    ...new Set([...normalizePreviousNames(target.previousNames), oldName]),
  ].filter((n) => n !== newName);
  writeUser(mode, {
    ...target,
    name: newName,
    previousNames,
    updatedAt: Date.now(),
    updatedBy: actor,
  });

  let rewritten = 0;
  const events = await fetchEventsFresh(mode);
  if (isDemo) {
    const d = loadDemo();
    for (const ev of events) {
      const renamedEvent = renameInEvent(ev, oldName, newName);
      if (renamedEvent) {
        d.events[mode][ev.id] = renamedEvent;
        rewritten++;
      }
      for (const item of Object.values(d.items[ev.id] ?? {})) {
        const renamed = renameInItem(item, oldName, newName);
        if (renamed) {
          d.items[ev.id][item.id] = renamed;
          rewritten++;
        }
      }
      for (const entry of Object.values(d.ledger[ev.id] ?? {})) {
        const renamed = renameInEntry(entry, oldName, newName);
        if (renamed) {
          d.ledger[ev.id][entry.id] = renamed;
          rewritten++;
        }
      }
    }
    saveDemo();
    notify();
    return { rewritten };
  }

  for (const ev of events) {
    const renamedEvent = renameInEvent(ev, oldName, newName);
    if (renamedEvent) {
      writeEvent(mode, renamedEvent);
      rewritten++;
    }
    const { items, entries } = await fetchEventDataFresh(ev.id);
    for (const item of items) {
      const renamed = renameInItem(item, oldName, newName);
      if (renamed) {
        writeItem(ev.id, renamed);
        rewritten++;
      }
    }
    for (const entry of entries) {
      const renamed = renameInEntry(entry, oldName, newName);
      if (renamed) {
        writeEntry(ev.id, renamed);
        rewritten++;
      }
    }
  }
  return { rewritten };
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
