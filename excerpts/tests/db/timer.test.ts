// タイマーの規則（docs/requirements.md の「タイマー」、docs/permissions.md の「実績」）。
// 権限と組織の境界は tests/db/api-access.test.ts で全ルートについて確かめている。
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { todayInOrganization } from "@/lib/dates";
import { addMember, callApi, createOrganizationWithAdmin, CreatedRows, expectJson, type Member } from "./api-support";
import { migrationDatabaseUrl, pointAppToLocalSupabase } from "./local-env";

const entrySchema = z.object({
  timeEntryId: z.string(),
  taskId: z.string(),
  membershipId: z.string(),
  workDate: z.string(),
  minutes: z.number(),
  activityType: z.string(),
  note: z.string().nullable(),
  startedAt: z.string().nullable(),
  endedAt: z.string().nullable(),
});
const timerSchema = z.object({
  timerId: z.string(),
  taskId: z.string(),
  taskTitle: z.string(),
  projectId: z.string(),
  projectName: z.string(),
  activityType: z.string(),
  note: z.string().nullable(),
  startedAt: z.string(),
  estimateMinutes: z.number().nullable(),
  actualMinutes: z.number(),
});
const currentSchema = z.object({ timer: timerSchema.nullable(), now: z.string() });
const startSchema = z.object({ timer: timerSchema, stoppedEntry: entrySchema.nullable(), alreadyRunning: z.boolean() });
const stopSchema = z.object({ result: z.enum(["SAVED", "TOO_SHORT", "NOT_RUNNING"]), timeEntry: entrySchema.nullable() });
const taskEntriesSchema = z.object({ totalMinutes: z.number().nullable(), entries: z.array(entrySchema) });

let owner: pg.Client;
const rows = new CreatedRows();
let admin: Member;
let member: Member;
let coworker: Member;
let outsider: Member;

const newTask = async (assignees: Member[], title = "タイマーの作業単位"): Promise<{ projectId: string; taskId: string }> => {
  const { projectId } = await expectJson(
    await callApi(admin, "POST", "/api/projects", { name: "タイマーの案件" }),
    201,
    z.object({ projectId: z.string() }),
  );
  const { taskId } = await expectJson(
    await callApi(admin, "POST", `/api/projects/${projectId}/tasks`, { title }),
    201,
    z.object({ taskId: z.string() }),
  );
  const response = await callApi(admin, "PUT", `/api/tasks/${taskId}/assignees`, {
    membershipIds: assignees.map((assignee) => assignee.membershipId),
  });
  expect(response.status).toBe(200);
  return { projectId, taskId };
};

const current = async (account: Member) => expectJson(await callApi(account, "GET", "/api/me/timer"), 200, currentSchema);
// 開始・停止・破棄は、画面と同じように、表示している今のタイマーの ID を送る。body で渡さなければ、直前に取得した
// 今動いているタイマーの ID を使う（開始では、動いていなければ null。停止・破棄では、どれでもない ID）。
// 取り違えを確かめるテストでは、古い ID を明示して渡す。
const shownTimerId = async (account: Member): Promise<string | null> => (await current(account)).timer?.timerId ?? null;
const start = async (account: Member, taskId: string, body: Record<string, unknown> = { activityType: "IMPLEMENTATION" }) =>
  callApi(account, "POST", `/api/tasks/${taskId}/timer`, { currentTimerId: await shownTimerId(account), ...body });
const startOk = async (account: Member, taskId: string, body?: Record<string, unknown>) =>
  expectJson(await start(account, taskId, body), 201, startSchema);
const currentTimerId = async (account: Member): Promise<string> => (await shownTimerId(account)) ?? randomUUID();
const stop = async (account: Member, body: Record<string, unknown> = {}) =>
  callApi(account, "POST", "/api/me/timer/stop", { timerId: await currentTimerId(account), ...body });
const stopOk = async (account: Member, body?: Record<string, unknown>) => expectJson(await stop(account, body), 200, stopSchema);
const discardRequest = async (account: Member, timerId?: string) =>
  callApi(account, "DELETE", `/api/me/timer?timerId=${timerId ?? (await currentTimerId(account))}`);
const discard = async (account: Member, timerId?: string) =>
  expectJson(await discardRequest(account, timerId), 200, z.object({ discarded: z.boolean() }));

