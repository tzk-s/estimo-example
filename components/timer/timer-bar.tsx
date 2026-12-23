"use client";
// 画面の上に出す、動いているタイマーの表示（docs/requirements.md の「タイマー」）。
// 作業単位名・経過時間・見積もりの残りを出し、どの画面からでも停止・破棄できる。止めると実績として保存する。
// 見積もりの残り = 本人の現在の見積もり − 本人の実績の合計 − 経過時間（server/domain/timer.ts）。
// 別のタブでの切り替えに備えて、画面に戻ったときと別のタブで操作したときに、今のタイマーを読み直す。
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useState, type FormEvent } from "react";
import { Badge, FieldError, FormMessage, inputClass } from "@/components/ui";
import { formatMinutes } from "@/lib/duration";
import { activityTypeLabel, activityTypeOptions } from "@/lib/labels";
import { formatElapsed, fromEndTimeInput, remainingView, toEndTimeInput } from "@/lib/timer-display";
import { elapsedMinutes, needsEndTime, remainingEstimateMinutes } from "@/server/domain/timer";
import type { CurrentTimer, TimerView } from "@/server/views/timer";
import {
  applyCurrentTimer,
  callTimerApi,
  discardTimerResultSchema,
  listenTimerChanged,
  notifyTimerChanged,
  reloadTimer,
  requestEndTime,
  setTimer,
  showTimerNotice,
  stopTimerResultSchema,
  UNSAVABLE_CODES,
  useTimerState,
  type TimerNotice,
} from "./timer-client";

// 知らせを自動で消すまでの時間。
const NOTICE_MS = 10_000;

