// 週のカレンダーの本体。時刻のある実績と動いているタイマーを時刻の位置に置き、時刻のない実績は日ごとの欄にまとめる。
// デスクトップでは 7 日を並べ、スマートフォンの幅では選んだ 1 日だけを出す（日の切り替えはリンク）。
// 空いた時間のドラッグで実績を追加し、実績を押して直す・消す（calendar-editor.tsx。CalendarEditor の中に置く）。
import Link from "next/link";
import { COMPACT_BELOW_MINUTES, visibleHours } from "@/lib/calendar-time";
import { activityTypeLabel } from "@/lib/labels";
import { formatMinutes } from "@/lib/duration";
import { localDateAndMinute, MINUTES_PER_DAY, placeWeek, type DaySegment } from "@/server/domain/week";
import type { MyWeek, WeekEntry } from "@/server/views/week";
import { EditEntryButton, PlanBlockButton, type EditableEntry } from "./calendar-editor";
import { RunningBlock } from "./calendar-timer";
import { DayDragArea } from "./day-drag-area";

// 1 時間の高さ（px）。ふだんの時間帯（7 時〜21 時）が、スクロールせずに 1 画面に収まる高さにする。
// 短い実績も文字が読めるよう、表示の高さに下限を置く。
const HOUR_HEIGHT = 36;
const MIN_BLOCK_MINUTES = 20;
const WEEKDAYS = ["月", "火", "水", "木", "金", "土", "日"] as const;

type Block =
  | { id: string; kind: "entry"; startedAt: Date; endedAt: Date; entry: WeekEntry }
  | { id: string; kind: "running"; startedAt: Date; endedAt: Date; running: NonNullable<MyWeek["running"]> };

const clock = (minute: number): string => `${Math.floor(minute / 60)}:${String(minute % 60).padStart(2, "0")}`;
const dayLabel = (date: string, index: number): string => `${Number(date.slice(8, 10))}日（${WEEKDAYS[index]}）`;
const pad = (minute: number): string => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

// 入力欄で使う形にする。時刻のある実績は、開始した日と開始・終了の時刻（組織のタイムゾーン）を持たせる。
const toEditable = (entry: WeekEntry): EditableEntry => {
  let time: EditableEntry["time"] = null;
  if (entry.startedAt !== null && entry.endedAt !== null) {
    const start = localDateAndMinute(new Date(entry.startedAt));
    const end = localDateAndMinute(new Date(entry.endedAt));
    time = { date: start.date, start: pad(start.minute), end: pad(end.minute) };
  }
  return {
    timeEntryId: entry.timeEntryId,
    taskId: entry.taskId,
    taskTitle: entry.taskTitle,
    projectName: entry.projectName,
    workDate: entry.workDate,
    minutes: entry.minutes,
    activityType: entry.activityType,
    note: entry.note,
    time,
  };
};

