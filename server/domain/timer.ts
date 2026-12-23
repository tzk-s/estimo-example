// タイマーの規則（docs/requirements.md の「タイマー」）。DB を使わない関数にして、単体テストで確かめる。
import { todayInOrganization } from "@/lib/dates";

// 止め忘れとみなす長さ。これを超えたタイマーは、終了時刻を本人が指定しないと停止・切り替えできない。
export const UNATTENDED_TIMER_MINUTES = 12 * 60;
// 実績 1 件の上限（time_entries の CHECK 制約と同じ）。
export const MAX_ENTRY_MINUTES = 1440;

const MINUTE_MS = 60_000;

// 経過した分数。秒は切り捨てる。
export const elapsedMinutes = (startedAt: Date, endedAt: Date): number =>
  Math.floor((endedAt.getTime() - startedAt.getTime()) / MINUTE_MS);

// 止め忘れの疑いがある（終了時刻の指定が要る）か。12 時間を 1 ミリ秒でも超えたら（秒を切り捨てずに比べる）。
export const needsEndTime = (startedAt: Date, now: Date): boolean =>
  now.getTime() - startedAt.getTime() > UNATTENDED_TIMER_MINUTES * MINUTE_MS;

export type StopDecision =
  // 実績として保存する。作業日は、開始した日（組織のタイムゾーン）。
  | { kind: "save"; minutes: number; workDate: string; endedAt: Date }
  // 1 分未満。保存せずにタイマーだけを消す。
  | { kind: "tooShort" }
  // 止め忘れの疑い。終了時刻を指定してもらう。
  | { kind: "needsEndTime" }
  // 指定された終了時刻が使えない（開始より前、今より後、長すぎる）。
  | { kind: "invalidEndTime"; message: string };

// タイマーを止めたときにどうするかを決める。endedAt は本人が指定した終了時刻（指定がなければ今）。
// 終了時刻は、止め忘れのときは必須。12 時間以内でも、止めるのが遅れたときの補正に指定できる。
export const decideStop = (startedAt: Date, now: Date, endedAt?: Date): StopDecision => {
  if (endedAt === undefined) {
    if (needsEndTime(startedAt, now)) {
      return { kind: "needsEndTime" };
    }
    endedAt = now;
  } else {
    if (endedAt.getTime() <= startedAt.getTime()) {
      return { kind: "invalidEndTime", message: "終了時刻は、開始時刻より後にしてください。" };
    }
    if (endedAt.getTime() > now.getTime()) {
      return { kind: "invalidEndTime", message: "終了時刻は、今より前にしてください。" };
    }
  }
  const minutes = elapsedMinutes(startedAt, endedAt);
  if (minutes > MAX_ENTRY_MINUTES) {
    return { kind: "invalidEndTime", message: "実績は 1 件 1440 分（24 時間）以内です。終了時刻を直してください。" };
  }
  if (minutes < 1) {
    return { kind: "tooShort" };
  }
  return { kind: "save", minutes, workDate: todayInOrganization(startedAt), endedAt };
};

// 見積もりの残り（分）。見積もりがなければ null。超えたときは負の値。
export const remainingEstimateMinutes = (
  estimateMinutes: number | null,
  actualMinutes: number,
  runningMinutes: number,
): number | null => (estimateMinutes === null ? null : estimateMinutes - actualMinutes - runningMinutes);

export type TimeRangeDecision =
  | { kind: "ok"; startedAt: Date; endedAt: Date; minutes: number; workDate: string }
  | { kind: "invalid"; field: "startedAt" | "endedAt"; message: string };

// 時刻で指定した実績（カレンダーでの入力・修正）の検証。秒は切り捨てて分にそろえる。
// 作業日は開始した日（組織のタイムゾーン）で、タイマーで記録した実績と同じ。今より後に終わる実績は入れられない。
export const decideTimeRange = (startedAt: Date, endedAt: Date, now: Date): TimeRangeDecision => {
  const start = new Date(Math.floor(startedAt.getTime() / MINUTE_MS) * MINUTE_MS);
  const end = new Date(Math.floor(endedAt.getTime() / MINUTE_MS) * MINUTE_MS);
  if (end.getTime() <= start.getTime()) {
    return { kind: "invalid", field: "endedAt", message: "終了時刻は、開始時刻より後にしてください。" };
  }
  if (end.getTime() > now.getTime()) {
    return { kind: "invalid", field: "endedAt", message: "終了時刻は、今より前にしてください。" };
  }
  const minutes = elapsedMinutes(start, end);
  if (minutes > MAX_ENTRY_MINUTES) {
    return { kind: "invalid", field: "endedAt", message: "実績は 1 件 1440 分（24 時間）以内で入力してください。" };
  }
  return { kind: "ok", startedAt: start, endedAt: end, minutes, workDate: todayInOrganization(start) };
};
