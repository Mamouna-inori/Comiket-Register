import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SQUARE_CLIENT_ID,
  SQUARE_CALLBACK_URL,
  SQUARE_PENDING_KEY,
  SQUARE_PENDING_TTL_MS,
  SQUARE_SANDBOX_WARNING,
  SquarePending,
  buildSquareAndroidUrl,
  buildSquareIosUrl,
  buildSquareSaleEntry,
  canOpenSquareApp,
  clearSquareLaunchMark,
  clearSquarePending,
  hasCancelSlot,
  isCancelButtonHidden,
  isSameTabSquareCallback,
  isSandboxSquareClientId,
  isSquareCompletionStorageEvent,
  isSquarePendingExpired,
  isTransactionProcessed,
  loadSquareClientId,
  loadSquareLaunchMark,
  loadSquarePending,
  markSquareLaunch,
  markTransactionProcessed,
  parseSquareCallback,
  saveSquareClientId,
  saveSquarePending,
  squareAuthRestoreKey,
  stripSquareCallbackParams,
} from './square';
import { aggregate, ledgerToJournalCsv } from './ledger';
import { LedgerEntry, usesSquare } from './types';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
  };
}

const pending: SquarePending = {
  id: 'pending-1',
  mode: 'yakiri',
  eventId: 'ev1',
  user: 'ゲスト',
  lines: [{ itemId: 'a', name: '新刊', price: 1000, qty: 2, recipient: 'ミチザワ' }],
  total: 2000,
  createdAt: 0,
};

describe('Square対象モード', () => {
  it('矢切両支部のみでmakuは対象外', () => {
    expect(usesSquare('yakiri')).toBe(true);
    expect(usesSquare('yakiri-kansai')).toBe(true);
    expect(usesSquare('maku')).toBe(false);
  });
});

describe('Square遷移URL生成', () => {
  const req = {
    clientId: 'sq0idp-test',
    callbackUrl: SQUARE_CALLBACK_URL,
    total: 2000,
    state: 'pending-1',
    notes: 'テスト',
  };
  it('コールバックURLは固定値', () => {
    expect(SQUARE_CALLBACK_URL).toBe('https://mamouna.net/Comiket-Register/');
  });
  it('iOS: CREDIT_CARD（電子マネー含む）とPAYPAY両方指定でdata JSONを渡す', () => {
    const url = buildSquareIosUrl(req);
    expect(url.startsWith('square-commerce-v1://payment/create?data=')).toBe(true);
    const data = JSON.parse(decodeURIComponent(url.split('data=')[1]));
    expect(data.amount_money).toEqual({ amount: '2000', currency_code: 'JPY' });
    expect(data.callback_url).toBe(SQUARE_CALLBACK_URL);
    expect(data.client_id).toBe('sq0idp-test');
    expect(data.version).toBe('1.3');
    expect(data.state).toBe('pending-1');
    expect(data.options.supported_tender_types).toEqual(['CREDIT_CARD', 'PAYPAY']);
  });
  it('Android: intent URLでTENDER_CARDとTENDER_PAYPAY両方指定', () => {
    const card = buildSquareAndroidUrl(req);
    expect(card).toContain('action=com.squareup.pos.action.CHARGE');
    expect(card).toContain('package=com.squareup');
    expect(card).toContain(`S.com.squareup.pos.WEB_CALLBACK_URI=${SQUARE_CALLBACK_URL}`);
    expect(card).toContain('S.com.squareup.pos.CLIENT_ID=sq0idp-test');
    expect(card).toContain('S.com.squareup.pos.API_VERSION=v2.1');
    expect(card).toContain('i.com.squareup.pos.TOTAL_AMOUNT=2000');
    expect(card).toContain('S.com.squareup.pos.CURRENCY_CODE=JPY');
    expect(card).toContain(
      'S.com.squareup.pos.TENDER_TYPES=com.squareup.pos.TENDER_CARD,com.squareup.pos.TENDER_PAYPAY',
    );
    expect(card).toContain('S.com.squareup.pos.REQUEST_METADATA=pending-1');
  });
});

