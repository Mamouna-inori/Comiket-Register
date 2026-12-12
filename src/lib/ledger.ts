import {
  Counts,
  DENOMINATIONS,
  Item,
  LedgerEntry,
  countsTotal,
  emptyCounts,
  normalizeCounts,
} from './types';

export interface UserSummary {
  user: string;
  reserve: number;
  sales: number;
  withdrawn: number;
  adjust: number;
  /** 他モードから受け入れた額（transfer-in 合計） */
  transferredIn: number;
  /** 他モードへ送出した額（transfer-out 合計） */
  transferredOut: number;
  /** 配分額 = 準備金 + 売上 - 出金 + 調整 + 受入 - 送出 */
  allocation: number;
  /** 追加で出金できる額（= allocation、負なら0） */
  withdrawable: number;
}

export interface ItemSummary {
  itemId: string;
  name: string;
  soldQty: number;
  soldAmount: number;
}

export interface Aggregate {
  drawer: Counts;
  drawerTotal: number;
  users: Record<string, UserSummary>;
  items: Record<string, ItemSummary>;
  totalSales: number;
  saleCount: number;
  cancelledIds: Set<string>;
  /** 集計対象（取消されていない・cancel自体でない）エントリ */
  effective: LedgerEntry[];
}

export function aggregate(entries: LedgerEntry[], userNames: string[]): Aggregate {
  const cancelledIds = new Set<string>();
  for (const e of entries) {
    if (e.type === 'cancel' && e.cancelsEntryId) cancelledIds.add(e.cancelsEntryId);
  }
  const effective = entries.filter((e) => e.type !== 'cancel' && !cancelledIds.has(e.id));

  const drawer = emptyCounts();
  const users: Record<string, UserSummary> = {};
  const ensureUser = (name: string): UserSummary => {
    if (!users[name]) {
      users[name] = {
        user: name,
        reserve: 0,
        sales: 0,
        withdrawn: 0,
        adjust: 0,
        transferredIn: 0,
        transferredOut: 0,
        allocation: 0,
        withdrawable: 0,
      };
    }
    return users[name];
  };
  for (const u of userNames) ensureUser(u);

  const items: Record<string, ItemSummary> = {};
  let totalSales = 0;
  let saleCount = 0;

  const addToDrawer = (counts: Counts | undefined, sign: 1 | -1) => {
    const c = normalizeCounts(counts);
    for (const d of DENOMINATIONS) drawer[String(d)] += sign * c[String(d)];
  };

  for (const e of effective) {
    switch (e.type) {
      case 'reserve': {
        addToDrawer(e.counts, 1);
        if (e.target) ensureUser(e.target).reserve += countsTotal(e.counts);
        break;
      }
      case 'withdraw': {
        addToDrawer(e.counts, -1);
        if (e.target) ensureUser(e.target).withdrawn += countsTotal(e.counts);
        break;
      }
      case 'sale': {
        addToDrawer(e.received, 1);
        addToDrawer(e.change, -1);
        saleCount++;
        for (const line of e.items ?? []) {
          const amount = line.price * line.qty;
          totalSales += amount;
          ensureUser(line.recipient).sales += amount;
          if (!items[line.itemId]) {
            items[line.itemId] = { itemId: line.itemId, name: line.name, soldQty: 0, soldAmount: 0 };
          }
          items[line.itemId].soldQty += line.qty;
          items[line.itemId].soldAmount += amount;
          items[line.itemId].name = line.name;
        }
        break;
      }
      case 'transfer-out': {
        // 送出は出金と同等: レジ金と対象ユーザーの配分・出金可能額を減らす
        addToDrawer(e.counts, -1);
        if (e.target) ensureUser(e.target).transferredOut += countsTotal(e.counts);
        break;
      }
      case 'transfer-in': {
        // 受入は準備金投入と同等: レジ金と対象ユーザーの配分を増やす
        addToDrawer(e.counts, 1);
        if (e.target) ensureUser(e.target).transferredIn += countsTotal(e.counts);
        break;
      }
      case 'adjust': {
        const delta = normalizeCounts(e.deltaCounts);
        for (const d of DENOMINATIONS) drawer[String(d)] += delta[String(d)];
        const amount = e.amount ?? countsTotal(delta);
        if (e.target) ensureUser(e.target).adjust += amount;
        break;
      }
      default:
        break;
    }
  }

  for (const u of Object.values(users)) {
    u.allocation =
      u.reserve + u.sales - u.withdrawn + u.adjust + u.transferredIn - u.transferredOut;
    u.withdrawable = Math.max(u.allocation, 0);
  }

  return {
    drawer,
    drawerTotal: countsTotal(drawer),
    users,
    items,
    totalSales,
    saleCount,
    cancelledIds,
    effective,
  };
}

export interface SettlementProgress {
  /** レジ残金 */
  drawerTotal: number;
  /** 未払い配分合計（配分残高が正のユーザーの合計） */
  unpaidTotal: number;
  /** 渡し過ぎ合計（配分残高が負のユーザーの絶対値合計。金種差額で多く渡した場合） */
  overpaidTotal: number;
  /** レジ残金0かつ全ユーザーの配分残高0（記録が1件も無い場合は false） */
  complete: boolean;
}

