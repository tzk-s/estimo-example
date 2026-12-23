// DB のロール・権限・RLS・制約が、設計どおりになっていることを確かめる（docs/database.md）。
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  appendOnlyTables,
  appRuntimeDatabaseUrl,
  businessTables,
  migrationDatabaseUrl,
  noDeleteTables,
  seedProfileId,
  softDeleteTables,
} from "./local-env";

const PERMISSION_DENIED = "42501";
const UNIQUE_VIOLATION = "23505";
const FOREIGN_KEY_VIOLATION = "23503";
const CHECK_VIOLATION = "23514";

// シードの固定 ID（prisma/seed.ts）。利用者の ID は Auth が決めるので、メールアドレスから引く。
const seed = {
  orgA: "00000000-0000-4000-8000-00000000a000",
  orgB: "00000000-0000-4000-8000-00000000b000",
  memberAEmail: "member-a@example.com",
  membershipAdminB: "00000000-0000-4000-8000-00000000b101",
  membershipMemberA: "00000000-0000-4000-8000-00000000a102",
  projectA: "00000000-0000-4000-8000-00000000a201",
  projectB: "00000000-0000-4000-8000-00000000b201",
  taskA1: "00000000-0000-4000-8000-00000000a301",
  taskA2: "00000000-0000-4000-8000-00000000a302",
  membershipAdminA: "00000000-0000-4000-8000-00000000a101",
} as const;

let owner: pg.Client;
let app: pg.Client;
let memberA: string;

beforeAll(async () => {
  owner = new pg.Client({ connectionString: migrationDatabaseUrl });
  app = new pg.Client({ connectionString: appRuntimeDatabaseUrl });
  await owner.connect();
  await app.connect();
  memberA = await seedProfileId(owner, seed.memberAEmail);
});

afterAll(async () => {
  await owner?.end();
  await app?.end();
});

// 変更を残さないように、トランザクションの中で実行して最後に取り消す。
const inRollback = async <T>(client: pg.Client, run: () => Promise<T>): Promise<T> => {
  await client.query("begin");
  try {
    return await run();
  } finally {
    await client.query("rollback");
  }
};

const errorCodeOf = async (run: () => Promise<unknown>): Promise<string | undefined> => {
  try {
    await run();
    return undefined;
  } catch (error) {
    return error instanceof Error && "code" in error ? String(error.code) : undefined;
  }
};

describe("public スキーマのテーブル", () => {
  it("すべてのテーブルで RLS が有効になっている", async () => {
    const { rows } = await owner.query<{ relname: string }>(
      `select relname from pg_class
       where relnamespace = 'public'::regnamespace and relkind in ('r', 'p') and not relrowsecurity`,
    );
    expect(rows.map((row) => row.relname)).toEqual([]);
  });

  it("業務テーブルの一覧がテストの一覧と一致する（テーブルを追加したらテストも更新する）", async () => {
    const { rows } = await owner.query<{ relname: string }>(
      `select relname from pg_class
       where relnamespace = 'public'::regnamespace and relkind in ('r', 'p') and relname <> '_prisma_migrations'
       order by relname`,
    );
    expect(rows.map((row) => row.relname)).toEqual([...businessTables].sort());
  });

  it("ポリシーは app_runtime にだけ与えられている", async () => {
    const { rows } = await owner.query<{ tablename: string; roles: string[] }>(
      `select tablename, roles::text[] as roles from pg_policies where schemaname = 'public' order by tablename`,
    );
    expect(rows.map((row) => row.tablename)).toEqual([...businessTables].sort());
    for (const row of rows) {
      expect(row.roles).toEqual(["app_runtime"]);
    }
  });

  it("anon・authenticated・service_role は、どのテーブルにも権限を持たない", async () => {
    const { rows } = await owner.query(
      `select grantee, table_name, privilege_type from information_schema.role_table_grants
       where table_schema = 'public' and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC')`,
    );
    expect(rows).toEqual([]);
  });
});

