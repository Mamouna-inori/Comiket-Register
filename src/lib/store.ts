import { initializeApp } from 'firebase/app';
import { get, getDatabase, onValue, ref, set, type Database } from 'firebase/database';
import {
  Counts,
  EventInfo,
  Item,
  LedgerEntry,
  MODES,
  ModeId,
  UserInfo,
  ALL_MODES,
  isDiscountItem,
  isPaymentRestrictionItem,
  normalizeCounts,
  normalizeItem,
  stripUndefined,
  usesSharedCatalog,
} from './types';
import {
  ModeDataset,
  SHARED_USER_DEFS,
  normalizeUser,
  collectArchivedUsers,
  planSeedMigration,
  planUserArchive,
  planUserRename,
  seedUsers,
  seedUsersWithShared,
  findPersonRecord,
  sharedKeyOf,
  sharedModesOf,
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
  /** 統括部・関西支部で共有する頒布物カタログ */
  sharedItems: Record<string, Item>;
  ledger: Record<string, Record<string, LedgerEntry>>;
}

function seedSharedItems(now: number): Record<string, Item> {
  return {
    'demo-shared-discount-1': {
      id: 'demo-shared-discount-1', name: 'エナドリ払い', price: 0, stock: null,
      recipient: 'ミチザワ', kind: 'discount',
      discountItemIds: ['demo-shared-1', 'demo-shared-2'],
      updatedAt: now, updatedBy: 'ミチザワ',
    },
    'demo-shared-1': {
      id: 'demo-shared-1', name: '矢切新刊（共有カタログ）', price: 1000, stock: 30,
      recipient: 'ミチザワ', updatedAt: now, updatedBy: 'ミチザワ',
    },
    'demo-shared-2': {
      id: 'demo-shared-2', name: '矢切既刊（共有カタログ）', price: 500, stock: 20,
      recipient: 'P', paymentRestriction: 'no-cash',
      updatedAt: now, updatedBy: 'P',
    },
    // 委託頒布: maku のまもうなが統括部で売る頒布物（受取人はまもうな）
    'demo-shared-3': {
      id: 'demo-shared-3', name: '委託新刊（まもうな）', price: 800, stock: 10,
      recipient: 'まもうな', paymentRestriction: 'no-square',
      updatedAt: now, updatedBy: 'まもうな',
    },
    'demo-shared-restriction-1': {
      id: 'demo-shared-restriction-1', name: '委託分は現金のみ', price: 0, stock: null,
      recipient: 'ミチザワ', kind: 'payment-restriction',
      paymentRestriction: 'no-square', restrictionItemIds: ['demo-shared-3'],
      updatedAt: now, updatedBy: 'ミチザワ',
    },
  };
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
  const evKansai: EventInfo = {
    id: 'demo-yakiri-kansai-1',
    name: '関西イベント（デモ）',
    date: '2026-12-31',
    createdAt: now,
    createdBy: 'ミチザワ',
  };
  const evHasshahyo: EventInfo = {
    id: 'demo-hasshahyo-1',
    name: 'C109（デモ）',
    date: '2026-12-31',
    createdAt: now,
    createdBy: 'ゲスト',
  };
  const hasshahyoItems: Record<string, Item> = {
    'demo-hasshahyo-item-1': {
      id: 'demo-hasshahyo-item-1', name: '発車標少女新刊（デモ）', price: 1000,
      stock: 30, recipient: 'ゲスト', updatedAt: now, updatedBy: 'ゲスト',
    },
    'demo-hasshahyo-discount-1': {
      id: 'demo-hasshahyo-discount-1', name: 'エナドリ払い', price: 0, stock: null,
      recipient: 'ゲスト', kind: 'discount',
      discountItemIds: ['demo-hasshahyo-item-1'],
      updatedAt: now, updatedBy: 'ゲスト',
    },
  };
  const items: Record<string, Item> = {
    'demo-item-1': {
      id: 'demo-item-1', name: '新刊「方向幕データベース」', price: 1000, stock: 55,
      recipient: 'まもうな', updatedAt: now, updatedBy: 'まもうな',
    },
    'demo-item-2': {
      id: 'demo-item-2', name: '既刊', price: 1500, stock: 20,
      recipient: 'Azusa', updatedAt: now, updatedBy: 'Azusa',
    },
    'demo-set-1': {
      id: 'demo-set-1', name: '新刊＋ステッカーセット', price: 1200, stock: null,
      recipient: 'まもうな', kind: 'set',
      components: [
        { itemId: 'demo-item-1', qty: 1 },
        { itemId: 'demo-item-3', qty: 1 },
      ],
      updatedAt: now, updatedBy: 'まもうな',
    },
    'demo-item-3': {
      id: 'demo-item-3', name: 'ステッカー', price: 300, stock: null,
      recipient: 'TS583', updatedAt: now, updatedBy: 'TS583',
    },
    'demo-item-4': {
      id: 'demo-item-4', name: '無料ペーパー', price: 0, stock: 100,
      recipient: '方向幕量産者', updatedAt: now, updatedBy: '方向幕量産者',
    },
    'demo-var-1': {
      id: 'demo-var-1', name: 'まく　東急高津白 バスステ', price: 800, stock: 1,
      recipient: '方向幕量産者', variationGroup: 'バスステッカー',
      variationAxis1Name: '営業所', variationAxis1: '高津',
      variationAxis2Name: '色', variationAxis2: '白',
      updatedAt: now, updatedBy: '方向幕量産者',
    },
    'demo-var-2': {
      id: 'demo-var-2', name: 'まく　東急高津橙 バスステ', price: 800, stock: 0,
      recipient: '方向幕量産者', variationGroup: 'バスステッカー',
      variationAxis1Name: '営業所', variationAxis1: '高津',
      variationAxis2Name: '色', variationAxis2: '橙',
      updatedAt: now, updatedBy: '方向幕量産者',
    },
    'demo-var-3': {
      id: 'demo-var-3', name: 'まく　東急瀬田白 バスステ', price: 800, stock: 2,
      recipient: '方向幕量産者', variationGroup: 'バスステッカー',
      variationAxis1Name: '営業所', variationAxis1: '瀬田',
      variationAxis2Name: '色', variationAxis2: '白',
      updatedAt: now, updatedBy: '方向幕量産者',
    },
    'demo-var-4': {
      id: 'demo-var-4', name: 'まく　東急小型車 バスステ', price: 800, stock: 1,
      recipient: '方向幕量産者', variationGroup: 'バスステッカー',
      variationAxis1Name: '営業所', variationAxis1: '小型車',
      variationAxis2Name: '色',
      updatedAt: now, updatedBy: '方向幕量産者',
    },
    'demo-discount-1': {
      id: 'demo-discount-1', name: 'エナドリ払い', price: 0, stock: null,
      recipient: 'まもうな', kind: 'discount',
      discountItemIds: ['demo-item-1', 'demo-item-2'],
      updatedAt: now, updatedBy: 'まもうな',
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
  const yakiriLedger: Record<string, LedgerEntry> = {
    'demo-yakiri-entry-1': {
      id: 'demo-yakiri-entry-1', type: 'reserve', createdAt: now - 3600_000,
      actor: 'ミチザワ', target: 'ミチザワ',
      counts: { '1000': 5, '500': 10, '100': 20 }, note: '準備金（デモ）',
    },
    'demo-yakiri-entry-2': {
      id: 'demo-yakiri-entry-2', type: 'sale', createdAt: now - 1800_000, actor: 'P',
      items: [
        { itemId: 'demo-shared-2', name: '矢切既刊（共有カタログ）', price: 500, qty: 2, recipient: 'P' },
      ],
      total: 1000, received: { '1000': 1 }, change: {},
    },
    // 委託頒布の売上（受取人は maku と共有のまもうな）
    'demo-yakiri-entry-3': {
      id: 'demo-yakiri-entry-3', type: 'sale', createdAt: now - 900_000, actor: 'ミチザワ',
      items: [
        { itemId: 'demo-shared-3', name: '委託新刊（まもうな）', price: 800, qty: 2, recipient: 'まもうな' },
      ],
      total: 1600, received: { '1000': 2 }, change: { '100': 4 },
    },
  };
  const kansaiLedger: Record<string, LedgerEntry> = {
    'demo-kansai-entry-1': {
      id: 'demo-kansai-entry-1', type: 'reserve', createdAt: now - 3600_000,
      actor: 'ミチザワ', target: 'ミチザワ',
      counts: { '1000': 5, '500': 10, '100': 20 }, note: '準備金（デモ）',
    },
    'demo-kansai-entry-2': {
      id: 'demo-kansai-entry-2', type: 'sale', createdAt: now - 900_000, actor: 'ミチザワ',
      items: [
        { itemId: 'demo-shared-1', name: '矢切新刊（共有カタログ）', price: 1000, qty: 3, recipient: 'ミチザワ' },
      ],
      total: 3000, received: { '5000': 1 }, change: { '1000': 2 },
    },
  };
  const seedRecord = (mode: ModeId) =>
    Object.fromEntries(seedUsers(mode).map((u) => [u.id, u]));
  return {
    users: {
      maku: seedRecord('maku'),
      yakiri: seedRecord('yakiri'),
      'yakiri-kansai': seedRecord('yakiri-kansai'),
      hasshahyo: {},
    },
    events: {
      maku: { [evMaku.id]: evMaku },
      yakiri: { [evYakiri.id]: evYakiri },
      'yakiri-kansai': { [evKansai.id]: evKansai },
      hasshahyo: { [evHasshahyo.id]: evHasshahyo },
    },
    items: { [evMaku.id]: items, [evYakiri.id]: {}, [evKansai.id]: {}, [evHasshahyo.id]: hasshahyoItems },
    sharedItems: seedSharedItems(now),
    ledger: {
      [evMaku.id]: ledger,
      [evYakiri.id]: yakiriLedger,
      [evKansai.id]: kansaiLedger,
      [evHasshahyo.id]: {},
    },
  };
}

let demoData: DemoData | null = null;
function loadDemo(): DemoData {
  if (demoData) return demoData;
  try {
    const raw = localStorage.getItem(DEMO_KEY);
    if (raw) {
      demoData = JSON.parse(raw) as DemoData;
      // 旧デモデータへの移行（users / 関西支部 / 共有カタログの補完）
      let migrated = false;
      if (!demoData.users) demoData.users = {} as DemoData['users'];
      if (!demoData.events) demoData.events = {} as DemoData['events'];
      for (const mode of Object.keys(MODES) as ModeId[]) {
        if (!demoData.users[mode]) {
          demoData.users[mode] = Object.fromEntries(
            seedUsers(mode).map((u) => [u.id, u]),
          );
          migrated = true;
        }
        if (!demoData.events[mode]) {
          demoData.events[mode] = {};
          migrated = true;
        }
      }
      if (!demoData.sharedItems) {
        demoData.sharedItems = seedSharedItems(Date.now());
        migrated = true;
      }
      // 旧デモデータへの移行（統括部への共有ユーザー3人の補完・委託頒布物）
      for (const mode of Object.keys(MODES) as ModeId[]) {
        const currents: Record<string, UserInfo> = {};
        for (const def of SHARED_USER_DEFS) {
          for (const m of sharedModesOf(def.key)) {
            if (m === mode) continue;
            const found = Object.values(demoData.users[m] ?? {}).find(
              (u) => sharedKeyOf(m, u) === def.key,
            );
            if (found) currents[def.key] = found;
          }
        }
        for (const w of planSeedMigration(
          mode,
          Object.values(demoData.users[mode] ?? {}),
          currents,
        )) {
          demoData.users[mode][w.id] = w;
          migrated = true;
        }
      }
      if (!demoData.sharedItems['demo-shared-3']) {
        demoData.sharedItems['demo-shared-3'] =
          seedSharedItems(Date.now())['demo-shared-3'];
        migrated = true;
      }
      if (!demoData.items) demoData.items = {};
      if (!demoData.ledger) demoData.ledger = {};
      if (migrated) saveDemo();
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
      // set() が解決しないまま固まると flushing が戻らず以降の送信が
      // 全て止まるため、20秒で見切って次回リトライに回す
      // （set 自体は冪等なので二重送信になっても問題ない）。
      await Promise.race([
        set(ref(getDb(), head.path), stripUndefined(head.value)),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('flush timeout')), 20000),
        ),
      ]);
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
  pending.push({ path, value: stripUndefined(value), ts: Date.now() });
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
  /** 値引き登録（kind='discount'。頒布物と同じ場所に保存） */
  discounts: Item[];
  /** 支払い制限登録（kind='payment-restriction'） */
  paymentRestrictions: Item[];
  entries: LedgerEntry[];
  loaded: boolean;
}

// サブスクリプション状態（モジュール内に保持し、notify で再描画）
const usersCache = new Map<ModeId, Record<string, UserInfo>>();
const usersLoaded = new Set<ModeId>();
const seededUserIds = new Set<string>();
const eventsCache = new Map<ModeId, Record<string, EventInfo>>();
const eventsLoaded = new Set<ModeId>();
const itemsCache = new Map<string, Record<string, Item>>();
const ledgerCache = new Map<string, Record<string, LedgerEntry>>();
const itemsLoaded = new Set<string>();
const ledgerLoaded = new Set<string>();
const activeSubs = new Set<string>();

// 共有カタログ（統括部・関西支部共通の頒布物一覧）
const SHARED_ITEMS_PATH = 'register/sharedItems/yakiri';
let sharedItemsCache: Record<string, Item> = {};
let sharedItemsLoaded = false;
const migratedLegacyItems = new Set<string>();

export function ensureSharedItemsSubscription() {
  const key = 'sharedItems:yakiri';
  if (activeSubs.has(key)) return;
  activeSubs.add(key);
  if (isDemo) {
    sharedItemsLoaded = true;
    return;
  }
  const cached = cacheGet<Record<string, Item>>(key);
  if (cached) sharedItemsCache = cached;
  onValue(ref(getDb(), SHARED_ITEMS_PATH), (snap) => {
    const val = (snap.val() ?? {}) as Record<string, Item>;
    sharedItemsCache = val;
    sharedItemsLoaded = true;
    cacheSet(key, val);
    notify();
  }, () => {
    sharedItemsLoaded = true;
    notify();
  });
}

export function getSharedItems(): Item[] {
  ensureSharedItemsSubscription();
  const raw = isDemo
    ? loadDemo().sharedItems
    : mergePending(sharedItemsCache, `${SHARED_ITEMS_PATH}/`);
  return Object.values(raw).map(normalizeItem).filter((i) => !isDiscountItem(i) && !isPaymentRestrictionItem(i))
    .sort((a, b) => a.name.localeCompare(b.name, 'ja'));
}

/** 共有カタログの値引き登録 */
export function getSharedDiscounts(): Item[] {
  ensureSharedItemsSubscription();
  const raw = isDemo
    ? loadDemo().sharedItems
    : mergePending(sharedItemsCache, `${SHARED_ITEMS_PATH}/`);
  return Object.values(raw).map(normalizeItem).filter(isDiscountItem)
    .sort((a, b) => a.name.localeCompare(b.name, 'ja'));
}

/** 共有カタログの支払い制限登録 */
export function getSharedPaymentRestrictions(): Item[] {
  ensureSharedItemsSubscription();
  const raw = isDemo
    ? loadDemo().sharedItems
    : mergePending(sharedItemsCache, `${SHARED_ITEMS_PATH}/`);
  return Object.values(raw).map(normalizeItem).filter(isPaymentRestrictionItem)
    .sort((a, b) => a.name.localeCompare(b.name, 'ja'));
}

export function writeSharedItem(item: Item) {
  if (isDemo) {
    const d = loadDemo();
    d.sharedItems[item.id] = item;
    saveDemo();
    notify();
    return;
  }
  enqueue(`${SHARED_ITEMS_PATH}/${item.id}`, item);
}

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

/**
 * 他モードでの共有ユーザーの現在レコードを sharedKey ごとに返す。
 * 初期化・移行時に改名済みの名前を引き継ぎ、旧名を復活させないため。
 * キャッシュと未送信キュー（改名書き込み）の両方を見る。
 */
function sharedCurrentsFor(mode: ModeId): Record<string, UserInfo> {
  const currents: Record<string, UserInfo> = {};
  for (const def of SHARED_USER_DEFS) {
    if (!sharedModesOf(def.key).includes(mode)) continue;
    for (const m of sharedModesOf(def.key)) {
      if (m === mode) continue;
      const fromCache = Object.values(usersCache.get(m) ?? {}).find(
        (u) => sharedKeyOf(m, u) === def.key,
      );
      if (fromCache) {
        currents[def.key] = fromCache;
        break;
      }
      let fromPending: UserInfo | undefined;
      for (const pw of pending) {
        if (pw.path.startsWith(`register/modes/${m}/users/`)) {
          const u = pw.value as UserInfo;
          if (u && sharedKeyOf(m, u) === def.key) fromPending = u;
        }
      }
      if (fromPending) {
        currents[def.key] = fromPending;
        break;
      }
    }
  }
  return currents;
}

/**
 * 不足している初期ユーザーを決定的IDで補う（初期化・移行）。
 * 既に初期化済みの本番DBでも、後から追加された初期ユーザー
 * （統括部のまもうな・Azusa・方向幕量産者）が補完される。
 * 共有ユーザーは他モードで改名済みなら新名で補い、旧名を復活させない。
 * サーバー確認済みスナップショットに対してだけ書き、未送信の書き込みが
 * あるパスには触らない（改名の上書き防止）。共有先モードのユーザー一覧が
 * まだ読み込めていない場合は、現在名が確定するまで補完を保留する。
 */
function runSeedMigration(mode: ModeId) {
  if (isDemo) return;
  const val = usersCache.get(mode);
  if (!val || !usersLoaded.has(mode)) return;
  const currents = sharedCurrentsFor(mode);
  const writes = planSeedMigration(mode, Object.values(val), currents);
  for (const u of writes) {
    const seedKey = `${mode}/${u.id}`;
    if (seededUserIds.has(seedKey)) continue;
    const path = `register/modes/${mode}/users/${u.id}`;
    if (pending.some((pw) => pw.path === path)) continue;
    // 共有ユーザーの新規補完は、共有先の現在名が判明してから行う
    const key = sharedKeyOf(mode, u);
    if (key && !val[u.id] && !currents[key]) {
      const counterpartLoaded = sharedModesOf(key)
        .filter((m) => m !== mode)
        .every((m) => usersLoaded.has(m));
      if (!counterpartLoaded) continue;
    }
    seededUserIds.add(seedKey);
    enqueue(path, u);
  }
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
    usersCache.set(mode, val);
    cacheSet(key, val);
    usersLoaded.add(mode);
    // 初期ユーザーの不足分を補う（他モードの現在名が判明した時点で
    // 保留分も進むよう、全モード分を再評価する）
    for (const m of ALL_MODES) runSeedMigration(m);
    notify();
  }, () => {
    usersLoaded.add(mode);
    for (const m of ALL_MODES) runSeedMigration(m);
    notify();
  });
  // 共有ユーザーの現在名判定・移行のため他モードも購読する
  for (const m of ALL_MODES) {
    if (m !== mode) ensureUsersSubscription(m);
  }
}

