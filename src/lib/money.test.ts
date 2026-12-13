import { describe, expect, it } from 'vitest';
import { makeChange, makePartialChange, settleAllocation } from './money';
import { DENOMINATIONS, countsPieces, countsTotal, emptyCounts, normalizeCounts } from './types';

describe('makeChange', () => {
  it('0円は空', () => {
    expect(makeChange(0, emptyCounts())).toEqual(emptyCounts());
  });

  it('枚数最小でお釣りを作る', () => {
    const avail = { '1000': 5, '500': 5, '100': 10, '50': 5, '10': 10 };
    const change = makeChange(2700, avail);
    expect(change).not.toBeNull();
    expect(countsTotal(change)).toBe(2700);
    expect(change!['1000']).toBe(2);
    expect(change!['500']).toBe(1);
    expect(change!['100']).toBe(2);
    expect(countsPieces(change)).toBe(5);
  });

  it('在庫制約下でも枚数最小の厳密解を出す', () => {
    // 600円: 500 + 100（2枚）が最適。
    const avail = { '500': 1, '100': 5, '50': 2 };
    const change = makeChange(600, avail);
    expect(change).not.toBeNull();
    expect(countsTotal(change)).toBe(600);
    expect(change!['500']).toBe(1);
    expect(change!['100']).toBe(1);
    expect(countsPieces(change)).toBe(2);
  });

  it('同枚数なら小額金種を温存する', () => {
    // 1000円: 500x2（2枚） vs 1000x1（1枚）→ 1000
    const avail = { '1000': 1, '500': 2, '100': 10 };
    const change = makeChange(1000, avail);
    expect(change!['1000']).toBe(1);
    expect(countsPieces(change)).toBe(1);
  });

  it('2000円札は優先度最下位（他で作れるなら使わない）', () => {
    // 4000円: 2000x2（2枚）より 1000x4（4枚）を優先する
    const change = makeChange(4000, { '2000': 2, '1000': 4, '500': 4 });
    expect(change!['2000']).toBe(0);
    expect(change!['1000']).toBe(4);
    // 3000円: 2000+1000 より 1000x3
    const change2 = makeChange(3000, { '2000': 1, '1000': 3 });
    expect(change2!['2000']).toBe(0);
    expect(change2!['1000']).toBe(3);
    // 7000円: 5000+2000 より 5000+1000x2
    const change3 = makeChange(7000, { '5000': 1, '2000': 1, '1000': 2 });
    expect(change3!['2000']).toBe(0);
    expect(change3!['5000']).toBe(1);
    expect(change3!['1000']).toBe(2);
    // 枚数が大きく増えても回避する（2000円 vs 100円x20）
    const change4 = makeChange(2000, { '2000': 1, '100': 20 });
    expect(change4!['2000']).toBe(0);
    expect(change4!['100']).toBe(20);
  });

  it('2000円札を使わないと作れない場合は最小枚数だけ使う', () => {
    // 2000円札しかなければ使う
    expect(makeChange(4000, { '2000': 2 })!['2000']).toBe(2);
    expect(makeChange(3000, { '2000': 2 })).toBeNull();
    // 6000円: 1000が2枚しかないので2000x2+1000x2（2000は最小2枚）
    const change = makeChange(6000, { '2000': 3, '1000': 2 });
    expect(change!['2000']).toBe(2);
    expect(change!['1000']).toBe(2);
    // 部分提案でも到達額が同じなら2000円札を避ける
    const partial = makePartialChange(2600, { '2000': 1, '1000': 2, '500': 1 });
    expect(countsTotal(partial)).toBe(2500);
    expect(partial['2000']).toBe(0);
  });

  it('ちょうど作れない場合は作れる最大額の提案を返す', () => {
    // 3000円のお釣り・2000円札1枚だけ → 2000円分（不足1000円）
    const partial = makePartialChange(3000, { '2000': 1 });
    expect(countsTotal(partial)).toBe(2000);
    expect(partial['2000']).toBe(1);
    // 600円・500円玉1枚と50円玉1枚 → 550円分
    expect(countsTotal(makePartialChange(600, { '500': 1, '50': 1 }))).toBe(550);
    // 作れる場合は通常のお釣りと同じ
    expect(countsTotal(makePartialChange(2700, { '1000': 5, '500': 5, '100': 10 }))).toBe(2700);
    // 何もなければ空
    expect(makePartialChange(1000, emptyCounts())).toEqual(emptyCounts());
  });

  it('作れない場合は null', () => {
    expect(makeChange(300, { '500': 1 })).toBeNull();
    expect(makeChange(100, { '50': 1 })).toBeNull();
    expect(makeChange(-100, { '100': 1 })).toBeNull();
  });

  it('1円単位まで作れる', () => {
    const avail = { '100': 3, '50': 1, '10': 4, '5': 1, '1': 4 };
    const change = makeChange(399, avail);
    expect(countsTotal(change)).toBe(399);
  });
});

