// 予算と見積もりの履歴の規則（docs/permissions.md の「予算」「見積もり」、docs/data-model.md の「当初値と現在値」）。
// 権限と組織の境界は tests/db/api-access.test.ts で全ルートについて確かめている。
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { addMember, callApi, createOrganizationWithAdmin, CreatedRows, expectJson, type Member } from "./api-support";
import { migrationDatabaseUrl, pointAppToLocalSupabase } from "./local-env";

const revisionSchema = z.object({
  revisionNo: z.number(),
  minutes: z.number(),
  reasonCategory: z.string().nullable(),
  note: z.string().nullable(),
  createdAt: z.string(),
});
const budgetSchema = z.object({
  taskId: z.string(),
  initial: revisionSchema.nullable(),
  current: revisionSchema.nullable(),
  revisions: z.array(revisionSchema.extend({ createdBy: z.object({ membershipId: z.string(), displayName: z.string() }) })),
});
const memberEstimateSchema = z.object({
  membershipId: z.string(),
  displayName: z.string(),
  status: z.string(),
  isAssignee: z.boolean(),
  initial: revisionSchema.nullable(),
  current: revisionSchema.nullable(),
  revisions: z.array(revisionSchema),
});
const estimatesSchema = z.object({ taskId: z.string(), estimates: z.array(memberEstimateSchema) });

let owner: pg.Client;
const rows = new CreatedRows();
let admin: Member;
let member: Member;
let coworker: Member;
let outsider: Member;

const newTask = async (assignees: Member[]): Promise<{ projectId: string; taskId: string }> => {
  const { projectId } = await expectJson(
    await callApi(admin, "POST", "/api/projects", { name: "案件" }),
    201,
    z.object({ projectId: z.string() }),
  );
  const { taskId } = await expectJson(
    await callApi(admin, "POST", `/api/projects/${projectId}/tasks`, { title: "作業単位" }),
    201,
    z.object({ taskId: z.string() }),
  );
  await setAssignees(taskId, assignees);
  return { projectId, taskId };
};

const setAssignees = async (taskId: string, assignees: Member[]): Promise<void> => {
  const response = await callApi(admin, "PUT", `/api/tasks/${taskId}/assignees`, {
    membershipIds: assignees.map((assignee) => assignee.membershipId),
  });
  expect(response.status).toBe(200);
};

const postBudget = (taskId: string, body: unknown, account: Member = admin): Promise<Response> =>
  callApi(account, "POST", `/api/tasks/${taskId}/budget-revisions`, body);

const postEstimate = (account: Member, taskId: string, body: unknown): Promise<Response> =>
  callApi(account, "POST", `/api/tasks/${taskId}/estimate-revisions`, body);

const getBudget = async (account: Member, taskId: string) =>
  expectJson(await callApi(account, "GET", `/api/tasks/${taskId}/budget`), 200, budgetSchema);

const getEstimates = async (account: Member, taskId: string) =>
  expectJson(await callApi(account, "GET", `/api/tasks/${taskId}/estimates`), 200, estimatesSchema);

const estimateOf = (estimates: z.infer<typeof estimatesSchema>, person: Member) =>
  estimates.estimates.find((estimate) => estimate.membershipId === person.membershipId);

const expectFieldError = async (response: Response, field: string): Promise<void> => {
  expect(response.status).toBe(400);
  const body = await response.json();
  expect(body).toMatchObject({ error: { code: "VALIDATION_ERROR" } });
  expect(Object.keys(body.error.fields ?? {})).toContain(field);
};

beforeAll(async () => {
  pointAppToLocalSupabase();
  owner = new pg.Client({ connectionString: migrationDatabaseUrl });
  await owner.connect();
  admin = await createOrganizationWithAdmin(owner, rows, "組織");
  member = await addMember(owner, rows, admin.organizationId, { displayName: "メンバー" });
  coworker = await addMember(owner, rows, admin.organizationId, { displayName: "同じ作業の担当者" });
  outsider = await addMember(owner, rows, admin.organizationId, { displayName: "担当外のメンバー" });
});

afterAll(async () => {
  await rows.remove(owner);
  await owner?.end();
});