export function getUsers(mode: ModeId): UsersState {
  ensureUsersSubscription(mode);
  const raw = isDemo
    ? loadDemo().users[mode] ?? {}
    : mergePending(usersCache.get(mode) ?? {}, `register/modes/${mode}/users/`);
  let users = sortUsers(
    Object.values(raw).map(normalizeUser).filter((u) => !u.excluded && !u.archived),
  );
  // オフライン初回起動・初期化送信前でも選択画面が使えるようデフォルトを表示
  // （全員除外済みの場合は墓標だけが残るため、rawが空の時だけ補う）
  if (Object.keys(raw).length === 0) {
    users = seedUsersWithShared(mode, sharedCurrentsFor(mode));
  }
  return { users, loaded: isDemo || usersLoaded.has(mode) };
}

function rawUsersOf(mode: ModeId): UserInfo[] {
  ensureUsersSubscription(mode);
  const raw = isDemo
    ? loadDemo().users[mode] ?? {}
    : mergePending(usersCache.get(mode) ?? {}, `register/modes/${mode}/users/`);
  return Object.values(raw).map(normalizeUser);
}

/** アーカイブ済みユーザー一覧（全モード∪。ユーザー管理の表示切替用） */
export function getArchivedUsers(mode: ModeId): UserInfo[] {
  const byMode: Record<string, UserInfo[]> = {};
  for (const m of ALL_MODES) byMode[m] = rawUsersOf(m);
  return collectArchivedUsers(byMode, mode);
}

