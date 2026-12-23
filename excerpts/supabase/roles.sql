-- ローカル開発用の DB ロール。
-- `supabase start`（初回）と `supabase db reset` のときに、Supabase CLI がこのファイルを実行する。
-- パスワードはローカル専用の固定値で、秘密情報ではない。本番では使わない。
-- 本番のロールは、本番の DB で別にパスワードを生成して作る。

-- prisma：マイグレーション用。テーブルの所有者になる。
-- Supabase の Prisma 用ユーザーの手順と同じく bypassrls と createdb（シャドウ DB 用）を付ける。
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'prisma') then
    create role prisma with login password 'prisma-local' bypassrls createdb;
  end if;
end
$$;
grant prisma to postgres;
grant usage, create on schema public to prisma;

-- app_runtime：アプリの実行時用。業務テーブルの読み書きだけを行い、RLS を迂回しない。
-- テーブルへの権限は、Prisma のマイグレーションで与える。
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_runtime') then
    create role app_runtime with login password 'app-runtime-local' nobypassrls;
  end if;
end
$$;
grant usage on schema public to app_runtime;