/**
 * 精算の進捗。配分の支払い（出金／モード間送出）を記録するたびに
 * レジ残金と未払い配分が減っていき、両方0で精算完了。
 * 金種差額で多く渡した分は配分残高が負（渡し過ぎ）として残り、
 * 少なく渡した分は未払いとして残る（調整で勝手に消さない）。
 */
export function settlementProgress(agg: Aggregate): SettlementProgress {
  let unpaidTotal = 0;
  let overpaidTotal = 0;
  for (const u of Object.values(agg.users)) {
    if (u.allocation > 0) unpaidTotal += u.allocation;
    else if (u.allocation < 0) overpaidTotal += -u.allocation;
  }
  return {
    drawerTotal: agg.drawerTotal,
    unpaidTotal,
    overpaidTotal,
    complete:
      agg.effective.length > 0 &&
      agg.drawerTotal === 0 &&
      unpaidTotal === 0 &&
      overpaidTotal === 0,
  };
}

/**
 * 集計・精算の表示順: 選択中ユーザー（自分）を先頭にし、以降は従来順。
 * 自分が一覧に無い場合は従来順のまま。
 */
export function orderUsersSelfFirst(users: string[], self: string | null): string[] {
  if (!self || !users.includes(self)) return [...users];
  return [self, ...users.filter((u) => u !== self)];
}

/** そのユーザーが受取人の頒布物別売上（取消済み会計は除く） */
export function userItemSales(agg: Aggregate, user: string): ItemSummary[] {
  const items: Record<string, ItemSummary> = {};
  for (const e of agg.effective) {
    if (e.type !== 'sale') continue;
    for (const line of e.items ?? []) {
      if (line.recipient !== user) continue;
      if (!items[line.itemId]) {
        items[line.itemId] = { itemId: line.itemId, name: line.name, soldQty: 0, soldAmount: 0 };
      }
      items[line.itemId].soldQty += line.qty;
      items[line.itemId].soldAmount += line.price * line.qty;
      items[line.itemId].name = line.name;
    }
  }
  return Object.values(items);
}

/** 頒布物の残在庫（無制限は null） */
export function remainingStock(item: Item, agg: Aggregate): number | null {
  if (item.stock == null) return null; // RTDB往復で undefined になる場合も無制限
  const sold = agg.items[item.id]?.soldQty ?? 0;
  return item.stock - sold;
}

/** 台帳を CSV 文字列にする */
export function ledgerToCsv(entries: LedgerEntry[], cancelledIds: Set<string>): string {
  const esc = (v: string | number | undefined) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const countsStr = (c: Counts | undefined) => {
    if (!c) return '';
    return DENOMINATIONS.filter((d) => (c[String(d)] || 0) !== 0)
      .map((d) => `${d}x${c[String(d)]}`)
      .join(' ');
  };
  const typeLabel: Record<string, string> = {
    reserve: '準備金',
    sale: '会計',
    withdraw: '途中出金',
    adjust: '調整',
    cancel: '取消',
    'transfer-out': 'モード間受け渡し（送出）',
    'transfer-in': 'モード間受け渡し（受入）',
  };
  const rows: string[][] = [
    ['日時', '種別', '操作者', '対象者', '金額', '内訳', '受取金種', 'お釣り金種', 'メモ', '取消済み', 'ID'],
  ];
  const sorted = [...entries].sort((a, b) => a.createdAt - b.createdAt);
  for (const e of sorted) {
    let amount = '';
    let detail = '';
    if (e.type === 'sale') {
      amount = String(e.total ?? countsTotal(e.received) - countsTotal(e.change));
      detail = (e.items ?? [])
        .map((l) => `${l.name} ${l.price}円x${l.qty} (${l.recipient})`)
        .join(' / ');
    } else if (
      e.type === 'reserve' || e.type === 'withdraw' ||
      e.type === 'transfer-out' || e.type === 'transfer-in'
    ) {
      amount = String(countsTotal(e.counts));
      detail = countsStr(e.counts);
      if (e.transferId) {
        detail += ` / 相手: ${e.counterpartEventName ?? e.counterpartEventId ?? ''} (${e.transferId})`;
      }
    } else if (e.type === 'adjust') {
      amount = String(e.amount ?? countsTotal(e.deltaCounts));
      detail = countsStr(e.deltaCounts);
    } else if (e.type === 'cancel') {
      detail = `取消対象: ${e.cancelsEntryId ?? ''}`;
    }
    rows.push([
      new Date(e.createdAt).toISOString(),
      typeLabel[e.type] ?? e.type,
      e.actor,
      e.target ?? '',
      amount,
      detail,
      countsStr(e.received),
      countsStr(e.change),
      e.note ?? '',
      cancelledIds.has(e.id) ? '取消済み' : '',
      e.id,
    ]);
  }
  return '﻿' + rows.map((r) => r.map(esc).join(',')).join('\r\n');
}
