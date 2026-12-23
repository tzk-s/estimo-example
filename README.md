# Estimo（コードサンプル）

[![ci](https://github.com/tzk-s/estimo-example/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/tzk-s/estimo-example/actions/workflows/ci.yml)

> **このリポジトリは、技術評価のためのコードサンプルです。アプリ全体を起動するものではありません。**
> 本体（非公開）から、設計と実装を見ていただくためのコードを選んで写しています。画面と操作は公開デモで、コードは `npm ci && npm run check`（lint・型チェック・単体テスト。Docker も環境変数も不要）で確かめられます。公開している範囲は [docs/public-scope.md](docs/public-scope.md) にあります。

管理者の**工数予算**、作業者の**見積もり**、実際の**実績**を分けて記録し、着手前の相談と次の見積もりの改善につなげる業務アプリです。

**デモ**：https://estimo.dev-works-lab.com 　**設計資料**：[docs/](docs/README.md)・[ADR](docs/adr/README.md)

デモでは、トップページの「管理者で試す」「メンバーで試す」から、登録せずに架空のデータで操作できます。新規登録では、メールアドレスの確認と 2 段階認証（TOTP）も試せます。

![トップページ：工数を比べて、仕事の進め方と見積もりを改善する](docs/images/landing.png)

| 週のカレンダー（タイマーの実績を時刻の位置に） | 予算・見積もり・実績の比較（管理者） |
|---|---|
| ![週のカレンダー](docs/images/calendar.png) | ![案件の比較](docs/images/variance.png) |

画面はすべて架空のデータです。

## フロントエンドの実装のポイント

| 機能 | ポイント | 主なファイル |
|---|---|---|
| 週のカレンダー | Server／Client Components の分担、Pointer Events のドラッグ、重なった実績の配置計算（純粋関数） | [week-calendar.tsx](components/calendar/week-calendar.tsx)・[day-drag-area.tsx](components/calendar/day-drag-area.tsx)・[server/domain/week.ts](server/domain/week.ts) |
| タイマー | `useSyncExternalStore` の外部ストア、時計のずれの補正、`BroadcastChannel` での複数タブの同期、古い画面からの操作をサーバーで断る | [timer-client.ts](components/timer/timer-client.ts)・[timer-bar.tsx](components/timer/timer-bar.tsx)・[server/domain/timer.ts](server/domain/timer.ts) |
| 工数の比較 | 未入力と 0 分を区別する型、比べられないものを除く規則を純粋関数にし、境界値をテスト | [server/domain/variance.ts](server/domain/variance.ts)・[tests/unit/variance.test.ts](tests/unit/variance.test.ts) |

**読む順番の目安**：上の表のファイル → [5. 技術的な工夫・設計判断](#5-技術的な工夫設計判断) → 認可とデータ（[server/auth/actor.ts](server/auth/actor.ts)・[ADR](docs/adr/README.md)）→ 抜粋（[excerpts/](excerpts/README.md)、DB のテストとマイグレーション）。

コードのコメントにある `docs/requirements.md` などは、本体の文書（非公開）を指しています。

## 1. 作った理由

受託の仕事では、管理者が考える工数（予算）と、作業する人が必要だと考える工数（見積もり）が食い違ったまま着手し、終わってから超過に気づくことがあります。見積もりを予算に合わせて書くと、その食い違いは記録にも残りません。

Estimo は、予算・見積もり・実績を別々に記録します。予算と見積もりの差は着手前に作業範囲や期限を相談する材料に、見積もりと実績の差は振り返って次の見積もりを良くする材料にします。自分の受託の仕事で使うために作り、AWS Amplify で公開しています。

金額・利益の管理や、外注先の管理の機能はありません（扱うのは工数だけです）。

## 2. 主な機能（2026-12 時点）

- **予算・見積もり・実績**：予算（管理者）と見積もり（担当者ごと）は追記だけの履歴で、当初値が残る。実績は手入力とタイマー。追加の依頼は「追加作業」として当初範囲と分けて集計する
- **比較**：予算と見積もり、見積もりと実績の差を、当初範囲・追加作業・合計に分けて表示。未入力と 0 分を区別し、比べられない作業単位は除外して件数を出す
- **週のカレンダーとタイマー**：タイマーで記録した実績を時刻の位置に表示。空いた時間をドラッグして実績を追加。画面の上に常に出るタイマー（別のタブの操作にも追従）。予定（Google カレンダー。デモでは見本の予定）と実績の比較
- **振り返りと傾向**：差の理由と改善策の記録、自分の時間の使い方と見積もりの傾向（このリポジトリには含めていません）
- **組織と権限**：管理者とメンバー、招待リンク、無効化。メンバーには他人の実績の内訳を見せない
- **アカウント**：メールアドレスの確認、パスワードの再設定、2 段階認証（TOTP）、アカウントの削除
- **デモ**：登録不要。管理者とメンバーを切り替えられ、24 時間使える（期限後にデータを消す）

## 3. 技術スタック

| 区分 | 使っているもの |
|---|---|
| フロントエンド | Next.js 16（App Router・Cache Components・React Compiler）、React 19、TypeScript（strict）、Tailwind CSS 4 |
| API | Hono 4（Next.js の Route Handler の中で動かす）、zod 4（画面とサーバーで同じスキーマ） |
| データ | PostgreSQL 17（Supabase）、Prisma 7 |
| 認証 | Supabase Auth（メールアドレスとパスワード、メールの確認、TOTP） |
| テスト | Vitest（単体・実際の PostgreSQL を使う結合）、Playwright（E2E） |
| インフラ | AWS Amplify（Next.js の SSR）、Supabase、Resend（認証メール）、Cloudflare Turnstile（ボット対策）、GitHub Actions |

## 4. システム構成

```mermaid
flowchart LR
  U[ブラウザ] -->|HTTPS・独自ドメイン| A[Next.js<br/>AWS Amplify]
  A -->|画面: Server Components が業務処理を直接呼ぶ| UC[業務処理<br/>server/usecases]
  U -->|書き込み: fetch| H[Hono の API<br/>/api/*]
  H --> UC
  UC -->|app_runtime ロール<br/>行の読み書きだけ| D[(PostgreSQL<br/>Supabase)]
  A -->|セッションの検証| AU[Supabase Auth]
  AU -.->|確認メール| M[Resend]
```

- 読み取りは Server Components が業務処理を直接呼び、書き込みは Hono の API の 1 本にまとめています（[ADR 0004](docs/adr/0004-single-write-path-hono.md)）。
- 認可は業務処理の中だけで判定します。どの経路から呼んでも同じ認可を通ります（[ADR 0002](docs/adr/0002-authorization-in-usecases.md)）。

詳しくは [docs/architecture.md](docs/architecture.md) にあります。

## 5. 技術的な工夫・設計判断

**フロントエンド**

- **Server Components と Client Components の分担**：週のカレンダーの表（`week-calendar.tsx`）はサーバーで描き、ドラッグ・入力ダイアログ・計測中の表示だけを Client Components にしています。Client Components は業務処理のモジュールを読まず、画面に渡す型（`server/views/`）だけを読みます。
- **計算を画面から切り離す**：日をまたぐ実績の分割、重なった実績の列の割り当て、15 分刻みのスナップ、タイマーの停止の判定は、DB も React も使わない関数にして単体テストで確かめています。
- **タイマーの状態**：画面の上の表示と各画面の開始ボタンが、`useSyncExternalStore` で 1 つの状態を共有します。経過時間はサーバーとの時計のずれを補正して数え、別のタブで切り替えたら `BroadcastChannel` で知らせます。古い画面からの停止はサーバーが 409 で断ります。
- **アクセシビリティとレスポンシブ**：入力ダイアログはネイティブの `<dialog>`（`showModal`）、操作の結果は `role="status"`・`aria-live` で知らせます。ドラッグできない人のために「実績を追加」のボタンも置いています。狭い画面では、週の 7 列の代わりに日を選んで表示します。

**サーバー・データ**

- **予算・見積もり・実績を分け、履歴は追記だけ**：当初値は再見積もりで失われません。アプリの DB ロールからは履歴の更新・削除の権限を外しています（[ADR 0001](docs/adr/0001-separate-budget-estimate-actual.md)）。
- **認可を業務処理に集める**：業務処理は必ず `ActorContext` を受け取り、`ActorContext` はログインと有効な所属を DB で確かめる関数でしか作れません。他の組織の ID は、存在しない ID と同じ 404 にします（[ADR 0002](docs/adr/0002-authorization-in-usecases.md)）。
- **RLS は Data API の遮断に使い、組織の分離はアプリで行う**：すべての業務テーブルで RLS を有効にし、ブラウザに公開される鍵（`anon`・`authenticated`）からは読み書きできないようにしています。組織ごとの分離は、RLS ではなくアプリの認可で行っています（[ADR 0003](docs/adr/0003-db-roles-and-rls.md)）。
- **同時実行は DB で守る**：タイマーの二重開始、招待の同時受諾、最後の管理者の降格は、行ロックと一意制約で防ぎ、実際の PostgreSQL のトランザクションでテストしています。

コードで見てほしいところ：

| 内容 | ファイル |
|---|---|
| 週のカレンダー（サーバーで描く部分と、ドラッグ・ダイアログの部分） | [components/calendar/week-calendar.tsx](components/calendar/week-calendar.tsx)・[day-drag-area.tsx](components/calendar/day-drag-area.tsx)・[calendar-editor.tsx](components/calendar/calendar-editor.tsx) |
| 重なった実績の配置と、日をまたぐ実績の分割（純粋関数） | [server/domain/week.ts](server/domain/week.ts)・[tests/unit/week.test.ts](tests/unit/week.test.ts) |
| タイマーの状態の共有と、時計のずれの補正 | [components/timer/timer-client.ts](components/timer/timer-client.ts)・[timer-bar.tsx](components/timer/timer-bar.tsx)・[server/domain/timer.ts](server/domain/timer.ts) |
| 予算・見積もり・実績の比較の規則 | [server/domain/variance.ts](server/domain/variance.ts)・[tests/unit/variance.test.ts](tests/unit/variance.test.ts) |
| 外から作れない `ActorContext` と、2 段階認証の確認 | [server/auth/actor.ts](server/auth/actor.ts)・[server/auth/assurance.ts](server/auth/assurance.ts) |
| 行ロックと一意制約を使う業務処理 | [server/usecases/timer.ts](server/usecases/timer.ts) |
| RLS・権限の剥奪と、それを確かめるテスト | [excerpts/prisma/migrations/](excerpts/prisma/migrations/)・[excerpts/tests/db/security.test.ts](excerpts/tests/db/security.test.ts) |

## 6. テストと CI

| 種類 | 件数 | どこで動かしているか |
|---|---|---|
| 単体テスト（DB なし） | 本体 189 件、うちこのリポジトリに 94 件 | このリポジトリの CI と本体の CI |
| 結合テスト（ローカルの Supabase の PostgreSQL） | 814 件 | 本体の CI（抜粋：[excerpts/tests/db/](excerpts/tests/db/)） |
| E2E（Playwright） | 32 件 | 本体の CI（抜粋：[excerpts/tests/e2e/](excerpts/tests/e2e/)） |

件数は 2026-12-19 時点（単体は手元で実行、結合と E2E は本体の CI の実行結果）です。結合テストでは、すべての API のルートについて、未ログイン・所属なし・無効化・権限不足・他の組織の ID が拒否されることを確かめています。

本体の CI は、下書きの PR では lint・型チェック・単体テスト・ビルドだけを、Ready for review のあとで結合テストと E2E を動かし、文書だけの変更では重いジョブを動かしません（[excerpts/.github/workflows/check.yml](excerpts/.github/workflows/check.yml)・[docs/testing-and-ci.md](docs/testing-and-ci.md)）。

## 7. 開発体制・担当範囲

個人開発のプロジェクトです。私が、要件定義、技術選定、アーキテクチャの検討、権限とセキュリティの方針の策定、実装内容のレビュー、本番環境（AWS Amplify・Supabase・独自ドメイン・メール）の構築と運用を担当しています。

実装やテストコード・設計資料の作成、コードレビューには Claude Code・Codex などの AI 開発ツールを活用しています。AI が書いたコードはレビューし、必要に応じて自分で修正するか修正を指示してから取り込んでいます。設計判断・品質管理・最終的な意思決定は私が行っています。AI に任せない操作（マージ、本番の DB のマイグレーション、デプロイ、秘密情報の扱い）を決め、変更はすべて PR とレビューを通しています。

## 8. 手元で確かめる

必要なもの：Node.js 24（`.nvmrc`）。

```bash
git clone https://github.com/tzk-s/estimo-example.git
cd estimo-example
npm ci
npm run check
```

`npm run check` は、lint・型チェック（Prisma の型の生成を含む。DB には接続しません）・単体テストを順に実行します。アプリの画面は起動しません（公開デモをご覧ください）。

## 9. 公開範囲・ライセンス

- 開発は非公開のリポジトリで、PR とレビューを通して進めています。このリポジトリは、その main から決まったファイルだけを書き出したものです（Git の履歴は写していません）。
- このリポジトリの更新も、本体から書き出したものを PR にして、CI を通してから main に入れます（main は保護し、強制 push はしません。スカッシュマージで、PR の題名に `chore:` などの接頭辞を付けます）。
- 振り返り・傾向の分析・デモの内部・外部サービスとの連携などは公開していません。理由と一覧は [docs/public-scope.md](docs/public-scope.md) にあります。
- ライセンスは [PolyForm Noncommercial License 1.0.0](LICENSE.md) です。コードを読む・手元で動かす・個人の学習や評価に使うことができます。商用の利用は認めていません。
- **採用選考や業務委託の検討のために、企業の方がコードを読む・手元で動かすことは自由に行ってかまいません**（[LICENSE.md](LICENSE.md) の冒頭の追加の許諾）。

## ドキュメント

- [docs/README.md](docs/README.md)：設計資料の目次
- [docs/architecture.md](docs/architecture.md)：構成・層の責務・技術選定の理由・フロントエンドの設計
- [docs/security.md](docs/security.md)：認証・認可・RLS・DB のロール
- [docs/testing-and-ci.md](docs/testing-and-ci.md)：テストの方針と CI の段階
- [docs/adr/](docs/adr/README.md)：設計判断の記録
- [excerpts/README.md](excerpts/README.md)：読むための抜粋（このリポジトリでは実行しないもの）
