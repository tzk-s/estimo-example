// 作業単位の API の入力。
import { z } from "zod";
import { uuidSchema } from "./common";

const taskTitle = z
  .string()
  .trim()
  .min(1, "作業単位の名前を入力してください。")
  .max(200, "作業単位の名前は 200 文字以内で入力してください。");

const scope = z.enum(["ORIGINAL", "ADDITIONAL"], "当初の範囲か追加作業かを選んでください。");
// CANCELED は取消。別の状態にすると取消を解除する。
const status = z.enum(["TODO", "IN_PROGRESS", "DONE", "CANCELED"], "状態を選んでください。");
// 追加するときの状態。終わった作業を後から登録することもあるので、完了まで選べる。取消は、追加した後に変える。
const initialStatus = z.enum(["TODO", "IN_PROGRESS", "DONE"], "状態を選んでください。");

// 担当者の一覧。空の配列なら担当者なし。
const membershipIds = z
  .array(uuidSchema)
  .max(20, "担当者は 20 人までです。")
  .refine((ids) => new Set(ids).size === ids.length, "同じ人が 2 回指定されています。");

// 空欄は「なし」として null にそろえる。
const requestNote = z
  .string()
  .trim()
  .max(2000, "依頼・変更の内容は 2000 文字以内で入力してください。")
  .transform((value) => (value === "" ? null : value))
  .nullable();

export const taskIdParamSchema = z.object({ taskId: uuidSchema });

export const createTaskSchema = z.object({
  title: taskTitle,
  scope: scope.default("ORIGINAL"),
  requestNote: requestNote.optional(),
  status: initialStatus.default("TODO"),
  // 追加するときに担当者も決められる。省略したら担当者なし（後から作業単位の画面で決める）。
  membershipIds: membershipIds.default([]),
});

export const updateTaskSchema = z
  .object({
    title: taskTitle.optional(),
    scope: scope.optional(),
    status: status.optional(),
    requestNote: requestNote.optional(),
  })
  .refine((value) => Object.values(value).some((field) => field !== undefined), "変更する項目を指定してください。");

// 担当者の一覧をまるごと置き換える。空の配列なら担当者なし。
export const setTaskAssigneesSchema = z.object({ membershipIds });

export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;
export type SetTaskAssigneesInput = z.infer<typeof setTaskAssigneesSchema>;