describe("予算", () => {
  it("改訂しても当初値が残り、現在値だけが変わる", async () => {
    const { taskId } = await newTask([member]);
    expect(await getBudget(admin, taskId)).toMatchObject({ initial: null, current: null, revisions: [] });

    expect((await postBudget(taskId, { minutes: 480 })).status).toBe(201);
    const { rows: before } = await owner.query(`select * from public.budget_revisions where task_id = $1`, [taskId]);

    await expectJson(
      await postBudget(taskId, { minutes: 600, reasonCategory: "SCOPE_CHANGE", note: "画面が 1 つ増えた" }),
      201,
      budgetSchema,
    );
    const budget = await expectJson(
      await postBudget(taskId, { minutes: 540, reasonCategory: "INPUT_ERROR" }),
      201,
      budgetSchema,
    );

    expect(budget.initial).toMatchObject({ revisionNo: 1, minutes: 480, reasonCategory: null });
    expect(budget.current).toMatchObject({ revisionNo: 3, minutes: 540, reasonCategory: "INPUT_ERROR" });
    expect(budget.revisions.map((revision) => revision.minutes)).toEqual([480, 600, 540]);
    expect(budget.revisions[1]).toMatchObject({ reasonCategory: "SCOPE_CHANGE", note: "画面が 1 つ増えた" });
    expect(budget.revisions[0]?.createdBy.membershipId).toBe(admin.membershipId);

    // DB の当初値の行も、改訂の前と同じまま残っている。
    const { rows: after } = await owner.query(
      `select * from public.budget_revisions where task_id = $1 and revision_no = 1`,
      [taskId],
    );
    expect(after).toEqual(before);
  });

  it("0 分は記録として扱い、未入力（記録なし）とは区別する", async () => {
    const { taskId } = await newTask([]);
    const budget = await expectJson(await postBudget(taskId, { minutes: 0 }), 201, budgetSchema);
    expect(budget.initial).toMatchObject({ minutes: 0 });
    expect(budget.current).toMatchObject({ minutes: 0 });
  });

  it("最初の入力に理由区分は付けられず、改訂には理由区分が必要", async () => {
    const { taskId } = await newTask([]);
    await expectFieldError(await postBudget(taskId, { minutes: 60, reasonCategory: "SCOPE_CHANGE" }), "reasonCategory");
    expect((await postBudget(taskId, { minutes: 60 })).status).toBe(201);
    await expectFieldError(await postBudget(taskId, { minutes: 90 }), "reasonCategory");
    expect((await getBudget(admin, taskId)).revisions).toHaveLength(1);
  });

  it("時間は 0 分以上の整数、「その他」にはメモが必要", async () => {
    const { taskId } = await newTask([]);
    await expectFieldError(await postBudget(taskId, { minutes: -1 }), "minutes");
    await expectFieldError(await postBudget(taskId, { minutes: 1.5 }), "minutes");
    await expectFieldError(await postBudget(taskId, { minutes: "60" }), "minutes");
    expect((await postBudget(taskId, { minutes: 60 })).status).toBe(201);
    await expectFieldError(await postBudget(taskId, { minutes: 90, reasonCategory: "OTHER" }), "note");
    await expectFieldError(await postBudget(taskId, { minutes: 90, reasonCategory: "OTHER", note: "  " }), "note");
    expect((await postBudget(taskId, { minutes: 90, reasonCategory: "OTHER", note: "顧客と相談" })).status).toBe(201);
  });

  it("メンバーは、担当する作業単位の予算を、見積もりの入力前から閲覧できる", async () => {
    const { taskId } = await newTask([member]);
    await postBudget(taskId, { minutes: 480 });
    expect((await getEstimates(member, taskId)).estimates[0]?.current).toBeNull();
    expect((await getBudget(member, taskId)).current).toMatchObject({ minutes: 480 });
  });

  it("担当していないメンバーは予算を閲覧できず、担当を外れると閲覧できなくなる", async () => {
    const { taskId } = await newTask([member]);
    await postBudget(taskId, { minutes: 480 });

    const outside = await callApi(outsider, "GET", `/api/tasks/${taskId}/budget`);
    expect(outside.status).toBe(403);
    expect(await outside.json()).toMatchObject({ error: { code: "FORBIDDEN" } });

    expect((await callApi(member, "GET", `/api/tasks/${taskId}/budget`)).status).toBe(200);
    await setAssignees(taskId, []);
    expect((await callApi(member, "GET", `/api/tasks/${taskId}/budget`)).status).toBe(403);
  });

  it("担当しているメンバーでも、予算は入力できない", async () => {
    const { taskId } = await newTask([member]);
    const response = await postBudget(taskId, { minutes: 480 }, member);
    expect(response.status).toBe(403);
    expect((await getBudget(admin, taskId)).revisions).toHaveLength(0);
  });
});

