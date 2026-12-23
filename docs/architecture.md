# 構成と設計

ここに書いたファイルのうち、このリポジトリにあるものはリンクにしています。リンクのないもの（`app/` の画面など）は本体だけにあります。

## 層と責務

```
ブラウザ
  ├─ Server Components の表示 ─────────────────┐
  └─ フォーム送信・ドラッグ（Client Components）  │
        │ fetch                                  │
        ▼                                        ▼
  Hono（/api/*）                            page.tsx
   入力検証・ActorContext の作成・エラー変換     requireActor() で ActorContext を作成
        │                                        │
        └───────────────┬────────────────────────┘
                        ▼
              server/usecases … 認可と業務処理（ここだけに書く）
                        ▼
              Prisma（組織 ID で絞ったクエリ）→ PostgreSQL（Supabase）
```

| 置き場所 | 役割 | やらないこと |
|---|---|---|
| `app/**/page.tsx` | 画面の組み立て。読み取りは業務処理を直接呼ぶ | 認可、DB アクセス |
| [components/](../components/) | 表示と入力。Client Components はドラッグ・ダイアログ・送信中の表示など、ブラウザでしかできないことだけ | 業務ロジック |
| [server/api/](../server/api/) | 書き込みの入口（Hono）。入力検証、ログインと所属の確認、エラーの形の統一 | 認可の判定 |
| [server/usecases/](../server/usecases/) | 認可と業務処理。第 1 引数に必ず `ActorContext` を受け取る | HTTP・Cookie の扱い |
| [server/domain/](../server/domain/) | DB を使わない計算（比較・週の配置・タイマーの判定）。単体テストで確かめる | 認可、DB アクセス |
| [server/views/](../server/views/) | 画面に渡す形の型（型だけ）。Client Components はここだけを読む | 値の計算 |
| [server/schemas/](../server/schemas/) | zod のスキーマ。画面のフォームと API で同じものを使う | — |

- 書き込みの経路は Hono の 1 本にし、Server Actions は使いません（[ADR 0004](adr/0004-single-write-path-hono.md)）。
- Server Components は自分の API に HTTP で問い合わせず、業務処理を直接呼びます。
- `server/` のモジュールには `server-only` を付け、ブラウザ向けのバンドルに入らないようにしています。

## フロントエンドの設計

### Server Components と Client Components

週のカレンダー（[week-calendar.tsx](../components/calendar/week-calendar.tsx)）は Server Component です。週の実績の配置はサーバーで計算して描き、次の部分だけを Client Components にしています。

| 部分 | ファイル | ブラウザでする理由 |
|---|---|---|
| 空いた時間のドラッグ | [day-drag-area.tsx](../components/calendar/day-drag-area.tsx) | Pointer Events と、ドラッグ中の範囲の表示 |
| 追加・修正のダイアログ | [calendar-editor.tsx](../components/calendar/calendar-editor.tsx) | 入力・検証・送信。ドラッグ・ボタン・ブロックから同じダイアログを開くため、Context で開く関数だけを配る |
| 計測中のブロック | [calendar-timer.tsx](../components/calendar/calendar-timer.tsx) | 1 秒ごとに伸びる表示と、停止の操作 |

Client Components は、業務処理のモジュール（`server/usecases`）を import しません。画面に渡す形は型だけのモジュール（[server/views/](../server/views/)）に置いています。以前は型だけを業務処理から読んでいて、型の依存をたどると外部サービスとの連携のコードまで届いていたため分けました。

### 状態管理

![画面の上のタイマーと、カレンダーの計測中のブロック](images/timer.png)

- **タイマー**（[timer-client.ts](../components/timer/timer-client.ts)）：画面の上のタイマーの表示と、作業単位・ホーム・カレンダーの開始ボタンが、モジュールの外部ストアを `useSyncExternalStore` で共有します。状態はイベントと effect の中でだけ書き換えます（描画中に書き換えると、サーバーでの描画で利用者の間に漏れるため）。
- **時刻**：経過時間は、サーバーが返した現在時刻と端末の時計の差を補正して数えます（[timer-bar.tsx](../components/timer/timer-bar.tsx)）。タブが前面に戻ったときに最新の状態を読み直し、別のタブで開始・停止したら `BroadcastChannel` で知らせます。
- **競合**：停止・破棄・切り替えは画面が表示しているタイマーの ID を送り、動いているものと違えばサーバーが 409 で断ります。古いタブから、別のタブで切り替えた後のタイマーを止めないためです。
- **フォーム**（[use-api-form.ts](../components/forms/use-api-form.ts)）：送信前に zod で検証し、API のエラー（`{ error: { code, message, fields } }`）を欄ごとのメッセージに戻す共通のフックです。

