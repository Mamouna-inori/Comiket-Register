export const DENOMINATIONS = [10000, 5000, 2000, 1000, 500, 100, 50, 10, 5, 1] as const;
export type Denomination = (typeof DENOMINATIONS)[number];

/** ゲストユーザー名（登録不要。予備金追加・出金等の現金入出金は不可） */
export const GUEST_NAME = 'ゲスト';
/** 金種 -> 枚数。キーは文字列化した金種（Firebase のキー制約に合わせる） */
export type Counts = Record<string, number>;

export type ModeId = 'maku' | 'yakiri' | 'yakiri-kansai' | 'hasshahyo';

export const MODES: Record<ModeId, { label: string; users: string[] }> = {
  maku: { label: 'まくｩｻｧゴハまもLaboのLED奇想録所', users: ['まもうな', 'Azusa', '方向幕量産者', 'TS583'] },
  // まもうな・Azusa・方向幕量産者は maku と共有ユーザー（委託頒布のため統括部にも属する）
  yakiri: { label: '矢切ディスカッション統括部', users: ['ミチザワ', 'P', 'ひかみな', 'レイラー', 'まもうな', 'Azusa', '方向幕量産者'] },
  // 関西支部はミチザワのみ初期登録。他の支部ユーザーはユーザー追加で足す
  'yakiri-kansai': { label: '矢切ディスカッション関西支部', users: ['ミチザワ'] },
  // 発車標少女（2026-12-27追加）: 初期ユーザー無し。後からアプリ内で追加する
  // （ゲストは使える）。頒布物・値引き登録はイベントごと、Squareは使わない
  hasshahyo: { label: '発車標少女', users: [] },
};

/**
 * 矢切ディスカッションの支部グループ。統括部と関西支部は
 * 頒布物一覧（共有カタログ）とユーザー「ミチザワ」を共有し、
 * イベント・台帳・レジ金・精算は支部ごとに分離する。
 */
export const YAKIRI_MODES: ModeId[] = ['yakiri', 'yakiri-kansai'];

/** 頒布物の共有カタログを使うモードか（統括部・関西支部） */
export function usesSharedCatalog(mode: ModeId): boolean {
  return YAKIRI_MODES.includes(mode);
}

/** Square決済（Point of Sale API連携）を使えるモードか（矢切両支部のみ） */
export function usesSquare(mode: ModeId): boolean {
  return YAKIRI_MODES.includes(mode);
}

export const ALL_MODES: ModeId[] = ['maku', 'yakiri', 'yakiri-kansai', 'hasshahyo'];

/**
 * 改名の参照伝播が及ぶモード群。共有ユーザー・委託頒布・モード間受け渡しにより
 * どのモードの台帳・頒布物にも他モードのユーザー名が現れ得るため、全モードに伝播させる。
 */
export function siblingModes(_mode: ModeId): ModeId[] {
  return [...ALL_MODES];
}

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
  /**
   * モード間で同一人物として共有するユーザーのキー
   * （ミチザワ: 統括部⇔関西支部、まもうな/Azusa/方向幕量産者: maku⇔統括部）。
   * 共有先モードのレコードに同じ値が入り、改名は全てへ伝播する。
   */
  sharedKey?: string;
  /**
   * そのモードから除外された墓標レコード。物理削除すると初期ユーザー補完で
   * 復活するため、除外はこの印で表す。台帳・頒布物の名前参照は残り、
   * 集計は保存ユーザー∪台帳出現名で行うため金額は消えない。
   */
  excluded?: boolean;
  /**
   * ユーザーアーカイブ（削除の代替）。全モードから除外され、
   * ユーザー選択・受取人選択等に出なくなる。台帳・頒布物の名前参照と
   * 集計・精算の金額は残る。復帰時は archivedFromModes の所属を復元する。
   */
  archived?: boolean;
  /** アーカイブ前の所属モード（復帰時の復元先） */
  archivedFromModes?: string[];
}

export interface EventInfo {
  id: string;
  name: string;
  date: string; // YYYY-MM-DD
  createdAt: number;
  createdBy: string;
  archived?: boolean;
}

/** セット頒布物の構成品（既存の単品頒布物×数量） */
export interface ItemComponent {
  itemId: string;
  qty: number;
}

