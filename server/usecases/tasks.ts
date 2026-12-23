// 作業単位と担当者（docs/permissions.md の「案件・作業単位」）。
// 作成・編集・担当者の設定は管理者だけ。閲覧は管理者・メンバーとも組織全体（名前・状態・担当者）。
// アーカイブした案件の作業単位は、追加・変更・担当者の設定ができない（409 PROJECT_ARCHIVED）。
import "server-only";
import type { MembershipStatus, Prisma, TaskScope, TaskStatus } from "@/generated/prisma/client";
import type { ActorContext } from "@/server/auth/actor";
import { requireAdmin } from "@/server/auth/permissions";
import { getPrisma } from "@/server/db/client";
import { AppError } from "@/server/errors";
import type { CreateTaskInput, SetTaskAssigneesInput, UpdateTaskInput } from "@/server/schemas/task";

export type TaskAssigneeSummary = {
  membershipId: string;
  displayName: string;
  status: MembershipStatus;
};

export type TaskSummary = {
  taskId: string;
  projectId: string;
  title: string;
  scope: TaskScope;
  status: TaskStatus;
  requestNote: string | null;
  canceledAt: string | null;
  assignees: TaskAssigneeSummary[];
};

export type TaskDetail = TaskSummary & { projectName: string };

export const taskSelect = {
  id: true,
  projectId: true,
  title: true,
  scope: true,
  status: true,
  requestNote: true,
  canceledAt: true,
  assignees: {
    select: {
      membership: { select: { id: true, status: true, profile: { select: { displayName: true } } } },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  },
} as const satisfies Prisma.TaskSelect;

type SelectedTask = Prisma.TaskGetPayload<{ select: typeof taskSelect }>;

export const toTaskSummary = (task: SelectedTask): TaskSummary => ({
  taskId: task.id,
  projectId: task.projectId,
  title: task.title,
  scope: task.scope,
  status: task.status,
  requestNote: task.requestNote,
  canceledAt: task.canceledAt?.toISOString() ?? null,
  assignees: task.assignees.map(({ membership }) => ({
    membershipId: membership.id,
    displayName: membership.profile.displayName,
    status: membership.status,
  })),
});

export const notFound = (): AppError => new AppError("NOT_FOUND", "見つかりません。");

// 案件の行に共有ロックをかけて、アーカイブされていないことを確かめる。
// アーカイブの処理（行の更新）は、このトランザクションが終わるまで待つので、
// 「確かめた直後にアーカイブされ、アーカイブ済みの案件に作業単位が増える」ことがない。
// 予算・見積もりの改訂（usecases/budgets.ts・estimates.ts）も、同じ方法でアーカイブを確かめる。
export const lockActiveProject = async (
  tx: Prisma.TransactionClient,
  actor: ActorContext,
  projectId: string,
): Promise<void> => {
  const rows = await tx.$queryRaw<{ status: string }[]>`
    SELECT status::text AS status FROM projects
    WHERE id = ${projectId}::uuid AND organization_id = ${actor.organizationId}::uuid
    FOR SHARE`;
  const project = rows[0];
  if (!project) {
    throw notFound();
  }
  if (project.status !== "ACTIVE") {
    throw new AppError("PROJECT_ARCHIVED", "アーカイブした案件の作業単位は変更できません。");
  }
};

// 予算・見積もり・実績を書き込む前に、作業単位をロックして確かめる。
// 1. 案件がアーカイブされていない（409 PROJECT_ARCHIVED）。案件の行に共有ロックをかける。
// 2. 作業単位が取消されていない（409 TASK_CANCELED）。作業単位の行にロックをかけるので、
//    取消の処理（行の更新）はこのトランザクションの終わりを待つ。
// 同じ作業単位への書き込みを 1 件ずつにしたいとき（予算の通し番号）は "update" を使う。
// 共有ロックを後から排他ロックに上げると、同時に実行したときにデッドロックになるため、最初から選ぶ。
export const lockWritableTask = async (
  tx: Prisma.TransactionClient,
  actor: ActorContext,
  taskId: string,
  mode: "share" | "update" = "share",
): Promise<void> => {
  await lockActiveProject(tx, actor, await projectIdOfTask(tx, actor, taskId));
  const rows =
    mode === "update"
      ? await tx.$queryRaw<{ status: string }[]>`
          SELECT status::text AS status FROM tasks
          WHERE id = ${taskId}::uuid AND organization_id = ${actor.organizationId}::uuid
          FOR UPDATE`
      : await tx.$queryRaw<{ status: string }[]>`
          SELECT status::text AS status FROM tasks
          WHERE id = ${taskId}::uuid AND organization_id = ${actor.organizationId}::uuid
          FOR SHARE`;
  const task = rows[0];
  if (!task) {
    throw notFound();
  }
  if (task.status === "CANCELED") {
    throw new AppError("TASK_CANCELED", "取消した作業単位には入力できません。");
  }
};

// 作業単位の案件 ID を、組織の中で探す。
export const projectIdOfTask = async (tx: Prisma.TransactionClient, actor: ActorContext, taskId: string): Promise<string> => {
  const task = await tx.task.findUnique({
    where: { id_organizationId: { id: taskId, organizationId: actor.organizationId } },
    select: { projectId: true },
  });
  if (!task) {
    throw notFound();
  }
  return task.projectId;
};

export const createTask = async (
  actor: ActorContext,
  projectId: string,
  input: CreateTaskInput,
): Promise<{ taskId: string }> => {
  requireAdmin(actor);
  return getPrisma().$transaction(async (tx) => {
    await lockActiveProject(tx, actor, projectId);
    const task = await tx.task.create({
      data: {
        organizationId: actor.organizationId,
        projectId,
        title: input.title,
        scope: input.scope,
        status: input.status,
        requestNote: input.requestNote ?? null,
      },
      select: { id: true },
    });
    // 担当者も同じトランザクションで登録する（作業単位だけ残ることがないように）。
    await assertAssignable(tx, actor, input.membershipIds);
    await tx.taskAssignee.createMany({
      data: input.membershipIds.map((membershipId) => ({
        organizationId: actor.organizationId,
        taskId: task.id,
        membershipId,
      })),
    });
    return { taskId: task.id };
  });
};

// 他の組織の作業単位は、存在しないものと同じ 404 にする。
export const getTask = async (actor: ActorContext, taskId: string): Promise<TaskDetail> => {
  const task = await getPrisma().task.findUnique({
    where: { id_organizationId: { id: taskId, organizationId: actor.organizationId } },
    select: { ...taskSelect, project: { select: { name: true } } },
  });
  if (!task) {
    throw notFound();
  }
  return { ...toTaskSummary(task), projectName: task.project.name };
};

export const updateTask = async (actor: ActorContext, taskId: string, input: UpdateTaskInput): Promise<TaskSummary> => {
  requireAdmin(actor);
  return getPrisma().$transaction(async (tx) => {
    await lockActiveProject(tx, actor, await projectIdOfTask(tx, actor, taskId));
    const current = await tx.task.findUniqueOrThrow({
      where: { id_organizationId: { id: taskId, organizationId: actor.organizationId } },
      select: { status: true },
    });
    // 取消した日時は、取消にしたときに付け、取消から戻したときに消す。状態が変わらなければそのまま。
    const canceledAt =
      input.status === undefined || input.status === current.status
        ? {}
        : { canceledAt: input.status === "CANCELED" ? new Date() : null };
    const task = await tx.task.update({
      where: { id_organizationId: { id: taskId, organizationId: actor.organizationId } },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.scope !== undefined ? { scope: input.scope } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...canceledAt,
        ...(input.requestNote !== undefined ? { requestNote: input.requestNote } : {}),
      },
      select: taskSelect,
    });
    return toTaskSummary(task);
  });
};