export function writeUser(mode: ModeId, user: UserInfo) {
  if (isDemo) {
    const d = loadDemo();
    if (!d.users[mode]) d.users[mode] = {};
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
      itemsLoaded.add(eventId);
      ledgerLoaded.add(eventId);
      cacheSet(`items:${eventId}`, items);
      cacheSet(`ledger:${eventId}`, ledger);
    } catch {
      // オフライン・タイムアウト時はキャッシュ＋未送信キューで伝播する
    }
  }
  // イベント別頒布物（maku 用／矢切の旧形式レガシー分）と台帳を返す
  const rawItems = isDemo
    ? loadDemo().items[eventId] ?? {}
    : mergePending(itemsCache.get(eventId) ?? {}, `register/items/${eventId}/`);
  const rawLedger = isDemo
    ? loadDemo().ledger[eventId] ?? {}
    : mergePending(ledgerCache.get(eventId) ?? {}, `register/ledger/${eventId}/`);
  return {
    items: Object.values(rawItems).map(normalizeItem),
    entries: Object.values(rawLedger).sort((a, b) => a.createdAt - b.createdAt),
  };
}

/** モードのユーザー一覧を可能な限り最新で取得する（改名の共有先確認用） */
async function fetchUsersFresh(mode: ModeId): Promise<UserInfo[]> {
  ensureUsersSubscription(mode);
  if (!isDemo) {
    try {
      const snap = await Promise.race([
        get(ref(getDb(), `register/modes/${mode}/users`)),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('timeout')), 4000),
        ),
      ]);
      const val = (snap.val() ?? {}) as Record<string, UserInfo>;
      if (Object.keys(val).length > 0) {
        usersCache.set(mode, val);
        cacheSet(`users:${mode}`, val);
      }
      usersLoaded.add(mode);
    } catch {
      // オフライン・タイムアウト時はキャッシュ＋未送信キューで判定する
    }
  }
  return getUsers(mode).users;
}

