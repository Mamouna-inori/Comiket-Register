# コミケレジ

コミケ用 簡易レジ・釣銭／売上管理 WebApp。
Firebase Realtime Database 連携、GitHub Pages 配信前提（公開URL: https://mamouna.net/Comiket-Register/ ）。

## 機能

- 起動フロー: モード選択（まくｩｻｧゴハまもLaboのLED奇想録所 / 矢切ディスカッション統括部）→ ユーザー選択 → イベント選択・作成 → 機能画面
  - まくｩｻｧゴハまもLaboのLED奇想録所（内部ID `maku`）の初期ユーザー: まもうな、Azusa、方向幕量産者、TS583
  - 矢切ディスカッション統括部（内部ID `yakiri`）の初期ユーザー: ミチザワ、P、ひかみな、レイラー
  - 選択は端末に保存され、ヘッダーのチップからいつでも切替可能
- ユーザー管理: ユーザー選択画面とヘッダーの管理ボタンから、ユーザーの追加と
  名前変更ができる（空・同一モード内重複は不可、削除は台帳参照保護のため無し）。
  一覧はモードごとに RTDB へ保存され、`users` ノードが無い既存DBでは
  デフォルトユーザーを決定的IDで初期化する。改名時はそのモードの全イベントの
  頒布物・台帳・イベント作成者内の旧名参照を新名へ書き換えて伝播させる。
  集計・精算は「保存済みユーザー ∪ 台帳/頒布物に現れる名前」で行うため、
  旧名の記録が残っても金額は消えない
- モード×イベント（日付）単位でデータ分離。イベント作成時に前イベントから頒布物をコピー可能
- 頒布物: 名称・価格（0円可）・在庫数（無制限可）・売上受取ユーザー。アーカイブ可。
  価格・受取人の変更は過去売上に遡及しない（会計時にスナップショット）
- レジ: 複数品目カート、数量変更、在庫チェック。受け取った金種を記録し、
  お釣りは受取分を加えたレジ残高から「枚数最小＋小額金種温存」で厳密計算（DP）。
  実際に渡した金種の手動修正可。差額は調整として自動記録。
  お釣りをちょうど作れない場合はその旨を表示し、手動入力＋差額調整で処理できる
- レジ金: 金種（10000〜1円）ごとの枚数を常時表示。準備金・予備金追加は
  「誰が・どの金種を何枚」記録
- 途中出金: 金額入力→金種提案＋手動変更。累計上限は
  そのユーザーの準備金投入額＋売上＋調整−出金済み
- 調整: 経費支出・現金不足・現金余剰（負担者／対象ユーザー指定）
- 履歴: 台帳一覧、取消（逆仕訳方式、履歴は残る）、CSVエクスポート
- 集計・精算: ユーザー別／頒布物別集計。配分額
  （準備金＋売上−途中出金＋調整）と、レジ内通貨の金種配分を計算表示。
  ちょうど分けられない場合は差額最小の配分＋「誰が誰にいくら後で渡すか」を表示
- 複数端末同時利用・オフライン耐性: 会計／入金／出金／調整／取消は追記型台帳として
  記録し、残高・在庫・売上は集計で導出。書き込みは端末キュー（localStorage）に
  溜めて復帰時に再送（UUIDキーへの `set` なので冪等）。読み取りスナップショットの
  ローカルキャッシュでオフライン起動も可能
- 全書き込みに操作ユーザー（actor）を記録。準備金／出金／調整は対象ユーザー（target）も記録
- スマホ縦持ち主＋タブレット幅対応（タブレットではカートをサイド表示、スマホでは下部固定バー）
- PWA（manifest + Service Worker、相対パスでサブパス配信対応）、Wake Lock、ダークモード
- 認証・共通パスコードなし（確定仕様）

## 技術構成

- Vite + React + TypeScript + MUI (Material UI)
- Firebase JS SDK / Realtime Database（プロジェクト `register-1109b`、config は `src/lib/store.ts`）
- `vite.config.ts` の `base: './'` によりサブパス配信（`/Comiket-Register/`）に対応。
  このリポジトリに CNAME は不要（ユーザーサイト側でカスタムドメイン設定済み）

## データモデル（RTDB）