/** 支払い制限の種別。'no-square'=Square不可、'no-cash'=現金不可 */
export type PaymentRestriction = 'no-square' | 'no-cash';

export interface Item {
  id: string;
  name: string;
  price: number;
  /** null = 無制限。セットは構成品の残在庫から算出するため常に null で保存する */
  stock: number | null;
  /**
   * 売上受取人の先頭（既存データ互換・表示フォールバック用）。
   * 単品: 売上受取人。セット: 構成品価格が全て0円で価格比按分できない
   * 場合の受取人（フォールバック）。通常のセット売上は構成品価格比で
   * 各構成品の受取人へ按分される。
   */
  recipient: string;
  /**
   * 売上受取人（複数選択可、均等按分）。未設定の既存データは
   * recipient 1人として読み込む（itemRecipients 参照）。
   */
  recipients?: string[];
  /** 'set'=セット頒布物、'discount'=値引き登録。未設定は単品（既存データ互換） */
  kind?: 'set' | 'discount' | 'payment-restriction';
  /**
   * 値引き登録（kind='discount'）の適用対象頒布物ID。
   * 未設定・空は全頒布物が対象。BayCityLine分除外等は対象を絞って表現する。
   * 値引き登録自体は頒布物と同じ場所（共有カタログ／イベント別）に保存し、
   * price=0・stock=null・recipient=登録者で記録する。
   */
  discountItemIds?: string[];
  /**
   * 支払い制限（2026-12-29）。'no-square'=Square不可（現金のみ）、
   * 'no-cash'=現金不可（Squareのみ）。未設定は制限なし。
   * 品目側フラグが単一の真実で、支払い制限登録（kind='payment-restriction'）は
   * 対象品目へ一括適用するための登録。登録レコードでは種別として使う。
   */
  paymentRestriction?: PaymentRestriction;
  /** 支払い制限登録（kind='payment-restriction'）の対象品目ID */
  restrictionItemIds?: string[];
  /**
   * バリエーション（2026-12-29）。同一グループの品目をレジ画面で1項目に
   * 集約し、専用選択画面で軸1（営業所等）×軸2（色等）の組み合わせを選ぶ。
   * 売上・在庫・配分は従来通り個別品目単位。グループ名が空なら通常品目。
   * 軸2が空の品目は単一バリエーション（色なし等）として扱う。
   */
  variationGroup?: string;
  variationAxis1Name?: string;
  variationAxis1?: string;
  variationAxis2Name?: string;
  variationAxis2?: string;
  /** セットの構成品（単品では未設定） */
  components?: ItemComponent[];
  archived?: boolean;
  updatedAt: number;
  updatedBy: string;
}

export function isSetItem(item: Item): boolean {
  return item.kind === 'set';
}

export function isDiscountItem(item: Item): boolean {
  return item.kind === 'discount';
}

export function isPaymentRestrictionItem(item: Item): boolean {
  return item.kind === 'payment-restriction';
}

/** 支払い制限の表示名（未設定は「制限なし」） */
export function paymentRestrictionLabel(r: PaymentRestriction | undefined): string {
  return r === 'no-square' ? 'Square不可' : r === 'no-cash' ? '現金不可' : '制限なし';
}

/**
 * 値引き適用対象の選択状態（C07AG）。
 * 保存表現は従来通り: 全頒布物対象は discountItemIds 未設定・空、
 * 個別対象は選択ID配列。設定画面では全適用時も個別行を全て選択状態にし、
 * 個別を1つ外すと全適用は解除、個別を全部選ぶと全適用として扱う。
 */
export function discountTargetsAll(candidateIds: string[], selectedIds: string[]): boolean {
  return candidateIds.length > 0 && candidateIds.every((id) => selectedIds.includes(id));
}

export function discountTargetSelection(
  candidateIds: string[],
  storedIds: string[] | undefined,
): { all: boolean; ids: string[] } {
  const stored = storedIds ?? [];
  if (stored.length === 0) return { all: true, ids: [...candidateIds] };
  return { all: discountTargetsAll(candidateIds, stored), ids: [...stored] };
}

export function toggleDiscountTarget(selectedIds: string[], id: string): string[] {
  return selectedIds.includes(id)
    ? selectedIds.filter((x) => x !== id)
    : [...selectedIds, id];
}