describe('Squareコールバック解析', () => {
  it('iOS成功（data JSON）', () => {
    const data = encodeURIComponent(JSON.stringify({
      status: 'ok', transaction_id: 'tx1', client_transaction_id: 'ctx1', state: 'pending-1',
    }));
    expect(parseSquareCallback(`?data=${data}`)).toEqual({
      status: 'ok', transactionId: 'tx1', clientTransactionId: 'ctx1',
      errorCode: undefined, state: 'pending-1',
    });
  });
  it('iOSキャンセル', () => {
    const data = encodeURIComponent(JSON.stringify({
      status: 'error', error_code: 'payment_canceled', state: 'pending-1',
    }));
    const r = parseSquareCallback(`?data=${data}`);
    expect(r?.status).toBe('error');
    expect(r?.errorCode).toBe('payment_canceled');
  });
  it('Android成功/エラー', () => {
    const ok = parseSquareCallback(
      '?com.squareup.pos.SERVER_TRANSACTION_ID=tx2&com.squareup.pos.REQUEST_METADATA=pending-1',
    );
    expect(ok?.status).toBe('ok');
    expect(ok?.transactionId).toBe('tx2');
    expect(ok?.state).toBe('pending-1');
    const err = parseSquareCallback(
      '?com.squareup.pos.ERROR_CODE=TRANSACTION_CANCELED&com.squareup.pos.ERROR_DESCRIPTION=canceled',
    );
    expect(err?.status).toBe('error');
    expect(err?.errorCode).toBe('TRANSACTION_CANCELED');
  });
  it('通常URLはnull、処理後クエリ除去でdemoは残る', () => {
    expect(parseSquareCallback('?demo=1')).toBeNull();
    expect(stripSquareCallbackParams(
      'https://mamouna.net/Comiket-Register/?demo=1&data=%7B%7D&com.squareup.pos.ERROR_CODE=X',
    )).toBe('https://mamouna.net/Comiket-Register/?demo=1');
  });
});

describe('保留会計・client_id・重複防止', () => {
  it('保留会計を保存・復元・消去できる', () => {
    const st = memoryStorage();
    saveSquarePending(pending, st);
    expect(loadSquarePending(st)).toEqual(pending);
    clearSquarePending(st);
    expect(loadSquarePending(st)).toBeNull();
  });
  it('旧形式保留会計（tender付き）も読み込め、手段は捨てられる', () => {
    const st = memoryStorage();
    st.setItem(
      'comiket-register-square-pending-v1',
      JSON.stringify({ ...pending, tender: 'qr' }),
    );
    expect(loadSquarePending(st)).toEqual(pending);
  });
  it('client_idは端末保存を優先し、無ければ定数（Production用ID）', () => {
    const st = memoryStorage();
    expect(DEFAULT_SQUARE_CLIENT_ID).toMatch(/^sq0idp-/);
    expect(loadSquareClientId(st)).toBe(DEFAULT_SQUARE_CLIENT_ID);
    saveSquareClientId(' sq0idp-saved ', st);
    expect(loadSquareClientId(st)).toBe('sq0idp-saved');
    saveSquareClientId('', st);
    expect(loadSquareClientId(st)).toBe(DEFAULT_SQUARE_CLIENT_ID);
  });
  it('取引IDで重複記録を防げる', () => {
    const st = memoryStorage();
    expect(isTransactionProcessed('tx1', st)).toBe(false);
    markTransactionProcessed('tx1', st);
    expect(isTransactionProcessed('tx1', st)).toBe(true);
    expect(isTransactionProcessed(undefined, st)).toBe(false);
  });
});

