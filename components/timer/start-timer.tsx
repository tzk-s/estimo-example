"use client";
// タイマーの開始（docs/requirements.md の「タイマー」）。作業単位の画面（作業種別とメモを選ぶ）と、ホームの担当の一覧（ボタンだけ）で使う。
// 開始では、画面が表示している今のタイマーの ID（なければ null）を送る。別のタブで切り替えていたら 409（TIMER_CHANGED）になるので、
// 最新の状態を読み直して知らせる。別の作業単位のタイマーが動いていれば、サーバーがそれを止めて実績に保存してから切り替える。
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import { inputClass } from "@/components/ui";
import { formatMinutes } from "@/lib/duration";
import { activityTypeOptions } from "@/lib/labels";
import type { activityTypes } from "@/server/schemas/time-entry";
import {
  callTimerApi,
  isTimerKnown,
  notifyTimerChanged,
  readLastActivity,
  reloadTimer,
  requestEndTime,
  saveLastActivity,
  setTimer,
  showTimerNotice,
  startTimerResultSchema,
  UNSAVABLE_CODES,
  useTimerState,
} from "./timer-client";

type ActivityType = (typeof activityTypes)[number];

export const DEFAULT_ACTIVITY: ActivityType = "IMPLEMENTATION";

// 前回の作業種別は、この画面の外では変わらないものとして扱う（変わったら次の表示で読む）。
const noSubscribe = () => () => {};

export const toActivity = (value: string | null): ActivityType | null =>
  activityTypeOptions.find((option) => option.value === value)?.value ?? null;

// 開始を送って、結果を画面の上の表示に出す。成功したら true。開始する作業単位は、押したときに渡す（カレンダーでは選んで開始する）。
export const useStartTimer = () => {
  const router = useRouter();
  const timerState = useTimerState();
  const [pending, setPending] = useState(false);

  const running = timerState.known ? timerState.timer : null;

  // 画面の上の表示が今のタイマーを読めなかったとき（読み込みの失敗など）は、ここで読み直す。
  // 今のタイマーの ID が分からないと、開始で送れないため。
  useEffect(() => {
    const id = window.setTimeout(() => {
      if (!isTimerKnown()) {
        void reloadTimer();
      }
    }, 2000);
    return () => window.clearTimeout(id);
  }, []);

  const start = async (
    { taskId, taskTitle }: { taskId: string; taskTitle: string },
    activityType: ActivityType,
    note: string,
  ): Promise<boolean> => {
    if (!timerState.known) {
      return false;
    }
    setPending(true);
    const previous = running;
    const result = await callTimerApi(startTimerResultSchema, "POST", `/api/tasks/${taskId}/timer`, {
      activityType,
      note,
      currentTimerId: previous?.timerId ?? null,
    });
    setPending(false);
    if (!result) {
      return false;
    }
    if (result.ok) {
      const { timer, stoppedEntry, alreadyRunning } = result.body;
      saveLastActivity(activityType);
      setTimer(timer);
      let text = `「${taskTitle}」のタイマーを開始しました。`;
      if (alreadyRunning) {
        text = `「${taskTitle}」のタイマーは、すでに動いています。`;
      } else if (previous && stoppedEntry) {
        text = `「${previous.taskTitle}」に ${formatMinutes(stoppedEntry.minutes)} の実績を保存して、「${taskTitle}」のタイマーに切り替えました。`;
      } else if (previous) {
        text = `「${previous.taskTitle}」は 1 分未満だったため保存せずに止め、「${taskTitle}」のタイマーに切り替えました。`;
      }
      showTimerNotice({ tone: "info", text });
      notifyTimerChanged();
      router.refresh();
      return true;
    }
    const { code, message } = result.error;
    if (code === "TIMER_CHANGED") {
      await reloadTimer();
      showTimerNotice({ tone: "error", text: message });
      router.refresh();
      return false;
    }
    if (code === "TIMER_END_TIME_REQUIRED") {
      // 動いているタイマーが止め忘れ。画面の上の表示で終了時刻を入力して止めてもらう。
      requestEndTime(true);
      showTimerNotice({
        tone: "error",
        text: `${message} 画面の上のタイマーで終了時刻を入力して止めてから、もう一度開始してください。`,
      });
      return false;
    }
    if (previous && UNSAVABLE_CODES.has(code) && code !== "NOT_FOUND") {
      showTimerNotice({
        tone: "error",
        text: `${message} 動いているタイマーを保存できないときは、画面の上のタイマーを破棄してから開始してください。`,
      });
      return false;
    }
    showTimerNotice({ tone: "error", text: message });
    return false;
  };

  return { known: timerState.known, running, pending, start };
};

