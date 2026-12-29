import { LedgerEntry, ModeId, SaleDiscount, SaleLine, normalizeArray } from './types';
import { authKey, requiresPassword } from './auth';

/**
 * Square Point of Sale API（モバイルWeb方式）連携。矢切モードのみ。
 * レジWebAppから金額を渡してSquare POSレジアプリへ遷移し、
 * コールバックURLへ戻ってきた結果で売上を記録する。
 * Square側に渡せるのは金額のみ（品目明細は台帳側に残る）。
 *
 * tenderはカード・電子マネーとQRの両方を同時指定し、Squareアプリ側で
 * 客が選ぶ（レジ側で手段を選ばせる意味がないため）。
 * tender名は公式 Mobile Web Technical Reference で確認済み:
 * - iOS: supported_tender_types の CREDIT_CARD（日本では電子マネー含む）と PAYPAY
 * - Android: com.squareup.pos.TENDER_CARD と com.squareup.pos.TENDER_PAYPAY
 *   （カンマ区切り）
 * （https://developer.squareup.com/docs/pos-api/web-technical-reference）
 */

/** 旧データ（squareTender付き売上）の履歴表示互換用。新規記録では使わない */
export type SquareTender = 'card' | 'qr';

export const SQUARE_TENDER_LABEL: Record<SquareTender, string> = {
  card: 'カード・電子マネー',
  qr: 'QRコード決済',
};

/**
 * コールバックURL固定値。Developer Console登録値と完全一致が必要なため、
 * 現在のページURL（デモ等のクエリ付き）ではなくこの値を使う。
 */
export const SQUARE_CALLBACK_URL = 'https://mamouna.net/Comiket-Register/';

/**
 * Square client_id（Application ID）の既定値。矢切側サークルのProduction用ID
 * （公開識別子のためハードコード可）。端末保存の設定値があればそちらを優先し、
 * 無ければこの定数を使う。
 */
export const DEFAULT_SQUARE_CLIENT_ID = 'sq0idp-3NshDcN3P8QHfsDrrLk7Ew';

/** client_id の保存キー（端末ごと。Developer Consoleで発行する公開ID） */
export const SQUARE_CLIENT_ID_KEY = 'comiket-register-square-client-id-v1';
/** 遷移前に保存する保留会計のキー */
export const SQUARE_PENDING_KEY = 'comiket-register-square-pending-v1';
/** 記録済みSquare取引ID（重複記録防止） */
export const SQUARE_PROCESSED_KEY = 'comiket-register-square-processed-v1';
/**
 * 遷移元タブの印（sessionStorage、タブ単位）。遷移前に保留会計IDを入れておき、
 * コールバック時に一致すれば同一タブ、無ければ別タブで開かれたとみなす。
 */
export const SQUARE_LAUNCH_MARK_KEY = 'comiket-register-square-launch-mark-v1';
/** 認証自動復元を許す保留会計の有効期限（遷移から60分） */
export const SQUARE_PENDING_TTL_MS = 60 * 60 * 1000;

export interface SquarePending {
  /** 保留会計ID（state / REQUEST_METADATA で照合する） */
  id: string;
  mode: ModeId;
  eventId: string;
  /** 操作ユーザー（ゲスト可） */
  user: string;
  lines: SaleLine[];
  /** 値引き後の支払金額（合計） */
  total: number;
  /** Squareで決済する額（一部Square。未設定の旧保留会計はtotal全額） */
  squareAmount?: number;
  /** 入力された値引き額（換算額。小計超過もあり得る） */
  discount?: number;
  discounts?: SaleDiscount[];
  createdAt: number;
  demo?: boolean;
}