export function TimerBar({ initial }: { initial: CurrentTimer }) {
  const router = useRouter();
  const timerState = useTimerState();

  // サーバーで読んだ今のタイマーを、画面の状態にする（読み込み直し・router.refresh() のたび）。
  useEffect(() => {
    applyCurrentTimer(initial);
  }, [initial]);

  // 画面に戻ったときと、別のタブで操作したときに読み直す。表示と違っていたら、画面の数字も読み直す。
  useEffect(() => {
    const check = async () => {
      const before = timerState.known ? (timerState.timer?.timerId ?? null) : undefined;
      const current = await reloadTimer();
      if (current && (current.timer?.timerId ?? null) !== before) {
        router.refresh();
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void check();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    const stopListening = listenTimerChanged(() => void check());
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      stopListening();
    };
  }, [router, timerState]);

  // 知らせは、しばらくしたら消す。
  const notice = timerState.known ? timerState.notice : null;
  useEffect(() => {
    if (!notice) {
      return;
    }
    const id = window.setTimeout(() => showTimerNotice(null), NOTICE_MS);
    return () => window.clearTimeout(id);
  }, [notice]);

  // 画面の状態ができるまでは、サーバーで読んだものを出す（サーバーでの描画と最初の描画を同じにする）。
  const timer = timerState.known ? timerState.timer : initial.timer;
  if (!timer && !notice) {
    return null;
  }
  return (
    <div className="sticky top-0 z-30 border-b border-line bg-surface shadow-sm">
      {timer ? (
        // タイマーが替わったら、入力欄（作業種別・メモ・終了時刻）を初期値に戻す。
        <RunningTimer
          key={timer.timerId}
          timer={timer}
          initialNow={initial.now}
          clockOffsetMs={timerState.known ? timerState.clockOffsetMs : 0}
          endTimeRequested={timerState.known && timerState.endTimeRequested}
        />
      ) : null}
      {notice ? <NoticeLine notice={notice} /> : null}
    </div>
  );
}

function NoticeLine({ notice }: { notice: TimerNotice }) {
  return (
    <div
      role={notice.tone === "error" ? "alert" : "status"}
      className={`border-t border-line first:border-t-0 ${notice.tone === "error" ? "bg-attention-soft" : "bg-surface-muted"}`}
    >
      <div className="mx-auto flex max-w-6xl items-start gap-3 px-4 py-2 text-sm sm:px-6">
        <p className={`flex-1 ${notice.tone === "error" ? "text-attention" : ""}`}>{notice.text}</p>
        <button
          type="button"
          onClick={() => showTimerNotice(null)}
          className="shrink-0 rounded px-1 text-muted hover:text-foreground"
          aria-label="知らせを閉じる"
        >
          ×
        </button>
      </div>
    </div>
  );
}

// 今の時刻（サーバーの時計にそろえる）。最初の描画はサーバーの時刻にし、表示が始まってから 1 秒ごとに進める。
const useServerNow = (initialNow: string, clockOffsetMs: number): number => {
  const [now, setNow] = useState(() => Date.parse(initialNow));
  useEffect(() => {
    const tick = () => setNow(Date.now() + clockOffsetMs);
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [clockOffsetMs]);
  return now;
};

function RunningTimer({
  timer,
  initialNow,
  clockOffsetMs,
  endTimeRequested,
}: {
  timer: TimerView;
  initialNow: string;
  clockOffsetMs: number;
  endTimeRequested: boolean;
}) {
  const router = useRouter();
  const panelId = useId();
  const now = useServerNow(initialNow, clockOffsetMs);
  const startedAt = new Date(timer.startedAt);
  const elapsedMs = now - startedAt.getTime();
  // 12 時間を超えたら、止め忘れとみなして終了時刻を入力してもらう（サーバーと同じ判定）。
  const overdue = needsEndTime(startedAt, new Date(now));
  const remaining = remainingView(
    remainingEstimateMinutes(timer.estimateMinutes, timer.actualMinutes, Math.max(0, elapsedMinutes(startedAt, new Date(now)))),
  );

  const [open, setOpen] = useState(false);
  // 別の画面に移ったら、詳細は閉じる（開いたままだと、上に固定した表示が画面を狭くするため）。
  const pathname = usePathname();
  const [openedAt, setOpenedAt] = useState(pathname);
  if (open && openedAt !== pathname) {
    setOpen(false);
  }
  const openPanel = (next: boolean) => {
    setOpenedAt(pathname);
    setOpen(next);
  };
  const [activityType, setActivityType] = useState(timer.activityType);
  const [note, setNote] = useState(timer.note ?? "");
  // 終了時刻を指定する（止めるのが遅れたときの補正）。止め忘れのときは必ず指定する。
  const [specifyEnd, setSpecifyEnd] = useState(false);
  const [endTime, setEndTime] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [endTimeError, setEndTimeError] = useState<string[] | undefined>(undefined);
  // 保存できない状態（担当を外れた・取消・アーカイブ）。破棄へ案内する。
  const [unsavable, setUnsavable] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const needsEnd = overdue || endTimeRequested;
  const showEnd = needsEnd || specifyEnd;
  const panelOpen = open || needsEnd || unsavable;

  // タイマーが変わった（別のタブで切り替えた・止めた）ときは、最新を読み直して知らせる。
  const handleChanged = async (message: string) => {
    await reloadTimer();
    showTimerNotice({ tone: "error", text: message });
    router.refresh();
  };

  const finish = (notice: TimerNotice) => {
    setTimer(null);
    showTimerNotice(notice);
    notifyTimerChanged();
    router.refresh();
  };

  const stop = async (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    setError(null);
    setEndTimeError(undefined);
    let endedAt: string | undefined;
    if (showEnd) {
      const value = fromEndTimeInput(endTime);
      if (value === null) {
        openPanel(true);
        setEndTimeError(["終了時刻を入力してください。"]);
        return;
      }
      endedAt = value;
    }
    setPending(true);
    const result = await callTimerApi(stopTimerResultSchema, "POST", "/api/me/timer/stop", {
      timerId: timer.timerId,
      activityType,
      note,
      ...(endedAt ? { endedAt } : {}),
    });
    setPending(false);
    if (!result) {
      return;
    }
    if (result.ok) {
      const { body } = result;
      if (body.result === "SAVED" && body.timeEntry) {
        finish({
          tone: "info",
          text: `「${timer.taskTitle}」に ${formatMinutes(body.timeEntry.minutes)} の実績を保存しました（作業日 ${body.timeEntry.workDate}）。`,
        });
      } else if (body.result === "TOO_SHORT") {
        finish({ tone: "info", text: "1 分未満だったため、実績は保存せずにタイマーを止めました。" });
      } else {
        finish({ tone: "info", text: "タイマーは、すでに別の画面で止められていました。" });
      }
      return;
    }
    const { code, message, fields } = result.error;
    if (code === "TIMER_CHANGED") {
      await handleChanged(message);
      return;
    }
    if (code === "TIMER_END_TIME_REQUIRED") {
      requestEndTime(true);
      openPanel(true);
      setError(message);
      return;
    }
    if (UNSAVABLE_CODES.has(code)) {
      setUnsavable(true);
      setError(message);
      return;
    }
    setEndTimeError(fields?.endedAt);
    setError(fields?.endedAt ? null : message);
  };

  const discard = async () => {
    setError(null);
    setPending(true);
    const result = await callTimerApi(
      discardTimerResultSchema,
      "DELETE",
      `/api/me/timer?timerId=${encodeURIComponent(timer.timerId)}`,
    );
    setPending(false);
    setConfirmDiscard(false);
    if (!result) {
      return;
    }
    if (result.ok) {
      finish({
        tone: "info",
        text: result.body.discarded
          ? `「${timer.taskTitle}」のタイマーを破棄しました（実績は保存していません）。`
          : "タイマーは、すでに別の画面で止められていました。",
      });
      return;
    }
    if (result.error.code === "TIMER_CHANGED") {
      await handleChanged(result.error.message);
      return;
    }
    setError(result.error.message);
  };

  return (
    <section aria-label="動いているタイマー" className="mx-auto w-full max-w-6xl px-4 py-2 sm:px-6">
      <div className="flex flex-col gap-x-5 gap-y-1.5 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span aria-hidden="true" className="relative flex size-2.5 shrink-0">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary/50 motion-reduce:hidden" />
            <span className="relative inline-flex size-2.5 rounded-full bg-primary" />
          </span>
          <span className="shrink-0 text-[13px] font-semibold text-primary">計測中</span>
          <div className="flex min-w-0 flex-col sm:flex-row sm:items-baseline sm:gap-2">
            <Link
              href={`/tasks/${timer.taskId}`}
              className="truncate font-semibold underline-offset-2 hover:underline"
              title={timer.taskTitle}
            >
              {timer.taskTitle}
            </Link>
            <span className="hidden truncate text-[13px] text-muted md:inline">
              {timer.projectName}・{activityTypeLabel[timer.activityType]}
            </span>
          </div>
          <span className="ml-auto pl-2 text-xl font-bold tabular-nums sm:hidden" aria-label="経過時間">
            {formatElapsed(elapsedMs)}
          </span>
        </div>
        <div className="flex items-center gap-3">
          <span className="hidden text-xl font-bold tabular-nums sm:inline" aria-label="経過時間">
            {formatElapsed(elapsedMs)}
          </span>
          <Remaining remaining={remaining} />
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={() => void stop()}
              disabled={pending}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-primary/40 bg-surface px-3 py-1.5 text-sm font-semibold whitespace-nowrap text-primary hover:bg-primary-soft disabled:opacity-50"
            >
              <span aria-hidden="true" className="inline-block size-2.5 shrink-0 rounded-[2px] bg-current" />
              {pending ? "送信中…" : "停止して保存"}
            </button>
            <button
              type="button"
              aria-expanded={panelOpen}
              aria-controls={panelId}
              onClick={() => openPanel(!open)}
              className="inline-flex min-h-10 items-center rounded-lg border border-zinc-300 bg-surface px-3 py-1.5 text-sm whitespace-nowrap hover:bg-surface-muted dark:border-zinc-600"
            >
              {panelOpen ? "閉じる" : "詳細"}
            </button>
          </div>
        </div>
      </div>

      {panelOpen ? (
        <form
          id={panelId}
          onSubmit={stop}
          noValidate
          className="mt-2 flex max-h-[60vh] flex-col gap-3 overflow-y-auto border-t border-line pt-3 pb-1"
        >
          {needsEnd ? (
            <p className="rounded-lg bg-attention-soft px-3 py-2 text-sm text-attention">
              タイマーが 12 時間を超えて動いています。止め忘れの場合は、実際に作業を終えた時刻を入力してから止めてください。
            </p>
          ) : null}
          <p className="text-[13px] text-muted">
            {timer.projectName}・開始 {toEndTimeInput(startedAt).replace("T", " ")}・あなたの見積もり{" "}
            {timer.estimateMinutes === null ? "未入力" : formatMinutes(timer.estimateMinutes)}・ここまでの実績{" "}
            {formatMinutes(timer.actualMinutes)}
          </p>
          <div className="grid gap-3 sm:grid-cols-[12rem_minmax(0,1fr)_14rem] sm:items-start">
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium">作業種別</span>
              <select
                className={inputClass}
                value={activityType}
                onChange={(event) => {
                  const next = activityTypeOptions.find((option) => option.value === event.target.value);
                  if (next) {
                    setActivityType(next.value);
                  }
                }}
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
            <EndTimeField
              show={showEnd}
              required={needsEnd}
              value={endTime}
              onChange={setEndTime}
              onToggle={setSpecifyEnd}
              min={toEndTimeInput(startedAt)}
              max={toEndTimeInput(new Date(now))}
              errors={endTimeError}
            />
          </div>
          {unsavable ? (
            <p className="text-sm">
              この作業単位には、今は実績を保存できません。必要なら経過時間を控えてから、タイマーを破棄してください。
            </p>
          ) : null}
          <FormMessage message={error} />
          <div className="flex flex-wrap items-center gap-2">
            {unsavable ? null : (
              <button
                type="submit"
                disabled={pending}
                className="inline-flex min-h-10 items-center rounded-lg bg-primary px-4 py-1.5 text-sm font-semibold text-white hover:bg-primary-hover disabled:opacity-50 dark:text-zinc-950"
              >
                {pending ? "送信中…" : "停止して保存する"}
              </button>
            )}
            {confirmDiscard ? (
              <span className="flex flex-wrap items-center gap-2 text-sm">
                <span>実績を保存せずに消します。</span>
                <button
                  type="button"
                  onClick={() => void discard()}
                  disabled={pending}
                  className="inline-flex min-h-10 items-center rounded-lg border border-red-300 px-3 py-1.5 font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-800 dark:text-red-400 dark:hover:bg-red-950"
                >
                  破棄する
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDiscard(false)}
                  className="inline-flex min-h-10 items-center rounded-lg px-3 py-1.5 hover:bg-surface-muted"
                >
                  やめる
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDiscard(true)}
                disabled={pending}
                className={`inline-flex min-h-10 items-center rounded-lg border px-3 py-1.5 text-sm disabled:opacity-50 ${
                  unsavable
                    ? "border-red-300 font-semibold text-red-700 dark:border-red-800 dark:text-red-400"
                    : "border-zinc-300 text-muted hover:bg-surface-muted dark:border-zinc-600"
                }`}
              >
                保存せずに破棄する
              </button>
            )}
          </div>
        </form>
      ) : null}
    </section>
  );
}

