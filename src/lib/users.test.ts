import { describe, expect, it } from 'vitest';
import {
  ModeDataset,
  SHARED_USER_KEY,
  collectUserNames,
  normalizePreviousNames,
  planUserRename,
  renameInEntry,
  renameInEvent,
  renameInItem,
  seedUserId,
  seedUsers,
  seedUsersWithShared,
  sharedKeyOf,
  sortUsers,
  unionNames,
  validateUserName,
} from './users';
import { siblingModes, usesSharedCatalog } from './types';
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

describe('矢切ディスカッション関西支部（共有ユーザー・共有カタログ）', () => {
  it('関西支部の初期ユーザーはミチザワのみで、統括部と sharedKey が一致する', () => {
    const kansai = seedUsers('yakiri-kansai');
    expect(kansai.map((u) => u.name)).toEqual(['ミチザワ']);
    expect(kansai[0].id).toBe('seed-yakiri-kansai-0');
    expect(kansai[0].sharedKey).toBe(SHARED_USER_KEY);
    const yakiri = seedUsers('yakiri');
    expect(yakiri[0].sharedKey).toBe(SHARED_USER_KEY);
    expect(yakiri.slice(1).every((u) => u.sharedKey === undefined)).toBe(true);
    expect(seedUsers('maku').every((u) => u.sharedKey === undefined)).toBe(true);
  });

  it('sharedKey 未設定の既存レコードでも初期IDから共有ユーザーと判定できる', () => {
    const legacy = { ...seedUsers('yakiri')[0], sharedKey: undefined };
    expect(sharedKeyOf('yakiri', legacy)).toBe(SHARED_USER_KEY);
    const legacyKansai = { ...seedUsers('yakiri-kansai')[0], sharedKey: undefined };
    expect(sharedKeyOf('yakiri-kansai', legacyKansai)).toBe(SHARED_USER_KEY);
    expect(sharedKeyOf('yakiri', seedUsers('yakiri')[1])).toBeUndefined();
  });

  it('siblingModes / usesSharedCatalog は矢切ペアだけを束ねる', () => {
    expect(siblingModes('yakiri')).toEqual(['yakiri', 'yakiri-kansai']);
    expect(siblingModes('yakiri-kansai')).toEqual(['yakiri', 'yakiri-kansai']);
    expect(siblingModes('maku')).toEqual(['maku']);
    expect(usesSharedCatalog('yakiri')).toBe(true);
    expect(usesSharedCatalog('yakiri-kansai')).toBe(true);
    expect(usesSharedCatalog('maku')).toBe(false);
  });

  it('他支部で改名済みのミチザワは新名で初期化される（旧名復活防止）', () => {
    const seeded = seedUsersWithShared('yakiri-kansai', {
      name: 'ミチザワ改',
      previousNames: ['ミチザワ'],
    });
    expect(seeded[0].name).toBe('ミチザワ改');
    expect(seeded[0].previousNames).toEqual(['ミチザワ']);
    expect(seedUsersWithShared('yakiri-kansai', null)[0].name).toBe('ミチザワ');
  });

  it('unionNames は順序を保って重複を除く', () => {
    expect(unionNames(['ミチザワ', 'P'], ['ミチザワ', '関西の人'])).toEqual([
      'ミチザワ', 'P', '関西の人',
    ]);
  });

  const sharedItems: Item[] = [
    {
      id: 'shared-1', name: '矢切新刊', price: 1000, stock: 30,
      recipient: 'ミチザワ', updatedAt: 0, updatedBy: 'P',
    },
    {
      id: 'shared-2', name: '矢切既刊', price: 500, stock: 20,
      recipient: 'P', updatedAt: 0, updatedBy: 'ミチザワ',
    },
  ];
  const datasets = (): ModeDataset[] => [
    {
      mode: 'yakiri',
      users: seedUsers('yakiri'),
      events: [
        { id: 'ev-y', name: 'C109', date: '2026-12-31', createdAt: 0, createdBy: 'ミチザワ' },
      ],
      itemsByEvent: { 'ev-y': [] },
      entriesByEvent: {
        'ev-y': [
          {
            id: 'y1', type: 'sale', createdAt: 0, actor: 'P',
            items: [{ itemId: 'shared-1', name: '矢切新刊', price: 1000, qty: 1, recipient: 'ミチザワ' }],
            total: 1000, received: { '1000': 1 }, change: {},
          },
          {
            id: 'y2', type: 'transfer-in', createdAt: 0, actor: 'ミチザワ', target: 'ミチザワ',
            counts: { '1000': 3 }, transferId: 't1',
            counterpartMode: 'yakiri-kansai', counterpartEventId: 'ev-k',
          },
        ],
      },
    },
    {
      mode: 'yakiri-kansai',
      users: seedUsers('yakiri-kansai'),
      events: [
        { id: 'ev-k', name: '関西イベント', date: '2026-12-31', createdAt: 0, createdBy: 'ミチザワ' },
      ],
      itemsByEvent: { 'ev-k': [] },
      entriesByEvent: {
        'ev-k': [
          {
            id: 'k1', type: 'reserve', createdAt: 0, actor: 'ミチザワ', target: 'ミチザワ',
            counts: { '1000': 5 },
          },
        ],
      },
    },
  ];

  it('ミチザワの改名は両支部のユーザーレコード・台帳・イベント・共有カタログへ伝播する', () => {
    const plan = planUserRename({
      mode: 'yakiri-kansai',
      target: seedUsers('yakiri-kansai')[0],
      newName: 'ミチザワ改',
      actor: 'ミチザワ改',
      now: 100,
      datasets: datasets(),
      sharedItems,
    });
    // ユーザーレコードは両支部ぶん
    expect(plan.userWrites.map((w) => w.mode).sort()).toEqual(['yakiri', 'yakiri-kansai']);
    for (const w of plan.userWrites) {
      expect(w.user.name).toBe('ミチザワ改');
      expect(w.user.previousNames).toEqual(['ミチザワ']);
      expect(w.user.sharedKey).toBe(SHARED_USER_KEY);
    }
    // イベント作成者は両支部
    expect(plan.eventWrites).toHaveLength(2);
    expect(plan.eventWrites.every((w) => w.event.createdBy === 'ミチザワ改')).toBe(true);
    // 台帳: 統括部の明細recipient・transfer target、関西の actor/target
    const byId = Object.fromEntries(plan.entryWrites.map((w) => [w.entry.id, w.entry]));
    expect(byId['y1'].items?.[0].recipient).toBe('ミチザワ改');
    expect(byId['y2'].target).toBe('ミチザワ改');
    expect(byId['y2'].actor).toBe('ミチザワ改');
    expect(byId['k1'].actor).toBe('ミチザワ改');
    expect(byId['k1'].target).toBe('ミチザワ改');
    // 共有カタログ: recipient と updatedBy の両方
    const sharedById = Object.fromEntries(plan.sharedItemWrites.map((i) => [i.id, i]));
    expect(sharedById['shared-1'].recipient).toBe('ミチザワ改');
    expect(sharedById['shared-2'].updatedBy).toBe('ミチザワ改');
    expect(sharedById['shared-2'].recipient).toBe('P');
  });

  it('相手支部が未初期化でもミチザワのレコードを新名で先に作る', () => {
    const ds = datasets();
    ds[0].users = []; // 統括部が未初期化
    const plan = planUserRename({
      mode: 'yakiri-kansai',
      target: seedUsers('yakiri-kansai')[0],
      newName: 'ミチザワ改',
      actor: 'ミチザワ改',
      now: 100,
      datasets: ds,
      sharedItems: [],
    });
    const yakiriWrite = plan.userWrites.find((w) => w.mode === 'yakiri');
    expect(yakiriWrite?.user.id).toBe('seed-yakiri-0');
    expect(yakiriWrite?.user.name).toBe('ミチザワ改');
    expect(yakiriWrite?.user.previousNames).toEqual(['ミチザワ']);
  });

  it('非共有ユーザー（P）の改名はレコードは自支部のみ、参照は両支部＋共有カタログへ伝播する', () => {
    const plan = planUserRename({
      mode: 'yakiri',
      target: seedUsers('yakiri')[1], // P
      newName: 'ピー',
      actor: 'ミチザワ',
      now: 100,
      datasets: datasets(),
      sharedItems,
    });
    expect(plan.userWrites).toHaveLength(1);
    expect(plan.userWrites[0].mode).toBe('yakiri');
    expect(plan.userWrites[0].user.name).toBe('ピー');
    // 統括部台帳の actor P、共有カタログの recipient/updatedBy P が書き換わる
    const byId = Object.fromEntries(plan.entryWrites.map((w) => [w.entry.id, w.entry]));
    expect(byId['y1'].actor).toBe('ピー');
    const sharedById = Object.fromEntries(plan.sharedItemWrites.map((i) => [i.id, i]));
    expect(sharedById['shared-2'].recipient).toBe('ピー');
    expect(sharedById['shared-1'].updatedBy).toBe('ピー');
    // 関西支部の台帳に P は居ないので書き換えなし
    expect(plan.entryWrites.some((w) => w.eventId === 'ev-k')).toBe(false);
  });

  it('maku の改名は maku 内だけに伝播し、共有カタログに触れない', () => {
    const plan = planUserRename({
      mode: 'maku',
      target: seedUsers('maku')[1], // Azusa
      newName: 'あずさ',
      actor: 'まもうな',
      now: 100,
      datasets: [
        {
          mode: 'maku',
          users: seedUsers('maku'),
          events: [
            { id: 'ev-m', name: 'C109', date: '2026-12-31', createdAt: 0, createdBy: 'Azusa' },
          ],
          itemsByEvent: {
            'ev-m': [
              {
                id: 'i1', name: '既刊', price: 500, stock: 1,
                recipient: 'Azusa', updatedAt: 0, updatedBy: 'Azusa',
              },
            ],
          },
          entriesByEvent: { 'ev-m': [] },
        },
      ],
      sharedItems,
    });
    expect(plan.userWrites).toHaveLength(1);
    expect(plan.sharedItemWrites).toHaveLength(0);
    expect(plan.itemWrites).toHaveLength(1);
    expect(plan.itemWrites[0].item.recipient).toBe('あずさ');
  });
});