/** 受取人リストの正規化（文字列のみ・重複除去・空除去） */
export function normalizeRecipients(value: unknown): string[] {
  const out: string[] = [];
  for (const v of normalizeArray<unknown>(value)) {
    if (typeof v === 'string' && v && !out.includes(v)) out.push(v);
  }
  return out;
}

/**
 * 頒布物の売上受取人一覧。recipients があればそれを、
 * 無ければ従来の単一 recipient を1人として返す（既存データ互換）。
 */
export function itemRecipients(item: Pick<Item, 'recipient' | 'recipients'>): string[] {
  const list = normalizeRecipients(item.recipients);
  if (list.length > 0) return list;
  return item.recipient ? [item.recipient] : [];
}

/** 明細・構成品スナップショットの受取人一覧（既存データ互換） */
export function lineRecipients(
  line: Pick<SaleLine, 'recipient' | 'recipients'>,
): string[] {
  const list = normalizeRecipients(line.recipients);
  if (list.length > 0) return list;
  return line.recipient ? [line.recipient] : [];
}

/** RTDB は配列をオブジェクト化して返す場合があるため配列系フィールドを正規化する */
export function normalizeArray<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(([, v]) => v as T);
  }
  return [];
}

export function normalizeComponents(value: unknown): ItemComponent[] {
  const merged = new Map<string, number>();
  for (const c of normalizeArray<ItemComponent>(value)) {
    if (!c || typeof c.itemId !== 'string' || !c.itemId) continue;
    const qty = Math.trunc(Number(c.qty));
    if (!Number.isFinite(qty) || qty <= 0) continue;
    merged.set(c.itemId, (merged.get(c.itemId) ?? 0) + qty);
  }
  return [...merged.entries()].map(([itemId, qty]) => ({ itemId, qty }));
}

/**
 * RTDB から読んだ頒布物の正規化。
 * RTDB は null の子ノードを保存しない（set で stock:null を書くと
 * フィールド自体が消える）ため、無制限（stock=null）で保存した頒布物は
 * 読み戻すと stock が undefined になる。欠落＝無制限として null に戻す。
 * （これをしないと編集画面で在庫無制限がOFFに戻り、残在庫が NaN になる）
 */
export function normalizeItem(item: Item): Item {
  const stock = (item as { stock?: unknown }).stock;
  const components = normalizeComponents(
    (item as { components?: unknown }).components,
  );
  const isDiscount = item.kind === 'discount';
  const isRestrictionDef = item.kind === 'payment-restriction';
  const paymentRestriction =
    item.paymentRestriction === 'no-square' || item.paymentRestriction === 'no-cash'
      ? item.paymentRestriction
      : undefined;
  const restrictionItemIds = normalizeRecipients(
    (item as { restrictionItemIds?: unknown }).restrictionItemIds,
  );
  const isSet = !isDiscount && !isRestrictionDef && (item.kind === 'set' || components.length > 0);
  const discountItemIds = normalizeRecipients(
    (item as { discountItemIds?: unknown }).discountItemIds,
  );
  const recipients = normalizeRecipients(
    (item as { recipients?: unknown }).recipients,
  );
  const vstr = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const variationGroup = isDiscount || isRestrictionDef ? undefined : vstr(item.variationGroup);
  return {
    ...item,
    variationGroup,
    variationAxis1Name: variationGroup ? vstr(item.variationAxis1Name) : undefined,
    variationAxis1: variationGroup ? vstr(item.variationAxis1) : undefined,
    variationAxis2Name: variationGroup ? vstr(item.variationAxis2Name) : undefined,
    variationAxis2: variationGroup ? vstr(item.variationAxis2) : undefined,
    recipient: recipients[0] ?? item.recipient,
    ...(recipients.length > 0 ? { recipients } : { recipients: undefined }),
    stock: typeof stock === 'number' && Number.isFinite(stock) ? stock : null,
    ...(isDiscount
      ? {
          kind: 'discount' as const,
          components: undefined,
          paymentRestriction: undefined,
          restrictionItemIds: undefined,
          ...(discountItemIds.length > 0 ? { discountItemIds } : { discountItemIds: undefined }),
        }
      : isRestrictionDef
        ? {
            kind: 'payment-restriction' as const,
            components: undefined,
            discountItemIds: undefined,
            paymentRestriction,
            ...(restrictionItemIds.length > 0
              ? { restrictionItemIds }
              : { restrictionItemIds: undefined }),
          }
        : isSet
          ? {
              kind: 'set' as const, components, discountItemIds: undefined,
              paymentRestriction, restrictionItemIds: undefined,
            }
          : {
              kind: undefined, components: undefined, discountItemIds: undefined,
              paymentRestriction, restrictionItemIds: undefined,
            }),
  };
}