export interface SquareCallbackResult {
  status: 'ok' | 'error';
  transactionId?: string;
  clientTransactionId?: string;
  errorCode?: string;
  errorDescription?: string;
  /** state / REQUEST_METADATA（保留会計ID） */
  state?: string;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadSquareClientId(storage: StorageLike | null = defaultStorage()): string {
  try {
    const saved = (storage?.getItem(SQUARE_CLIENT_ID_KEY) ?? '').trim();
    return saved || DEFAULT_SQUARE_CLIENT_ID;
  } catch {
    return DEFAULT_SQUARE_CLIENT_ID;
  }
}

/** Sandbox用client_id（sandbox-…）かどうか。本番決済には使えない */
export function isSandboxSquareClientId(clientId: string): boolean {
  return clientId.trim().startsWith('sandbox-');
}

export const SQUARE_SANDBOX_WARNING =
  'Sandbox用IDです。ProductionのApplication ID（sq0idp-…）を設定してください';

/** 「Squareアプリを開く」を有効にできるか（未設定・Sandbox用ID・デモ・0円は不可） */
export function canOpenSquareApp(
  clientId: string,
  opts: { demo: boolean; total: number },
): boolean {
  return clientId.trim() !== '' && !isSandboxSquareClientId(clientId) &&
    !opts.demo && opts.total > 0;
}

/**
 * 履歴画面で取消ボタンの枠を出す記録か（取消記録自体・取消済みは枠なし）。
 * Square経由の売上は枠だけ残してボタンを空白で隠す（レイアウト維持）。
 */
export function hasCancelSlot(
  entry: Pick<LedgerEntry, 'type'>,
  cancelled: boolean,
): boolean {
  return entry.type !== 'cancel' && !cancelled;
}

/** 取消ボタンを空白で隠すか（ゲスト、またはSquare経由の売上） */
export function isCancelButtonHidden(
  entry: Pick<LedgerEntry, 'paymentMethod'>,
  isGuest: boolean,
): boolean {
  // 一部SquareもSquare決済分を含むため取消不可（返金はSquare側）
  return isGuest || entry.paymentMethod === 'square' || entry.paymentMethod === 'mixed';
}

export function saveSquareClientId(
  clientId: string,
  storage: StorageLike | null = defaultStorage(),
): void {
  try {
    const v = clientId.trim();
    if (v) storage?.setItem(SQUARE_CLIENT_ID_KEY, v);
    else storage?.removeItem(SQUARE_CLIENT_ID_KEY);
  } catch { /* 保存できない環境では無視 */ }
}

export function saveSquarePending(
  pending: SquarePending,
  storage: StorageLike | null = defaultStorage(),
): void {
  try {
    storage?.setItem(SQUARE_PENDING_KEY, JSON.stringify(pending));
  } catch { /* ignore */ }
}

export function loadSquarePending(
  storage: StorageLike | null = defaultStorage(),
): SquarePending | null {
  try {
    const raw = storage?.getItem(SQUARE_PENDING_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as SquarePending;
    if (!p || typeof p.id !== 'string' || typeof p.eventId !== 'string' ||
        typeof p.user !== 'string' || typeof p.total !== 'number' ||
        !Array.isArray(p.lines) || p.lines.length === 0) return null;
    // 旧形式（tender付き）も読み込めるよう、手段フィールドは捨てる
    const { tender: _legacyTender, ...rest } = p as SquarePending & { tender?: unknown };
    return { ...rest, lines: normalizeArray<SaleLine>(p.lines) };
  } catch {
    return null;
  }
}

export function clearSquarePending(storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.removeItem(SQUARE_PENDING_KEY);
  } catch { /* ignore */ }
}

/** 一部Square決済済みマーカーのキー（決済後に現金残りの会計へ引き継ぐ） */
export const SQUARE_PAID_KEY = 'comiket-register-square-paid-v1';

export interface SquarePaid {
  /** 保留会計ID */
  pendingId: string;
  mode: ModeId;
  eventId: string;
  user: string;
  lines: SaleLine[];
  /** 合計（値引き後） */
  total: number;
  /** Squareで決済済みの額 */
  squareAmount: number;
  discount?: number;
  discounts?: SaleDiscount[];
  transactionId?: string;
  manual?: boolean;
  createdAt: number;
  demo?: boolean;
}

export function saveSquarePaid(
  paid: SquarePaid,
  storage: StorageLike | null = defaultStorage(),
): void {
  try {
    storage?.setItem(SQUARE_PAID_KEY, JSON.stringify(paid));
  } catch { /* ignore */ }
}

export function loadSquarePaid(
  storage: StorageLike | null = defaultStorage(),
): SquarePaid | null {
  try {
    const raw = storage?.getItem(SQUARE_PAID_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as SquarePaid;
    if (!p || typeof p.pendingId !== 'string' || typeof p.eventId !== 'string' ||
        typeof p.user !== 'string' || typeof p.total !== 'number' ||
        typeof p.squareAmount !== 'number' || !Array.isArray(p.lines)) return null;
    return { ...p, lines: normalizeArray<SaleLine>(p.lines) };
  } catch {
    return null;
  }
}

export function clearSquarePaid(storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.removeItem(SQUARE_PAID_KEY);
  } catch { /* ignore */ }
}

function defaultSessionStorage(): StorageLike | null {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
}

/** Squareアプリへ遷移する直前に、自タブへ保留会計IDの印を付ける */
export function markSquareLaunch(
  pendingId: string,
  storage: StorageLike | null = defaultSessionStorage(),
): void {
  try {
    storage?.setItem(SQUARE_LAUNCH_MARK_KEY, pendingId);
  } catch { /* ignore */ }
}

export function loadSquareLaunchMark(
  storage: StorageLike | null = defaultSessionStorage(),
): string | null {
  try {
    return storage?.getItem(SQUARE_LAUNCH_MARK_KEY) ?? null;
  } catch {
    return null;
  }
}

export function clearSquareLaunchMark(
  storage: StorageLike | null = defaultSessionStorage(),
): void {
  try {
    storage?.removeItem(SQUARE_LAUNCH_MARK_KEY);
  } catch { /* ignore */ }
}

/**
 * コールバックが遷移元と同一タブで開かれたか。
 * 別タブ（Squareアプリが新規タブでコールバックURLを開いた場合）は
 * sessionStorageの印が無いので false になる。
 */
export function isSameTabSquareCallback(
  pendingId: string,
  mark: string | null,
): boolean {
  return mark !== null && mark === pendingId;
}

/** 保留会計が期限切れか（createdAt不正も期限切れ扱い） */
export function isSquarePendingExpired(
  pending: Pick<SquarePending, 'createdAt'>,
  now: number = Date.now(),
): boolean {
  return !Number.isFinite(pending.createdAt) ||
    now - pending.createdAt > SQUARE_PENDING_TTL_MS;
}

/**
 * コールバック復帰時に復元する認証済みキー（モード＋ユーザー）。
 * 別タブで開かれると認証（メモリのみ）が無く毎回パスワード再入力になるため、
 * 有効期限内の保留会計がある場合だけ、そのモード・ユーザーで認証済みに戻す。
 * ゲスト（パスワード不要）・期限切れは null。通常リロードでは呼ばない。
 */
export function squareAuthRestoreKey(
  pending: Pick<SquarePending, 'mode' | 'user' | 'createdAt'>,
  now: number = Date.now(),
): string | null {
  if (!requiresPassword(pending.user)) return null;
  if (isSquarePendingExpired(pending, now)) return null;
  return authKey(pending.mode, pending.user);
}

/**
 * storageイベントが「別タブでSquare会計の記録が完了した」合図か。
 * 成功コールバックは記録・取引処理済みマークの後に保留会計を消すので、
 * 自タブが遷移させた保留会計（launchedId）が消えたことを完了とみなす。
 * エラー復帰では保留会計を消さないため、この合図は出ない
 * （元タブはカート維持・Square画面のまま再試行できる）。
 * 別の保留会計への差し替え（再試行）も完了ではない。
 */
export function isSquareCompletionStorageEvent(
  event: { key: string | null; oldValue: string | null; newValue: string | null },
  launchedId: string | null,
): boolean {
  if (!launchedId || event.key !== SQUARE_PENDING_KEY) return false;
  if (event.newValue !== null) return false;
  try {
    const old = event.oldValue ? JSON.parse(event.oldValue) as { id?: unknown } : null;
    return old?.id === launchedId;
  } catch {
    return false;
  }
}

/** 記録済み取引ID一覧（直近100件だけ保持） */
export function loadProcessedTransactionIds(
  storage: StorageLike | null = defaultStorage(),
): string[] {
  try {
    const raw = storage?.getItem(SQUARE_PROCESSED_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter((v) => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export function markTransactionProcessed(
  transactionId: string,
  storage: StorageLike | null = defaultStorage(),
): void {
  if (!transactionId) return;
  try {
    const ids = loadProcessedTransactionIds(storage);
    if (!ids.includes(transactionId)) ids.push(transactionId);
    storage?.setItem(SQUARE_PROCESSED_KEY, JSON.stringify(ids.slice(-100)));
  } catch { /* ignore */ }
}

export function isTransactionProcessed(
  transactionId: string | undefined,
  storage: StorageLike | null = defaultStorage(),
): boolean {
  if (!transactionId) return false;
  return loadProcessedTransactionIds(storage).includes(transactionId);
}

/** 保留会計からSquare売上エントリを作る（レジ金には入らない） */
export function buildSquareSaleEntry(
  pending: SquarePending,
  entryId: string,
  transactionId?: string,
): LedgerEntry {
  const squareAmount = pending.squareAmount ?? pending.total;
  return {
    id: entryId,
    type: 'sale',
    createdAt: Date.now(),
    actor: pending.user,
    items: pending.lines,
    total: pending.total,
    ...(pending.discount && pending.discount > 0 ? { discount: pending.discount } : {}),
    ...(pending.discounts && pending.discounts.length > 0
      ? { discounts: pending.discounts }
      : {}),
    received: {},
    change: {},
    paymentMethod: squareAmount >= pending.total ? 'square' : 'mixed',
    ...(squareAmount < pending.total ? { squareAmount } : {}),
    ...(transactionId ? { squareTransactionId: transactionId } : {}),
  };
}

export interface SquareRequest {
  clientId: string;
  callbackUrl: string;
  total: number;
  /** 保留会計ID（state / REQUEST_METADATA） */
  state: string;
  notes: string;
}

/** iOS: square-commerce-v1://payment/create?data=JSON */
export function buildSquareIosUrl(req: SquareRequest): string {
  const data = {
    amount_money: { amount: String(req.total), currency_code: 'JPY' },
    callback_url: req.callbackUrl,
    client_id: req.clientId,
    version: '1.3',
    state: req.state,
    notes: req.notes,
    options: {
      supported_tender_types: ['CREDIT_CARD', 'PAYPAY'],
      auto_return: true,
    },
  };
  return `square-commerce-v1://payment/create?data=${encodeURIComponent(JSON.stringify(data))}`;
}

/** Android: intent URL */
export function buildSquareAndroidUrl(req: SquareRequest): string {
  const tender = 'com.squareup.pos.TENDER_CARD,com.squareup.pos.TENDER_PAYPAY';
  const parts = [
    'intent:#Intent',
    'action=com.squareup.pos.action.CHARGE',
    'package=com.squareup',
    `S.browser_fallback_url=${req.callbackUrl}`,
    `S.com.squareup.pos.WEB_CALLBACK_URI=${req.callbackUrl}`,
    `S.com.squareup.pos.CLIENT_ID=${req.clientId}`,
    'S.com.squareup.pos.API_VERSION=v2.1',
    `i.com.squareup.pos.TOTAL_AMOUNT=${req.total}`,
    'S.com.squareup.pos.CURRENCY_CODE=JPY',
    `S.com.squareup.pos.TENDER_TYPES=${tender}`,
    `S.com.squareup.pos.REQUEST_METADATA=${req.state}`,
    `S.com.squareup.pos.NOTE=${encodeURIComponent(req.notes)}`,
    'end',
  ];
  return parts.join(';');
}

export function isIosDevice(userAgent: string): boolean {
  return /iPhone|iPad|iPod/.test(userAgent) ||
    (/Macintosh/.test(userAgent) && typeof navigator !== 'undefined' &&
      navigator.maxTouchPoints > 1);
}

export function buildSquareUrl(req: SquareRequest, userAgent: string): string {
  return isIosDevice(userAgent) ? buildSquareIosUrl(req) : buildSquareAndroidUrl(req);
}

/**
 * コールバックURLのクエリを解析する。Squareコールバックでなければ null。
 * iOS: data クエリにJSON（status/transaction_id/error_code/state）
 * Android: com.squareup.pos.* クエリ
 */
export function parseSquareCallback(search: string): SquareCallbackResult | null {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const data = params.get('data');
  if (data) {
    try {
      const obj = JSON.parse(data) as Record<string, unknown>;
      if (typeof obj.status !== 'string') return null;
      return {
        status: obj.status === 'ok' ? 'ok' : 'error',
        transactionId: typeof obj.transaction_id === 'string' ? obj.transaction_id : undefined,
        clientTransactionId:
          typeof obj.client_transaction_id === 'string' ? obj.client_transaction_id : undefined,
        errorCode: typeof obj.error_code === 'string' ? obj.error_code : undefined,
        state: typeof obj.state === 'string' ? obj.state : undefined,
      };
    } catch {
      return null;
    }
  }
  const prefix = 'com.squareup.pos.';
  const has = [...params.keys()].some((k) => k.startsWith(prefix));
  if (!has) return null;
  const errorCode = params.get(`${prefix}ERROR_CODE`) ?? undefined;
  const transactionId = params.get(`${prefix}SERVER_TRANSACTION_ID`) ?? undefined;
  const clientTransactionId = params.get(`${prefix}CLIENT_TRANSACTION_ID`) ?? undefined;
  return {
    status: errorCode ? 'error' : 'ok',
    transactionId,
    clientTransactionId,
    errorCode,
    errorDescription: params.get(`${prefix}ERROR_DESCRIPTION`) ?? undefined,
    state: params.get(`${prefix}REQUEST_METADATA`) ?? undefined,
  };
}

/** コールバック用クエリを取り除いたURL（demo指定は残す） */
export function stripSquareCallbackParams(url: string): string {
  const u = new URL(url);
  for (const key of [...u.searchParams.keys()]) {
    if (key === 'data' || key.startsWith('com.squareup.pos.')) {
      u.searchParams.delete(key);
    }
  }
  return u.toString();
}
