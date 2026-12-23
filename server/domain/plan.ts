// 予定と実績の比べ方（docs/requirements.md の「週のカレンダー」）。DB を使わない関数にして、単体テストで確かめる。
// 予定の時間帯に重なった実績の分を「予定どおり」とし、予定の長さとの差をずれとして出す。
// 作業単位に結び付けた予定は、その作業単位の実績とだけ比べる。結び付けていない予定（会議など）は、どの実績とも比べる。

export type PlanInput = { id: string; taskId: string | null; startsAt: Date; endsAt: Date };
export type ActualInput = { taskId: string; startedAt: Date; endedAt: Date };

export type PlanResult = {
  id: string;
  plannedMinutes: number;
  // 予定の時間帯に、比べる実績が重なった分（重なる実績どうしは二重に数えない）。
  matchedMinutes: number;
  // 予定に対して足りない分（予定 − 重なった分）。
  shortMinutes: number;
  // 予定が終わっているか（今より前に終わった）。これからの予定は、足りなくても「ずれ」とはしない。
  past: boolean;
};

const MINUTE_MS = 60_000;

// 区間の和の長さ（分）。重なる区間は 1 回だけ数える。
const unionMinutes = (ranges: { start: number; end: number }[]): number => {
  const sorted = ranges.filter((range) => range.end > range.start).sort((a, b) => a.start - b.start);
  let total = 0;
  let current: { start: number; end: number } | null = null;
  for (const range of sorted) {
    if (current && range.start <= current.end) {
      current.end = Math.max(current.end, range.end);
    } else {
      if (current) {
        total += current.end - current.start;
      }
      current = { ...range };
    }
  }
  if (current) {
    total += current.end - current.start;
  }
  return Math.floor(total / MINUTE_MS);
};

export const comparePlans = (plans: PlanInput[], actuals: ActualInput[], now: Date): PlanResult[] =>
  plans.map((plan) => {
    const start = plan.startsAt.getTime();
    const end = plan.endsAt.getTime();
    const overlaps = actuals
      .filter((actual) => plan.taskId === null || actual.taskId === plan.taskId)
      .map((actual) => ({ start: Math.max(start, actual.startedAt.getTime()), end: Math.min(end, actual.endedAt.getTime()) }));
    const plannedMinutes = Math.floor((end - start) / MINUTE_MS);
    const matchedMinutes = Math.min(plannedMinutes, unionMinutes(overlaps));
    return {
      id: plan.id,
      plannedMinutes,
      matchedMinutes,
      shortMinutes: plannedMinutes - matchedMinutes,
      past: end <= now.getTime(),
    };
  });

// 日ごとの予定の合計（分）。日をまたぐ予定は、開始した日に数える。dateOf は組織のタイムゾーンでの日付。
export const plannedMinutesByDate = (
  plans: { startsAt: Date; endsAt: Date }[],
  dateOf: (at: Date) => string,
): Map<string, number> => {
  const totals = new Map<string, number>();
  for (const plan of plans) {
    const date = dateOf(plan.startsAt);
    totals.set(date, (totals.get(date) ?? 0) + Math.floor((plan.endsAt.getTime() - plan.startsAt.getTime()) / MINUTE_MS));
  }
  return totals;
};
