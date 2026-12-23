-- CreateEnum
CREATE TYPE "RevisionReason" AS ENUM ('SCOPE_CHANGE', 'NEW_INFORMATION', 'INPUT_ERROR', 'OTHER');

-- CreateTable
CREATE TABLE "budget_revisions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "revision_no" INTEGER NOT NULL,
    "minutes" INTEGER NOT NULL,
    "reason_category" "RevisionReason",
    "note" TEXT,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "budget_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "estimate_revisions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "revision_no" INTEGER NOT NULL,
    "minutes" INTEGER NOT NULL,
    "reason_category" "RevisionReason",
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "estimate_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "budget_revisions_organization_id_idx" ON "budget_revisions"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "budget_revisions_task_id_revision_no_key" ON "budget_revisions"("task_id", "revision_no");

-- CreateIndex
CREATE INDEX "estimate_revisions_membership_id_idx" ON "estimate_revisions"("membership_id");

-- CreateIndex
CREATE INDEX "estimate_revisions_organization_id_idx" ON "estimate_revisions"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "estimate_revisions_task_id_membership_id_revision_no_key" ON "estimate_revisions"("task_id", "membership_id", "revision_no");

-- AddForeignKey
ALTER TABLE "budget_revisions" ADD CONSTRAINT "budget_revisions_task_id_organization_id_fkey" FOREIGN KEY ("task_id", "organization_id") REFERENCES "tasks"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "budget_revisions" ADD CONSTRAINT "budget_revisions_created_by_id_organization_id_fkey" FOREIGN KEY ("created_by_id", "organization_id") REFERENCES "memberships"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "estimate_revisions" ADD CONSTRAINT "estimate_revisions_task_id_organization_id_fkey" FOREIGN KEY ("task_id", "organization_id") REFERENCES "tasks"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "estimate_revisions" ADD CONSTRAINT "estimate_revisions_membership_id_organization_id_fkey" FOREIGN KEY ("membership_id", "organization_id") REFERENCES "memberships"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ここから下は Prisma スキーマで書けないものを手で追記している（docs/database.md）。--------

-- 時間は 0 分以上（0 分は「明示的に 0 と入力された」こと。docs/requirements.md）。
ALTER TABLE "budget_revisions" ADD CONSTRAINT "budget_revisions_minutes_not_negative"
  CHECK ("minutes" >= 0);
ALTER TABLE "estimate_revisions" ADD CONSTRAINT "estimate_revisions_minutes_not_negative"
  CHECK ("minutes" >= 0);

-- 通し番号は 1 から。1 番（当初値）には理由区分を付けず、2 番以降（改訂）には必ず付ける。
ALTER TABLE "budget_revisions" ADD CONSTRAINT "budget_revisions_revision_no_positive"
  CHECK ("revision_no" >= 1);
ALTER TABLE "budget_revisions" ADD CONSTRAINT "budget_revisions_reason_only_on_revision"
  CHECK (("revision_no" = 1) = ("reason_category" IS NULL));
ALTER TABLE "estimate_revisions" ADD CONSTRAINT "estimate_revisions_revision_no_positive"
  CHECK ("revision_no" >= 1);
ALTER TABLE "estimate_revisions" ADD CONSTRAINT "estimate_revisions_reason_only_on_revision"
  CHECK (("revision_no" = 1) = ("reason_category" IS NULL));

-- メモは、あるなら空白だけにしない。理由区分が「その他」ならメモを必ず書く。
ALTER TABLE "budget_revisions" ADD CONSTRAINT "budget_revisions_note_not_blank"
  CHECK ("note" IS NULL OR length(btrim("note")) > 0);
ALTER TABLE "budget_revisions" ADD CONSTRAINT "budget_revisions_other_needs_note"
  CHECK ("reason_category" IS DISTINCT FROM 'OTHER' OR "note" IS NOT NULL);
ALTER TABLE "estimate_revisions" ADD CONSTRAINT "estimate_revisions_note_not_blank"
  CHECK ("note" IS NULL OR length(btrim("note")) > 0);
ALTER TABLE "estimate_revisions" ADD CONSTRAINT "estimate_revisions_other_needs_note"
  CHECK ("reason_category" IS DISTINCT FROM 'OTHER' OR "note" IS NOT NULL);

-- テーブルへの権限は、init_identity の ALTER DEFAULT PRIVILEGES で app_runtime にだけ付く。
-- 履歴は追記のみなので、app_runtime から更新と削除の権限を外す（当初値を書き換えられないように）。
REVOKE UPDATE, DELETE ON "budget_revisions" FROM app_runtime;
REVOKE UPDATE, DELETE ON "estimate_revisions" FROM app_runtime;

-- RLS：Data API からは拒否し、app_runtime にだけ読み書きを許す（更新・削除は上の REVOKE で止める）。
ALTER TABLE "budget_revisions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "estimate_revisions" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "app_runtime_all" ON "budget_revisions" FOR ALL TO app_runtime USING (true) WITH CHECK (true);
CREATE POLICY "app_runtime_all" ON "estimate_revisions" FOR ALL TO app_runtime USING (true) WITH CHECK (true);