// 開始時刻を過去にずらす（経過時間を作る）。
const backdate = async (account: Member, minutes: number): Promise<Date> => {
  const { rows: found } = await owner.query<{ started_at: Date }>(
    `update public.running_timers set started_at = now() - make_interval(mins => $2) where membership_id = $1 returning started_at`,
    [account.membershipId, minutes],
  );
  const startedAt = found[0]?.started_at;
  if (!startedAt) {
    throw new Error("タイマーがありません。");
  }
  return startedAt;
};

const timerCount = async (account: Member): Promise<number> => {
  const { rows: found } = await owner.query<{ count: string }>(
    `select count(*) from public.running_timers where membership_id = $1`,
    [account.membershipId],
  );
  return Number(found[0]?.count);
};

const myEntries = async (account: Member, taskId: string) =>
  (await expectJson(await callApi(account, "GET", `/api/tasks/${taskId}/time-entries`), 200, taskEntriesSchema)).entries.filter(
    (entry) => entry.membershipId === account.membershipId,
  );

const expectError = async (response: Response, status: number, code: string): Promise<void> => {
  const json = await response.json();
  expect(response.status, JSON.stringify(json)).toBe(status);
  expect(json).toMatchObject({ error: { code } });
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

describe("開始と停止", () => {
  it("開始したタイマーは本人だけに見え、止めると開始した日の実績になる", async () => {
    const { projectId, taskId } = await newTask([member, coworker], "開始と停止");
    const started = await startOk(member, taskId, { activityType: "RESEARCH", note: "  仕様の確認  " });
    expect(started).toMatchObject({
      stoppedEntry: null,
      alreadyRunning: false,
      timer: {
        taskId,
        taskTitle: "開始と停止",
        projectId,
        projectName: "タイマーの案件",
        activityType: "RESEARCH",
        note: "仕様の確認",
      },
    });
    expect((await current(member)).timer?.taskId).toBe(taskId);
    // ほかの人（同じ作業単位の担当者・管理者）には見えない。
    expect((await current(coworker)).timer).toBeNull();
    expect((await current(admin)).timer).toBeNull();

    const startedAt = await backdate(member, 90);
    const stopped = await stopOk(member);
    expect(stopped.result).toBe("SAVED");
    expect(stopped.timeEntry).toMatchObject({
      taskId,
      membershipId: member.membershipId,
      minutes: 90,
      activityType: "RESEARCH",
      note: "仕様の確認",
      workDate: todayInOrganization(startedAt),
      startedAt: startedAt.toISOString(),
    });
    expect(new Date(stopped.timeEntry?.endedAt ?? 0).getTime()).toBeGreaterThan(startedAt.getTime());
    expect((await current(member)).timer).toBeNull();
    // 実績の一覧と合計にも入る（管理者からも見える）。
    expect((await expectJson(await callApi(admin, "GET", `/api/tasks/${taskId}/time-entries`), 200, taskEntriesSchema)).totalMinutes).toBe(90);

    // 動いていなければ、停止も破棄も何もしない。
    expect(await stopOk(member)).toEqual({ result: "NOT_RUNNING", timeEntry: null });
    expect(await discard(member)).toEqual({ discarded: false });
  });

  it("停止のときに作業種別とメモを直せる。メモを空にすると消える", async () => {
    const { taskId } = await newTask([member]);
    await startOk(member, taskId, { activityType: "IMPLEMENTATION", note: "最初のメモ" });
    await backdate(member, 30);
    const stopped = await stopOk(member, { activityType: "REWORK", note: "  " });
    expect(stopped.timeEntry).toMatchObject({ minutes: 30, activityType: "REWORK", note: null });
  });

  it("同じ作業単位で開始し直しても、時間を数え直さない（200）", async () => {
    const { taskId } = await newTask([member]);
    await startOk(member, taskId);
    const startedAt = await backdate(member, 10);
    const again = await expectJson(await start(member, taskId, { activityType: "REVIEW" }), 200, startSchema);
    expect(again).toMatchObject({ alreadyRunning: true, stoppedEntry: null, timer: { activityType: "IMPLEMENTATION" } });
    expect(again.timer.startedAt).toBe(startedAt.toISOString());
    await discard(member);
  });

  it("1 分未満で止めたら、実績を作らずにタイマーだけを消す", async () => {
    const { taskId } = await newTask([member]);
    await startOk(member, taskId);
    expect(await stopOk(member)).toEqual({ result: "TOO_SHORT", timeEntry: null });
    expect(await myEntries(member, taskId)).toEqual([]);
    expect(await timerCount(member)).toBe(0);
  });

  it("破棄すると、実績を作らずに消える", async () => {
    const { taskId } = await newTask([member]);
    await startOk(member, taskId);
    await backdate(member, 45);
    expect(await discard(member)).toEqual({ discarded: true });
    expect(await myEntries(member, taskId)).toEqual([]);
    expect((await current(member)).timer).toBeNull();
  });

  it("作業種別とメモの入力を検証する", async () => {
    const { taskId } = await newTask([member]);
    await expectError(await start(member, taskId, {}), 400, "VALIDATION_ERROR");
    await expectError(await start(member, taskId, { activityType: "SLEEP" }), 400, "VALIDATION_ERROR");
    await expectError(await start(member, taskId, { activityType: "OTHER", note: "あ".repeat(1001) }), 400, "VALIDATION_ERROR");
    await expectError(await stop(member, { endedAt: "2026-12-02 18:00" }), 400, "VALIDATION_ERROR");
    await expectError(await stop(member, { timerId: "not-a-uuid" }), 400, "VALIDATION_ERROR");
    await expectError(await callApi(member, "POST", "/api/me/timer/stop", {}), 400, "VALIDATION_ERROR");
    await expectError(await callApi(member, "DELETE", "/api/me/timer"), 400, "VALIDATION_ERROR");
    await expectError(await callApi(member, "POST", `/api/tasks/${taskId}/timer`, { activityType: "OTHER" }), 400, "VALIDATION_ERROR");
    expect(await timerCount(member)).toBe(0);
  });

  it("12 時間以内でも、終了時刻を指定して止めるのが遅れた分を補正できる", async () => {
    const { taskId } = await newTask([member]);
    await startOk(member, taskId);
    const startedAt = await backdate(member, 60);
    const endedAt = new Date(startedAt.getTime() + 35 * 60_000);
    const stopped = await stopOk(member, { endedAt: endedAt.toISOString() });
    expect(stopped.timeEntry).toMatchObject({ minutes: 35, endedAt: endedAt.toISOString() });
  });
});

describe("切り替え", () => {
  it("別の作業単位で開始すると、動いているタイマーを実績に保存してから切り替える", async () => {
    const first = await newTask([member], "最初の作業");
    const second = await newTask([member], "次の作業");
    await startOk(member, first.taskId, { activityType: "MEETING" });
    await backdate(member, 25);
    const switched = await startOk(member, second.taskId);
    expect(switched.stoppedEntry).toMatchObject({ taskId: first.taskId, minutes: 25, activityType: "MEETING" });
    expect(switched.timer).toMatchObject({ taskId: second.taskId, taskTitle: "次の作業" });
    expect(await timerCount(member)).toBe(1);
    await discard(member);
  });

  it("古い画面のタイマー ID では、切り替えた後のタイマーを止めも消しもできない（409）", async () => {
    const first = await newTask([member], "古いタブの作業");
    const second = await newTask([member], "新しいタブの作業");
    const old = (await startOk(member, first.taskId)).timer;
    await backdate(member, 10);
    const switched = await startOk(member, second.taskId);
    expect(switched.timer.timerId).not.toBe(old.timerId);

    await expectError(await stop(member, { timerId: old.timerId }), 409, "TIMER_CHANGED");
    await expectError(await discardRequest(member, old.timerId), 409, "TIMER_CHANGED");
    // 新しいタイマーは、そのまま動いている。
    expect((await current(member)).timer).toMatchObject({ timerId: switched.timer.timerId, taskId: second.taskId });
    expect(await myEntries(member, second.taskId)).toEqual([]);
    expect(await discard(member, switched.timer.timerId)).toEqual({ discarded: true });
  });

  it("古い画面からの開始では、別のタブで始めたタイマーを止めずに 409 にする", async () => {
    const shown = await newTask([member], "画面で見ていた作業");
    const other = await newTask([member], "別のタブで始めた作業");
    const target = await newTask([member], "切り替え先の作業");
    const old = (await startOk(member, shown.taskId)).timer;
    const switched = (await startOk(member, other.taskId)).timer;
    const startedAt = await backdate(member, 30);

    // 切り替えを確かめている間に、別のタブで切り替えられていた。
    await expectError(await start(member, target.taskId, { activityType: "REVIEW", currentTimerId: old.timerId }), 409, "TIMER_CHANGED");
    // タイマーが動いていない画面から開始した。
    await expectError(await start(member, target.taskId, { activityType: "REVIEW", currentTimerId: null }), 409, "TIMER_CHANGED");
    expect((await current(member)).timer).toMatchObject({
      timerId: switched.timerId,
      taskId: other.taskId,
      startedAt: startedAt.toISOString(),
    });
    expect(await myEntries(member, other.taskId)).toEqual([]);

    // 同じ作業単位で開始し直すだけなら、表示が古くても何も変えずに返す。
    const again = await expectJson(
      await start(member, other.taskId, { activityType: "REVIEW", currentTimerId: null }),
      200,
      startSchema,
    );
    expect(again).toMatchObject({ alreadyRunning: true, timer: { timerId: switched.timerId } });
    expect(await discard(member, switched.timerId)).toEqual({ discarded: true });
  });

  it("切り替え先で開始できないときは、動いているタイマーをそのまま残す", async () => {
    const running = await newTask([member]);
    const notAssigned = await newTask([coworker]);
    await startOk(member, running.taskId);
    const startedAt = await backdate(member, 20);
    await expectError(await start(member, notAssigned.taskId), 403, "FORBIDDEN");
    expect((await current(member)).timer).toMatchObject({ taskId: running.taskId, startedAt: startedAt.toISOString() });
    expect(await myEntries(member, running.taskId)).toEqual([]);
    await discard(member);
  });
});

describe("開始できる作業単位", () => {
  it("担当していない人は、管理者でも開始できない", async () => {
    const { taskId } = await newTask([member]);
    for (const account of [outsider, admin]) {
      await expectError(await start(account, taskId), 403, "FORBIDDEN");
      expect(await timerCount(account)).toBe(0);
    }
  });

  it("担当していれば、管理者も自分のタイマーを使える", async () => {
    const { taskId } = await newTask([admin]);
    await startOk(admin, taskId);
    await backdate(admin, 15);
    expect((await stopOk(admin)).timeEntry).toMatchObject({ membershipId: admin.membershipId, minutes: 15 });
  });

  it("完了・取消した作業単位と、アーカイブした案件では開始できない", async () => {
    const done = await newTask([member]);
    expect((await callApi(admin, "PATCH", `/api/tasks/${done.taskId}`, { status: "DONE" })).status).toBe(200);
    await expectError(await start(member, done.taskId), 409, "TASK_DONE");

    const canceled = await newTask([member]);
    expect((await callApi(admin, "PATCH", `/api/tasks/${canceled.taskId}`, { status: "CANCELED" })).status).toBe(200);
    await expectError(await start(member, canceled.taskId), 409, "TASK_CANCELED");

    const archived = await newTask([member]);
    expect((await callApi(admin, "PATCH", `/api/projects/${archived.projectId}`, { status: "ARCHIVED" })).status).toBe(200);
    await expectError(await start(member, archived.taskId), 409, "PROJECT_ARCHIVED");
    expect(await timerCount(member)).toBe(0);
  });

  it("動いている間に作業単位が完了になっても、止めれば実績に保存できる", async () => {
    const { taskId } = await newTask([member]);
    await startOk(member, taskId);
    await backdate(member, 40);
    expect((await callApi(admin, "PATCH", `/api/tasks/${taskId}`, { status: "DONE" })).status).toBe(200);
    expect((await stopOk(member)).timeEntry).toMatchObject({ taskId, minutes: 40 });
  });

  it("動いている間に担当を外れたら、保存できず（403）タイマーは残る。破棄はできる", async () => {
    const { taskId } = await newTask([member, coworker]);
    await startOk(member, taskId);
    await backdate(member, 40);
    expect((await callApi(admin, "PUT", `/api/tasks/${taskId}/assignees`, { membershipIds: [coworker.membershipId] })).status).toBe(
      200,
    );
    await expectError(await stop(member), 403, "FORBIDDEN");
    expect((await current(member)).timer?.taskId).toBe(taskId);
    expect(await discard(member)).toEqual({ discarded: true });
  });

  it("1 分未満でも、保存できない状態なら停止はエラーにしてタイマーを残す", async () => {
    const unassigned = await newTask([member, coworker]);
    await startOk(member, unassigned.taskId);
    expect(
      (await callApi(admin, "PUT", `/api/tasks/${unassigned.taskId}/assignees`, { membershipIds: [coworker.membershipId] })).status,
    ).toBe(200);
    await expectError(await stop(member), 403, "FORBIDDEN");
    expect(await timerCount(member)).toBe(1);
    expect(await discard(member)).toEqual({ discarded: true });

    const archived = await newTask([member]);
    await startOk(member, archived.taskId);
    expect((await callApi(admin, "PATCH", `/api/projects/${archived.projectId}`, { status: "ARCHIVED" })).status).toBe(200);
    await expectError(await stop(member), 409, "PROJECT_ARCHIVED");
    expect(await timerCount(member)).toBe(1);
    expect(await discard(member)).toEqual({ discarded: true });
  });

  it("保存できないときは、12 時間を超えていても終了時刻より先に保存できない理由を返す", async () => {
    const { projectId, taskId } = await newTask([member]);
    await startOk(member, taskId);
    await backdate(member, 13 * 60);
    expect((await callApi(admin, "PATCH", `/api/projects/${projectId}`, { status: "ARCHIVED" })).status).toBe(200);
    await expectError(await stop(member), 409, "PROJECT_ARCHIVED");
    expect(await timerCount(member)).toBe(1);
    expect(await discard(member)).toEqual({ discarded: true });
  });

  it("動いている間に取消されたら、保存できず（409）タイマーは残る", async () => {
    const { taskId } = await newTask([member]);
    await startOk(member, taskId);
    await backdate(member, 40);
    expect((await callApi(admin, "PATCH", `/api/tasks/${taskId}`, { status: "CANCELED" })).status).toBe(200);
    await expectError(await stop(member), 409, "TASK_CANCELED");
    expect(await timerCount(member)).toBe(1);
    expect(await discard(member)).toEqual({ discarded: true });
  });
});

describe("止め忘れ", () => {
  it("12 時間を超えたら、終了時刻を指定しないと停止も切り替えもできない", async () => {
    const { taskId } = await newTask([member]);
    const other = await newTask([member]);
    await startOk(member, taskId);
    const startedAt = await backdate(member, 13 * 60);
    await expectError(await stop(member), 409, "TIMER_END_TIME_REQUIRED");
    await expectError(await start(member, other.taskId), 409, "TIMER_END_TIME_REQUIRED");
    expect((await current(member)).timer?.taskId).toBe(taskId);

    // 終了時刻は、開始より後・今より前。
    const field = async (endedAt: Date) => {
      const response = await stop(member, { endedAt: endedAt.toISOString() });
      const json = await response.json();
      expect(response.status, JSON.stringify(json)).toBe(400);
      expect(Object.keys(json.error.fields ?? {})).toContain("endedAt");
    };
    await field(new Date(startedAt.getTime() - 60_000));
    await field(new Date(Date.now() + 60 * 60_000));

    const endedAt = new Date(startedAt.getTime() + (8 * 60 + 30) * 60_000);
    const stopped = await stopOk(member, { endedAt: endedAt.toISOString().replace("Z", "+00:00") });
    expect(stopped.timeEntry).toMatchObject({ minutes: 510, startedAt: startedAt.toISOString(), endedAt: endedAt.toISOString() });
    expect(await timerCount(member)).toBe(0);
  });
});

describe("見積もりの残りの材料", () => {
  it("本人の現在の見積もりと、本人の実績の合計を返す（ほかの担当者の分は含めない）", async () => {
    const { taskId } = await newTask([member, coworker]);
    const estimate = (account: Member, minutes: number, reasonCategory?: string) =>
      callApi(account, "POST", `/api/tasks/${taskId}/estimate-revisions`, { minutes, reasonCategory });
    const entry = (account: Member, minutes: number) =>
      callApi(account, "POST", `/api/tasks/${taskId}/time-entries`, {
        workDate: "2026-12-01",
        minutes,
        activityType: "IMPLEMENTATION",
      });
    await startOk(member, taskId);
    expect((await current(member)).timer).toMatchObject({ estimateMinutes: null, actualMinutes: 0 });

    expect((await estimate(member, 240)).status).toBe(201);
    expect((await estimate(member, 300, "NEW_INFORMATION")).status).toBe(201);
    expect((await estimate(coworker, 60)).status).toBe(201);
    expect((await entry(member, 60)).status).toBe(201);
    expect((await entry(coworker, 120)).status).toBe(201);
    expect((await current(member)).timer).toMatchObject({ estimateMinutes: 300, actualMinutes: 60 });
    await discard(member);
  });
});

describe("タイマーで記録した実績の修正", () => {
  it("時間や作業日を直すと開始・終了の日時は消え、メモや種別だけなら残る", async () => {
    const { taskId } = await newTask([member]);
    await startOk(member, taskId);
    await backdate(member, 50);
    const saved = (await stopOk(member)).timeEntry;
    if (!saved) {
      throw new Error("実績が保存されていません。");
    }
    const patch = async (body: Record<string, unknown>) =>
      expectJson(await callApi(member, "PATCH", `/api/time-entries/${saved.timeEntryId}`, body), 200, entrySchema);
    expect(await patch({ note: "メモだけ直す", activityType: "REVIEW" })).toMatchObject({
      startedAt: saved.startedAt,
      endedAt: saved.endedAt,
    });
    // 修正の画面は、メモだけを直すときも作業日と時間を送る。値が変わっていなければ残す。
    expect(
      await patch({ workDate: saved.workDate, minutes: saved.minutes, activityType: "REVIEW", note: "画面からメモを直す" }),
    ).toMatchObject({ note: "画面からメモを直す", startedAt: saved.startedAt, endedAt: saved.endedAt });
    expect(await patch({ minutes: 45 })).toMatchObject({ minutes: 45, startedAt: null, endedAt: null });
  });
});

describe("同時実行", () => {
  it("同じ人が別々の作業単位で同時に開始しても、タイマーは 1 つだけ", async () => {
    const tasks = await Promise.all([newTask([member]), newTask([member]), newTask([member])]);
    // どのタブも「タイマーは動いていない」と表示している。先に通った 1 つだけが始まり、残りは止めずに 409。
    const responses = await Promise.all(
      tasks.map(({ taskId }) => start(member, taskId, { activityType: "IMPLEMENTATION", currentTimerId: null })),
    );
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409, 409]);
    expect(await timerCount(member)).toBe(1);
    await discard(member);
  });

  it("同じタイマーを同時に止めても、実績は 1 件だけ", async () => {
    const { taskId } = await newTask([member]);
    await startOk(member, taskId);
    await backdate(member, 30);
    // 3 つのタブが、同じタイマーを表示したまま止める。
    const timerId = await currentTimerId(member);
    const results = await Promise.all([stopOk(member, { timerId }), stopOk(member, { timerId }), stopOk(member, { timerId })]);
    expect(results.map((result) => result.result).sort()).toEqual(["NOT_RUNNING", "NOT_RUNNING", "SAVED"]);
    expect((await myEntries(member, taskId)).map((entry) => entry.minutes)).toEqual([30]);
  });

  it("停止と破棄が重なっても、実績は 0 件か 1 件で、タイマーは残らない", async () => {
    const { taskId } = await newTask([member]);
    await startOk(member, taskId);
    await backdate(member, 30);
    // 2 つのタブが、同じタイマーを表示したまま、片方は止め、片方は破棄する。
    const timerId = await currentTimerId(member);
    const [stopped, discarded] = await Promise.all([stopOk(member, { timerId }), discard(member, timerId)]);
    expect([stopped.result === "SAVED", discarded.discarded].filter(Boolean)).toHaveLength(1);
    expect((await myEntries(member, taskId)).length).toBe(stopped.result === "SAVED" ? 1 : 0);
    expect(await timerCount(member)).toBe(0);
  });
});

