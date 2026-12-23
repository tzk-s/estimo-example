-- CreateEnum
CREATE TYPE "MembershipRole" AS ENUM ('ADMIN', 'MEMBER');

-- CreateEnum
CREATE TYPE "MembershipStatus" AS ENUM ('ACTIVE', 'DISABLED');

-- CreateEnum
CREATE TYPE "InvitationStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REVOKED');

-- CreateTable
CREATE TABLE "organizations" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Tokyo',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "profiles" (
    "id" UUID NOT NULL,
    "display_name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "memberships" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "profile_id" UUID NOT NULL,
    "role" "MembershipRole" NOT NULL,
    "status" "MembershipStatus" NOT NULL DEFAULT 'ACTIVE',
    "disabled_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "memberships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invitations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "role" "MembershipRole" NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "status" "InvitationStatus" NOT NULL DEFAULT 'PENDING',
    "invited_by_id" UUID NOT NULL,
    "accepted_by_id" UUID,
    "accepted_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "invitations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "memberships_profile_id_key" ON "memberships"("profile_id");

-- CreateIndex
CREATE INDEX "memberships_organization_id_idx" ON "memberships"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "memberships_id_organization_id_key" ON "memberships"("id", "organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "invitations_token_hash_key" ON "invitations"("token_hash");

-- CreateIndex
CREATE INDEX "invitations_organization_id_status_idx" ON "invitations"("organization_id", "status");

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_invited_by_id_organization_id_fkey" FOREIGN KEY ("invited_by_id", "organization_id") REFERENCES "memberships"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_accepted_by_id_fkey" FOREIGN KEY ("accepted_by_id") REFERENCES "profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- ここから下は手で追記した SQL（Prisma スキーマでは書けない内容）。
-- ---------------------------------------------------------------------------

-- 値の整合性 ---------------------------------------------------------------

-- 無効化された所属だけが、無効化した日時を持つ。
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_disabled_at_matches_status"
  CHECK (("status" = 'DISABLED') = ("disabled_at" IS NOT NULL));

-- 受諾された招待だけが、受諾した人と日時を持つ。
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_accepted_matches_status"
  CHECK (
    ("status" = 'ACCEPTED') = ("accepted_by_id" IS NOT NULL)
    AND ("accepted_by_id" IS NULL) = ("accepted_at" IS NULL)
  );

-- 招待はメールアドレスで照合するので、小文字に揃えて保存する。
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_email_lowercase"
  CHECK ("email" = lower("email"));

-- Data API（PostgREST）からのアクセスを拒否する -----------------------------
-- ブラウザに公開されるキー（anon・authenticated）で業務テーブルを読み書きされないように、
-- これらのロールには権限を与えず、ポリシーも作らない（docs/architecture.md）。
-- service_role も Data API から使わないので、権限を与えない。

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE prisma IN SCHEMA public
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE prisma IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated, service_role;
-- 関数は、既定ではすべてのロールが実行できる。今後作る関数（期限切れデータの削除など）を
-- アプリのロールや Data API から実行できないように、既定の実行権限を外す。
ALTER DEFAULT PRIVILEGES FOR ROLE prisma
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- アプリの実行時のロール（app_runtime）-------------------------------------
-- 業務テーブルの読み書きだけを許す。テーブル定義の変更・TRUNCATE はできない。
-- 今後のマイグレーションで作るテーブルにも、同じ権限が付く。

GRANT SELECT, INSERT, UPDATE, DELETE
  ON "organizations", "profiles", "memberships", "invitations"
  TO app_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE prisma IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE prisma IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO app_runtime;

-- RLS ------------------------------------------------------------------------
-- すべてのテーブルで RLS を有効にする。ポリシーは app_runtime にだけ与える。
-- 組織ごとの絞り込みは、アプリの usecases で行う（docs/architecture.md）。
-- 新しいテーブルを作るときも、同じ設定をする（tests/db/security.test.ts で確認）。

ALTER TABLE "organizations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "memberships" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invitations" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "app_runtime_all" ON "organizations" FOR ALL TO app_runtime USING (true) WITH CHECK (true);
CREATE POLICY "app_runtime_all" ON "profiles" FOR ALL TO app_runtime USING (true) WITH CHECK (true);
CREATE POLICY "app_runtime_all" ON "memberships" FOR ALL TO app_runtime USING (true) WITH CHECK (true);
CREATE POLICY "app_runtime_all" ON "invitations" FOR ALL TO app_runtime USING (true) WITH CHECK (true);

-- Prisma のマイグレーション履歴のテーブルも、RLS を有効にしてポリシーを作らない。
-- 所有者の prisma ロールだけが使う。
-- シャドウ DB にはこのテーブルがないため、ある場合だけ実行する。
DO $$
BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    ALTER TABLE public."_prisma_migrations" ENABLE ROW LEVEL SECURITY;
  END IF;
END
$$;