/** 共有カタログを可能な限り最新で取得する */
async function fetchSharedItemsFresh(): Promise<Item[]> {
  ensureSharedItemsSubscription();
  if (!isDemo) {
    try {
      const snap = await Promise.race([
        get(ref(getDb(), SHARED_ITEMS_PATH)),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('timeout')), 4000),
        ),
      ]);
      const val = (snap.val() ?? {}) as Record<string, Item>;
      sharedItemsCache = val;
      sharedItemsLoaded = true;
      cacheSet('sharedItems:yakiri', val);
    } catch {
      // オフライン・タイムアウト時はキャッシュ＋未送信キューで伝播する
    }
  }
  return getSharedItems();
}

/**
 * ユーザー改名。ユーザー本体を書き換えたうえで、全モードについて
 * 頒布物（共有カタログ含む）・台帳エントリ・イベント作成者内の旧名参照を
 * 新名へ書き換える書き込みをキューに積む。共有ユーザーは共有先モードの
 * ユーザーレコードも書き換える。
 * 戻り値は書き換えたレコード数（ユーザー本体を除く）。
 */
export async function renameUser(
  mode: ModeId,
  target: UserInfo,
  newName: string,
  actor: string,
): Promise<{ rewritten: number }> {
  if (target.name === newName) return { rewritten: 0 };
  const datasets: ModeDataset[] = [];
  for (const m of ALL_MODES) {
    const users = await fetchUsersFresh(m);
    const events = await fetchEventsFresh(m);
    const itemsByEvent: Record<string, Item[]> = {};
    const entriesByEvent: Record<string, LedgerEntry[]> = {};
    for (const ev of events) {
      const data = await fetchEventDataFresh(ev.id);
      itemsByEvent[ev.id] = data.items;
      entriesByEvent[ev.id] = data.entries;
    }
    datasets.push({ mode: m, users, events, itemsByEvent, entriesByEvent });
  }
  const sharedItems = await fetchSharedItemsFresh();
  const plan = planUserRename({
    mode,
    target,
    newName,
    actor,
    now: Date.now(),
    datasets,
    sharedItems,
  });

  if (isDemo) {
    const d = loadDemo();
    for (const w of plan.userWrites) {
      if (!d.users[w.mode]) d.users[w.mode] = {};
      d.users[w.mode][w.user.id] = w.user;
    }
    for (const w of plan.eventWrites) {
      if (!d.events[w.mode]) d.events[w.mode] = {};
      d.events[w.mode][w.event.id] = w.event;
    }
    for (const w of plan.itemWrites) {
      if (!d.items[w.eventId]) d.items[w.eventId] = {};
      d.items[w.eventId][w.item.id] = w.item;
    }
    for (const item of plan.sharedItemWrites) d.sharedItems[item.id] = item;
    for (const w of plan.entryWrites) {
      if (!d.ledger[w.eventId]) d.ledger[w.eventId] = {};
      d.ledger[w.eventId][w.entry.id] = w.entry;
    }
    saveDemo();
    notify();
    return { rewritten: plan.rewritten };
  }

  for (const w of plan.userWrites) writeUser(w.mode, w.user);
  for (const w of plan.eventWrites) writeEvent(w.mode, w.event);
  for (const w of plan.itemWrites) enqueue(`register/items/${w.eventId}/${w.item.id}`, w.item);
  for (const item of plan.sharedItemWrites) writeSharedItem(item);
  for (const w of plan.entryWrites) writeEntry(w.eventId, w.entry);
  return { rewritten: plan.rewritten };
}