// 作業単位の画面：作業種別とメモを選んで開始する。
export function StartTimerPanel({ taskId, taskTitle }: { taskId: string; taskTitle: string }) {
  const { known, running, pending, start } = useStartTimer();
  const runningHere = running?.taskId === taskId;
  // 選ぶまでは、前回選んだ作業種別（この端末に覚えたもの）を初期値にする。
  const [chosen, setChosen] = useState<ActivityType | null>(null);
  const lastActivity = useSyncExternalStore(
    noSubscribe,
    () => toActivity(readLastActivity()),
    () => null,
  );
  const activityType = chosen ?? lastActivity ?? DEFAULT_ACTIVITY;
  const [note, setNote] = useState("");

  if (runningHere) {
    return (
      <p className="flex items-baseline gap-2 rounded-lg bg-primary-soft px-3 py-2 text-sm text-primary">
        <span aria-hidden="true" className="inline-block size-2 shrink-0 rounded-full bg-primary" />
        この作業単位のタイマーが動いています。止めるときは、画面の上の「停止して保存」を押してください。
      </p>
    );
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (await start({ taskId, taskTitle }, activityType, note)) {
      setNote("");
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3" aria-label="タイマーの開始">
      <div className="grid grid-cols-2 items-start gap-3">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">作業種別</span>
          <select
            className={inputClass}
            value={activityType}
            onChange={(event) => setChosen(toActivity(event.target.value) ?? DEFAULT_ACTIVITY)}
          >
            {activityTypeOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">メモ（任意）</span>
          <input className={inputClass} value={note} maxLength={1000} onChange={(event) => setNote(event.target.value)} />
        </label>
      </div>
      {running ? (
        <p className="text-[13px] text-muted">
          動いている「{running.taskTitle}」のタイマーを止めて実績に保存してから、こちらを開始します。
        </p>
      ) : null}
      <button
        type="submit"
        disabled={pending || !known}
        className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-primary/40 bg-surface px-4 py-2 font-semibold text-primary hover:bg-primary-soft disabled:opacity-50"
      >
        <span aria-hidden="true">▶</span>
        {pending ? "送信中…" : running ? "切り替えて開始する" : "タイマーを開始する"}
      </button>
    </form>
  );
}

// ホームの担当の一覧：前回選んだ作業種別で、すぐに開始する（作業種別とメモは、止めるときに直せる）。
export function StartTimerButton({ taskId, taskTitle }: { taskId: string; taskTitle: string }) {
  const { known, running, pending, start } = useStartTimer();
  const runningHere = running?.taskId === taskId;

  if (runningHere) {
    return (
      <span className="inline-flex min-h-10 items-center gap-1.5 text-sm font-semibold text-primary">
        <span aria-hidden="true" className="inline-block size-2 rounded-full bg-primary" />
        計測中
      </span>
    );
  }
  const label = running ? "切り替えて開始" : "タイマー開始";
  return (
    <button
      type="button"
      disabled={pending || !known}
      onClick={() => void start({ taskId, taskTitle }, toActivity(readLastActivity()) ?? DEFAULT_ACTIVITY, "")}
      aria-label={`${taskTitle}：${label}`}
      className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-zinc-300 bg-surface px-3 py-1.5 text-sm font-medium hover:bg-surface-muted disabled:opacity-50 dark:border-zinc-600"
    >
      <span aria-hidden="true" className="text-primary">
        ▶
      </span>
      {pending ? "送信中…" : label}
    </button>
  );
}
