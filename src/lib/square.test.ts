import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SQUARE_CLIENT_ID,
  SQUARE_CALLBACK_URL,
  SquarePending,
  buildSquareAndroidUrl,
  buildSquareIosUrl,
  buildSquareSaleEntry,
  clearSquarePending,
  isTransactionProcessed,
  loadSquareClientId,
  loadSquarePending,
  markTransactionProcessed,
  parseSquareCallback,
  saveSquareClientId,
  saveSquarePending,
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
  tender: 'card',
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
    tender: 'card' as const,
    state: 'pending-1',
    notes: 'テスト',
  };
  it('コールバックURLは固定値', () => {
    expect(SQUARE_CALLBACK_URL).toBe('https://mamouna.net/Comiket-Register/');
  });
  it('iOS: CREDIT_CARD（電子マネー含む）でdata JSONを渡す', () => {
    const url = buildSquareIosUrl(req);
    expect(url.startsWith('square-commerce-v1://payment/create?data=')).toBe(true);
    const data = JSON.parse(decodeURIComponent(url.split('data=')[1]));
    expect(data.amount_money).toEqual({ amount: '2000', currency_code: 'JPY' });
    expect(data.callback_url).toBe(SQUARE_CALLBACK_URL);
    expect(data.client_id).toBe('sq0idp-test');
    expect(data.version).toBe('1.3');
    expect(data.state).toBe('pending-1');
    expect(data.options.supported_tender_types).toEqual(['CREDIT_CARD']);
  });
  it('iOS: QRはPAYPAY', () => {
    const url = buildSquareIosUrl({ ...req, tender: 'qr' });
    const data = JSON.parse(decodeURIComponent(url.split('data=')[1]));
    expect(data.options.supported_tender_types).toEqual(['PAYPAY']);
  });
  it('Android: intent URLでTENDER_CARD / TENDER_PAYPAY', () => {
    const card = buildSquareAndroidUrl(req);
    expect(card).toContain('action=com.squareup.pos.action.CHARGE');
    expect(card).toContain('package=com.squareup');
    expect(card).toContain(`S.com.squareup.pos.WEB_CALLBACK_URI=${SQUARE_CALLBACK_URL}`);
    expect(card).toContain('S.com.squareup.pos.CLIENT_ID=sq0idp-test');
    expect(card).toContain('S.com.squareup.pos.API_VERSION=v2.1');
    expect(card).toContain('i.com.squareup.pos.TOTAL_AMOUNT=2000');
    expect(card).toContain('S.com.squareup.pos.CURRENCY_CODE=JPY');
    expect(card).toContain('S.com.squareup.pos.TENDER_TYPES=com.squareup.pos.TENDER_CARD');
    expect(card).toContain('S.com.squareup.pos.REQUEST_METADATA=pending-1');
    expect(buildSquareAndroidUrl({ ...req, tender: 'qr' }))
      .toContain('S.com.squareup.pos.TENDER_TYPES=com.squareup.pos.TENDER_PAYPAY');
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
  it('client_idは端末保存を優先し、無ければ定数（初期値空）', () => {
    const st = memoryStorage();
    expect(DEFAULT_SQUARE_CLIENT_ID).toBe('');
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
    expect(squareSale.squareTender).toBe('card');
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
