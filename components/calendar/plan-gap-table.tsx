// 予定と実績のずれの一覧（docs/requirements.md の「週のカレンダー」）。終わった予定のうち、重なった実績が足りないものを出す。
import { cellClass, headCellClass, tableClass } from "@/components/ui";
import { formatMinutes } from "@/lib/duration";
import { localDateAndMinute } from "@/server/domain/week";
import type { WeekPlannedEvent } from "@/server/views/week";

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"] as const;

const when = (iso: string): string => {
  const { date, minute } = localDateAndMinute(new Date(iso));
  const weekday = WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}（${weekday}）${Math.floor(minute / 60)}:${String(minute % 60).padStart(2, "0")}`;
};

export function PlanGapTable({ plans }: { plans: WeekPlannedEvent[] }) {
  const past = plans.filter((plan) => plan.past);
  const planned = past.reduce((sum, plan) => sum + plan.plannedMinutes, 0);
  const matched = past.reduce((sum, plan) => sum + plan.matchedMinutes, 0);
  const gaps = past.filter((plan) => plan.shortMinutes > 0);
  if (plans.length === 0) {
    return <p className="text-sm">この週の予定はありません。</p>;
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm">
        終わった予定 {formatMinutes(planned)} のうち、予定の時間に実績があったのは <strong>{formatMinutes(matched)}</strong>
        {planned > 0 ? `（${Math.round((matched / planned) * 100)}%）` : ""}です。
      </p>
      {gaps.length === 0 ? (
        <p className="text-sm text-muted">終わった予定は、すべて予定どおりでした。</p>
      ) : (
        <div className="overflow-x-auto">
          <table className={`${tableClass} min-w-[32rem]`}>
            <thead>
              <tr>
                <th className={headCellClass}>予定</th>
                <th className={headCellClass}>開始</th>
                <th className={`${headCellClass} text-right`}>予定の時間</th>
                <th className={`${headCellClass} text-right`}>重なった実績</th>
                <th className={`${headCellClass} text-right`}>不足</th>
              </tr>
            </thead>
            <tbody>
              {gaps.map((plan) => (
                <tr key={plan.plannedEventId}>
                  <td className={cellClass}>
                    {plan.title}
                    {plan.taskTitle && plan.taskTitle !== plan.title ? (
                      <span className="block text-[13px] text-muted">{plan.taskTitle}</span>
                    ) : null}
                  </td>
                  <td className={`${cellClass} tabular-nums`}>{when(plan.startsAt)}</td>
                  <td className={`${cellClass} text-right tabular-nums`}>{formatMinutes(plan.plannedMinutes)}</td>
                  <td className={`${cellClass} text-right tabular-nums`}>{formatMinutes(plan.matchedMinutes)}</td>
                  <td className={`${cellClass} text-right font-semibold text-attention tabular-nums`}>
                    {formatMinutes(plan.shortMinutes)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