/**
 * ユーザーの追加・編集（名前＋所属モード）を保存する。
 *
 * - target が null なら新規追加。選択した全モードにレコードを作る。
 * - 編集時は改名を先に全モード伝播させ、その後に所属の追加・除外を反映する。
 * - 同一人物は sharedKey で束ねる（複数モード所属時に未設定なら新規発行し、
 *   既存レコードにも付ける）。改名伝播は sharedKey の実在モードへ及ぶ。
 * - 除外は物理削除ではなく excluded 墓標を書く（初期ユーザー補完での
 *   復活防止。台帳・頒布物の名前参照は残し、集計から金額は消えない）。
 * - modes は最低1つ必須（呼び出し側で検証）。
 */
export async function saveUserWithModes(args: {
  mode: ModeId;
  target: UserInfo | null;
  name: string;
  modes: ModeId[];
  actor: string;
}): Promise<{ sharedKey?: string }> {
  const { mode, target, name, modes, actor } = args;
  const now = Date.now();
  let sharedKey = target ? sharedKeyOf(mode, target) : undefined;
  if (target && target.name !== name) {
    await renameUser(mode, target, name, actor);
  }
  if (!sharedKey && modes.length > 1) {
    sharedKey = `person-${target?.id ?? newId()}`;
  }
  for (const m of ALL_MODES) {
    const existing = await fetchUsersFresh(m);
    // fetchUsersFresh は除外墓標を除いた一覧を返すため、墓標は生キャッシュからも探す
    const rawAll = isDemo
      ? Object.values(loadDemo().users[m] ?? {})
      : Object.values(mergePending(usersCache.get(m) ?? {}, `register/modes/${m}/users/`));
    const rec =
      findPersonRecord(m, rawAll.map(normalizeUser), sharedKey, name) ??
      findPersonRecord(m, existing, sharedKey, name);
    if (modes.includes(m)) {
      if (rec && !rec.excluded && rec.name === name && rec.sharedKey === sharedKey) {
        continue;
      }
      const base: UserInfo = rec ?? {
        id: newId(),
        name,
        sortOrder: existing.reduce((mx, u) => Math.max(mx, u.sortOrder), -1) + 1,
        createdAt: now,
        updatedAt: now,
        updatedBy: actor,
      };
      const { excluded: _excluded, archived: _archived, archivedFromModes: _afm, ...rest } = base;
      writeUser(m, {
        ...rest,
        name,
        ...(sharedKey ? { sharedKey } : {}),
        updatedAt: now,
        updatedBy: actor,
      });
    } else if (rec && !rec.excluded) {
      writeUser(m, { ...rec, name, excluded: true, updatedAt: now, updatedBy: actor });
    }
  }
  return { sharedKey };
}

