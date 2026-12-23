"use client";
// 週のカレンダーでのタイマー（docs/requirements.md の「週のカレンダー」と「タイマー」）。
// 上の欄で作業単位と作業種別を選んで開始し、計測中のブロックは時間に合わせて伸ばす。ブロックを押すと止められる。
// 開始・停止・切り替えは、画面の上の表示と同じ API と規則（timer-client.ts・start-timer.tsx）を使う。
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import { inputClass } from "@/components/ui";
import { DEFAULT_ACTIVITY, toActivity, useStartTimer } from "@/components/timer/start-timer";
import {
  callTimerApi,
  notifyTimerChanged,
  readLastActivity,
  reloadTimer,
  requestEndTime,
  setTimer,
  showTimerNotice,
  stopTimerResultSchema,
  UNSAVABLE_CODES,
  useTimerState,
} from "@/components/timer/timer-client";
import { COMPACT_BELOW_MINUTES } from "@/lib/calendar-time";
import { formatMinutes } from "@/lib/duration";
import { activityTypeLabel, activityTypeOptions } from "@/lib/labels";
import { localDateAndMinute, MINUTES_PER_DAY } from "@/server/domain/week";
import type { activityTypes } from "@/server/schemas/time-entry";

type ActivityType = (typeof activityTypes)[number];

// タイマーを開始できる作業単位（担当していて、完了・取消・アーカイブでないもの）。
export type TimerTask = { taskId: string; title: string; projectName: string };

const noSubscribe = () => () => {};

// カレンダーの上の、タイマーの開始の欄。動いていれば、選んだ作業単位に切り替える。
export function CalendarTimerStart({ tasks }: { tasks: TimerTask[] }) {
  const { known, running, pending, start } = useStartTimer();
  const [taskId, setTaskId] = useState<string | null>(null);
  const [chosenActivity, setChosenActivity] = useState<ActivityType | null>(null);
  const lastActivity = useSyncExternalStore(
    noSubscribe,
    () => toActivity(readLastActivity()),
    () => null,
  );
  const activityType = chosenActivity ?? lastActivity ?? DEFAULT_ACTIVITY;

  if (tasks.length === 0) {
    return (
      <p className="text-sm text-muted">タイマーを開始できる作業単位がありません（担当していて、完了していない作業単位で開始できます）。</p>
    );
  }
  // 動いている作業単位は、選べる先から外す（同じ作業単位では開始し直さない）。
  const choices = tasks.filter((task) => task.taskId !== running?.taskId);
  const selected = choices.find((task) => task.taskId === taskId) ?? choices[0];

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (selected) {
      await start({ taskId: selected.taskId, taskTitle: selected.title }, activityType, "");
    }
  };

  return (
    <form onSubmit={handleSubmit} aria-label="カレンダーからタイマーを開始" className="flex flex-wrap items-end gap-2">
      <label className="flex min-w-0 flex-1 basis-56 flex-col gap-1 text-sm">
        <span className="font-medium">{running ? "切り替える作業単位" : "タイマーを開始する作業単位"}</span>
        <select
          className={inputClass}
          value={selected?.taskId ?? ""}
          onChange={(event) => setTaskId(event.target.value)}
          disabled={choices.length === 0}
        >
          {choices.map((task) => (
            <option key={task.taskId} value={task.taskId}>
              {task.title}（{task.projectName}）
            </option>
          ))}
        </select>
      </label>
      <label className="flex basis-32 flex-col gap-1 text-sm">
        <span className="font-medium">作業種別</span>
        <select
          className={inputClass}
          value={activityType}
          onChange={(event) => setChosenActivity(toActivity(event.target.value) ?? DEFAULT_ACTIVITY)}
        >
          {activityTypeOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      <button
        type="submit"
        disabled={pending || !known || !selected}
        className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-primary/40 bg-surface px-4 py-2 text-sm font-semibold text-primary hover:bg-primary-soft disabled:opacity-50"
      >
        <span aria-hidden="true">▶</span>
        {pending ? "送信中…" : running ? "切り替えて開始" : "タイマーを開始"}
      </button>
    </form>
  );
}

// 今の時刻（分の単位で十分なので 30 秒ごと）。最初の描画はサーバーで読んだ時刻にする。
const useMinuteClock = (initialNow: string, clockOffsetMs: number): Date => {
  const [now, setNow] = useState(() => new Date(initialNow));
  useEffect(() => {
    const tick = () => setNow(new Date(Date.now() + clockOffsetMs));
    tick();
    const id = window.setInterval(tick, 30_000);
    return () => window.clearInterval(id);
  }, [clockOffsetMs]);
  return now;
};

const clock = (minute: number): string => `${Math.floor(minute / 60)}:${String(minute % 60).padStart(2, "0")}`;

