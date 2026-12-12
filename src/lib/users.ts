import {
  EventInfo,
  Item,
  LedgerEntry,
  MODES,
  ModeId,
  UserInfo,
  siblingModes,
  usesSharedCatalog,
} from './types';

/**
 * ユーザー管理まわりの純粋関数群。
 * 台帳・頒布物はユーザー名文字列で参照しているため、改名時は
 * ここで変換したレコードを書き戻して伝播させる（store.renameUser）。
 */

/** デフォルトユーザーの決定的ID（複数端末の同時初期化でも冪等） */
export function seedUserId(mode: ModeId, index: number): string {
  return `seed-${mode}-${index}`;
}

/**
 * デフォルトユーザー一覧。users ノードが無い場合の初期化と、
 * オフライン初回起動時のフォールバック表示に使う。
 * 全端末で同一内容になるよう時刻は固定値にする（書き込みが競合しても同値）。
 */
/** 統括部・関西支部で共有するユーザー「ミチザワ」の sharedKey */
export const SHARED_USER_KEY = 'yakiri-michizawa';

/** そのモードの初期ユーザーのうち、支部間共有ユーザーの index（無ければ -1） */
function sharedSeedIndex(mode: ModeId): number {
  return usesSharedCatalog(mode) ? 0 : -1;
}

/**
 * ユーザーの支部間共有キー。sharedKey 未設定の既存レコードでも、
 * 決定的な初期ID（seed-yakiri-0 / seed-yakiri-kansai-0）なら共有扱いにする。
 */
export function sharedKeyOf(mode: ModeId, user: UserInfo): string | undefined {
  if (user.sharedKey) return user.sharedKey;
  const idx = sharedSeedIndex(mode);
  if (idx >= 0 && user.id === seedUserId(mode, idx)) return SHARED_USER_KEY;
  return undefined;
}

export function seedUsers(mode: ModeId): UserInfo[] {
  return MODES[mode].users.map((name, i) => ({
    id: seedUserId(mode, i),
    name,
    sortOrder: i,
    createdAt: 0,
    updatedAt: 0,
    updatedBy: '初期化',
    ...(i === sharedSeedIndex(mode) ? { sharedKey: SHARED_USER_KEY } : {}),
  }));
}

/**
 * 初期化用ユーザー一覧。共有ユーザー（ミチザワ）が他支部で既に改名済みなら、
 * その現在の名前・改名履歴を引き継いで初期化する（旧名で復活させない）。
 */
export function seedUsersWithShared(
  mode: ModeId,
  sharedCurrent?: Pick<UserInfo, 'name' | 'previousNames'> | null,
): UserInfo[] {
  return seedUsers(mode).map((u) =>
    u.sharedKey && sharedCurrent
      ? {
          ...u,
          name: sharedCurrent.name,
          previousNames: normalizePreviousNames(sharedCurrent.previousNames),
        }
      : u,
  );
}

/** 名前一覧の和集合（順序保持）。支部間∪の選択肢・重複判定に使う */
export function unionNames(...lists: string[][]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists) {
    for (const n of list) {
      if (n && !seen.has(n)) {
        seen.add(n);
        out.push(n);
      }
    }
  }
  return out;
}

export function sortUsers(users: UserInfo[]): UserInfo[] {
  return [...users].sort(
    (a, b) =>
      a.sortOrder - b.sortOrder ||
      a.createdAt - b.createdAt ||
      a.name.localeCompare(b.name, 'ja'),
  );
}

export type NameValidation = { ok: true; name: string } | { ok: false; error: string };

/**
 * ユーザー名の検証。前後空白をトリムし、空・同一モード内重複を弾く。
 * excludeName は改名時に自分自身を重複判定から除くための旧名。
 */
