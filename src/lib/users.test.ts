import { describe, expect, it } from 'vitest';
import {
  collectUserNames,
  normalizePreviousNames,
  renameInEntry,
  renameInEvent,
  renameInItem,
  seedUserId,
  seedUsers,
  sortUsers,
  validateUserName,
} from './users';
import { aggregate } from './ledger';
import { EventInfo, Item, LedgerEntry } from './types';

describe('seedUsers', () => {
  it('決定的IDでデフォルトユーザーを返す（同時初期化でも冪等）', () => {
    const a = seedUsers('maku');
    const b = seedUsers('maku');
    expect(a).toEqual(b);
    expect(a.map((u) => u.id)).toEqual([
      'seed-maku-0', 'seed-maku-1', 'seed-maku-2', 'seed-maku-3',
    ]);
    expect(a.map((u) => u.name)).toEqual(['まもうな', 'Azusa', '方向幕量産者', 'TS583']);
    expect(seedUsers('yakiri').map((u) => u.name)).toEqual([
      'ミチザワ', 'P', 'ひかみな', 'レイラー',
    ]);
    expect(seedUserId('yakiri', 2)).toBe('seed-yakiri-2');
  });

  it('sortUsers は sortOrder 順に並べる', () => {
    const users = seedUsers('maku').reverse();
    expect(sortUsers(users).map((u) => u.name)).toEqual([
      'まもうな', 'Azusa', '方向幕量産者', 'TS583',
    ]);
  });
});

describe('validateUserName', () => {
  const existing = ['まもうな', 'Azusa'];

  it('前後空白をトリムする', () => {
    expect(validateUserName('  新規  ', existing)).toEqual({ ok: true, name: '新規' });
  });

  it('空・空白のみは不可', () => {
    expect(validateUserName('', existing).ok).toBe(false);
    expect(validateUserName('   ', existing).ok).toBe(false);
  });

  it('同一モード内の重複は不可（トリム後で判定）', () => {
    const v = validateUserName(' Azusa ', existing);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.error).toContain('既に登録');
  });

  it('改名時は自分自身の旧名を重複判定から除く', () => {
    expect(validateUserName('Azusa', existing, 'Azusa')).toEqual({ ok: true, name: 'Azusa' });
    expect(validateUserName('まもうな', existing, 'Azusa').ok).toBe(false);
  });
});

describe('改名変換（純粋関数）', () => {
  const item: Item = {
    id: 'i1', name: '新刊', price: 1000, stock: 10,
    recipient: 'Azusa', updatedAt: 1, updatedBy: 'まもうな',
  };

  it('renameInItem は recipient / updatedBy を書き換え、無関係なら null', () => {
    expect(renameInItem(item, 'Azusa', 'あずさ')?.recipient).toBe('あずさ');
    expect(renameInItem(item, 'まもうな', 'まも')?.updatedBy).toBe('まも');
    expect(renameInItem(item, 'TS583', 'てぃー')).toBeNull();
    // 元オブジェクトは変更しない
    expect(item.recipient).toBe('Azusa');
  });

  it('renameInEntry は actor / target / 明細 recipient を書き換える', () => {
    const sale: LedgerEntry = {
      id: 'e1', type: 'sale', createdAt: 0, actor: 'Azusa',
      items: [
        { itemId: 'i1', name: '新刊', price: 1000, qty: 1, recipient: 'Azusa' },
        { itemId: 'i2', name: '既刊', price: 500, qty: 1, recipient: 'まもうな' },
      ],
      total: 1500, received: { '1000': 2 }, change: { '500': 1 },
    };
    const renamed = renameInEntry(sale, 'Azusa', 'あずさ');
    expect(renamed?.actor).toBe('あずさ');
    expect(renamed?.items?.[0].recipient).toBe('あずさ');
    expect(renamed?.items?.[1].recipient).toBe('まもうな');
    expect(sale.actor).toBe('Azusa');

    const reserve: LedgerEntry = {
      id: 'e2', type: 'reserve', createdAt: 0, actor: 'まもうな',
      target: 'Azusa', counts: { '1000': 5 },
    };
    expect(renameInEntry(reserve, 'Azusa', 'あずさ')?.target).toBe('あずさ');
    expect(renameInEntry(reserve, 'TS583', 'てぃー')).toBeNull();
  });

  it('renameInEvent は createdBy を書き換える', () => {
    const ev: EventInfo = {
      id: 'ev1', name: 'C109', date: '2026-12-31', createdAt: 0, createdBy: 'Azusa',
    };
    expect(renameInEvent(ev, 'Azusa', 'あずさ')?.createdBy).toBe('あずさ');
    expect(renameInEvent(ev, 'まもうな', 'まも')).toBeNull();
  });
});

describe('collectUserNames', () => {
  it('保存済み ∪ 台帳/頒布物の名前を、保存済みの順序を保って返す', () => {
    const items: Item[] = [
      { id: 'i1', name: '新刊', price: 1000, stock: 1, recipient: '旧名', updatedAt: 0, updatedBy: 'まもうな' },
    ];
    const entries: LedgerEntry[] = [
      {
        id: 'e1', type: 'sale', createdAt: 0, actor: '外部の人',
        items: [{ itemId: 'i1', name: '新刊', price: 1000, qty: 1, recipient: '旧名' }],
        total: 1000, received: { '1000': 1 }, change: {},
      },
      {
        id: 'e2', type: 'reserve', createdAt: 0, actor: 'まもうな',
        target: 'Azusa', counts: { '1000': 1 },
      },
    ];
    expect(collectUserNames(['まもうな', 'Azusa'], items, entries)).toEqual([
      'まもうな', 'Azusa', '旧名', '外部の人',
    ]);
  });

  it('伝播漏れの旧名エントリがあっても集計から金額が消えない', () => {
    const entries: LedgerEntry[] = [
      {
        id: 'e1', type: 'sale', createdAt: 0, actor: 'まもうな',
        items: [{ itemId: 'i1', name: '新刊', price: 1000, qty: 2, recipient: '旧名' }],
        total: 2000, received: { '1000': 2 }, change: {},
      },
    ];
    const names = collectUserNames(['まもうな', '新名'], [], entries);
    const agg = aggregate(entries, names);
    expect(agg.users['旧名'].sales).toBe(2000);
    expect(agg.users['旧名'].allocation).toBe(2000);
    expect(agg.drawerTotal).toBe(2000);
  });
});

describe('normalizePreviousNames', () => {
  it('配列・RTDBのオブジェクト化・不正値を正規化する', () => {
    expect(normalizePreviousNames(['旧名'])).toEqual(['旧名']);
    expect(normalizePreviousNames({ '1': '二代目', '0': '初代' })).toEqual(['初代', '二代目']);
    expect(normalizePreviousNames(undefined)).toEqual([]);
    expect(normalizePreviousNames('旧名')).toEqual([]);
  });
});