// 新しく担当者にする人が、すべて同じ組織の有効なメンバーであることを確かめる。
// 存在しない ID、他の組織の所属、無効化された所属を区別しない（他の組織の存在を知られないため）。
const assertAssignable = async (
  tx: Prisma.TransactionClient,
  actor: ActorContext,
  membershipIds: string[],
): Promise<void> => {
  if (membershipIds.length === 0) {
    return;
  }
  const assignable = await tx.membership.findMany({
    where: { id: { in: membershipIds }, organizationId: actor.organizationId, status: "ACTIVE" },
    select: { id: true },
  });
  if (assignable.length !== membershipIds.length) {
    throw new AppError("VALIDATION_ERROR", "入力内容を確認してください。", {
      membershipIds: ["担当者にできないメンバーが含まれています。"],
    });
  }
};

// 担当者の一覧を置き換える。
// 新しく担当者にできるのは、同じ組織の有効なメンバーだけ。すでに担当している人は、
// 無効化されていても一覧に残せる（担当の記録を消さずに、ほかの担当者を変えられるように）。
export const setTaskAssignees = async (
  actor: ActorContext,
  taskId: string,
  input: SetTaskAssigneesInput,
): Promise<TaskSummary> => {
  requireAdmin(actor);
  return getPrisma().$transaction(async (tx) => {
    await lockActiveProject(tx, actor, await projectIdOfTask(tx, actor, taskId));

    const current = await tx.taskAssignee.findMany({ where: { taskId }, select: { membershipId: true } });
    const currentIds = new Set(current.map((assignee) => assignee.membershipId));
    const added = input.membershipIds.filter((id) => !currentIds.has(id));

    await assertAssignable(tx, actor, added);

    await tx.taskAssignee.deleteMany({ where: { taskId, membershipId: { notIn: input.membershipIds } } });
    await tx.taskAssignee.createMany({
      data: added.map((membershipId) => ({ organizationId: actor.organizationId, taskId, membershipId })),
      skipDuplicates: true,
    });

    const task = await tx.task.findUniqueOrThrow({
      where: { id_organizationId: { id: taskId, organizationId: actor.organizationId } },
      select: taskSelect,
    });
    return toTaskSummary(task);
  });
};