describe("見積もり", () => {
  it("改訂しても当初値が残り、現在値だけが変わる（入力ミスの修正も改訂として残る）", async () => {
    const { taskId } = await newTask([member]);
    expect((await postEstimate(member, taskId, { minutes: 300 })).status).toBe(201);
    await postEstimate(member, taskId, { minutes: 420, reasonCategory: "NEW_INFORMATION", note: "既存の部品が使えない" });
    const estimates = await expectJson(
      await postEstimate(member, taskId, { minutes: 450, reasonCategory: "INPUT_ERROR" }),
      201,
      estimatesSchema,
    );

    const mine = estimateOf(estimates, member);
    expect(mine?.initial).toMatchObject({ revisionNo: 1, minutes: 300, reasonCategory: null });
    expect(mine?.current).toMatchObject({ revisionNo: 3, minutes: 450, reasonCategory: "INPUT_ERROR" });
    expect(mine?.revisions.map((revision) => revision.minutes)).toEqual([300, 420, 450]);

    // 予算とは別に保存し、見積もりから予算を決めない。
    expect((await getBudget(admin, taskId)).current).toBeNull();
  });

  it("見積もりは担当者ごとに当初値を持ち、他の人の入力で変わらない", async () => {
    const { taskId } = await newTask([member, coworker]);
    await postEstimate(member, taskId, { minutes: 300 });
    await postEstimate(coworker, taskId, { minutes: 120 });
    await postEstimate(coworker, taskId, { minutes: 180, reasonCategory: "SCOPE_CHANGE" });

    const estimates = await getEstimates(member, taskId);
    expect(estimateOf(estimates, member)).toMatchObject({ initial: { minutes: 300 }, current: { minutes: 300 } });
    expect(estimateOf(estimates, coworker)).toMatchObject({ initial: { minutes: 120 }, current: { minutes: 180 } });
  });

  it("入力するのは常に自分の分で、他人の所属を指定しても自分の分になる", async () => {
    const { taskId } = await newTask([member, coworker]);
    await postEstimate(member, taskId, { minutes: 60, membershipId: coworker.membershipId });
    const estimates = await getEstimates(admin, taskId);
    expect(estimateOf(estimates, member)?.current).toMatchObject({ minutes: 60 });
    expect(estimateOf(estimates, coworker)?.current).toBeNull();
  });

  it("担当していない人は、管理者でも見積もりを入力できない", async () => {
    const { taskId } = await newTask([member]);
    for (const account of [outsider, admin]) {
      const response = await postEstimate(account, taskId, { minutes: 60 });
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ error: { code: "FORBIDDEN" } });
    }
    expect((await getEstimates(admin, taskId)).estimates.every((estimate) => estimate.revisions.length === 0)).toBe(
      true,
    );
  });

  it("最初の入力に理由区分は付けられず、改訂には理由区分が必要", async () => {
    const { taskId } = await newTask([member]);
    await expectFieldError(await postEstimate(member, taskId, { minutes: 60, reasonCategory: "OTHER", note: "x" }), "reasonCategory");
    expect((await postEstimate(member, taskId, { minutes: 60 })).status).toBe(201);
    await expectFieldError(await postEstimate(member, taskId, { minutes: 90 }), "reasonCategory");
  });

  it("同じ人が同時に改訂しても、通し番号が重ならず、当初値は 1 つだけ", async () => {
    const { taskId } = await newTask([member]);
    await postEstimate(member, taskId, { minutes: 60 });
    const responses = await Promise.all(
      [90, 120, 150, 180, 210].map((minutes) =>
        postEstimate(member, taskId, { minutes, reasonCategory: "NEW_INFORMATION" }),
      ),
    );
    expect(responses.map((response) => response.status)).toEqual([201, 201, 201, 201, 201]);
    const mine = estimateOf(await getEstimates(member, taskId), member);
    expect(mine?.revisions.map((revision) => revision.revisionNo)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(mine?.initial).toMatchObject({ minutes: 60 });
  });
});