// 計測中のブロック。位置（列・開始）はサーバーで決め、終わりの位置を今の時刻に合わせて伸ばす。
// 別の画面で止めた・切り替えたときは消す（新しいタイマーは、読み込み直したときに出る）。
export function RunningBlock({
  timerId,
  taskId,
  taskTitle,
  projectName,
  activityType,
  date,
  startMinute,
  continuesFromPreviousDay,
  left,
  width,
  hourHeight,
  fromMinute,
  minBlockMinutes,
  initialNow,
}: {
  timerId: string;
  taskId: string;
  taskTitle: string;
  projectName: string;
  activityType: ActivityType;
  date: string;
  startMinute: number;
  continuesFromPreviousDay: boolean;
  left: string;
  width: string;
  hourHeight: number;
  // 時刻の欄の一番上の時刻（分）。週のカレンダーは 7 時などから出すので、その分を引いて置く。
  fromMinute: number;
  minBlockMinutes: number;
  initialNow: string;
}) {
  const router = useRouter();
  const timerState = useTimerState();
  const now = useMinuteClock(initialNow, timerState.known ? timerState.clockOffsetMs : 0);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);

  if (timerState.known && timerState.timer?.timerId !== timerId) {
    return null;
  }
  const position = localDateAndMinute(now);
  // 今日の欄なら今の時刻まで。前の日の欄（日をまたいで動いている）なら、その日の終わりまで。
  const endMinute = position.date === date ? position.minute : position.date > date ? MINUTES_PER_DAY : startMinute;
  const top = ((startMinute - fromMinute) / 60) * hourHeight;
  const height = (Math.max(endMinute - startMinute, minBlockMinutes) / 60) * hourHeight;
  const elapsed = Math.max(0, endMinute - startMinute);
  const compact = Math.max(elapsed, minBlockMinutes) < COMPACT_BELOW_MINUTES;
  const range = `${continuesFromPreviousDay ? "（前日から）" : ""}${clock(startMinute)}〜`;
  const label = `計測中：${taskTitle}（${projectName}）${range}`;

  const stop = async () => {
    setPending(true);
    const result = await callTimerApi(stopTimerResultSchema, "POST", "/api/me/timer/stop", { timerId });
    setPending(false);
    setOpen(false);
    if (!result) {
      return;
    }
    if (result.ok) {
      const { body } = result;
      setTimer(null);
      showTimerNotice({
        tone: "info",
        text:
          body.result === "SAVED" && body.timeEntry
            ? `「${taskTitle}」に ${formatMinutes(body.timeEntry.minutes)} の実績を保存しました（作業日 ${body.timeEntry.workDate}）。`
            : body.result === "TOO_SHORT"
              ? "1 分未満だったため、実績は保存せずにタイマーを止めました。"
              : "タイマーは、すでに別の画面で止められていました。",
      });
      notifyTimerChanged();
      router.refresh();
      return;
    }
    const { code, message } = result.error;
    if (code === "TIMER_CHANGED") {
      await reloadTimer();
      showTimerNotice({ tone: "error", text: message });
      router.refresh();
      return;
    }
    if (code === "TIMER_END_TIME_REQUIRED") {
      // 止め忘れ。画面の上の表示で終了時刻を入力して止めてもらう。
      requestEndTime(true);
      showTimerNotice({ tone: "error", text: `${message} 画面の上のタイマーで終了時刻を入力して止めてください。` });
      return;
    }
    if (UNSAVABLE_CODES.has(code)) {
      showTimerNotice({
        tone: "error",
        text: `${message} 保存できないときは、画面の上のタイマーを開いて破棄してください。`,
      });
      return;
    }
    showTimerNotice({ tone: "error", text: message });
  };

  return (
    <li className="absolute z-10 px-0.5" style={{ top, height, left, width }}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        onPointerDown={(event) => event.stopPropagation()}
        aria-expanded={open}
        aria-label={`${label}：止める`}
        title={label}
        className="flex h-full w-full flex-col overflow-hidden rounded-md border-l-4 border-attention bg-attention-soft px-1.5 py-0.5 text-left text-xs leading-snug outline-dashed outline-1 outline-attention hover:brightness-95"
      >
        {compact ? (
          // 短いうちは 1 行だけ（文字が欠けて読めなくならないように）。
          <span className="w-full truncate font-semibold">
            計測中：{taskTitle} <span className="font-normal tabular-nums text-muted">{formatMinutes(elapsed)}</span>
          </span>
        ) : (
          <>
            <span className="w-full truncate font-semibold">計測中：{taskTitle}</span>
            <span className="w-full truncate tabular-nums text-muted">
              {range}
              {formatMinutes(elapsed)}
            </span>
            <span className="w-full truncate text-muted">
              {activityTypeLabel[activityType]}・{projectName}
            </span>
          </>
        )}
      </button>
      {open ? (
        <div
          className={`absolute left-0.5 z-20 flex w-56 ${startMinute > 18 * 60 ? "bottom-full mb-1" : "top-full mt-1"} flex-col gap-2 rounded-lg bg-surface p-3 text-sm shadow-lg ring-1 ring-black/10 dark:ring-white/10`}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => void stop()}
            disabled={pending}
            className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-primary/40 bg-surface px-3 py-1.5 font-semibold text-primary hover:bg-primary-soft disabled:opacity-50"
          >
            <span aria-hidden="true" className="inline-block size-2.5 rounded-[2px] bg-current" />
            {pending ? "送信中…" : "停止して保存"}
          </button>
          <Link href={`/tasks/${taskId}`} className="text-primary underline underline-offset-2">
            作業単位を開く
          </Link>
          <p className="text-[13px] text-muted">作業種別やメモ・終了時刻を直して止めるときは、画面の上のタイマーを開いてください。</p>
        </div>
      ) : null}
    </li>
  );
}