describe("DB の制約", () => {
  it("1 人に 2 つ目のタイマーは作れず、実績の開始・終了は両方そろえて終了を後にする", async () => {
    const { taskId } = await newTask([coworker]);
    await startOk(coworker, taskId);
    await expect(
      owner.query(
        `insert into public.running_timers (id, organization_id, membership_id, task_id, activity_type, started_at)
         values (gen_random_uuid(), $1, $2, $3, 'IMPLEMENTATION', now())`,
        [admin.organizationId, coworker.membershipId, taskId],
      ),
    ).rejects.toThrow(/running_timers_membership_id_key/);

    const insertEntry = (startedAt: string | null, endedAt: string | null) =>
      owner.query(
        `insert into public.time_entries
           (id, organization_id, task_id, membership_id, updated_by_id, work_date, minutes, activity_type, started_at, ended_at, updated_at)
         values (gen_random_uuid(), $1, $2, $3, $3, '2026-12-01', 30, 'IMPLEMENTATION', $4, $5, now())`,
        [admin.organizationId, taskId, coworker.membershipId, startedAt, endedAt],
      );
    await expect(insertEntry("2026-12-01T01:00:00Z", null)).rejects.toThrow(/time_entries_timer_range/);
    await expect(insertEntry(null, "2026-12-01T01:00:00Z")).rejects.toThrow(/time_entries_timer_range/);
    await expect(insertEntry("2026-12-01T01:00:00Z", "2026-12-01T01:00:00Z")).rejects.toThrow(/time_entries_timer_range/);
    await discard(coworker);
  });
});
