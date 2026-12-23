// タイマー（docs/requirements.md の「タイマー」、docs/permissions.md の「実績」）。
// タイマーは本人だけが操作し、本人だけが見る。開始できるのは、担当している作業単位だけ（管理者も同じ）。
// 1 人（所属）につき同時に 1 つだけ。別の作業単位で開始すると、動いているタイマーを止めて実績に保存してから切り替える。
// 停止すると、実績（time_entries）を作ってタイマーを消す。実績の規則（担当・アーカイブ・取消）は手での入力と同じ。
// 同じ人の操作は、所属の行をロックして 1 件ずつ処理する（二重に開始する・停止と切り替えが重なる、を防ぐ）。
// 停止・破棄・切り替えは、画面が表示しているタイマーの ID を受け取り、動いているものと違えば 409（TIMER_CHANGED）にする
// （古いタブから、別のタブで切り替えた後のタイマーを止めたり消したりしないように）。
import "server-only";
import { type ActivityType, Prisma } from "@/generated/prisma/client";
import type { ActorContext } from "@/server/auth/actor";
import { getPrisma } from "@/server/db/client";
import { decideStop } from "@/server/domain/timer";
import { AppError } from "@/server/errors";
import type { DiscardTimerInput, StartTimerInput, StopTimerInput } from "@/server/schemas/timer";
import { assertCanRecordOwnEntry, insertOwnTimeEntry, type TimeEntryView } from "./time-entries";
import type { CurrentTimer, TimerView } from "@/server/views/timer";
import { lockWritableTask } from "./tasks";

export type StartTimerResult = {
  timer: TimerView;
  // 別の作業単位のタイマーを止めて保存した実績。止めたものがない、または 1 分未満で保存しなかったときは null。
  stoppedEntry: TimeEntryView | null;
  // 同じ作業単位のタイマーがすでに動いていた（何も変えていない）。
  alreadyRunning: boolean;
};

// SAVED：実績に保存した。TOO_SHORT：1 分未満なので保存せずに消した。NOT_RUNNING：動いているタイマーがなかった。
export type StopTimerResult = { result: "SAVED" | "TOO_SHORT" | "NOT_RUNNING"; timeEntry: TimeEntryView | null };

type RunningRow = {
  id: string;
  taskId: string;
  activityType: ActivityType;
  note: string | null;
  startedAt: Date;
};

const runningSelect = {
  id: true,
  taskId: true,
  activityType: true,
  note: true,
  startedAt: true,
} as const satisfies Prisma.RunningTimerSelect;

// 本人の所属の行をロックしてから、動いているタイマーを読む。
const lockOwnTimer = async (tx: Prisma.TransactionClient, actor: ActorContext): Promise<RunningRow | null> => {
  await tx.$queryRaw`
    SELECT 1 FROM memberships
    WHERE id = ${actor.membershipId}::uuid AND organization_id = ${actor.organizationId}::uuid
    FOR NO KEY UPDATE`;
  return tx.runningTimer.findUnique({ where: { membershipId: actor.membershipId }, select: runningSelect });
};

// 画面が表示しているタイマーと、動いているタイマーが同じかを確かめる。
const assertSameTimer = (running: RunningRow, timerId: string): void => {
  if (running.id !== timerId) {
    throw new AppError(
      "TIMER_CHANGED",
      "タイマーは別の画面で切り替えられています。最新の状態を読み込み直してから操作してください。",
    );
  }
};

// 動いているタイマーを止める。保存するときは実績を作り、どの場合もタイマーの行を消す。
// 止め忘れの疑い（12 時間を超えた）で終了時刻の指定がなければ、何も変えずに 409（TIMER_END_TIME_REQUIRED）。
// 保存できない状態（担当を外れた・取消・アーカイブ）なら、1 分未満でもエラーにしてタイマーを残す（本人が破棄する）。
// 保存できるかは、止め忘れの確認より先に確かめる（終了時刻を入力させてから、保存できないと返さないように）。
const stopRunning = async (
  tx: Prisma.TransactionClient,
  actor: ActorContext,
  running: RunningRow,
  input: Omit<StopTimerInput, "timerId">,
  now: Date,
): Promise<StopTimerResult> => {
  await assertCanRecordOwnEntry(tx, actor, running.taskId);
  const decision = decideStop(running.startedAt, now, input.endedAt);
  if (decision.kind === "needsEndTime") {
    throw new AppError(
      "TIMER_END_TIME_REQUIRED",
      "タイマーが 12 時間を超えて動いています。止め忘れの場合は、実際に終えた時刻を指定してください。",
    );
  }
  if (decision.kind === "invalidEndTime") {
    throw new AppError("VALIDATION_ERROR", decision.message, { endedAt: [decision.message] });
  }
  let timeEntry: TimeEntryView | null = null;
  if (decision.kind === "save") {
    timeEntry = await insertOwnTimeEntry(tx, actor, running.taskId, {
      workDate: decision.workDate,
      minutes: decision.minutes,
      activityType: input.activityType ?? running.activityType,
      note: input.note !== undefined ? input.note : running.note,
      startedAt: running.startedAt,
      endedAt: decision.endedAt,
    });
  }
  await tx.runningTimer.delete({ where: { id: running.id } });
  return { result: timeEntry ? "SAVED" : "TOO_SHORT", timeEntry };
};