describe("見積もりの閲覧", () => {
  it("メンバーは、同じ作業単位を担当する人の見積もりを閲覧できる（未入力の担当者も一覧に出る）", async () => {
    const { taskId } = await newTask([member, coworker]);
    await postEstimate(coworker, taskId, { minutes: 120 });
    const estimates = await getEstimates(member, taskId);
    expect(estimates.estimates.map((estimate) => estimate.membershipId).sort()).toEqual(
      [member.membershipId, coworker.membershipId].sort(),
    );
    expect(estimateOf(estimates, member)).toMatchObject({ isAssignee: true, initial: null, current: null });
    expect(estimateOf(estimates, coworker)?.current).toMatchObject({ minutes: 120 });
  });

  it("担当していないメンバーには、他人の見積もりが含まれない", async () => {
    const { taskId } = await newTask([member]);
    await postEstimate(member, taskId, { minutes: 120 });
    expect((await getEstimates(outsider, taskId)).estimates).toEqual([]);
  });

  it("担当を外れたメンバーは、自分の過去の見積もりだけを閲覧でき、管理者は全員分を閲覧できる", async () => {
    const { taskId } = await newTask([member, coworker]);
    await postEstimate(member, taskId, { minutes: 120 });
    await postEstimate(coworker, taskId, { minutes: 240 });
    await setAssignees(taskId, [coworker]);

    const former = await getEstimates(member, taskId);
    expect(former.estimates).toHaveLength(1);
    expect(former.estimates[0]).toMatchObject({
      membershipId: member.membershipId,
      isAssignee: false,
      current: { minutes: 120 },
    });

    // 担当中の人には、外れた人の見積もりは出ない（同じ作業単位を担当する人の分だけ）。
    expect((await getEstimates(coworker, taskId)).estimates.map((estimate) => estimate.membershipId)).toEqual([
      coworker.membershipId,
    ]);

    const all = await getEstimates(admin, taskId);
    expect(all.estimates.map((estimate) => [estimate.membershipId, estimate.isAssignee])).toEqual([
      [coworker.membershipId, true],
      [member.membershipId, false],
    ]);
  });

  it("担当中に無効化された人の見積もりは、状態が分かる形で残る", async () => {
    const temporary = await addMember(owner, rows, admin.organizationId, { displayName: "後で無効化" });
    const { taskId } = await newTask([temporary, member]);
    await postEstimate(temporary, taskId, { minutes: 90 });
    await owner.query(`update public.memberships set status = 'DISABLED', disabled_at = now() where id = $1`, [
      temporary.membershipId,
    ]);

    for (const account of [admin, member]) {
      const estimate = estimateOf(await getEstimates(account, taskId), temporary);
      expect(estimate).toMatchObject({ status: "DISABLED", isAssignee: true, current: { minutes: 90 } });
    }
  });
});

describe("アーカイブした案件", () => {
  it("予算・見積もりを入力できない（409）が、閲覧はできる", async () => {
    const { projectId, taskId } = await newTask([member]);
    await postBudget(taskId, { minutes: 480 });
    await postEstimate(member, taskId, { minutes: 600 });
    expect((await callApi(admin, "PATCH", `/api/projects/${projectId}`, { status: "ARCHIVED" })).status).toBe(200);

    const budget = await postBudget(taskId, { minutes: 540, reasonCategory: "SCOPE_CHANGE" });
    const estimate = await postEstimate(member, taskId, { minutes: 660, reasonCategory: "SCOPE_CHANGE" });
    for (const response of [budget, estimate]) {
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ error: { code: "PROJECT_ARCHIVED" } });
    }

    expect((await getBudget(member, taskId)).current).toMatchObject({ minutes: 480 });
    expect(estimateOf(await getEstimates(member, taskId), member)?.current).toMatchObject({ minutes: 600 });

    // 解除すれば、また入力できる。
    expect((await callApi(admin, "PATCH", `/api/projects/${projectId}`, { status: "ACTIVE" })).status).toBe(200);
    expect((await postBudget(taskId, { minutes: 540, reasonCategory: "SCOPE_CHANGE" })).status).toBe(201);
  });
});