```
register/
  modes/{maku|yakiri}/users/{userId}     … ユーザー {id, name, sortOrder, createdAt, updatedAt, updatedBy, previousNames?}
  modes/{maku|yakiri}/events/{eventId}   … イベント {name, date, createdAt, createdBy, archived?}
  items/{eventId}/{itemId}               … 頒布物 {name, price, stock(null=無制限), recipient, archived?, updatedAt, updatedBy}
  ledger/{eventId}/{entryId}             … 台帳エントリ（追記型、entryId はクライアント生成UUID）
```

台帳エントリ型:

| type | 内容 |
|---|---|
| `reserve` | 準備金・予備金追加。`target`, `counts{金種:枚数}` |
| `sale` | 会計。`items[{itemId,name,price,qty,recipient}]`, `total`, `received{金種:枚数}`, `change{金種:枚数}` |
| `withdraw` | 途中出金。`target`, `counts` |
| `adjust` | 調整。`target`, `deltaCounts`（符号付き金種デルタ）, `amount`（配分額への加算分。通常は delta 合計と同額。お釣り差額調整では delta 空で amount=差額） |
| `cancel` | 取消。`cancelsEntryId` を持ち、集計から対象エントリを除外 |

共通フィールド: `id`, `createdAt`, `actor`（操作ユーザー）, `note?`

集計（`src/lib/ledger.ts`）:
- レジ金 = Σreserve + Σ(sale.received − sale.change) − Σwithdraw + Σadjust.deltaCounts
- ユーザー配分額 = 準備金 + 売上（受取人別） − 出金 + 調整
- 不変条件: 配分額合計 = レジ金合計（お釣り差額調整を含めて成立）

## 開発

```bash
npm install
npm run dev      # 開発サーバー
npm test         # ユニットテスト（お釣り計算・精算配分・台帳集計）
npm run build    # 型チェック + 本番ビルド（dist/）
npm run preview  # ビルド結果の確認
```

### デモモード

URL に `?demo=1` を付けると、本番DBに一切触れないローカルデモモードで起動する
（サンプルデータ入り、バナー表示、端末内 localStorage のみ）。
動作確認・練習用。画面上の「初期化」でサンプルに戻せる。

## デプロイ（GitHub Pages）

このディレクトリの中身をリポジトリのルートとして push する前提。

1. GitHub に新規リポジトリを作成し、このディレクトリを push する
2. リポジトリの Settings → Pages → Build and deployment の Source を
   **GitHub Actions** にする
3. `main` ブランチへ push すると `.github/workflows/deploy.yml` が
   テスト → ビルド → Pages デプロイを実行する
4. 公開URLは https://mamouna.net/Comiket-Register/
   （ユーザーサイト側のカスタムドメインによりプロジェクトサイトがサブパスになる。
   このリポジトリに CNAME ファイルは置かない）

### Firebase 側の確認事項

- Realtime Database のセキュリティルールで `register` 配下の読み書きが
  許可されている必要がある（認証なし運用のため）。例:

```json
{
  "rules": {
    "register": {
      ".read": true,
      ".write": true
    }
  }
}
```

- 2026-12-12 時点で `register/modes` の読み取りは許可されていることを確認済み
  （空のため `null` が返る）。書き込みルールは未検証（本番DBへテスト書き込みはしていない）。

## 既知の制限

- 精算の金種配分は、候補金額の分枝探索（ノード上限あり）による差額最小化。
  通常規模では厳密解に到達するが、極端な金種構成では理論上の最小偏差でない可能性がある
- お釣り計算は50万円超で貪欲法に切り替える（金種が割り切れる体系のため実用上問題なし）
- オフライン中に複数端末で同時に会計すると、在庫・金種がマイナスになる場合がある
  （台帳集計で検出でき、レジ金画面で警告表示。調整・取消で修正する運用）
- 頒布物の削除はアーカイブのみ（履歴保全のため物理削除なし）
- イベントの削除・アーカイブUIは未実装（RTDB 上で `archived: true` にすれば一覧から消える）
- 改名時点でオフラインだった他端末が旧名のまま書き込んだ記録は旧名で残る
  （集計上は別ユーザーとして表示され金額は消えないが、新名への付け替えは手動対応）
