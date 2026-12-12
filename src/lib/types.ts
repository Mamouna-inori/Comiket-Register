export const DENOMINATIONS = [10000, 5000, 1000, 500, 100, 50, 10, 5, 1] as const;
export type Denomination = (typeof DENOMINATIONS)[number];
/** 金種 -> 枚数。キーは文字列化した金種（Firebase のキー制約に合わせる） */
export type Counts = Record<string, number>;

export type ModeId = 'maku' | 'yakiri';

export const MODES: Record<ModeId, { label: string; users: string[] }> = {
  maku: { label: 'まくｩｻｧゴハまもLaboのLED奇想録所', users: ['まもうな', 'Azusa', '方向幕量産者', 'TS583'] },
  yakiri: { label: '矢切ディスカッション統括部', users: ['ミチザワ', 'P', 'ひかみな', 'レイラー'] },
};

/** モードごとのユーザー（RTDB: register/modes/{mode}/users/{id}） */
export interface UserInfo {
  id: string;
  name: string;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
  updatedBy: string;
  /** 改名履歴（旧名）。他端末の保存済み選択を新名へ追随させるために使う */
  previousNames?: string[];
}

export interface EventInfo {
  id: string;
  name: string;
  date: string; // YYYY-MM-DD
  createdAt: number;
  createdBy: string;
  archived?: boolean;
}

export interface Item {
  id: string;
  name: string;
  price: number;
  /** null = 無制限 */
  stock: number | null;
  recipient: string;
  archived?: boolean;
  updatedAt: number;
  updatedBy: string;
}

export interface SaleLine {
  itemId: string;
  name: string;
  price: number;
  qty: number;
  recipient: string;
}

export type EntryType = 'reserve' | 'sale' | 'withdraw' | 'adjust' | 'cancel';

export interface LedgerEntry {
  id: string;
  type: EntryType;
  createdAt: number;
  /** 操作ユーザー */
  actor: string;
  /** 対象ユーザー（reserve / withdraw / adjust） */
  target?: string;
  note?: string;
  // reserve / withdraw
  counts?: Counts;
  // sale
  items?: SaleLine[];
  total?: number;
  received?: Counts;
  change?: Counts;
  // adjust: deltaCounts はレジ金への符号付きデルタ、amount は配分額への加算分。
  // 通常 amount = sum(deltaCounts)。お釣り差額調整では deltaCounts={} で amount=差額。
  deltaCounts?: Counts;
  amount?: number;
  // cancel
  cancelsEntryId?: string;
}

export function emptyCounts(): Counts {
  const c: Counts = {};
  for (const d of DENOMINATIONS) c[String(d)] = 0;
  return c;
}

export function normalizeCounts(c: Counts | undefined | null): Counts {
  const out = emptyCounts();
  if (c) {
    for (const d of DENOMINATIONS) {
      const v = Number(c[String(d)] ?? 0);
      out[String(d)] = Number.isFinite(v) ? Math.trunc(v) : 0;
    }
  }
  return out;
}

export function countsTotal(c: Counts | undefined | null): number {
  if (!c) return 0;
  let sum = 0;
  for (const d of DENOMINATIONS) sum += d * (Number(c[String(d)]) || 0);
  return sum;
}

export function countsPieces(c: Counts | undefined | null): number {
  if (!c) return 0;
  let sum = 0;
  for (const d of DENOMINATIONS) sum += Math.abs(Number(c[String(d)]) || 0);
  return sum;
}

export function addCounts(a: Counts, b: Counts, sign = 1): Counts {
  const out = emptyCounts();
  for (const d of DENOMINATIONS) {
    out[String(d)] = (a[String(d)] || 0) + sign * (b[String(d)] || 0);
  }
  return out;
}

export function yen(n: number): string {
  return `${n.toLocaleString('ja-JP')}円`;
}