/**
 * ユーザーのアーカイブ／復帰（削除の代替）。
 * アーカイブで全モードから除外され、復帰でアーカイブ前の所属を復元する。
 * 台帳・頒布物の名前参照は残り、集計・精算の金額は消えない。
 */
export async function archiveUser(args: {
  mode: ModeId;
  target: UserInfo;
  archived: boolean;
  actor: string;
}): Promise<void> {
  const { mode, target, archived, actor } = args;
  for (const m of ALL_MODES) await fetchUsersFresh(m);
  const usersByMode: Record<string, UserInfo[]> = {};
  for (const m of ALL_MODES) usersByMode[m] = rawUsersOf(m);
  const plan = planUserArchive({
    usersByMode, mode, target, archived, actor,
    now: Date.now(), allModes: ALL_MODES, newId,
  });
  for (const w of plan.writes) writeUser(w.mode, w.user);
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
    itemsLoaded.add(eventId);
    ledgerLoaded.add(eventId);
    return;
  }
  const cachedItems = cacheGet<Record<string, Item>>(`items:${eventId}`);
  const cachedLedger = cacheGet<Record<string, LedgerEntry>>(`ledger:${eventId}`);
  if (cachedItems) itemsCache.set(eventId, cachedItems);
  if (cachedLedger) ledgerCache.set(eventId, cachedLedger);
  onValue(ref(getDb(), `register/items/${eventId}`), (snap) => {
    const val = (snap.val() ?? {}) as Record<string, Item>;
    itemsCache.set(eventId, val);
    itemsLoaded.add(eventId);
    cacheSet(`items:${eventId}`, val);
    notify();
  }, () => { itemsLoaded.add(eventId); notify(); });
  onValue(ref(getDb(), `register/ledger/${eventId}`), (snap) => {
    const val = (snap.val() ?? {}) as Record<string, LedgerEntry>;
    ledgerCache.set(eventId, val);
    ledgerLoaded.add(eventId);
    cacheSet(`ledger:${eventId}`, val);
    notify();
  }, () => { ledgerLoaded.add(eventId); notify(); });
}

/**
 * イベントの頒布物・台帳を取得する。
 * 矢切グループ（統括部・関西支部）の頒布物は共有カタログが正で、
 * イベント別に残っている旧形式の頒布物があれば表示に混ぜつつ
 * カタログへ移行する（在庫残数はこのイベントの台帳から別々に計算される）。
 */
export function getEventData(eventId: string, mode?: ModeId): EventDataState {
  ensureEventDataSubscription(eventId);
  const shared = mode !== undefined && usesSharedCatalog(mode);
  if (shared) ensureSharedItemsSubscription();
  const rawItems = isDemo
    ? loadDemo().items[eventId] ?? {}
    : mergePending(itemsCache.get(eventId) ?? {}, `register/items/${eventId}/`);
  const rawLedger = isDemo
    ? loadDemo().ledger[eventId] ?? {}
    : mergePending(ledgerCache.get(eventId) ?? {}, `register/ledger/${eventId}/`);

  let items: Item[];
  let discounts: Item[];
  let paymentRestrictions: Item[];
  if (shared) {
    const catalog = getSharedItems();
    const catalogDiscounts = getSharedDiscounts();
    const catalogRestrictions = getSharedPaymentRestrictions();
    const catalogIds = new Set([...catalog, ...catalogDiscounts, ...catalogRestrictions].map((i) => i.id));
    const legacyOnly = Object.values(rawItems).map(normalizeItem).filter((i) => !catalogIds.has(i.id));
    // 旧形式の頒布物を共有カタログへ移行（レンダー中の書き込みを避けて遅延実行）
    for (const item of legacyOnly) {
      const migKey = `${eventId}/${item.id}@${item.updatedAt}`;
      if (!migratedLegacyItems.has(migKey)) {
        migratedLegacyItems.add(migKey);
        setTimeout(() => writeSharedItem(item), 0);
      }
    }
    items = [...catalog, ...legacyOnly.filter((i) => !isDiscountItem(i) && !isPaymentRestrictionItem(i))]
      .sort((a, b) => a.name.localeCompare(b.name, 'ja'));
    discounts = [...catalogDiscounts, ...legacyOnly.filter(isDiscountItem)]
      .sort((a, b) => a.name.localeCompare(b.name, 'ja'));
    paymentRestrictions = [...catalogRestrictions, ...legacyOnly.filter(isPaymentRestrictionItem)]
      .sort((a, b) => a.name.localeCompare(b.name, 'ja'));
  } else {
    const all = Object.values(rawItems).map(normalizeItem);
    items = all.filter((i) => !isDiscountItem(i) && !isPaymentRestrictionItem(i))
      .sort((a, b) => a.name.localeCompare(b.name, 'ja'));
    discounts = all.filter(isDiscountItem)
      .sort((a, b) => a.name.localeCompare(b.name, 'ja'));
    paymentRestrictions = all.filter(isPaymentRestrictionItem)
      .sort((a, b) => a.name.localeCompare(b.name, 'ja'));
  }

  return {
    items,
    discounts,
    paymentRestrictions,
    entries: Object.values(rawLedger).sort((a, b) => a.createdAt - b.createdAt),
    loaded:
      isDemo ||
      (ledgerLoaded.has(eventId) &&
        (shared ? sharedItemsLoaded : itemsLoaded.has(eventId))),
  };
}