describe('Square売上の台帳集計', () => {
  const squareSale: LedgerEntry = buildSquareSaleEntry(pending, 'sale-1', 'tx1');
  it('エントリはレジ金に入らない形（received/change空）', () => {
    expect(squareSale.paymentMethod).toBe('square');
    expect(squareSale.squareTransactionId).toBe('tx1');
    expect(squareSale.squareTender).toBeUndefined();
    expect(squareSale.received).toEqual({});
    expect(squareSale.change).toEqual({});
  });
  it('ドロワー不変・現金配分から分離・Square分を別集計', () => {
    const entries: LedgerEntry[] = [
      {
        id: 'r1', type: 'reserve', createdAt: 0, actor: 'ミチザワ',
        target: 'ミチザワ', counts: { '1000': 5 },
      },
      {
        id: 'c1', type: 'sale', createdAt: 0, actor: 'ミチザワ',
        items: [{ itemId: 'b', name: '既刊', price: 500, qty: 1, recipient: 'ミチザワ' }],
        total: 500, received: { '500': 1 }, change: {}, paymentMethod: 'cash',
      },
      squareSale,
    ];
    const agg = aggregate(entries, ['ミチザワ']);
    // レジ金は準備金5000+現金売上500のみ。Square2000は入らない
    expect(agg.drawerTotal).toBe(5500);
    expect(agg.totalSales).toBe(2500);
    expect(agg.squareTotal).toBe(2000);
    expect(agg.squareCount).toBe(1);
    const u = agg.users['ミチザワ'];
    expect(u.sales).toBe(2500);
    expect(u.squareSales).toBe(2000);
    // 現金配分 = 準備金5000 + 現金売上500（Square分を含めない）
    expect(u.allocation).toBe(5500);
    expect(u.withdrawable).toBe(5500);
    expect(u.allocation).toBe(agg.drawerTotal);
  });
  it('複式簿記CSVはSquare売上を借方「未収金」で出す', () => {
    const csv = ledgerToJournalCsv([squareSale], { modeLabel: '矢切', eventName: 'C109' });
    expect(csv).toContain('未収金,2000,売上高,2000');
    expect(csv).not.toContain('現金,2000,売上高');
  });
  it('旧データ（paymentMethod無し）は現金扱い', () => {
    const legacy: LedgerEntry = {
      id: 'old', type: 'sale', createdAt: 0, actor: 'ミチザワ',
      items: [{ itemId: 'a', name: '新刊', price: 1000, qty: 1, recipient: 'ミチザワ' }],
      total: 1000, received: { '1000': 1 }, change: {},
    };
    const agg = aggregate([legacy], ['ミチザワ']);
    expect(agg.drawerTotal).toBe(1000);
    expect(agg.squareTotal).toBe(0);
    expect(agg.users['ミチザワ'].allocation).toBe(1000);
  });
});

describe('Sandbox用client_id警告・遷移無効化', () => {
  it('sandbox-で始まる値を判定する（前後空白許容）', () => {
    expect(isSandboxSquareClientId('sandbox-sq0idb-xxxx')).toBe(true);
    expect(isSandboxSquareClientId(' sandbox-sq0idb-xxxx ')).toBe(true);
    expect(isSandboxSquareClientId('sq0idp-xxxx')).toBe(false);
    expect(isSandboxSquareClientId('')).toBe(false);
  });
  it('警告文はProduction ID設定を促す', () => {
    expect(SQUARE_SANDBOX_WARNING).toBe(
      'Sandbox用IDです。ProductionのApplication ID（sq0idp-…）を設定してください');
  });
  it('Sandbox用IDではSquareアプリを開けない', () => {
    expect(canOpenSquareApp('sandbox-sq0idb-xxxx', { demo: false, total: 1000 })).toBe(false);
    expect(canOpenSquareApp('sq0idp-xxxx', { demo: false, total: 1000 })).toBe(true);
    expect(canOpenSquareApp('', { demo: false, total: 1000 })).toBe(false);
    expect(canOpenSquareApp('sq0idp-xxxx', { demo: true, total: 1000 })).toBe(false);
    expect(canOpenSquareApp('sq0idp-xxxx', { demo: false, total: 0 })).toBe(false);
  });
});

describe('履歴の取消ボタン表示', () => {
  it('Square経由の売上は取消ボタンを空白で隠す（枠は残る）', () => {
    const e = { type: 'sale' as const, paymentMethod: 'square' as const };
    expect(hasCancelSlot(e, false)).toBe(true);
    expect(isCancelButtonHidden(e, false)).toBe(true);
  });
  it('現金売上・入出金等は現行通り取消可', () => {
    expect(isCancelButtonHidden({ paymentMethod: 'cash' }, false)).toBe(false);
    expect(isCancelButtonHidden({}, false)).toBe(false);
    expect(hasCancelSlot({ type: 'reserve' }, false)).toBe(true);
    expect(hasCancelSlot({ type: 'withdraw' }, false)).toBe(true);
  });
  it('ゲストは従来通り隠れ、取消記録・取消済みは枠なし', () => {
    expect(isCancelButtonHidden({ paymentMethod: 'cash' }, true)).toBe(true);
    expect(hasCancelSlot({ type: 'cancel' }, false)).toBe(false);
    expect(hasCancelSlot({ type: 'sale' }, true)).toBe(false);
  });
});

