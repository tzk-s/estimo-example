// 実績の API の入力（docs/requirements.md の「時間・日付の規則」）。
import { z } from "zod";
import { uuidSchema } from "./common";

// 作業日は `YYYY-MM-DD`（組織のタイムゾーンでの日付）。実在しない日付（2 月 30 日など）は受け付けない。
export const workDateSchema = z
  .string("作業日を YYYY-MM-DD の形で入力してください。")
  .regex(/^\d{4}-\d{2}-\d{2}$/, "作業日を YYYY-MM-DD の形で入力してください。")
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, "実在する日付を入力してください。")
  .refine((value) => value >= "2000-01-01" && value <= "2100-12-31", "作業日は 2000〜2100 年の日付で入力してください。");

const minutes = z
  .number("時間を分の整数で入力してください。")
  .int("時間を分の整数で入力してください。")
  .min(1, "実績は 1 分以上で入力してください。")
  .max(1440, "実績は 1 件 1440 分（24 時間）以内で入力してください。");

export const activityTypes = ["IMPLEMENTATION", "RESEARCH", "LEARNING", "REVIEW", "REWORK", "MEETING", "OTHER"] as const;
const activityType = z.enum(activityTypes, "作業種別を選んでください。");

// 空欄は「なし」として null にそろえる。
const note = z
  .string()
  .trim()
  .max(1000, "メモは 1000 文字以内で入力してください。")
  .transform((value) => (value === "" ? null : value))
  .nullable();

export const timeEntryIdParamSchema = z.object({ timeEntryId: uuidSchema });

// 開始・終了の日時（ISO 8601、時差つき）。カレンダーで時刻を指定して入力・修正するときに使う。
const dateTime = (label: string) =>
  z.iso
    .datetime({ offset: true, message: `${label}を日時の形（例：2026-12-02T09:00:00+09:00）で指定してください。` })
    .transform((value) => new Date(value));

type TimeFields = { workDate?: string; minutes?: number; startedAt?: Date; endedAt?: Date };

// 時刻で指定するとき（startedAt と endedAt）は、作業日と時間をサーバーが決めるので一緒に送らない。
const checkTimeFields = (value: TimeFields, ctx: z.RefinementCtx, requireAmount: boolean): void => {
  const timed = value.startedAt !== undefined || value.endedAt !== undefined;
  if (!timed) {
    if (requireAmount) {
      if (value.workDate === undefined) {
        ctx.addIssue({ code: "custom", path: ["workDate"], message: "作業日を YYYY-MM-DD の形で入力してください。" });
      }
      if (value.minutes === undefined) {
        ctx.addIssue({ code: "custom", path: ["minutes"], message: "時間を分の整数で入力してください。" });
      }
    }
    return;
  }
  if (value.startedAt === undefined) {
    ctx.addIssue({ code: "custom", path: ["startedAt"], message: "開始時刻と終了時刻は、両方を指定してください。" });
  }
  if (value.endedAt === undefined) {
    ctx.addIssue({ code: "custom", path: ["endedAt"], message: "開始時刻と終了時刻は、両方を指定してください。" });
  }
  if (value.workDate !== undefined || value.minutes !== undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["minutes"],
      message: "時刻を指定するときは、作業日と時間は送らないでください（開始・終了の時刻から決めます）。",
    });
  }
};

// 作業日と時間（分）で入れるか、開始・終了の時刻で入れるかのどちらか。
export const createTimeEntrySchema = z
  .object({
    workDate: workDateSchema.optional(),
    minutes: minutes.optional(),
    startedAt: dateTime("開始時刻").optional(),
    endedAt: dateTime("終了時刻").optional(),
    activityType,
    note: note.optional(),
  })
  .superRefine((value, ctx) => checkTimeFields(value, ctx, true));

// 時刻を指定すると、作業日と時間も時刻に合わせて変わる。作業日か時間だけを直すと、時刻は消える。
export const updateTimeEntrySchema = z
  .object({
    workDate: workDateSchema.optional(),
    minutes: minutes.optional(),
    startedAt: dateTime("開始時刻").optional(),
    endedAt: dateTime("終了時刻").optional(),
    activityType: activityType.optional(),
    note: note.optional(),
  })
  .refine((value) => Object.values(value).some((field) => field !== undefined), "変更する項目を指定してください。")
  .superRefine((value, ctx) => checkTimeFields(value, ctx, false));

// 自分の実績の一覧。期間は開始日と終了日を含む。
export const listTimeEntriesQuerySchema = z
  .object({ from: workDateSchema.optional(), to: workDateSchema.optional() })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: "終了日は開始日以降にしてください。",
    path: ["to"],
  });

export type CreateTimeEntryInput = z.infer<typeof createTimeEntrySchema>;
export type UpdateTimeEntryInput = z.infer<typeof updateTimeEntrySchema>;
export type ListTimeEntriesQuery = z.infer<typeof listTimeEntriesQuerySchema>;