export function writeEvent(mode: ModeId, event: EventInfo) {
  if (isDemo) {
    const d = loadDemo();
    if (!d.events[mode]) d.events[mode] = {};
    d.events[mode][event.id] = event;
    saveDemo();
    notify();
    return;
  }
  enqueue(`register/modes/${mode}/events/${event.id}`, event);
}

/** 頒布物の保存。矢切グループでは共有カタログへ書く（両支部に即反映） */
export function writeItem(eventId: string, item: Item, mode?: ModeId) {
  if (mode !== undefined && usesSharedCatalog(mode)) {
    writeSharedItem(item);
    return;
  }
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
export function getItemsOf(eventId: string, mode?: ModeId): Item[] {
  return getEventData(eventId, mode).items;
}

// ---------- モード間受け渡し（任意のモード間ペア） ----------

/**
 * モード間受け渡しをペアの台帳エントリとして両モードに書く。
 * 送出側は transfer-out（出金と同等に配分・レジ金を減らす）、
 * 受入側は transfer-in（準備金投入と同等に配分・レジ金を増やす）。
 * エントリIDは transferId から決定的に作るため再送しても冪等。
 */
export function writeTransferPair(args: {
  fromMode: ModeId;
  fromEventId: string;
  fromEventName: string;
  toMode: ModeId;
  toEventId: string;
  toEventName: string;
  /** その配分を受け取るユーザー */
  target: string;
  actor: string;
  counts: Counts;
  note?: string;
  /** 端末連携の子機が発行したIDをそのまま使う場合（親子でID一致） */
  transferId?: string;
}): string {
  const transferId = args.transferId ?? newId();
  const now = Date.now();
  const counts = normalizeCounts(args.counts);
  writeEntry(args.fromEventId, {
    id: `${transferId}-out`,
    type: 'transfer-out',
    createdAt: now,
    actor: args.actor,
    target: args.target,
    counts,
    note: args.note,
    transferId,
    counterpartMode: args.toMode,
    counterpartEventId: args.toEventId,
    counterpartEventName: args.toEventName,
  });
  writeEntry(args.toEventId, {
    id: `${transferId}-in`,
    type: 'transfer-in',
    createdAt: now,
    actor: args.actor,
    target: args.target,
    counts,
    note: args.note,
    transferId,
    counterpartMode: args.fromMode,
    counterpartEventId: args.fromEventId,
    counterpartEventName: args.fromEventName,
  });
  return transferId;
}

/**
 * 台帳エントリの取消（逆仕訳）。モード間受け渡しの場合は相手側イベントにも
 * 取消を書いてペア両方を同時に取り消す（片側だけ残さない）。
 * 相手側エントリIDは transferId から決定的に分かるため、相手側の
 * データを読み込んでいなくても取消を書ける。
 */
export function cancelEntry(
  eventId: string, entry: LedgerEntry, actor: string,
  presetCancelId?: string, presetPairCancelId?: string,
): boolean {
  writeEntry(eventId, {
    id: presetCancelId ?? newId(), type: 'cancel', createdAt: Date.now(), actor,
    cancelsEntryId: entry.id,
  });
  if (
    entry.transferId &&
    entry.counterpartEventId &&
    (entry.type === 'transfer-out' || entry.type === 'transfer-in')
  ) {
    const counterpartEntryId =
      entry.type === 'transfer-out'
        ? `${entry.transferId}-in`
        : `${entry.transferId}-out`;
    writeEntry(entry.counterpartEventId, {
      id: presetPairCancelId ?? newId(), type: 'cancel', createdAt: Date.now(), actor,
      cancelsEntryId: counterpartEntryId,
      note: 'モード間受け渡しのペア取消',
    });
    return true;
  }
  return false;
}

// ---------- 端末連携（親機専用、2026-12-13） ----------
// コミケ版は親機専用。ローカル版（TIMSレジ）子機へ全データの
// スナップショットを配信し、子機の書き込み操作（SyncOp）をこの
// ストア経由で Firebase（デモ時はデモデータ）へ適用する。
// スナップショット形式・SyncOp はローカル版と共通（LocalDb 互換）。

export interface PeerSnapshot {
  version: 2;
  modes: { id: ModeId; label: string; builtin: boolean }[];
  users: Record<string, Record<string, UserInfo>>;
  events: Record<string, Record<string, EventInfo>>;
  items: Record<string, Record<string, Item>>;
  sharedItems: Record<string, Item>;
  ledger: Record<string, Record<string, LedgerEntry>>;
}

export type SyncOp =
  | { kind: 'addMode'; name: string; id: string }
  | { kind: 'writeSharedItem'; item: Item }
  | { kind: 'writeUser'; mode: string; user: UserInfo }
  | { kind: 'writeEvent'; mode: string; event: EventInfo }
  | { kind: 'writeItem'; eventId: string; item: Item; mode?: string }
  | { kind: 'writeEntry'; eventId: string; entry: LedgerEntry }
  | { kind: 'renameUser'; mode: string; target: UserInfo; newName: string; actor: string }
  | { kind: 'saveUserWithModes'; mode: string; target: UserInfo | null; name: string; modes: string[]; actor: string }
  | { kind: 'archiveUser'; mode: string; target: UserInfo; archived: boolean; actor: string }
  | { kind: 'writeTransferPair'; args: Parameters<typeof writeTransferPair>[0] }
  | { kind: 'cancelEntry'; eventId: string; entry: LedgerEntry; actor: string; cancelId: string; pairCancelId: string }
  | { kind: 'resetDemo' };

function requireMode(mode: string): ModeId {
  if ((ALL_MODES as string[]).includes(mode)) return mode as ModeId;
  throw new Error(`コミケ版に無いモードです（${mode}）。コミケ版のモードは固定です`);
}

/** 親機開始時に全モード・全イベントを購読し、スナップショットを揃える */
export function ensureHostSubscriptions() {
  ensureSharedItemsSubscription();
  for (const mode of ALL_MODES) {
    ensureUsersSubscription(mode);
    ensureEventsSubscription(mode);
    for (const ev of getEvents(mode).events) ensureEventDataSubscription(ev.id);
  }
}

/** 子機へ配信する全データスナップショット（未送信書き込み込み） */
export function getDbSnapshot(): PeerSnapshot {
  const modes = ALL_MODES.map((id) => ({ id, label: MODES[id].label, builtin: true }));
  if (isDemo) {
    const d = loadDemo();
    return JSON.parse(JSON.stringify(stripUndefined({
      version: 2, modes,
      users: d.users, events: d.events, items: d.items,
      sharedItems: d.sharedItems, ledger: d.ledger,
    }))) as PeerSnapshot;
  }
  ensureHostSubscriptions();
  const users: PeerSnapshot['users'] = {};
  const events: PeerSnapshot['events'] = {};
  const items: PeerSnapshot['items'] = {};
  const ledger: PeerSnapshot['ledger'] = {};
  for (const mode of ALL_MODES) {
    const rawUsers = mergePending(usersCache.get(mode) ?? {}, `register/modes/${mode}/users/`);
    // 未読込・未初期化でも子機の初期選択が使えるよう初期ユーザーを補う
    users[mode] = Object.keys(rawUsers).length > 0
      ? rawUsers
      : Object.fromEntries(seedUsersWithShared(mode, sharedCurrentsFor(mode)).map((u) => [u.id, u]));
    const rawEvents = mergePending(eventsCache.get(mode) ?? {}, `register/modes/${mode}/events/`);
    events[mode] = rawEvents;
    for (const ev of Object.values(rawEvents)) {
      ensureEventDataSubscription(ev.id);
      items[ev.id] = mergePending(itemsCache.get(ev.id) ?? {}, `register/items/${ev.id}/`);
      ledger[ev.id] = mergePending(ledgerCache.get(ev.id) ?? {}, `register/ledger/${ev.id}/`);
    }
  }
  const sharedItems = mergePending(sharedItemsCache, `${SHARED_ITEMS_PATH}/`);
  return JSON.parse(JSON.stringify(stripUndefined({
    version: 2, modes, users, events, items, sharedItems, ledger,
  }))) as PeerSnapshot;
}

/** 子機から届いた操作を直列適用する（不正な操作は理由付きで弾く） */
export async function applyRemoteOp(op: SyncOp): Promise<void> {
  switch (op.kind) {
    case 'addMode':
      throw new Error('コミケ版ではモードを追加できません（モードは固定です）');
    case 'writeSharedItem': writeSharedItem(op.item); break;
    case 'writeUser': writeUser(requireMode(op.mode), op.user); break;
    case 'writeEvent': writeEvent(requireMode(op.mode), op.event); break;
    case 'writeItem':
      writeItem(op.eventId, op.item, op.mode !== undefined ? requireMode(op.mode) : undefined);
      break;
    case 'writeEntry': writeEntry(op.eventId, op.entry); break;
    case 'renameUser':
      await renameUser(requireMode(op.mode), op.target, op.newName, op.actor);
      break;
    case 'saveUserWithModes':
      await saveUserWithModes({
        mode: requireMode(op.mode), target: op.target, name: op.name,
        modes: op.modes.map(requireMode), actor: op.actor,
      });
      break;
    case 'archiveUser':
      await archiveUser({
        mode: requireMode(op.mode), target: op.target,
        archived: op.archived, actor: op.actor,
      });
      break;
    case 'writeTransferPair':
      requireMode(op.args.fromMode);
      requireMode(op.args.toMode);
      writeTransferPair(op.args);
      break;
    case 'cancelEntry':
      cancelEntry(op.eventId, op.entry, op.actor, op.cancelId, op.pairCancelId);
      break;
    case 'resetDemo':
      if (!isDemo) throw new Error('デモ初期化はデモモード同士の接続でのみ使えます');
      resetDemo();
      break;
  }
}