export function WeekCalendar({ week, today, selectedDay }: { week: MyWeek; today: string; selectedDay: string }) {
  const now = new Date(week.now);
  const blocks: Block[] = [
    ...week.entries.flatMap((entry): Block[] =>
      entry.startedAt !== null && entry.endedAt !== null
        ? [{ id: entry.timeEntryId, kind: "entry", startedAt: new Date(entry.startedAt), endedAt: new Date(entry.endedAt), entry }]
        : [],
    ),
    // 開始した直後でも置けるよう、終わりは開始の 1 分後より前にしない（表示では今の時刻に合わせて伸ばす）。
    ...(week.running
      ? [
          {
            id: "running",
            kind: "running" as const,
            startedAt: new Date(week.running.startedAt),
            endedAt: new Date(Math.max(now.getTime(), Date.parse(week.running.startedAt) + 60_000)),
            running: week.running,
          },
        ]
      : []),
  ];
  const dates = week.days.map((day) => day.date);
  const placed = placeWeek(blocks, dates, MIN_BLOCK_MINUTES);
  // 予定がある週は、各日の左を予定の列、右を実績の列に分けて、横に並べて比べられるようにする。
  const plans = week.plannedEvents.map((plan) => ({
    id: plan.plannedEventId,
    startedAt: new Date(plan.startsAt),
    endedAt: new Date(plan.endsAt),
    plan,
  }));
  const placedPlans = placeWeek(plans, dates, MIN_BLOCK_MINUTES);
  const lane: Lane = plans.length > 0 ? { left: PLAN_LANE_PERCENT, width: 100 - PLAN_LANE_PERCENT } : { left: 0, width: 100 };
  const untimed = (date: string) => week.entries.filter((entry) => entry.startedAt === null && entry.workDate === date);
  const nowPosition = localDateAndMinute(now);
  // 出す時間帯。週の実績・予定と、動いているタイマー（今の時刻の 1 時間後まで伸びる分）が入るようにする。
  const hours = visibleHours([
    ...[...placed.values(), ...placedPlans.values()].flat(),
    ...(week.running && dates.includes(nowPosition.date)
      ? [{ startMinute: nowPosition.minute, endMinute: Math.min(nowPosition.minute + 60, MINUTES_PER_DAY) }]
      : []),
  ]);
  const fromMinute = hours.from * 60;
  const y = (minute: number): number => ((minute - fromMinute) / 60) * HOUR_HEIGHT;

  return (
    <section aria-label="週のカレンダー" className="flex flex-col gap-2">
      {/* スマートフォンの幅で出す日の切り替え。 */}
      <nav aria-label="表示する日" className="flex gap-1 overflow-x-auto md:hidden">
        {week.days.map((day, index) => (
          <Link
            key={day.date}
            href={`/calendar?week=${week.weekStart}&day=${day.date}`}
            aria-current={day.date === selectedDay ? "date" : undefined}
            className={`flex min-w-11 flex-col items-center rounded-lg px-2 py-1 text-xs ${
              day.date === selectedDay ? "bg-primary text-white dark:text-zinc-950" : "bg-surface ring-1 ring-line"
            }`}
          >
            <span>{WEEKDAYS[index]}</span>
            <span className="text-sm font-semibold">{Number(day.date.slice(8, 10))}</span>
          </Link>
        ))}
      </nav>

      <div className="overflow-hidden rounded-xl bg-surface shadow-sm ring-1 ring-black/5 dark:ring-white/10">
        {/* 日の見出しと、時刻のない実績の欄。 */}
        <div className="grid grid-cols-[3rem_1fr] border-b border-line md:grid-cols-[3rem_repeat(7,minmax(0,1fr))]">
          <div className="border-r border-line px-1 py-2 text-[10px] leading-tight whitespace-nowrap text-muted">時刻なし</div>
          {week.days.map((day, index) => (
            <div
              key={day.date}
              className={`${day.date === selectedDay ? "flex" : "hidden"} min-w-0 flex-col gap-1 border-r border-line p-1.5 last:border-r-0 md:flex`}
            >
              <h3 className="flex items-baseline justify-between gap-1 text-sm">
                <span className={day.date === today ? "font-bold text-primary" : "font-semibold"}>
                  {dayLabel(day.date, index)}
                  {day.date === today ? <span className="sr-only">（今日）</span> : null}
                </span>
                <span className="flex flex-col items-end text-xs tabular-nums text-muted">
                  <span>合計 {formatMinutes(day.totalMinutes)}</span>
                  {day.plannedMinutes > 0 ? <span>予定 {formatMinutes(day.plannedMinutes)}</span> : null}
                </span>
              </h3>
              <ul className="flex flex-col gap-1" aria-label={`${dayLabel(day.date, index)}の時刻のない実績`}>
                {untimed(day.date).map((entry) => (
                  <li key={entry.timeEntryId}>
                    <EditEntryButton
                      entry={toEditable(entry)}
                      className="block truncate rounded-md bg-neutral-soft px-1.5 py-0.5 text-xs hover:underline"
                      title={`${entry.taskTitle}（${entry.projectName}）${formatMinutes(entry.minutes)}`}
                    >
                      <span className="tabular-nums">{formatMinutes(entry.minutes)}</span> {entry.taskTitle}
                    </EditEntryButton>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        {/* 時刻の欄。スクロールせずに出す（ふだんは 7 時〜21 時。外に実績や予定があれば広げる）。 */}
        <div>
          <div
            className="relative grid grid-cols-[3rem_1fr] md:grid-cols-[3rem_repeat(7,minmax(0,1fr))]"
            style={{ height: HOUR_HEIGHT * (hours.to - hours.from) }}
          >
            <div className="relative border-r border-line" aria-hidden>
              {Array.from({ length: hours.to - hours.from }, (_, index) => hours.from + index).map((hour) => (
                <span
                  key={hour}
                  className="absolute right-1 text-[11px] tabular-nums text-muted"
                  style={{ top: y(hour * 60), transform: hour === hours.from ? "none" : "translateY(-50%)" }}
                >
                  {`${hour}:00`}
                </span>
              ))}
            </div>
            {week.days.map((day, index) => (
              <div
                key={day.date}
                className={`${day.date === selectedDay ? "block" : "hidden"} relative border-r border-line last:border-r-0 md:block`}
                style={{
                  backgroundImage: "linear-gradient(to bottom, var(--line) 1px, transparent 1px)",
                  backgroundSize: `100% ${HOUR_HEIGHT}px`,
                }}
              >
                <h3 className="sr-only">{dayLabel(day.date, index)}の時刻のある実績</h3>
                <DayDragArea date={day.date} hourHeight={HOUR_HEIGHT} fromMinute={fromMinute} label={dayLabel(day.date, index)} />
                <ul>
                  {(placedPlans.get(day.date) ?? []).map((segment) => (
                    <PlanBlock key={`${segment.item.id}-${segment.date}`} segment={segment} y={y} />
                  ))}
                  {(placed.get(day.date) ?? []).map((segment) => (
                    <CalendarBlock
                      key={`${segment.item.id}-${segment.date}`}
                      segment={segment}
                      now={week.now}
                      lane={lane}
                      y={y}
                      fromMinute={fromMinute}
                    />
                  ))}
                </ul>
                {nowPosition.date === day.date && nowPosition.minute >= fromMinute && nowPosition.minute <= hours.to * 60 ? (
                  <div
                    className="pointer-events-none absolute inset-x-0 border-t-2 border-attention"
                    style={{ top: y(nowPosition.minute) }}
                    aria-hidden
                  />
                ) : null}
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

type Lane = { left: number; width: number };
// 予定の列の幅（%）。
const PLAN_LANE_PERCENT = 38;

type PlanItem = { id: string; startedAt: Date; endedAt: Date; plan: MyWeek["plannedEvents"][number] };

// 予定のブロック。点線の枠で、予定に重なった実績の分と、終わった予定の不足を出す。押すと、予定の時間で実績を追加できる。
function PlanBlock({ segment, y }: { segment: DaySegment<PlanItem>; y: (minute: number) => number }) {
  const { plan } = segment.item;
  const top = y(segment.startMinute);
  const height = (Math.max(segment.endMinute - segment.startMinute, MIN_BLOCK_MINUTES) / 60) * HOUR_HEIGHT;
  const width = PLAN_LANE_PERCENT / segment.columns;
  const range = `${clock(segment.startMinute)}〜${segment.endMinute === MINUTES_PER_DAY ? "24:00" : clock(segment.endMinute)}`;
  const status = !plan.past
    ? "これから"
    : plan.shortMinutes === 0
      ? "予定どおり"
      : `${formatMinutes(plan.shortMinutes)} 不足`;
  const short = plan.past && plan.shortMinutes > 0;
  const compact = segment.endMinute - segment.startMinute < COMPACT_BELOW_MINUTES;
  const label = `予定：${plan.title} ${range}（予定 ${formatMinutes(plan.plannedMinutes)}・重なった実績 ${formatMinutes(plan.matchedMinutes)}・${status}）`;
  return (
    <li className="absolute z-10 px-0.5" style={{ top, height, left: `${segment.column * width}%`, width: `${width}%` }}>
      <PlanBlockButton
        date={segment.date}
        startMinute={segment.startMinute}
        endMinute={Math.min(segment.endMinute, MINUTES_PER_DAY)}
        taskId={plan.taskId}
        title={plan.title}
        label={label}
        className={`flex h-full flex-col overflow-hidden rounded-md border border-dashed px-1 py-0.5 text-[11px] leading-snug hover:brightness-95 ${
          short ? "border-attention bg-attention-soft/60" : "border-zinc-400 bg-surface-muted dark:border-zinc-500"
        }`}
      >
        <span className="w-full truncate font-semibold">{plan.title}</span>
        {compact ? null : (
          <>
            <span className="w-full truncate tabular-nums text-muted">{range}</span>
            <span className={`w-full truncate ${short ? "font-semibold text-attention" : "text-muted"}`}>{status}</span>
          </>
        )}
      </PlanBlockButton>
    </li>
  );
}

function CalendarBlock({
  segment,
  now,
  lane,
  y,
  fromMinute,
}: {
  segment: DaySegment<Block>;
  now: string;
  lane: Lane;
  y: (minute: number) => number;
  fromMinute: number;
}) {
  const { item } = segment;
  const top = y(segment.startMinute);
  const height = (Math.max(segment.endMinute - segment.startMinute, MIN_BLOCK_MINUTES) / 60) * HOUR_HEIGHT;
  const width = lane.width / segment.columns;
  const left = lane.left + segment.column * width;
  if (item.kind === "running") {
    // 計測中のブロックは、時間に合わせて伸ばし、押すと止められる（calendar-timer.tsx）。
    return (
      <RunningBlock
        timerId={item.running.timerId}
        taskId={item.running.taskId}
        taskTitle={item.running.taskTitle}
        projectName={item.running.projectName}
        activityType={item.running.activityType}
        date={segment.date}
        startMinute={segment.startMinute}
        continuesFromPreviousDay={segment.continuesFromPreviousDay}
        left={`${left}%`}
        width={`${width}%`}
        hourHeight={HOUR_HEIGHT}
        fromMinute={fromMinute}
        minBlockMinutes={MIN_BLOCK_MINUTES}
        initialNow={now}
      />
    );
  }
  const { entry } = item;
  const range = `${segment.continuesFromPreviousDay ? "（前日から）" : ""}${clock(segment.startMinute)}〜${
    segment.endMinute === MINUTES_PER_DAY ? "24:00" : clock(segment.endMinute)
  }${segment.continuesToNextDay ? "（翌日へ）" : ""}`;

  return (
    <li
      className="absolute z-10 px-0.5"
      style={{ top, height, left: `${left}%`, width: `${width}%` }}
    >
      <EditEntryButton
        entry={toEditable(entry)}
        className="flex h-full flex-col overflow-hidden rounded-md border-l-4 border-primary bg-primary-soft px-1.5 py-0.5 text-xs leading-snug hover:brightness-95"
        title={`${entry.taskTitle}（${entry.projectName}）${range}`}
      >
        {segment.endMinute - segment.startMinute < COMPACT_BELOW_MINUTES ? (
          // 短い実績は 1 行だけ（文字が欠けて読めなくならないように）。
          <span className="w-full truncate font-semibold">
            {entry.taskTitle} <span className="font-normal tabular-nums text-muted">{formatMinutes(entry.minutes)}</span>
          </span>
        ) : (
          <>
            <span className="w-full truncate font-semibold">{entry.taskTitle}</span>
            <span className="w-full truncate tabular-nums text-muted">
              {range}・{formatMinutes(entry.minutes)}
            </span>
            <span className="w-full truncate text-muted">
              {activityTypeLabel[entry.activityType]}・{entry.projectName}
            </span>
          </>
        )}
      </EditEntryButton>
    </li>
  );
}