export function validateUserName(
  raw: string,
  existingNames: string[],
  excludeName?: string,
): NameValidation {
  const name = raw.trim();
  if (!name) return { ok: false, error: '名前を入力してください' };
  if (existingNames.some((n) => n === name && n !== excludeName)) {
    return { ok: false, error: `「${name}」は既に登録されています` };
  }
  return { ok: true, name };
}

/** 頒布物内の旧名参照（recipient / updatedBy）を新名へ。変更が無ければ null */
export function renameInItem(item: Item, oldName: string, newName: string): Item | null {
  if (item.recipient !== oldName && item.updatedBy !== oldName) return null;
  return {
    ...item,
    recipient: item.recipient === oldName ? newName : item.recipient,
    updatedBy: item.updatedBy === oldName ? newName : item.updatedBy,
  };
}

/** 台帳エントリ内の旧名参照（actor / target / 明細 recipient）を新名へ。変更が無ければ null */
export function renameInEntry(
  entry: LedgerEntry,
  oldName: string,
  newName: string,
): LedgerEntry | null {
  const actorHit = entry.actor === oldName;
  const targetHit = entry.target === oldName;
  const linesHit = (entry.items ?? []).some((l) => l.recipient === oldName);
  if (!actorHit && !targetHit && !linesHit) return null;
  return {
    ...entry,
    actor: actorHit ? newName : entry.actor,
    ...(entry.target !== undefined
      ? { target: targetHit ? newName : entry.target }
      : {}),
    ...(entry.items
      ? {
          items: entry.items.map((l) =>
            l.recipient === oldName ? { ...l, recipient: newName } : l,
          ),
        }
      : {}),
  };
}

/** イベント内の旧名参照（createdBy）を新名へ。変更が無ければ null */
export function renameInEvent(
  event: EventInfo,
  oldName: string,
  newName: string,
): EventInfo | null {
  if (event.createdBy !== oldName) return null;
  return { ...event, createdBy: newName };
}

/**
 * 集計・精算に使うユーザー名一覧。
 * 保存済みユーザー ∪ 台帳/頒布物に現れる名前とし、改名伝播漏れや
 * 旧名のまま書かれたエントリがあっても金額が集計から消えないようにする。
 * 保存済みの並び順を先に保ち、追加分は出現順に後ろへ付ける。
 */
export function collectUserNames(
  savedNames: string[],
  items: Item[],
  entries: LedgerEntry[],
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (name: string | undefined) => {
    if (name && !seen.has(name)) {
      seen.add(name);
      out.push(name);
    }
  };
  for (const n of savedNames) add(n);
  for (const item of items) {
    add(item.recipient);
    add(item.updatedBy);
  }
  for (const e of entries) {
    add(e.target);
    for (const l of e.items ?? []) add(l.recipient);
    add(e.actor);
  }
  return out;
}

/** RTDB は配列をオブジェクト化して返す場合があるため previousNames を正規化する */
export function normalizePreviousNames(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(([, v]) => v)
      .filter((v): v is string => typeof v === 'string');
  }
  return [];
}

export function normalizeUser(user: UserInfo): UserInfo {
  return { ...user, previousNames: normalizePreviousNames(user.previousNames) };
}

// ---------- 改名計画（支部間伝播を含む純粋関数） ----------

/** 1モード分の改名対象データ */
export interface ModeDataset {
  mode: ModeId;
  users: UserInfo[];
  events: EventInfo[];
  /** イベント別頒布物（maku の通常頒布物＋矢切の旧形式レガシー分） */
  itemsByEvent: Record<string, Item[]>;
  entriesByEvent: Record<string, LedgerEntry[]>;
}

export interface RenamePlan {
  /** ユーザーレコードの書き込み（共有ユーザーは両支部ぶん） */
  userWrites: { mode: ModeId; user: UserInfo }[];
  eventWrites: { mode: ModeId; event: EventInfo }[];
  /** イベント別頒布物への書き込み */
  itemWrites: { eventId: string; item: Item }[];
  /** 共有カタログ頒布物への書き込み */
  sharedItemWrites: Item[];
  entryWrites: { eventId: string; entry: LedgerEntry }[];
  /** ユーザー本体を除く書き換え件数 */
  rewritten: number;
}