describe('settleAllocation', () => {
  it('ちょうど配分できる', () => {
    const drawer = { '1000': 3, '500': 2, '100': 5 };
    const result = settleAllocation({ A: 2500, B: 2000 }, drawer);
    expect(result.exact).toBe(true);
    expect(result.allocatedAmount.A).toBe(2500);
    expect(result.allocatedAmount.B).toBe(2000);
    expect(result.transfers).toEqual([]);
    // 全金種が割り当てられている
    const totalPieces =
      countsPieces(result.allocation.A) + countsPieces(result.allocation.B);
    expect(totalPieces).toBe(countsPieces(drawer));
  });

  it('4人でもちょうど配分できる', () => {
    const drawer = { '5000': 1, '1000': 4, '500': 3, '100': 7, '50': 2, '10': 3 };
    const total = countsTotal(drawer); // 5000+4000+1500+700+100+30=11330
    const result = settleAllocation(
      { A: 5000, B: 3000, C: 2330, D: total - 10330 },
      drawer,
    );
    expect(result.exact).toBe(true);
    expect(result.allocatedAmount).toEqual({ A: 5000, B: 3000, C: 2330, D: 1000 });
  });

  it('ちょうど合わない場合は差額最小＋後渡しを表示する', () => {
    // レジには1000円札1枚だけ。A=600, B=400 には分けられない。
    const result = settleAllocation({ A: 600, B: 400 }, { '1000': 1 });
    expect(result.exact).toBe(false);
    const devSum =
      Math.abs(result.deviation.A) + Math.abs(result.deviation.B);
    expect(devSum).toBe(800); // どちらかが1000受け取り、400後渡し
    expect(result.transfers).toHaveLength(1);
    expect(result.transfers[0].amount).toBe(400);
    // 多く受け取った人が少なく受け取った人に渡す
    const from = result.transfers[0].from;
    expect(result.deviation[from]).toBeGreaterThan(0);
  });

  it('目標0のユーザーは受け取らない', () => {
    const result = settleAllocation({ A: 1000, B: 0 }, { '1000': 1 });
    expect(result.exact).toBe(true);
    expect(result.allocatedAmount.B).toBe(0);
  });

  it('2000円札を含む精算配分', () => {
    const drawer = { '2000': 2, '1000': 1, '500': 2 };
    const result = settleAllocation({ A: 4000, B: 2000 }, drawer);
    expect(result.exact).toBe(true);
    expect(result.allocatedAmount).toEqual({ A: 4000, B: 2000 });
    expect((result.allocation.A['2000'] || 0) + (result.allocation.B['2000'] || 0)).toBe(2);
    // 先に配分されるAは2000円札を避ける（1000+500x2+...では4000に届かないため
    // 実際は2000が必要な構成。回避できる構成は下のテストで確認）
  });

  it('2000キーの無い既存データは0枚として扱う', () => {
    expect(DENOMINATIONS).toContain(2000);
    expect(DENOMINATIONS).toHaveLength(10);
    const c = normalizeCounts({ '1000': 3 });
    expect(c['2000']).toBe(0);
    expect(countsTotal(c)).toBe(3000);
    expect(emptyCounts()['2000']).toBe(0);
  });

  it('レジが空で目標も0なら exact', () => {
    const result = settleAllocation({ A: 0, B: 0 }, emptyCounts());
    expect(result.exact).toBe(true);
  });
});

describe('精算配分の2000円札回避', () => {
  it('先に配分されるユーザーは2000円札を避け、残りが最後のユーザーへ回る', () => {
    // A=4000: 1000x4で作れるので2000円札を使わない。Bは残り2000x2
    const drawer = { '2000': 2, '1000': 4 };
    const result = settleAllocation({ A: 4000, B: 4000 }, drawer);
    expect(result.exact).toBe(true);
    expect(result.allocation.A['2000'] || 0).toBe(0);
    expect(result.allocation.A['1000']).toBe(4);
    expect(result.allocation.B['2000']).toBe(2);
  });
});