/** バリエーション情報（グループ名が無ければ null） */
export interface VariationInfo {
  group: string;
  axis1Name: string;
  axis1: string;
  axis2Name: string;
  axis2: string;
}

export function itemVariation(item: Item): VariationInfo | null {
  const group = item.variationGroup?.trim();
  if (!group || isDiscountItem(item)) return null;
  return {
    group,
    axis1Name: item.variationAxis1Name?.trim() || '種類',
    axis1: item.variationAxis1?.trim() ?? '',
    axis2Name: item.variationAxis2Name?.trim() || '色・種類',
    axis2: item.variationAxis2?.trim() ?? '',
  };
}

export type RegisterEntry =
  | { kind: 'item'; item: Item }
  | { kind: 'group'; group: string; items: Item[] };

/** レジ画面の表示単位。同一バリエーショングループは初出位置で1項目に集約する */
export function registerEntries(items: Item[]): RegisterEntry[] {
  const out: RegisterEntry[] = [];
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    const v = itemVariation(item);
    if (!v) { out.push({ kind: 'item', item }); continue; }
    const existing = groups.get(v.group);
    if (existing) { existing.push(item); continue; }
    const list = [item];
    groups.set(v.group, list);
    out.push({ kind: 'group', group: v.group, items: list });
  }
  return out;
}

/** グループ内の軸値一覧（初出順。空値は含めない） */
export function variationAxisValues(items: Item[], axis: 1 | 2): string[] {
  const out: string[] = [];
  for (const item of items) {
    const v = itemVariation(item);
    const value = axis === 1 ? v?.axis1 : v?.axis2;
    if (value && !out.includes(value)) out.push(value);
  }
  return out;
}

/** 軸1×軸2の組み合わせに対応する品目（存在しなければ null） */
export function findVariationItem(items: Item[], axis1: string, axis2: string): Item | null {
  return items.find((item) => {
    const v = itemVariation(item);
    return v !== null && v.axis1 === axis1 && v.axis2 === axis2;
  }) ?? null;
}

/** バリエーション複数選択の確定: 選んだ組み合わせを各1個カートへ加算する */
export function addVariationSelection(
  cart: Record<string, number>, items: Item[],
): Record<string, number> {
  const next = { ...cart };
  for (const item of items) next[item.id] = (next[item.id] ?? 0) + 1;
  return next;
}

/** セット販売時の構成品スナップショット（在庫消費と按分の根拠） */
export interface SaleLineComponent {
  itemId: string;
  name: string;
  /** セット1点あたりの構成数量 */
  qty: number;
  /** 受取人の先頭（既存データ互換） */
  recipient: string;
  /** 受取人一覧（複数時は構成品分を均等按分） */
  recipients?: string[];
  /** 構成品の単価（会計時点） */
  price: number;
  /** セット1点あたり、この構成品へ按分された金額 */
  amount: number;
}

/** 1点あたりの受取人別按分額（合計は価格と一致。単品の複数受取人でも使う） */
export interface SaleAllocation {
  recipient: string;
  amount: number;
}

export interface SaleLine {
  itemId: string;
  name: string;
  price: number;
  qty: number;
  /** 受取人の先頭（既存データ互換） */
  recipient: string;
  /** 受取人一覧（複数選択時。単一時は未設定でもよい） */
  recipients?: string[];
  /** セットの場合のみ: 構成品スナップショット */
  components?: SaleLineComponent[];
  /** 受取人別按分（1点あたり。セット、または単品の複数受取人時） */
  allocations?: SaleAllocation[];
  /** 支払い制限のスナップショット（会計時点。配分・履歴の根拠） */
  paymentRestriction?: PaymentRestriction;
}