function renamedRecord(
  base: UserInfo,
  oldName: string,
  newName: string,
  actor: string,
  now: number,
): UserInfo {
  const previousNames = [
    ...new Set([...normalizePreviousNames(base.previousNames), oldName]),
  ].filter((n) => n !== newName);
  return { ...base, name: newName, previousNames, updatedAt: now, updatedBy: actor };
}

/**
 * ユーザー改名の書き込み計画を作る。
 *
 * - 参照伝播（イベント作成者・頒布物・台帳内の旧名）は siblingModes 全体に及ぶ。
 *   矢切グループでは受取人が他支部のユーザーになり得るため、非共有ユーザーでも
 *   両支部の台帳と共有カタログを書き換える。
 * - ユーザーレコード自体は、共有ユーザー（ミチザワ）の場合のみ両支部ぶん書く。
 *   相手支部にレコードがまだ無い（未初期化）場合は決定的な初期IDで新規作成し、
 *   後から初期化が旧名で上書きしないようにする。
 */
export function planUserRename(args: {
  mode: ModeId;
  target: UserInfo;
  newName: string;
  actor: string;
  now: number;
  datasets: ModeDataset[];
  sharedItems: Item[];
}): RenamePlan {
  const { mode, target, newName, actor, now, datasets, sharedItems } = args;
  const oldName = target.name;
  const plan: RenamePlan = {
    userWrites: [],
    eventWrites: [],
    itemWrites: [],
    sharedItemWrites: [],
    entryWrites: [],
    rewritten: 0,
  };
  if (oldName === newName) return plan;

  const sharedKey = sharedKeyOf(mode, target);
  for (const m of siblingModes(mode)) {
    const dataset = datasets.find((d) => d.mode === m);
    if (m === mode) {
      plan.userWrites.push({
        mode: m,
        user: renamedRecord(
          sharedKey ? { ...target, sharedKey } : target,
          oldName, newName, actor, now,
        ),
      });
    } else if (sharedKey) {
      const counterpart = dataset?.users.find((u) => sharedKeyOf(m, u) === sharedKey);
      if (counterpart) {
        plan.userWrites.push({
          mode: m,
          user: renamedRecord({ ...counterpart, sharedKey }, oldName, newName, actor, now),
        });
      } else {
        // 相手支部が未初期化でも新名で先に作る（初期化の旧名復活防止）
        const seed = seedUsers(m).find((u) => u.sharedKey === sharedKey);
        if (seed) {
          plan.userWrites.push({
            mode: m,
            user: renamedRecord(seed, oldName, newName, actor, now),
          });
        }
      }
    }

    if (!dataset) continue;
    for (const ev of dataset.events) {
      const renamedEvent = renameInEvent(ev, oldName, newName);
      if (renamedEvent) {
        plan.eventWrites.push({ mode: m, event: renamedEvent });
        plan.rewritten++;
      }
      for (const item of dataset.itemsByEvent[ev.id] ?? []) {
        const renamed = renameInItem(item, oldName, newName);
        if (renamed) {
          plan.itemWrites.push({ eventId: ev.id, item: renamed });
          plan.rewritten++;
        }
      }
      for (const entry of dataset.entriesByEvent[ev.id] ?? []) {
        const renamed = renameInEntry(entry, oldName, newName);
        if (renamed) {
          plan.entryWrites.push({ eventId: ev.id, entry: renamed });
          plan.rewritten++;
        }
      }
    }
  }

  if (usesSharedCatalog(mode)) {
    for (const item of sharedItems) {
      const renamed = renameInItem(item, oldName, newName);
      if (renamed) {
        plan.sharedItemWrites.push(renamed);
        plan.rewritten++;
      }
    }
  }
  return plan;
}
