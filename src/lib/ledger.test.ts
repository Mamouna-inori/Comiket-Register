import { describe, expect, it } from 'vitest';
import { aggregate, remainingStock } from './ledger';
import { Item, LedgerEntry } from './types';

const users = ['まもうな', 'Azusa'];

function entry(partial: Partial<LedgerEntry> & { id: string; type: LedgerEntry['type'] }): LedgerEntry {
  return { createdAt: 0, actor: 'まもうな', ...partial };
}

describe('aggregate', () => {
  it('準備金・売上・出金・調整から配分額とレジ金を導出する', () => {
    const entries: LedgerEntry[] = [
      entry({
        id: '1', type: 'reserve', target: 'まもうな',
        counts: { '1000': 5, '100': 10 },
      }),
      entry({
        id: '2', type: 'sale', actor: 'Azusa',
        items: [
          { itemId: 'a', name: '新刊', price: 1000, qty: 2, recipient: 'まもうな' },
          { itemId: 'b', name: '既刊', price: 500, qty: 1, recipient: 'Azusa' },
        ],
        total: 2500, received: { '5000': 1 }, change: { '1000': 2, '500': 1 },
      }),
      entry({
        id: '3', type: 'withdraw', target: 'まもうな', counts: { '1000': 3 },
      }),
      entry({
        id: '4', type: 'adjust', target: 'Azusa',
        deltaCounts: { '100': -2 }, amount: -200, note: '経費',
      }),
    ];
    const agg = aggregate(entries, users);
    // レジ: 準備金6000 + 受取5000 - お釣り2500 - 出金3000 - 調整200 = 5300
    expect(agg.drawerTotal).toBe(5300);
    expect(agg.drawer['1000']).toBe(5 - 2 - 3);
    expect(agg.drawer['5000']).toBe(1);
    expect(agg.drawer['500']).toBe(-1);
    expect(agg.drawer['100']).toBe(10 - 2);

    const mamouna = agg.users['まもうな'];
    expect(mamouna.reserve).toBe(6000);
    expect(mamouna.sales).toBe(2000);
    expect(mamouna.withdrawn).toBe(3000);
    expect(mamouna.allocation).toBe(5000);
    expect(mamouna.withdrawable).toBe(5000);

    const azusa = agg.users['Azusa'];
    expect(azusa.sales).toBe(500);
    expect(azusa.adjust).toBe(-200);
    expect(azusa.allocation).toBe(300);

    // 配分額合計 = レジ金合計（不変条件）
    expect(mamouna.allocation + azusa.allocation).toBe(agg.drawerTotal);
    expect(agg.totalSales).toBe(2500);
    expect(agg.saleCount).toBe(1);
  });

  it('取消されたエントリは集計から除外される', () => {
    const entries: LedgerEntry[] = [
      entry({
        id: '1', type: 'sale',
        items: [{ itemId: 'a', name: '新刊', price: 1000, qty: 1, recipient: 'まもうな' }],
        total: 1000, received: { '1000': 1 }, change: {},
      }),
      entry({ id: '2', type: 'cancel', cancelsEntryId: '1' }),
    ];
    const agg = aggregate(entries, users);
    expect(agg.totalSales).toBe(0);
    expect(agg.drawerTotal).toBe(0);
    expect(agg.users['まもうな'].allocation).toBe(0);
    expect(agg.cancelledIds.has('1')).toBe(true);
  });

  it('お釣り差額調整（deltaCounts空・amountのみ）で不変条件が保たれる', () => {
    // 1000円の品に5000円受取、お釣りは本来4000だが3900しか渡さなかった
    const entries: LedgerEntry[] = [
      entry({
        id: '1', type: 'sale',
        items: [{ itemId: 'a', name: '新刊', price: 1000, qty: 1, recipient: 'まもうな' }],
        total: 1000, received: { '5000': 1 }, change: { '1000': 3, '500': 1, '100': 4 },
      }),
      entry({
        id: '2', type: 'adjust', target: 'まもうな',
        deltaCounts: {}, amount: 100, note: 'お釣り差額',
      }),
    ];
    const agg = aggregate(entries, users);
    expect(agg.drawerTotal).toBe(1100);
    expect(agg.users['まもうな'].allocation).toBe(1100);
  });

  it('残在庫を計算する（無制限は null）', () => {
    const entries: LedgerEntry[] = [
      entry({
        id: '1', type: 'sale',
        items: [{ itemId: 'a', name: '新刊', price: 1000, qty: 3, recipient: 'まもうな' }],
        total: 3000, received: { '1000': 3 }, change: {},
      }),
    ];
    const agg = aggregate(entries, users);
    const item: Item = {
      id: 'a', name: '新刊', price: 1000, stock: 10, recipient: 'まもうな',
      updatedAt: 0, updatedBy: 'まもうな',
    };
    expect(remainingStock(item, agg)).toBe(7);
    expect(remainingStock({ ...item, stock: null }, agg)).toBeNull();
  });
});
