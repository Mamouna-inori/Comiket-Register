import { EventInfo, Item, LedgerEntry, MODES, ModeId, UserInfo } from './types';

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
export function seedUsers(mode: ModeId): UserInfo[] {
  return MODES[mode].users.map((name, i) => ({
    id: seedUserId(mode, i),
    name,
    sortOrder: i,
    createdAt: 0,
    updatedAt: 0,
    updatedBy: '初期化',
  }));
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