### 計算を画面から切り離す

| 計算 | 関数 | テスト |
|---|---|---|
| 日をまたぐ実績を日ごとに分ける、重なった実績に列を割り当てる | `splitByDay`・`layoutDay`・`placeWeek`（[server/domain/week.ts](../server/domain/week.ts)） | [week.test.ts](../tests/unit/week.test.ts) |
| 15 分刻みのスナップ、表示する時間帯の決定、時刻の入力の解釈 | [lib/calendar-time.ts](../lib/calendar-time.ts) | [calendar-entry.test.ts](../tests/unit/calendar-entry.test.ts) |
| タイマーの停止（1 分未満は保存しない、12 時間を超えたら終了時刻を聞く） | `decideStop`（[server/domain/timer.ts](../server/domain/timer.ts)） | [timer.test.ts](../tests/unit/timer.test.ts) |
| 予定と実績の重なり | `comparePlans`（[server/domain/plan.ts](../server/domain/plan.ts)） | [plan.test.ts](../tests/unit/plan.test.ts) |
| 予算・見積もり・実績の比較 | `taskVarianceOf`・`projectVarianceOf`（[server/domain/variance.ts](../server/domain/variance.ts)） | [variance.test.ts](../tests/unit/variance.test.ts) |

### アクセシビリティ・レスポンシブ

- 入力ダイアログはネイティブの `<dialog>` を `showModal()` で開きます（フォーカスの閉じ込めと Esc での閉じを、ブラウザの標準の動きに任せる）。
- 操作の結果は `role="status"`（失敗は `role="alert"`）や `aria-live="polite"` で読み上げます。今日の日付には読み上げ用の「（今日）」を付けています。
- ドラッグできない人のために、同じダイアログを開く「実績を追加」のボタンを置いています。
- 狭い画面では、週の 7 列の代わりに、日を選ぶナビゲーション（`aria-current="date"`）で 1 日ずつ表示します。ダークモードにも対応しています。

### パフォーマンス・キャッシュ

- Next.js の Cache Components と React Compiler を有効にしています。
- 組織・利用者ごとのデータには `use cache` を使いません。利用者ごとのデータがキャッシュを通じて他の利用者に見えるのを防ぐためです。
- 計算は保存せず、読むたびに純粋関数で計算します（集計値を持たないので、履歴の追記や実績の修正と食い違わない）。

## 技術選定の理由

| 選んだもの | 理由 | 比べたもの |
|---|---|---|
| Next.js（App Router） | 画面とサーバー処理を 1 つにまとめ、Server Components で読み取りを単純にする | SPA ＋ 別の API サーバー（デプロイと型の受け渡しが 2 重になる） |
| Hono | 書き込みの入口を 1 本にし、入力検証・CSRF・エラーの形をミドルウェアで揃える。将来の外部クライアント（MCP など）からも同じ API を使える | Server Actions（[ADR 0004](adr/0004-single-write-path-hono.md)） |
| Supabase（PostgreSQL・Auth） | 認証（メールの確認・TOTP）を自前で作らずに済み、PostgreSQL の制約・ロック・RLS をそのまま使える | 認証ライブラリと別の DB の組み合わせ |
| Prisma 7 | 型付きのクエリとマイグレーション。Prisma で書けない制約・RLS・GRANT はマイグレーションの SQL に追記する | — |
| AWS Amplify | Next.js の SSR を、サーバーの管理なしに常設で公開できる。別の作品（Distill）で GCP を使ったので、AWS で公開する経験も積む | ECS Fargate（常設には費用が高い。短期の検証として別に行う予定） |

デプロイの構成は [ADR 0005](adr/0005-hosting-amplify-supabase.md) にあります。

## 決めている制約

- 1 人の利用者が所属できる組織は 1 つだけです。
- 組織のタイムゾーンは `Asia/Tokyo` に固定しています。
- 組織単位の RLS ポリシーはありません（[security.md](security.md)）。