describe("app_runtime ロール", () => {
  it("RLS を迂回できず、スーパーユーザーでもない", async () => {
    const { rows } = await owner.query<{ rolsuper: boolean; rolbypassrls: boolean; rolcreaterole: boolean; rolcreatedb: boolean }>(
      `select rolsuper, rolbypassrls, rolcreaterole, rolcreatedb from pg_roles where rolname = 'app_runtime'`,
    );
    expect(rows).toEqual([{ rolsuper: false, rolbypassrls: false, rolcreaterole: false, rolcreatedb: false }]);
  });

  const restricted: readonly string[] = [...appendOnlyTables, ...softDeleteTables, ...noDeleteTables];
  const writableTables = businessTables.filter((table) => !restricted.includes(table));

  const grantsOf = async (table: string): Promise<string[]> => {
    const { rows } = await owner.query<{ privilege_type: string }>(
      `select privilege_type from information_schema.role_table_grants
       where table_schema = 'public' and table_name = $1 and grantee = 'app_runtime' order by privilege_type`,
      [table],
    );
    return rows.map((row) => row.privilege_type);
  };

  it.each(writableTables)("%s を読み書きできる", async (table) => {
    await inRollback(app, async () => {
      await app.query(`select * from public.${table} limit 1`);
      await app.query(`update public.${table} set created_at = created_at where false`);
      await app.query(`delete from public.${table} where false`);
    });
  });

  it.each(appendOnlyTables)("%s は読み取りと追加だけができ、更新・削除はできない（追記のみ）", async (table) => {
    await inRollback(app, () => app.query(`select * from public.${table} limit 1`));
    const update = await errorCodeOf(() =>
      inRollback(app, () => app.query(`update public.${table} set minutes = minutes where false`)),
    );
    const remove = await errorCodeOf(() => inRollback(app, () => app.query(`delete from public.${table} where false`)));
    expect(update).toBe(PERMISSION_DENIED);
    expect(remove).toBe(PERMISSION_DENIED);
    expect(await grantsOf(table)).toEqual(["INSERT", "SELECT"]);
  });

  it.each(softDeleteTables)("%s は読み取り・追加・更新ができ、削除はできない（論理削除）", async (table) => {
    await inRollback(app, async () => {
      await app.query(`select * from public.${table} limit 1`);
      await app.query(`update public.${table} set deleted_at = now() where false`);
    });
    const remove = await errorCodeOf(() => inRollback(app, () => app.query(`delete from public.${table} where false`)));
    expect(remove).toBe(PERMISSION_DENIED);
    expect(await grantsOf(table)).toEqual(["INSERT", "SELECT", "UPDATE"]);
  });

  it.each(noDeleteTables)("%s は読み取り・追加・更新ができ、削除はできない（書き直しは編集で行う）", async (table) => {
    await inRollback(app, async () => {
      await app.query(`select * from public.${table} limit 1`);
      await app.query(`update public.${table} set updated_at = updated_at where false`);
    });
    const remove = await errorCodeOf(() => inRollback(app, () => app.query(`delete from public.${table} where false`)));
    expect(remove).toBe(PERMISSION_DENIED);
    expect(await grantsOf(table)).toEqual(["INSERT", "SELECT", "UPDATE"]);
  });

  it("組織を追加できる", async () => {
    await inRollback(app, async () => {
      const { rowCount } = await app.query(
        `insert into public.organizations (id, name, updated_at) values ($1, 'テスト組織', now())`,
        [randomUUID()],
      );
      expect(rowCount).toBe(1);
    });
  });

  it("テーブルを作れない", async () => {
    const code = await errorCodeOf(() => inRollback(app, () => app.query("create table public.should_fail (id int)")));
    expect(code).toBe(PERMISSION_DENIED);
  });

  it("テーブル定義を変更・削除できない", async () => {
    const alter = await errorCodeOf(() =>
      inRollback(app, () => app.query("alter table public.organizations add column should_fail int")),
    );
    expect(alter).toBe(PERMISSION_DENIED);

    const drop = await errorCodeOf(() => inRollback(app, () => app.query("drop table public.invitations")));
    expect(drop).toBe(PERMISSION_DENIED);
  });

  it("TRUNCATE できない", async () => {
    const code = await errorCodeOf(() => inRollback(app, () => app.query("truncate public.invitations")));
    expect(code).toBe(PERMISSION_DENIED);
  });

  it("マイグレーションの履歴を読めない", async () => {
    const code = await errorCodeOf(() => app.query("select * from public._prisma_migrations"));
    expect(code).toBe(PERMISSION_DENIED);
  });
});

