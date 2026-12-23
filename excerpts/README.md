# 読むための抜粋

本体（非公開）のファイルを、本体と同じパスで置いています。このリポジトリでは実行しません（DB のテストと E2E は、ローカルの Supabase と本体のアプリ全体が必要なため）。本体の CI では、Ready for review のあとの PR で実行しています。

中身は本体と同じです。ただし、公開していない作業のルールのファイルへの参照を含む行だけ書き換えています（`.github/workflows/check.yml` の 2 か所、`supabase/roles.sql` の 1 か所）。

| ファイル | 見どころ |
|---|---|
| [prisma/migrations/20261116100343_init_identity/migration.sql](prisma/migrations/20261116100343_init_identity/migration.sql) | すべてのテーブルで RLS を有効にし、ポリシーを `app_runtime` にだけ与える。1 人 1 組織などの制約 |
| [prisma/migrations/20261116233336_budget_estimate/migration.sql](prisma/migrations/20261116233336_budget_estimate/migration.sql) | 予算と見積もりの履歴を追記だけにする（`app_runtime` から更新・削除の権限を外す）。通し番号の一意制約 |
| [supabase/roles.sql](supabase/roles.sql) | ローカルの DB のロールの分離（パスワードはローカル専用の固定値） |
| [tests/db/security.test.ts](tests/db/security.test.ts) | RLS が全テーブルで有効か、どのロールがどの権限を持つか、`app_runtime` が定義の変更や RLS の迂回をできないか |
| [tests/db/budget-estimate.test.ts](tests/db/budget-estimate.test.ts) | 改訂しても当初値が残る、0 分と未入力の区別、権限ごとの閲覧の範囲 |
| [tests/db/timer.test.ts](tests/db/timer.test.ts) | 開始・停止・切り替え、古い画面からの操作が 409 になること |
| [tests/db/invitations.test.ts](tests/db/invitations.test.ts) | 招待のトークンのハッシュ保存、同時の受諾 |
| [tests/e2e/calendar.spec.ts](tests/e2e/calendar.spec.ts)・[tests/e2e/timer.spec.ts](tests/e2e/timer.spec.ts) | カレンダーのドラッグでの追加、タイマーの開始と停止を画面で操作するテスト |
| [.github/workflows/check.yml](.github/workflows/check.yml) | CI の段階分け（下書きは軽いチェック、Ready for review で DB と E2E） |