describe('コールバック復帰時の認証自動復元', () => {
  const now = 1_700_000_000_000;
  const base = { mode: 'yakiri' as const, user: 'ミチザワ', createdAt: now - 60_000 };
  it('期限内の保留会計ならモード＋ユーザーの認証キーを返す', () => {
    expect(squareAuthRestoreKey(base, now)).toBe('yakiri:ミチザワ');
    expect(squareAuthRestoreKey(
      { ...base, mode: 'yakiri-kansai' as const }, now,
    )).toBe('yakiri-kansai:ミチザワ');
  });
  it('ゲストはパスワード不要なので復元しない', () => {
    expect(squareAuthRestoreKey({ ...base, user: 'ゲスト' }, now)).toBeNull();
  });
  it('期限切れ（60分超）・createdAt不正は復元しない', () => {
    expect(squareAuthRestoreKey(
      { ...base, createdAt: now - SQUARE_PENDING_TTL_MS - 1 }, now,
    )).toBeNull();
    expect(squareAuthRestoreKey(
      { ...base, createdAt: now - SQUARE_PENDING_TTL_MS }, now,
    )).toBe('yakiri:ミチザワ');
    expect(squareAuthRestoreKey({ ...base, createdAt: NaN }, now)).toBeNull();
    expect(isSquarePendingExpired({ createdAt: now }, now)).toBe(false);
    expect(isSquarePendingExpired({ createdAt: now - SQUARE_PENDING_TTL_MS - 1 }, now)).toBe(true);
  });
});

describe('同一タブ判定（sessionStorageの印）', () => {
  it('印を付けて読み戻し・消去できる', () => {
    const st = memoryStorage();
    expect(loadSquareLaunchMark(st)).toBeNull();
    markSquareLaunch('pending-1', st);
    expect(loadSquareLaunchMark(st)).toBe('pending-1');
    clearSquareLaunchMark(st);
    expect(loadSquareLaunchMark(st)).toBeNull();
  });
  it('印が保留会計IDと一致すれば同一タブ、無ければ別タブ', () => {
    expect(isSameTabSquareCallback('pending-1', 'pending-1')).toBe(true);
    expect(isSameTabSquareCallback('pending-1', null)).toBe(false);
    expect(isSameTabSquareCallback('pending-1', 'pending-2')).toBe(false);
  });
});

describe('別タブ完了検知（storageイベント）', () => {
  const oldValue = JSON.stringify({ ...pending, id: 'pending-1' });
  it('自タブが遷移させた保留会計が消えたら完了', () => {
    expect(isSquareCompletionStorageEvent(
      { key: SQUARE_PENDING_KEY, oldValue, newValue: null }, 'pending-1',
    )).toBe(true);
  });
  it('エラー復帰（保留会計が残る）では完了にならない', () => {
    // エラー時は保留会計を消さないためイベント自体が出ないが、
    // 差し替え（再試行で新しい保留会計）も完了ではない
    expect(isSquareCompletionStorageEvent(
      { key: SQUARE_PENDING_KEY, oldValue, newValue: oldValue }, 'pending-1',
    )).toBe(false);
  });
  it('別会計の消去・無関係キー・遷移させていないタブでは完了にならない', () => {
    expect(isSquareCompletionStorageEvent(
      { key: SQUARE_PENDING_KEY, oldValue, newValue: null }, 'pending-2',
    )).toBe(false);
    expect(isSquareCompletionStorageEvent(
      { key: 'other-key', oldValue, newValue: null }, 'pending-1',
    )).toBe(false);
    expect(isSquareCompletionStorageEvent(
      { key: SQUARE_PENDING_KEY, oldValue, newValue: null }, null,
    )).toBe(false);
    expect(isSquareCompletionStorageEvent(
      { key: SQUARE_PENDING_KEY, oldValue: '壊れたJSON', newValue: null }, 'pending-1',
    )).toBe(false);
    expect(isSquareCompletionStorageEvent(
      { key: SQUARE_PENDING_KEY, oldValue: null, newValue: null }, 'pending-1',
    )).toBe(false);
  });
});
