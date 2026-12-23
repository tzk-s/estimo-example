// 招待リンクの発行・一覧・取り消し・確認・受諾を、API を通して確かめる
// （docs/requirements.md の「組織と参加」、docs/permissions.md の「招待・参加・管理者変更の範囲」、
//  docs/data-model.md の「同時実行」）。
import { createHash } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  addMember,
  callApi,
  createOrganizationWithAdmin,
  CreatedRows,
  expectJson,
  signUpAccount,
  type Account,
  type Member,
} from "./api-support";
import { migrationDatabaseUrl, pointAppToLocalSupabase } from "./local-env";

const createdSchema = z.object({ invitationId: z.string(), token: z.string(), expiresAt: z.string() });
const previewSchema = z.object({
  organizationName: z.string(),
  invitedByName: z.string(),
  role: z.string(),
  email: z.string(),
  expiresAt: z.string(),
  alreadyMember: z.boolean(),
});
const listSchema = z.object({
  invitations: z.array(
    z.object({
      invitationId: z.string(),
      email: z.string(),
      role: z.string(),
      state: z.string(),
      expiresAt: z.string(),
      invitedByName: z.string(),
      acceptedByName: z.string().nullable(),
      acceptedAt: z.string().nullable(),
      createdAt: z.string(),
    }),
  ),
});
const errorSchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

let owner: pg.Client;
const rows = new CreatedRows();
let admin: Member;
let member: Member;
let otherAdmin: Member;

const invite = async (email: string, role: "ADMIN" | "MEMBER" = "MEMBER", by: Member = admin) =>
  expectJson(await callApi(by, "POST", "/api/invitations", { email, role }), 201, createdSchema);

const preview = (account: Account, token: string) => callApi(account, "POST", "/api/invitations/preview", { token });
const accept = (account: Account, token: string, displayName = "招待された人") =>
  callApi(account, "POST", "/api/invitations/accept", { token, displayName });

const errorCode = async (response: Response, status: number): Promise<string> =>
  (await expectJson(response, status, errorSchema)).error.code;

const invitationRow = async (invitationId: string) => {
  const { rows: found } = await owner.query<{
    status: string;
    token_hash: string;
    email: string;
    accepted_by_id: string | null;
    accepted_at: Date | null;
  }>(`select status, token_hash, email, accepted_by_id, accepted_at from public.invitations where id = $1`, [
    invitationId,
  ]);
  return found[0];
};

const membershipsOf = async (profileId: string) =>
  (
    await owner.query<{ organization_id: string; role: string }>(
      `select organization_id, role from public.memberships where profile_id = $1`,
      [profileId],
    )
  ).rows;

const expire = (invitationId: string) =>
  owner.query(`update public.invitations set expires_at = now() - interval '1 minute' where id = $1`, [invitationId]);

beforeAll(async () => {
  pointAppToLocalSupabase();
  owner = new pg.Client({ connectionString: migrationDatabaseUrl });
  await owner.connect();
  admin = await createOrganizationWithAdmin(owner, rows, "招待の組織");
  member = await addMember(owner, rows, admin.organizationId, { displayName: "既存のメンバー" });
  otherAdmin = await createOrganizationWithAdmin(owner, rows, "別の組織");
});

afterAll(async () => {
  await rows.remove(owner);
  await owner?.end();
});