/** 会計に適用した値引き1件（登録値引きのスナップショット） */
export interface SaleDiscount {
  /** 値引き登録ID（旧形式・未登録の場合は未設定） */
  discountId?: string;
  name: string;
  /** 入力された値引き額（換算額。適用対象小計を超える場合がある） */
  amount: number;
  /** 実際に差し引かれた額（適用対象の残額まで。超過分は釣銭なしで切り捨て） */
  applied: number;
  /** 適用対象頒布物ID（未設定・空は全頒布物） */
  itemIds?: string[];
}

export type EntryType =
  | 'reserve'
  | 'sale'
  | 'withdraw'
  | 'adjust'
  | 'cancel'
  // モード間受け渡し（任意のモード間ペア）。送出・受入のペアで記録する
  | 'transfer-out'
  | 'transfer-in';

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
  /** 値引き後の支払金額（max(0, 小計 - discount)。換算額が小計を超えても釣銭は出ない） */
  total?: number;
  /** 入力された値引き額の合計（換算額。小計超過もあり得る。未設定の既存データは0扱い） */
  discount?: number;
  /** 適用した値引きの内訳（名前・入力額・実差引額・適用対象） */
  discounts?: SaleDiscount[];
  received?: Counts;
  change?: Counts;
  /**
   * 支払方法。未設定の既存データは現金扱い。
   * 'square' はSquare決済（矢切モードのみ）で、レジ金には入らないため
   * received/change は空。売上配分（受取人按分）は現金と同じ。
   */
  paymentMethod?: 'cash' | 'square' | 'mixed';
  /**
   * Squareで決済した額（一部Square='mixed'のとき。現金分=total-squareAmount）。
   * 'square'（全額Square）の既存データは未設定で total 全額がSquare分。
   */
  squareAmount?: number;
  /** Square取引ID（コールバック成功時。手動記録時は未設定） */
  squareTransactionId?: string;
  /** 旧データのみ: Square支払手段（'card'=カード・電子マネー / 'qr'=QRコード決済）。新規記録では設定しない */
  squareTender?: 'card' | 'qr';
  // adjust: deltaCounts はレジ金への符号付きデルタ、amount は配分額への加算分。
  // 通常 amount = sum(deltaCounts)。お釣り差額調整では deltaCounts={} で amount=差額。
  deltaCounts?: Counts;
  amount?: number;
  // cancel
  cancelsEntryId?: string;
  // transfer-out / transfer-in: ペアを transferId で紐付ける。
  // エントリIDは `${transferId}-out` / `${transferId}-in` と決定的にし、
  // 取消時に相手側エントリを引かずにペア取消を書けるようにする。
  // counts は受け渡す金種、target はその配分を受け取るユーザー。
  transferId?: string;
  counterpartMode?: ModeId;
  counterpartEventId?: string;
  counterpartEventName?: string;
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

/**
 * 画面表示用に半角英数字を全角へ変換する（2026-12-27 Ogawa指示「数字全部全角」「アルファベットも全角」）。
 * カンマ・小数点等の記号はそのまま。データ・保存値・CSV・接続コードには使わない。
 */
export function fwDigits(s: string | number): string {
  return String(s).replace(/[0-9A-Za-z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xFEE0));
}

/** テンキー数字入力の次値。画面を開いた直後（fresh）は初期値を置き換えて
 * その数字から入力開始し、以降は末尾追加（2026-12-29 Ogawa指摘:
 * 数量初期値1で2を押すと12になる問題）。上限超過はnull（入力無効）。 */
export function keypadNextValue(current: number, digit: string, fresh: boolean, max = 99999999): number | null {
  const next = fresh ? Number(digit) : Number(`${current || ''}${digit}`);
  return next <= max ? next : null;
}

export function yen(n: number): string {
  return `${fwDigits((Object.is(n,-0)?0:n).toLocaleString('ja-JP'))}円`;
}

/**
 * Firebase RTDB の set() は undefined を含む値で例外を投げるため、
 * 書き込み前に undefined のプロパティを再帰的に除去する。
 * （除去しないと送信キュー先頭で詰まり、再読み込み＝localStorageの
 * JSON化で undefined が落ちるまで未送信のままになる）
 */
export function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => stripUndefined(v)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) out[k] = stripUndefined(v);
    }
    return out as T;
  }
  return value;
}
