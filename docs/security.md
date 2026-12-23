# 認証・認可・データの守り方

## ログインから ActorContext まで

| 段階 | 置き場所 | 内容 |
|---|---|---|
| セッションの更新 | `proxy.ts`（本体） | すべての画面と API で Supabase の `getClaims()` を呼び、トークンを更新する |
| ログインの確認 | [server/auth/principal.ts](../server/auth/principal.ts) | 検証済みのクレームから `AuthenticatedUser` を作る。クレームがなければ 401 |
| 2 段階認証の確認 | [server/auth/assurance.ts](../server/auth/assurance.ts) | TOTP を有効にした利用者がコードを入力していない（`aal1`）ときは 403 |
| 所属の確認 | [server/auth/actor.ts](../server/auth/actor.ts) | 所属を DB で確かめて `ActorContext` を作る。所属なしは 403 `NO_MEMBERSHIP`、無効化は 403 `MEMBERSHIP_DISABLED` |
| API の入口 | [server/api/auth.ts](../server/api/auth.ts) | 同じ確認を Hono の Cookie から行う |

- `ActorContext` のコンストラクタは、モジュールの外から得られない値を要求します。そのため、業務処理に渡す `ActorContext` は、ログインと所属を確かめた関数からしか作れません。
- 権限や組織 ID をクライアントから受け取って判定に使いません。必ずログイン中の利用者の所属から求めます。
- デモの訪問者も、演じている架空の人物の権限で、通常と同じ判定を受けます。人物はリクエストのたびに DB のデモのセッションから決め、クライアントから所属 ID を受け取る経路はありません。

## 認可

- 判定は業務処理（`server/usecases`）の中だけで行います。画面から呼んでも API から呼んでも、同じ判定を通ります（[ADR 0002](adr/0002-authorization-in-usecases.md)）。
- 他の組織の ID は、存在しない ID と同じ 404 にします（応答の中身も同じ）。他の組織に行があることを、応答から分からないようにするためです。クエリは組織 ID を含む一意キーか、`where` の組織 ID で絞ります（例：[server/usecases/tasks.ts](../server/usecases/tasks.ts)）。
- 権限は管理者とメンバーの 2 つです。メンバーは、担当している作業単位の予算だけを見られ、他人の実績の内訳と CSV は自分の分だけです。

権限の例：

| 操作 | 管理者 | メンバー |
|---|---|---|
| 予算の入力 | ○ | × |
| 予算の閲覧 | 組織全体 | 担当する作業単位のみ |
| 案件全体の比較 | ○ | ×（担当外の予算が分かってしまうため） |
| 見積もりの入力 | 自分の分のみ | 自分の分のみ |
| 実績の入力・修正 | 自分の分のみ | 自分の分のみ |
| 招待・メンバーの無効化 | ○（最後の管理者は降格・無効化できない） | × |

## DB のロールと RLS

RLS は「Data API の遮断」に使い、「組織ごとの分離」はアプリの認可で行っています。この 2 つを分けて書きます。

### Data API の遮断（RLS で行う）

- Supabase は、ブラウザに公開される鍵（`anon`）とログイン済みの JWT（`authenticated`）で、Data API（PostgREST）からテーブルを読み書きできる仕組みを持っています。Estimo は Data API を使いません。
- そこで、すべての業務テーブルで RLS を有効にし、`anon`・`authenticated` には権限もポリシーも与えていません。ポリシーはアプリ用の `app_runtime` ロールにだけ与えます（[excerpts/prisma/migrations/](../excerpts/prisma/migrations/)）。
- テストで、すべてのテーブルの RLS が有効なこと、ポリシーが `app_runtime` にだけあること、`anon`・`authenticated`・`service_role` がどのテーブルにも権限を持たないことを確かめています（[excerpts/tests/db/security.test.ts](../excerpts/tests/db/security.test.ts)）。

### 組織ごとの分離（アプリの認可で行う）

- アプリは Prisma から固定のロール（`app_runtime`）で DB に接続します。Supabase のログインの情報は DB の接続に伝わらないので、組織ごとの分離は RLS ではなく、業務処理の認可で行います。
- 組織単位の RLS ポリシー（トランザクションの中で組織 ID を設定する方式）は、毎回のクエリをトランザクションで包む必要があり、接続プールとの相性も確かめる必要があるため、後回しにしています。代わりに、すべての API のルートで、他の組織の ID が 404 になることをテストで確かめています。

### ロールの分離

| ロール | 用途 | 権限 |
|---|---|---|
| `prisma` | マイグレーション | テーブルの所有者 |
| `app_runtime` | アプリの実行時 | 業務テーブルの読み書きだけ。テーブルを作れず、定義を変えられず、RLS を迂回できない |

- 予算と見積もりの履歴は追記だけです。`app_runtime` からは、履歴の更新・削除の権限を外しています（[ADR 0001](adr/0001-separate-budget-estimate-actual.md)）。

## そのほか

- **CSRF**：JSON 以外の形式の書き込みは、送信元が同じサイトでなければ 403（Hono の `csrf`）。JSON の書き込みは、ブラウザが他のサイトから事前確認なしには送れません。
- **キャッシュ**：API の応答は `Cache-Control: private, no-store`。組織・利用者ごとのデータに `use cache` を使いません。
- **招待**：トークンは 1 回だけ返し、DB にはハッシュだけを保存します。リンクのトークンは URL のフラグメント（`#token=…`）に置くので、サーバーのアクセスログに残りません。
- **同時実行**：タイマーの二重開始、招待の同時受諾、最後の管理者の同時の降格は、行ロックと一意制約で防ぎ、実際の PostgreSQL のトランザクションで確かめています（[excerpts/tests/db/](../excerpts/tests/db/)）。
- **ボット対策**：ログイン・新規登録・パスワードの再設定・お問い合わせに Cloudflare Turnstile を使っています。