function Remaining({ remaining }: { remaining: ReturnType<typeof remainingView> }) {
  if (remaining.kind === "noEstimate") {
    return <span className="text-[13px] text-muted">見積もり未入力</span>;
  }
  if (remaining.kind === "over") {
    return (
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
        <Badge tone="attention">見積もり超過</Badge>
        <span className="font-semibold text-attention tabular-nums">{remaining.text}</span>
      </span>
    );
  }
  return (
    <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
      <span className="text-[13px] text-muted">見積もりの残り</span>
      <span className="font-semibold tabular-nums">{remaining.text}</span>
    </span>
  );
}

function EndTimeField({
  show,
  required,
  value,
  onChange,
  onToggle,
  min,
  max,
  errors,
}: {
  show: boolean;
  required: boolean;
  value: string;
  onChange: (value: string) => void;
  onToggle: (specify: boolean) => void;
  min: string;
  max: string;
  errors?: string[];
}) {
  const id = useId();
  const errorId = `${id}-error`;
  if (!show) {
    return (
      <button
        type="button"
        onClick={() => onToggle(true)}
        className="self-end py-2 text-left text-sm text-primary underline underline-offset-2"
      >
        終了時刻を指定する（止めるのが遅れたとき）
      </button>
    );
  }
  const hasError = errors !== undefined && errors.length > 0;
  return (
    <div className="flex flex-col gap-1 text-sm">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="font-medium">
          終了時刻{required ? "" : "（任意）"}
        </label>
        {required ? null : (
          <button type="button" onClick={() => onToggle(false)} className="text-[13px] text-muted underline">
            今で止める
          </button>
        )}
      </div>
      <input
        id={id}
        type="datetime-local"
        className={inputClass}
        value={value}
        min={min}
        max={max}
        required={required}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={hasError}
        aria-describedby={hasError ? errorId : undefined}
      />
      <FieldError id={errorId} errors={errors} />
    </div>
  );
}