const readTimerView = async (
  tx: Prisma.TransactionClient,
  actor: ActorContext,
  running: RunningRow,
): Promise<TimerView> => {
  const task = await tx.task.findUniqueOrThrow({
    where: { id_organizationId: { id: running.taskId, organizationId: actor.organizationId } },
    select: { title: true, project: { select: { id: true, name: true } } },
  });
  const estimate = await tx.estimateRevision.findFirst({
    where: { taskId: running.taskId, membershipId: actor.membershipId, organizationId: actor.organizationId },
    orderBy: { revisionNo: "desc" },
    select: { minutes: true },
  });
  const actual = await tx.timeEntry.aggregate({
    where: {
      taskId: running.taskId,
      membershipId: actor.membershipId,
      organizationId: actor.organizationId,
      deletedAt: null,
    },
    _sum: { minutes: true },
  });
  return {
    timerId: running.id,
    taskId: running.taskId,
    taskTitle: task.title,
    projectId: task.project.id,
    projectName: task.project.name,
    activityType: running.activityType,
    note: running.note,
    startedAt: running.startedAt.toISOString(),
    estimateMinutes: estimate?.minutes ?? null,
    actualMinutes: actual._sum.minutes ?? 0,
  };
};

// 自分の動いているタイマー。タイマー・見積もり・実績の合計を同じ時点のデータで読む
// （途中で別のタブが停止すると、停止前のタイマーと停止後の実績の合計が混ざり、見積もりの残りから二重に引かれるため）。
// デモのリセットと重なっても、リセット前かリセット後のどちらかだけを読む。
export const getCurrentTimer = async (actor: ActorContext): Promise<CurrentTimer> =>
  getPrisma().$transaction(
    async (tx) => {
      // スナップショットは最初のクエリで決まる。その前に読み取り専用にする。
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const running = await tx.runningTimer.findUnique({
        where: { membershipId: actor.membershipId },
        select: runningSelect,
      });
      return { timer: running ? await readTimerView(tx, actor, running) : null, now: new Date().toISOString() };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );

// タイマーを開始する。他の組織の作業単位は、存在しないものと同じ 404。
// 別の作業単位のタイマーが動いていれば止めて切り替えるが、それが画面の表示（input.currentTimerId）と違えば、
// 止めずに 409（TIMER_CHANGED）。同じ作業単位のタイマーが動いていれば、表示に関係なくそのまま返す（何も変えないため）。
export const startTimer = async (actor: ActorContext, taskId: string, input: StartTimerInput): Promise<StartTimerResult> =>
  getPrisma().$transaction(async (tx) => {
    const running = await lockOwnTimer(tx, actor);
    // 同じ作業単位のタイマーが動いていれば、そのまま返す（ボタンを 2 回押しても、時間を数え直さない）。
    if (running && running.taskId === taskId) {
      await lockWritableTask(tx, actor, taskId);
      return { timer: await readTimerView(tx, actor, running), stoppedEntry: null, alreadyRunning: true };
    }
    const now = new Date();
    // 先に開始先を確かめる。開始できないときに、動いているタイマーを止めてしまわないように。
    await lockWritableTask(tx, actor, taskId);
    const target = await tx.task.findUniqueOrThrow({
      where: { id_organizationId: { id: taskId, organizationId: actor.organizationId } },
      select: { status: true },
    });
    const assigned = await tx.taskAssignee.findUnique({
      where: { taskId_membershipId: { taskId, membershipId: actor.membershipId } },
      select: { id: true },
    });
    if (!assigned) {
      throw new AppError("FORBIDDEN", "担当している作業単位でだけ、タイマーを開始できます。");
    }
    if (target.status === "DONE") {
      throw new AppError("TASK_DONE", "完了した作業単位では、タイマーを開始できません。");
    }
    if (running && running.id !== input.currentTimerId) {
      throw new AppError(
        "TIMER_CHANGED",
        "別の画面でタイマーが開始・切り替えされています。最新の状態を読み込み直してから操作してください。",
      );
    }
    const stopped = running ? await stopRunning(tx, actor, running, {}, now) : null;
    const created = await tx.runningTimer.create({
      data: {
        organizationId: actor.organizationId,
        membershipId: actor.membershipId,
        taskId,
        activityType: input.activityType,
        note: input.note ?? null,
        startedAt: now,
      },
      select: runningSelect,
    });
    return {
      timer: await readTimerView(tx, actor, created),
      stoppedEntry: stopped?.timeEntry ?? null,
      alreadyRunning: false,
    };
  });

// タイマーを止めて、実績に保存する。動いていなければ何もしない（NOT_RUNNING）。
// 保存できない（担当を外れた・取消・アーカイブ）ときはエラーにして、タイマーは残す。本人が破棄できる。
// 動いているタイマーが、画面が表示しているもの（timerId）と違えば 409（TIMER_CHANGED）。
export const stopTimer = async (actor: ActorContext, input: StopTimerInput): Promise<StopTimerResult> =>
  getPrisma().$transaction(async (tx) => {
    const running = await lockOwnTimer(tx, actor);
    if (!running) {
      return { result: "NOT_RUNNING", timeEntry: null };
    }
    assertSameTimer(running, input.timerId);
    return stopRunning(tx, actor, running, input, new Date());
  });

// タイマーを保存せずに消す。動いていなければ何もしない。
// 動いているタイマーが、画面が表示しているもの（timerId）と違えば 409（TIMER_CHANGED）。
export const discardTimer = async (actor: ActorContext, input: DiscardTimerInput): Promise<{ discarded: boolean }> =>
  getPrisma().$transaction(async (tx) => {
    const running = await lockOwnTimer(tx, actor);
    if (!running) {
      return { discarded: false };
    }
    assertSameTimer(running, input.timerId);
    await tx.runningTimer.delete({ where: { id: running.id } });
    return { discarded: true };
  });
