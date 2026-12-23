// タイマーの API の入力（docs/requirements.md の「タイマー」）。
import { z } from "zod";
import { uuidSchema } from "./common";
import { activityTypes } from "./time-entry";

const activityType = z.enum(activityTypes, "作業種別を選んでください。");

// 空欄は「なし」として null にそろえる（実績のメモと同じ）。
const note = z
  .string()
  .trim()
  .max(1000, "メモは 1000 文字以内で入力してください。")
  .transform((value) => (value === "" ? null : value))
  .nullable();

// 画面が表示しているタイマーの ID（取得・開始の応答の timerId）。動いているタイマーと違えば 409（TIMER_CHANGED）。
const timerId = uuidSchema;

// currentTimerId は、画面が表示している今のタイマーの ID（動いていない表示なら null）。省略はできない。
// 別の作業単位のタイマーが動いていて、それがこの ID と違えば、止めずに 409（TIMER_CHANGED）。
export const startTimerSchema = z.object({
  activityType,
  note: note.optional(),
  currentTimerId: timerId.nullable(),
});

// 停止のときに、作業種別とメモを直せる。
// 終了時刻（ISO 8601、時差つき）は、止め忘れ（12 時間を超えた）のときは必須。それ以外でも、止めるのが遅れたときの補正に指定できる。
export const stopTimerSchema = z.object({
  timerId,
  activityType: activityType.optional(),
  note: note.optional(),
  endedAt: z.iso
    .datetime({ offset: true, message: "終了時刻を日時の形（例：2026-12-02T18:00:00+09:00）で指定してください。" })
    .transform((value) => new Date(value))
    .optional(),
});

// 破棄は DELETE なので、本文ではなくクエリ（?timerId=）で受け取る。
export const discardTimerSchema = z.object({ timerId });

export type StartTimerInput = z.infer<typeof startTimerSchema>;
export type StopTimerInput = z.infer<typeof stopTimerSchema>;
export type DiscardTimerInput = z.infer<typeof discardTimerSchema>;
