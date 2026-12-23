// 実績（docs/permissions.md の「実績」）。
// 作成・修正・削除は本人だけ。作成できるのは、その作業単位の現在の担当者（管理者も同じ）。
// 担当を外れた後も、自分の実績は閲覧・修正・削除できる。
// 他人の実績の閲覧は、管理者は組織全体（変更はできない）、メンバーは担当する作業単位の合計だけ（内訳は返さない）。
// 削除は論理削除（deletedAt）。削除した実績は、一覧にも合計にも含めない。
// アーカイブした案件の作業単位と、取消した作業単位では、作成・修正・削除ができない（409 PROJECT_ARCHIVED・TASK_CANCELED）。
import "server-only";
import type { ActivityType, Prisma } from "@/generated/prisma/client";
import type { ActorContext } from "@/server/auth/actor";
import { getPrisma } from "@/server/db/client";
import { AppError } from "@/server/errors";
import { decideTimeRange } from "@/server/domain/timer";
import type { CreateTimeEntryInput, ListTimeEntriesQuery, UpdateTimeEntryInput } from "@/server/schemas/time-entry";
import { lockWritableTask, notFound, projectIdOfTask } from "./tasks";

export type TimeEntryView = {
  timeEntryId: string;
  taskId: string;
  membershipId: string;
  displayName: string;
  workDate: string;
  minutes: number;
  activityType: ActivityType;
  note: string | null;
  // タイマーで記録した実績の、開始と終了の日時。手で入力した実績と、時間や作業日を手で直した実績は null。
  startedAt: string | null;
  endedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type MyTimeEntryView = TimeEntryView & { taskTitle: string; projectId: string; projectName: string };

// totalMinutes は削除していない実績の合計。閲覧できない場合（担当していないメンバー）は null。
// entries は、管理者には全員分、メンバーには自分の分だけ。
export type TaskTimeEntries = { taskId: string; totalMinutes: number | null; entries: TimeEntryView[] };

const entrySelect = {
  id: true,
  taskId: true,
  membershipId: true,
  workDate: true,
  minutes: true,
  activityType: true,
  note: true,
  startedAt: true,
  endedAt: true,
  createdAt: true,
  updatedAt: true,
  membership: { select: { profile: { select: { displayName: true } } } },
} as const satisfies Prisma.TimeEntrySelect;

type SelectedEntry = Prisma.TimeEntryGetPayload<{ select: typeof entrySelect }>;

// 作業日は DB の date 型。Prisma は UTC の 0 時の Date で返すので、そのまま日付の部分を使う。
const toDateString = (date: Date): string => date.toISOString().slice(0, 10);
const fromDateString = (value: string): Date => new Date(`${value}T00:00:00Z`);

const toView = (entry: SelectedEntry): TimeEntryView => ({
  timeEntryId: entry.id,
  taskId: entry.taskId,
  membershipId: entry.membershipId,
  displayName: entry.membership.profile.displayName,
  workDate: toDateString(entry.workDate),
  minutes: entry.minutes,
  activityType: entry.activityType,
  note: entry.note,
  startedAt: entry.startedAt?.toISOString() ?? null,
  endedAt: entry.endedAt?.toISOString() ?? null,
  createdAt: entry.createdAt.toISOString(),
  updatedAt: entry.updatedAt.toISOString(),
});

const order = [{ workDate: "desc" }, { createdAt: "desc" }, { id: "asc" }] as const satisfies Prisma.TimeEntryOrderByWithRelationInput[];

const isAssignee = async (
  tx: Prisma.TransactionClient,
  actor: ActorContext,
  taskId: string,
): Promise<boolean> =>
  (await tx.taskAssignee.findUnique({
    where: { taskId_membershipId: { taskId, membershipId: actor.membershipId } },
    select: { id: true },
  })) !== null;

// 他の組織の作業単位は、存在しないものと同じ 404 にする。
export const listTaskTimeEntries = async (actor: ActorContext, taskId: string): Promise<TaskTimeEntries> => {
  const prisma = getPrisma();
  await projectIdOfTask(prisma, actor, taskId);
  const isAdmin = actor.role === "ADMIN";
  const active = { taskId, organizationId: actor.organizationId, deletedAt: null };

  const canSeeTotal = isAdmin || (await isAssignee(prisma, actor, taskId));
  const total = canSeeTotal ? await prisma.timeEntry.aggregate({ where: active, _sum: { minutes: true } }) : null;
  const entries = await prisma.timeEntry.findMany({
    where: isAdmin ? active : { ...active, membershipId: actor.membershipId },
    select: entrySelect,
    orderBy: order,
  });
  return {
    taskId,
    totalMinutes: total ? (total._sum.minutes ?? 0) : null,
    entries: entries.map(toView),
  };
};

// 自分の実績の一覧（工数入力の画面用）。期間は作業日で、開始日と終了日を含む。
export const listMyTimeEntries = async (actor: ActorContext, query: ListTimeEntriesQuery): Promise<MyTimeEntryView[]> => {
  const entries = await getPrisma().timeEntry.findMany({
    where: {
      organizationId: actor.organizationId,
      membershipId: actor.membershipId,
      deletedAt: null,
      workDate: {
        ...(query.from ? { gte: fromDateString(query.from) } : {}),
        ...(query.to ? { lte: fromDateString(query.to) } : {}),
      },
    },
    select: { ...entrySelect, task: { select: { title: true, project: { select: { id: true, name: true } } } } },
    orderBy: order,
  });
  return entries.map((entry) => ({
    ...toView(entry),
    taskTitle: entry.task.title,
    projectId: entry.task.project.id,
    projectName: entry.task.project.name,
  }));
};

// 自分の実績を入力できる状態かを確かめる（取消・アーカイブは 409、担当していなければ 403）。
// 担当の行に共有ロックをかけて、確かめた直後に担当を外されることがないようにする。
// タイマーの停止（usecases/timer.ts）でも、1 分未満で保存しないときを含めて使う。
export const assertCanRecordOwnEntry = async (
  tx: Prisma.TransactionClient,
  actor: ActorContext,
  taskId: string,
): Promise<void> => {
  await lockWritableTask(tx, actor, taskId);
  const assigned = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM task_assignees
    WHERE task_id = ${taskId}::uuid AND membership_id = ${actor.membershipId}::uuid
      AND organization_id = ${actor.organizationId}::uuid
    FOR SHARE`;
  if (assigned.length === 0) {
    throw new AppError("FORBIDDEN", "担当している作業単位にだけ、自分の実績を入力できます。");
  }
};

// 自分の実績を、トランザクションの中で追加する。手での入力とタイマーの停止（usecases/timer.ts）で使う。
// 記録する人はリクエストで受け取らず、ログイン中の利用者の所属にする。
export const insertOwnTimeEntry = async (
  tx: Prisma.TransactionClient,
  actor: ActorContext,
  taskId: string,
  data: {
    workDate: string;
    minutes: number;
    activityType: ActivityType;
    note: string | null;
    startedAt?: Date;
    endedAt?: Date;
  },
): Promise<TimeEntryView> => {
  await assertCanRecordOwnEntry(tx, actor, taskId);
  const entry = await tx.timeEntry.create({
    data: {
      organizationId: actor.organizationId,
      taskId,
      membershipId: actor.membershipId,
      workDate: fromDateString(data.workDate),
      minutes: data.minutes,
      activityType: data.activityType,
      note: data.note,
      startedAt: data.startedAt ?? null,
      endedAt: data.endedAt ?? null,
      updatedById: actor.membershipId,
    },
    select: entrySelect,
  });
  return toView(entry);
};

// 時刻で指定した実績の、作業日・時間・開始・終了を決める。使えない時刻なら 400。
const resolveTimeRange = (startedAt: Date, endedAt: Date) => {
  const decision = decideTimeRange(startedAt, endedAt, new Date());
  if (decision.kind === "invalid") {
    throw new AppError("VALIDATION_ERROR", decision.message, { [decision.field]: [decision.message] });
  }
  return decision;
};

export const createTimeEntry = async (
  actor: ActorContext,
  taskId: string,
  input: CreateTimeEntryInput,
): Promise<TimeEntryView> => {
  // 時刻で指定したとき（カレンダーでの入力）は、作業日と時間を時刻から決める。
  const amount =
    input.startedAt !== undefined && input.endedAt !== undefined
      ? resolveTimeRange(input.startedAt, input.endedAt)
      : null;
  return getPrisma().$transaction(async (tx) =>
    insertOwnTimeEntry(tx, actor, taskId, {
      // スキーマで、時刻か「作業日と時間」のどちらかがそろっていることを確かめている。
      workDate: amount?.workDate ?? input.workDate!,
      minutes: amount?.minutes ?? input.minutes!,
      activityType: input.activityType,
      note: input.note ?? null,
      ...(amount ? { startedAt: amount.startedAt, endedAt: amount.endedAt } : {}),
    }),
  );
};

// 自分の、削除していない実績をロックして返す。他の組織・存在しない・削除済みは 404、他人の実績は 403。
const lockOwnEntry = async (
  tx: Prisma.TransactionClient,
  actor: ActorContext,
  timeEntryId: string,
): Promise<{ taskId: string; workDate: string; minutes: number }> => {
  const rows = await tx.$queryRaw<{ task_id: string; membership_id: string; work_date: string; minutes: number }[]>`
    SELECT task_id::text AS task_id, membership_id::text AS membership_id, to_char(work_date, 'YYYY-MM-DD') AS work_date, minutes
    FROM time_entries
    WHERE id = ${timeEntryId}::uuid AND organization_id = ${actor.organizationId}::uuid AND deleted_at IS NULL
    FOR UPDATE`;
  const entry = rows[0];
  if (!entry) {
    throw notFound();
  }
  if (entry.membership_id !== actor.membershipId) {
    throw new AppError("FORBIDDEN", "自分の実績だけを変更できます。");
  }
  await lockWritableTask(tx, actor, entry.task_id);
  return { taskId: entry.task_id, workDate: entry.work_date, minutes: entry.minutes };
};

export const updateTimeEntry = async (
  actor: ActorContext,
  timeEntryId: string,
  input: UpdateTimeEntryInput,
): Promise<TimeEntryView> => {
  const range =
    input.startedAt !== undefined && input.endedAt !== undefined ? resolveTimeRange(input.startedAt, input.endedAt) : null;
  return getPrisma().$transaction(async (tx) => {
    const current = await lockOwnEntry(tx, actor, timeEntryId);
    if (range) {
      // 時刻を指定したとき（カレンダーでの修正）は、作業日と時間も時刻に合わせる。
      const entry = await tx.timeEntry.update({
        where: { id: timeEntryId },
        data: {
          workDate: fromDateString(range.workDate),
          minutes: range.minutes,
          startedAt: range.startedAt,
          endedAt: range.endedAt,
          ...(input.activityType !== undefined ? { activityType: input.activityType } : {}),
          ...(input.note !== undefined ? { note: input.note } : {}),
          updatedById: actor.membershipId,
        },
        select: entrySelect,
      });
      return toView(entry);
    }
    // 画面の修正フォームは、メモだけを直すときも作業日と時間を送る。送られたかではなく、値が変わったかで判断する。
    const timeChanged =
      (input.workDate !== undefined && input.workDate !== current.workDate) ||
      (input.minutes !== undefined && input.minutes !== current.minutes);
    const entry = await tx.timeEntry.update({
      where: { id: timeEntryId },
      data: {
        ...(input.workDate !== undefined ? { workDate: fromDateString(input.workDate) } : {}),
        ...(input.minutes !== undefined ? { minutes: input.minutes } : {}),
        ...(input.activityType !== undefined ? { activityType: input.activityType } : {}),
        ...(input.note !== undefined ? { note: input.note } : {}),
        // 時間か作業日を手で直したら、タイマーの開始・終了の日時は実績と合わなくなるので消す。
        ...(timeChanged ? { startedAt: null, endedAt: null } : {}),
        updatedById: actor.membershipId,
      },
      select: entrySelect,
    });
    return toView(entry);
  });
};

// 論理削除。行は残し、一覧と合計から外す。
export const deleteTimeEntry = async (
  actor: ActorContext,
  timeEntryId: string,
): Promise<{ timeEntryId: string; deletedAt: string }> =>
  getPrisma().$transaction(async (tx) => {
    await lockOwnEntry(tx, actor, timeEntryId);
    const deletedAt = new Date();
    await tx.timeEntry.update({
      where: { id: timeEntryId },
      data: { deletedAt, updatedById: actor.membershipId },
      select: { id: true },
    });
    return { timeEntryId, deletedAt: deletedAt.toISOString() };
  });