describe("制約", () => {
  it("1 人の利用者は、2 つ目の組織に所属できない", async () => {
    const code = await errorCodeOf(() =>
      inRollback(app, () =>
        app.query(
          `insert into public.memberships (id, organization_id, profile_id, role, updated_at)
           values ($1, $2, $3, 'MEMBER', now())`,
          [randomUUID(), seed.orgB, memberA],
        ),
      ),
    );
    expect(code).toBe(UNIQUE_VIOLATION);
  });

  it("無効化された所属だけが、無効化した日時を持つ", async () => {
    const withoutDate = await errorCodeOf(() =>
      inRollback(app, () =>
        app.query(`update public.memberships set status = 'DISABLED', disabled_at = null where profile_id = $1`, [
          memberA,
        ]),
      ),
    );
    expect(withoutDate).toBe(CHECK_VIOLATION);

    const activeWithDate = await errorCodeOf(() =>
      inRollback(app, () =>
        app.query(`update public.memberships set disabled_at = now() where profile_id = $1`, [memberA]),
      ),
    );
    expect(activeWithDate).toBe(CHECK_VIOLATION);
  });

  it("他の組織の所属を、招待した人にできない", async () => {
    const code = await errorCodeOf(() =>
      inRollback(app, () =>
        app.query(
          `insert into public.invitations (id, organization_id, email, role, token_hash, expires_at, invited_by_id, updated_at)
           values ($1, $2, 'cross-org@example.com', 'MEMBER', $3, now() + interval '1 day', $4, now())`,
          [randomUUID(), seed.orgA, `hash-${randomUUID()}`, seed.membershipAdminB],
        ),
      ),
    );
    expect(code).toBe(FOREIGN_KEY_VIOLATION);
  });

  it("招待のメールアドレスは小文字でなければならない", async () => {
    const code = await errorCodeOf(() =>
      inRollback(app, () => app.query(`update public.invitations set email = 'Invitee@Example.com'`)),
    );
    expect(code).toBe(CHECK_VIOLATION);
  });

  it("受諾した人と日時がない招待を、受諾済みにできない", async () => {
    const code = await errorCodeOf(() =>
      inRollback(app, () => app.query(`update public.invitations set status = 'ACCEPTED'`)),
    );
    expect(code).toBe(CHECK_VIOLATION);
  });

  it("作業単位は、他の組織の案件に作れない", async () => {
    const code = await errorCodeOf(() =>
      inRollback(app, () =>
        app.query(
          `insert into public.tasks (id, organization_id, project_id, title, updated_at)
           values ($1, $2, $3, '組織をまたぐ作業単位', now())`,
          [randomUUID(), seed.orgA, seed.projectB],
        ),
      ),
    );
    expect(code).toBe(FOREIGN_KEY_VIOLATION);
  });

  it("他の組織の所属を、作業単位の担当者にできない", async () => {
    const code = await errorCodeOf(() =>
      inRollback(app, () =>
        app.query(
          `insert into public.task_assignees (id, organization_id, task_id, membership_id)
           values ($1, $2, $3, $4)`,
          [randomUUID(), seed.orgA, seed.taskA1, seed.membershipAdminB],
        ),
      ),
    );
    expect(code).toBe(FOREIGN_KEY_VIOLATION);
  });

  it("同じ人を、同じ作業単位の担当者に 2 回入れられない", async () => {
    const code = await errorCodeOf(() =>
      inRollback(app, () =>
        app.query(
          `insert into public.task_assignees (id, organization_id, task_id, membership_id)
           values ($1, $2, $3, $4)`,
          [randomUUID(), seed.orgA, seed.taskA1, seed.membershipMemberA],
        ),
      ),
    );
    expect(code).toBe(UNIQUE_VIOLATION);
  });

  it("アーカイブした案件だけが、アーカイブした日時を持つ", async () => {
    const withoutDate = await errorCodeOf(() =>
      inRollback(app, () =>
        app.query(`update public.projects set status = 'ARCHIVED', archived_at = null where id = $1`, [seed.projectA]),
      ),
    );
    expect(withoutDate).toBe(CHECK_VIOLATION);
  });

  it("予算の入力者に、他の組織の所属を使えない", async () => {
    const code = await errorCodeOf(() =>
      inRollback(app, () =>
        app.query(
          `insert into public.budget_revisions (id, organization_id, task_id, revision_no, minutes, reason_category, created_by_id)
           values ($1, $2, $3, 99, 60, 'INPUT_ERROR', $4)`,
          [randomUUID(), seed.orgA, seed.taskA1, seed.membershipAdminB],
        ),
      ),
    );
    expect(code).toBe(FOREIGN_KEY_VIOLATION);
  });

  it("見積もりは、他の組織の作業単位に付けられない", async () => {
    const code = await errorCodeOf(() =>
      inRollback(app, () =>
        app.query(
          `insert into public.estimate_revisions (id, organization_id, task_id, membership_id, revision_no, minutes)
           values ($1, $2, $3, $4, 1, 60)`,
          [randomUUID(), seed.orgB, seed.taskA1, seed.membershipAdminB],
        ),
      ),
    );
    expect(code).toBe(FOREIGN_KEY_VIOLATION);
  });

  it.each([
    ["負の時間", 99, -1, "INPUT_ERROR", null, CHECK_VIOLATION],
    ["当初値（1 番）に理由区分", 1, 60, "INPUT_ERROR", null, CHECK_VIOLATION],
    ["改訂に理由区分なし", 99, 60, null, null, CHECK_VIOLATION],
    ["「その他」でメモなし", 99, 60, "OTHER", null, CHECK_VIOLATION],
    ["空白だけのメモ", 99, 60, "INPUT_ERROR", "  ", CHECK_VIOLATION],
    ["通し番号の重複", 1, 60, null, null, UNIQUE_VIOLATION],
  ] as const)("見積もりの履歴の制約：%s は入れられない", async (_label, revisionNo, minutes, reason, note, expected) => {
    const code = await errorCodeOf(() =>
      inRollback(app, () =>
        app.query(
          `insert into public.estimate_revisions
             (id, organization_id, task_id, membership_id, revision_no, minutes, reason_category, note)
           values ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [randomUUID(), seed.orgA, seed.taskA1, seed.membershipMemberA, revisionNo, minutes, reason, note],
        ),
      ),
    );
    expect(code).toBe(expected);
  });

  it("予算の履歴にも、同じ制約がある（当初値に理由区分、改訂に理由区分なし、負の時間）", async () => {
    const insert = (revisionNo: number, minutes: number, reason: string | null) =>
      errorCodeOf(() =>
        inRollback(app, () =>
          app.query(
            `insert into public.budget_revisions
               (id, organization_id, task_id, revision_no, minutes, reason_category, created_by_id)
             values ($1, $2, $3, $4, $5, $6, $7)`,
            [randomUUID(), seed.orgA, seed.taskA2, revisionNo, minutes, reason, seed.membershipAdminA],
          ),
        ),
      );
    expect(await insert(1, 60, "SCOPE_CHANGE")).toBe(CHECK_VIOLATION);
    expect(await insert(2, 60, null)).toBe(CHECK_VIOLATION);
    expect(await insert(2, -1, "SCOPE_CHANGE")).toBe(CHECK_VIOLATION);
    // 対照：正しい形なら入る。
    expect(await insert(1, 0, null)).toBeUndefined();
  });

  it("実績は、他の組織の作業単位や所属に付けられない", async () => {
    const insert = (organizationId: string, membershipId: string, updatedById: string) =>
      errorCodeOf(() =>
        inRollback(app, () =>
          app.query(
            `insert into public.time_entries
               (id, organization_id, task_id, membership_id, work_date, minutes, activity_type, updated_by_id, updated_at)
             values ($1, $2, $3, $4, '2026-11-17', 60, 'IMPLEMENTATION', $5, now())`,
            [randomUUID(), organizationId, seed.taskA1, membershipId, updatedById],
          ),
        ),
      );
    expect(await insert(seed.orgB, seed.membershipAdminB, seed.membershipAdminB)).toBe(FOREIGN_KEY_VIOLATION);
    expect(await insert(seed.orgA, seed.membershipAdminB, seed.membershipMemberA)).toBe(FOREIGN_KEY_VIOLATION);
    expect(await insert(seed.orgA, seed.membershipMemberA, seed.membershipAdminB)).toBe(FOREIGN_KEY_VIOLATION);
    // 対照：同じ組織なら入る。
    expect(await insert(seed.orgA, seed.membershipMemberA, seed.membershipMemberA)).toBeUndefined();
  });

  it.each([0, 1441, -5])("実績の時間は 1〜1440 分（%i 分は入れられない）", async (minutes) => {
    const code = await errorCodeOf(() =>
      inRollback(app, () =>
        app.query(
          `insert into public.time_entries
             (id, organization_id, task_id, membership_id, work_date, minutes, activity_type, updated_by_id, updated_at)
           values ($1, $2, $3, $4, '2026-11-17', $5, 'IMPLEMENTATION', $4, now())`,
          [randomUUID(), seed.orgA, seed.taskA1, seed.membershipMemberA, minutes],
        ),
      ),
    );
    expect(code).toBe(CHECK_VIOLATION);
  });

  it("振り返りの制約（理由は 1 つ以上、「その他」はメモが必須、空白だけのメモ・改善策、snapshot はオブジェクト、1 人 1 種類 1 件）", async () => {
    const insert = (
      reasons: string | null,
      note: string | null,
      nextAction: string | null,
      snapshot = "{}",
      membershipId: string = seed.membershipAdminA,
    ) =>
      errorCodeOf(() =>
        inRollback(app, () =>
          app.query(
            `insert into public.reflections
               (id, organization_id, task_id, membership_id, comparison_type, reason_categories, note, next_action, snapshot, updated_at)
             values ($1, $2, $3, $4, 'BUDGET_ESTIMATE', $5::"ReflectionReason"[], $6, $7, $8::jsonb, now())`,
            [randomUUID(), seed.orgA, seed.taskA1, membershipId, reasons, note, nextAction, snapshot],
          ),
        ),
      );
    expect(await insert("{}", null, null)).toBe(CHECK_VIOLATION);
    expect(await insert(null, null, null)).toBe(CHECK_VIOLATION);
    expect(await insert("{OTHER}", null, null)).toBe(CHECK_VIOLATION);
    expect(await insert("{REWORK}", "  ", null)).toBe(CHECK_VIOLATION);
    expect(await insert("{REWORK}", null, " ")).toBe(CHECK_VIOLATION);
    expect(await insert("{REWORK}", null, null, "[]")).toBe(CHECK_VIOLATION);
    // 他の組織の所属では書けない。
    expect(await insert("{REWORK}", null, null, "{}", seed.membershipAdminB)).toBe(FOREIGN_KEY_VIOLATION);
    // 対照：正しい形なら入る。
    expect(await insert("{OTHER,REWORK}", "理由", null)).toBeUndefined();
    // シードにある（作業単位, メンバー A, ESTIMATE_ACTUAL）と同じ組み合わせは 2 件目を作れない。
    const duplicate = await errorCodeOf(() =>
      inRollback(app, () =>
        app.query(
          `insert into public.reflections
             (id, organization_id, task_id, membership_id, comparison_type, reason_categories, snapshot, updated_at)
           values ($1, $2, $3, $4, 'ESTIMATE_ACTUAL', '{REWORK}', '{}', now())`,
          [randomUUID(), seed.orgA, seed.taskA1, seed.membershipMemberA],
        ),
      ),
    );
    expect(duplicate).toBe(UNIQUE_VIOLATION);
  });

  it("取消した作業単位だけが、取消した日時を持つ", async () => {
    const withoutDate = await errorCodeOf(() =>
      inRollback(app, () =>
        app.query(`update public.tasks set status = 'CANCELED', canceled_at = null where id = $1`, [seed.taskA1]),
      ),
    );
    const activeWithDate = await errorCodeOf(() =>
      inRollback(app, () => app.query(`update public.tasks set canceled_at = now() where id = $1`, [seed.taskA1])),
    );
    expect(withoutDate).toBe(CHECK_VIOLATION);
    expect(activeWithDate).toBe(CHECK_VIOLATION);
  });

  it("案件名と作業単位名は空にできない", async () => {
    const project = await errorCodeOf(() =>
      inRollback(app, () => app.query(`update public.projects set name = '  ' where id = $1`, [seed.projectA])),
    );
    const task = await errorCodeOf(() =>
      inRollback(app, () => app.query(`update public.tasks set title = '' where id = $1`, [seed.taskA1])),
    );
    expect(project).toBe(CHECK_VIOLATION);
    expect(task).toBe(CHECK_VIOLATION);
  });
});