describe("発行", () => {
  it("トークンは 1 回だけ返し、DB にはハッシュだけを保存する。有効期限は 7 日", async () => {
    const before = Date.now();
    const created = await invite("issue@example.com");
    expect(created.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const expiresIn = new Date(created.expiresAt).getTime() - before;
    expect(expiresIn).toBeGreaterThan(7 * 24 * 60 * 60 * 1000 - 60_000);
    expect(expiresIn).toBeLessThanOrEqual(7 * 24 * 60 * 60 * 1000 + 60_000);
    const row = await invitationRow(created.invitationId);
    expect(row?.status).toBe("PENDING");
    expect(row?.token_hash).toBe(createHash("sha256").update(created.token).digest("hex"));
    const { rows: leaked } = await owner.query(
      `select 1 from public.invitations where token_hash = $1 or email = $1`,
      [created.token],
    );
    expect(leaked).toHaveLength(0);
    // 一覧にもトークンは出ない。
    const list = await callApi(admin, "GET", "/api/invitations");
    expect(await list.text()).not.toContain(created.token);
  });

  it("メールアドレスは小文字にそろえる。形式が違えば 400", async () => {
    const created = await invite("  Mixed.Case@Example.COM ");
    expect((await invitationRow(created.invitationId))?.email).toBe("mixed.case@example.com");
    for (const body of [{ email: "not-an-email", role: "MEMBER" }, { email: "a@example.com", role: "OWNER" }]) {
      expect(await errorCode(await callApi(admin, "POST", "/api/invitations", body), 400)).toBe("VALIDATION_ERROR");
    }
  });

  it("同じ組織にすでに所属している人のメールアドレスには発行しない（409）", async () => {
    const response = await callApi(admin, "POST", "/api/invitations", { email: member.email, role: "MEMBER" });
    expect(await errorCode(response, 409)).toBe("ALREADY_MEMBER");
  });

  it("メンバーは発行・一覧・取り消しができない（403）", async () => {
    const created = await invite("member-cannot@example.com");
    for (const [method, path, body] of [
      ["POST", "/api/invitations", { email: "x@example.com", role: "MEMBER" }],
      ["GET", "/api/invitations", undefined],
      ["POST", `/api/invitations/${created.invitationId}/revoke`, undefined],
    ] as const) {
      expect(await errorCode(await callApi(member, method, path, body), 403)).toBe("FORBIDDEN");
    }
    expect((await invitationRow(created.invitationId))?.status).toBe("PENDING");
  });
});

describe("確認（受諾の前に表示する内容）", () => {
  it("招待されたメールアドレスの人には、組織名・招待した人・権限・有効期限を返す", async () => {
    const invitee = await signUpAccount(rows);
    const created = await invite(invitee.email, "ADMIN");
    const body = await expectJson(await preview(invitee, created.token), 200, previewSchema);
    expect(body).toEqual({
      organizationName: "招待の組織",
      invitedByName: "管理者",
      role: "ADMIN",
      email: invitee.email,
      expiresAt: created.expiresAt,
      alreadyMember: false,
    });
  });

  it("別のメールアドレスの人には 403 で、組織名などを返さない", async () => {
    const invitee = await signUpAccount(rows);
    const stranger = await signUpAccount(rows);
    const created = await invite(invitee.email);
    const response = await preview(stranger, created.token);
    const text = await response.text();
    expect(response.status).toBe(403);
    expect(errorSchema.parse(JSON.parse(text)).error.code).toBe("INVITATION_EMAIL_MISMATCH");
    expect(text).not.toContain("招待の組織");
  });

  it("存在しないトークンは 404、形式が違うトークンは 400", async () => {
    const someone = await signUpAccount(rows);
    expect(await errorCode(await preview(someone, "b".repeat(43)), 404)).toBe("NOT_FOUND");
    expect(await errorCode(await preview(someone, "short"), 400)).toBe("VALIDATION_ERROR");
  });

  it("すでに所属がある人には alreadyMember: true を返す", async () => {
    const created = await invite(otherAdmin.email);
    expect((await expectJson(await preview(otherAdmin, created.token), 200, previewSchema)).alreadyMember).toBe(true);
  });
});

describe("受諾", () => {
  it("招待の権限で所属が作られ、招待は ACCEPTED になり、組織の API を使えるようになる", async () => {
    const invitee = await signUpAccount(rows);
    const created = await invite(invitee.email, "ADMIN");
    const body = await expectJson(
      await accept(invitee, created.token, "  新しい管理者 "),
      201,
      z.object({ organizationId: z.string(), membershipId: z.string() }),
    );
    expect(body.organizationId).toBe(admin.organizationId);
    expect(await membershipsOf(invitee.userId)).toEqual([{ organization_id: admin.organizationId, role: "ADMIN" }]);
    expect(await invitationRow(created.invitationId)).toMatchObject({
      status: "ACCEPTED",
      accepted_by_id: invitee.userId,
    });
    expect((await invitationRow(created.invitationId))?.accepted_at).toBeInstanceOf(Date);
    await expectJson(
      await callApi(invitee, "GET", "/api/organization"),
      200,
      z.object({ organizationName: z.literal("招待の組織"), displayName: z.literal("新しい管理者"), role: z.literal("ADMIN") }),
    );
    // 一覧では受諾した人の名前が出る。
    const { invitations } = await expectJson(await callApi(admin, "GET", "/api/invitations"), 200, listSchema);
    expect(invitations.find((invitation) => invitation.invitationId === created.invitationId)).toMatchObject({
      state: "ACCEPTED",
      acceptedByName: "新しい管理者",
    });
  });

  it("1 回だけ使える。2 回目は 410", async () => {
    const invitee = await signUpAccount(rows);
    const created = await invite(invitee.email);
    expect((await accept(invitee, created.token)).status).toBe(201);
    expect(await errorCode(await accept(invitee, created.token), 410)).toBe("INVITATION_UNAVAILABLE");
  });

  it("別のメールアドレスの人は受諾できず（403）、招待は PENDING のまま", async () => {
    const invitee = await signUpAccount(rows);
    const stranger = await signUpAccount(rows);
    const created = await invite(invitee.email);
    expect(await errorCode(await accept(stranger, created.token), 403)).toBe("INVITATION_EMAIL_MISMATCH");
    expect((await invitationRow(created.invitationId))?.status).toBe("PENDING");
    expect(await membershipsOf(stranger.userId)).toEqual([]);
  });

  it("すでに所属がある人（無効化された所属を含む）は受諾できず（409）、招待は PENDING のまま", async () => {
    const disabled = await addMember(owner, rows, otherAdmin.organizationId, { status: "DISABLED" });
    for (const account of [otherAdmin, disabled]) {
      const created = await invite(account.email);
      expect(await errorCode(await accept(account, created.token), 409)).toBe("ALREADY_MEMBER");
      expect((await invitationRow(created.invitationId))?.status).toBe("PENDING");
      expect(await membershipsOf(account.userId)).toEqual([
        { organization_id: otherAdmin.organizationId, role: account === otherAdmin ? "ADMIN" : "MEMBER" },
      ]);
    }
  });

  it("期限切れ・取り消し済みは 410 で、理由をメッセージに入れる", async () => {
    const invitee = await signUpAccount(rows);
    const expired = await invite(invitee.email);
    await expire(expired.invitationId);
    const revoked = await invite(invitee.email);
    await expectJson(await callApi(admin, "POST", `/api/invitations/${revoked.invitationId}/revoke`), 200, z.object({}));
    for (const [token, reason] of [
      [expired.token, "有効期限が切れています"],
      [revoked.token, "取り消されました"],
    ] as const) {
      for (const response of [await preview(invitee, token), await accept(invitee, token)]) {
        const body = await expectJson(response, 410, errorSchema);
        expect(body.error).toMatchObject({ code: "INVITATION_UNAVAILABLE" });
        expect(body.error.message).toContain(reason);
      }
    }
    expect(await membershipsOf(invitee.userId)).toEqual([]);
  });

  it("表示名がなければ 400", async () => {
    const invitee = await signUpAccount(rows);
    const created = await invite(invitee.email);
    expect(await errorCode(await accept(invitee, created.token, "   "), 400)).toBe("VALIDATION_ERROR");
    expect((await invitationRow(created.invitationId))?.status).toBe("PENDING");
  });
});

describe("一覧と取り消し", () => {
  it("一覧は自分の組織の招待だけで、期限切れは EXPIRED として返す", async () => {
    const pending = await invite("list-pending@example.com");
    const expired = await invite("list-expired@example.com");
    await expire(expired.invitationId);
    const other = await invite("list-other@example.com", "MEMBER", otherAdmin);
    const { invitations } = await expectJson(await callApi(admin, "GET", "/api/invitations"), 200, listSchema);
    const stateOf = new Map(invitations.map((invitation) => [invitation.invitationId, invitation.state]));
    expect(stateOf.get(pending.invitationId)).toBe("PENDING");
    expect(stateOf.get(expired.invitationId)).toBe("EXPIRED");
    expect(stateOf.has(other.invitationId)).toBe(false);
    expect(invitations.every((invitation) => invitation.invitedByName === "管理者")).toBe(true);
  });

  it("取り消せるのは PENDING（期限切れを含む）だけ。取り消し済み・受諾済みは 409", async () => {
    const pending = await invite("revoke-pending@example.com");
    const expired = await invite("revoke-expired@example.com");
    await expire(expired.invitationId);
    for (const { invitationId } of [pending, expired]) {
      await expectJson(await callApi(admin, "POST", `/api/invitations/${invitationId}/revoke`), 200, z.object({}));
      expect((await invitationRow(invitationId))?.status).toBe("REVOKED");
      expect(await errorCode(await callApi(admin, "POST", `/api/invitations/${invitationId}/revoke`), 409)).toBe(
        "INVITATION_NOT_PENDING",
      );
    }
    const invitee = await signUpAccount(rows);
    const accepted = await invite(invitee.email);
    expect((await accept(invitee, accepted.token)).status).toBe(201);
    expect(
      await errorCode(await callApi(admin, "POST", `/api/invitations/${accepted.invitationId}/revoke`), 409),
    ).toBe("INVITATION_NOT_PENDING");
    expect((await invitationRow(accepted.invitationId))?.status).toBe("ACCEPTED");
  });

  it("他の組織の招待は、存在しない ID と同じ 404 で、取り消されない", async () => {
    const other = await invite("revoke-other@example.com", "MEMBER", otherAdmin);
    expect(await errorCode(await callApi(admin, "POST", `/api/invitations/${other.invitationId}/revoke`), 404)).toBe(
      "NOT_FOUND",
    );
    expect((await invitationRow(other.invitationId))?.status).toBe("PENDING");
  });
});

describe("同時実行（docs/data-model.md）", () => {
  it("同じ招待を同時に何度受諾しても、成功は 1 回だけで、所属は 1 つ", async () => {
    const invitee = await signUpAccount(rows);
    const created = await invite(invitee.email);
    const responses = await Promise.all([1, 2, 3, 4].map(() => accept(invitee, created.token)));
    const statuses = responses.map((response) => response.status).sort();
    expect(statuses.filter((status) => status === 201)).toHaveLength(1);
    expect(statuses.every((status) => status === 201 || status === 409 || status === 410)).toBe(true);
    expect(await membershipsOf(invitee.userId)).toHaveLength(1);
    expect((await invitationRow(created.invitationId))?.status).toBe("ACCEPTED");
  });

  it("同じ利用者が組織の作成と招待の受諾を同時に行っても、所属は 1 つで、メンバーのいない組織が残らない", async () => {
    for (let round = 0; round < 3; round += 1) {
      const invitee = await signUpAccount(rows);
      const created = await invite(invitee.email);
      const organizationName = `同時に作る組織 ${created.invitationId}`;
      const [create, joined] = await Promise.all([
        callApi(invitee, "POST", "/api/organizations", { organizationName, displayName: "同時の人" }),
        accept(invitee, created.token),
      ]);
      expect([create.status, joined.status].sort()).toEqual([201, 409]);
      const failed = create.status === 409 ? create : joined;
      expect(await errorCode(failed, 409)).toBe("ALREADY_MEMBER");
      const memberships = await membershipsOf(invitee.userId);
      expect(memberships).toHaveLength(1);
      // 受諾が負けたときは、招待は PENDING のまま。
      expect((await invitationRow(created.invitationId))?.status).toBe(joined.status === 201 ? "ACCEPTED" : "PENDING");
      const { rows: orphans } = await owner.query(
        `select o.id from public.organizations o
         where o.name = $1 and not exists (select 1 from public.memberships m where m.organization_id = o.id)`,
        [organizationName],
      );
      expect(orphans).toHaveLength(0);
    }
  });

  it("取り消しと受諾を同時に行っても、どちらか一方だけが成功し、状態と所属が食い違わない", async () => {
    for (let round = 0; round < 3; round += 1) {
      const invitee = await signUpAccount(rows);
      const created = await invite(invitee.email);
      const [revoke, joined] = await Promise.all([
        callApi(admin, "POST", `/api/invitations/${created.invitationId}/revoke`),
        accept(invitee, created.token),
      ]);
      const status = (await invitationRow(created.invitationId))?.status;
      const memberships = await membershipsOf(invitee.userId);
      if (joined.status === 201) {
        expect(revoke.status).toBe(409);
        expect(status).toBe("ACCEPTED");
        expect(memberships).toHaveLength(1);
      } else {
        expect(joined.status).toBe(410);
        expect(revoke.status).toBe(200);
        expect(status).toBe("REVOKED");
        expect(memberships).toHaveLength(0);
      }
    }
  });
});
