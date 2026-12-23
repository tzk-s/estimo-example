// 画面（ブラウザ）側のタイマーの状態と、タイマーの API の呼び出し（docs/requirements.md の「タイマー」）。
// 画面の上の表示（timer-bar.tsx）と、作業単位・ホームの開始ボタン（start-timer.tsx）が、同じ状態を見る。
// 状態はイベントと effect の中でだけ書き換える（描画の中で書き換えると、サーバーでの描画で利用者の間に漏れるため）。
import { useSyncExternalStore } from "react";
import { z } from "zod";
import { readApiError, type ApiError } from "@/lib/api-error";
import { mfaChallengePath } from "@/lib/auth-redirect";
import { demoRequestHeaders, isDemoStaleError } from "@/lib/demo-client";
import { activityTypes } from "@/server/schemas/time-entry";
import type { CurrentTimer, TimerView } from "@/server/views/timer";

// API の応答（server/usecases/timer.ts の型）。画面で使う項目だけを確かめる。
const timerViewSchema = z.object({
  timerId: z.string(),
  taskId: z.string(),
  taskTitle: z.string(),
  projectId: z.string(),
  projectName: z.string(),
  activityType: z.enum(activityTypes),
  note: z.string().nullable(),
  startedAt: z.string(),
  estimateMinutes: z.number().nullable(),
  actualMinutes: z.number(),
}) satisfies z.ZodType<TimerView>;

const entrySchema = z.object({ minutes: z.number(), workDate: z.string() });

export const currentTimerSchema = z.object({
  timer: timerViewSchema.nullable(),
  now: z.string(),
}) satisfies z.ZodType<CurrentTimer>;
export const startTimerResultSchema = z.object({
  timer: timerViewSchema,
  stoppedEntry: entrySchema.nullable(),
  alreadyRunning: z.boolean(),
});
export const stopTimerResultSchema = z.object({
  result: z.enum(["SAVED", "TOO_SHORT", "NOT_RUNNING"]),
  timeEntry: entrySchema.nullable(),
});
export const discardTimerResultSchema = z.object({ discarded: z.boolean() });

export type TimerNotice = { tone: "info" | "error"; text: string };

export type TimerState =
  // 画面の上の表示がまだ読み込まれていない（サーバーでの描画と、読み込みの直後）。
  | { known: false }
  | {
      known: true;
      timer: TimerView | null;
      // サーバーの時計 − この端末の時計（ミリ秒）。経過時間は、サーバーの時刻にそろえて数える。
      clockOffsetMs: number;
      notice: TimerNotice | null;
      // 止め忘れの終了時刻の入力を、画面の上の表示で開いてほしい（開始の 409 TIMER_END_TIME_REQUIRED のあと）。
      endTimeRequested: boolean;
    };

const UNKNOWN: TimerState = { known: false };
let state: TimerState = UNKNOWN;
const listeners = new Set<() => void>();

const update = (next: TimerState): void => {
  state = next;
  for (const listener of listeners) {
    listener();
  }
};

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useTimerState = (): TimerState =>
  useSyncExternalStore(
    subscribe,
    () => state,
    () => UNKNOWN,
  );

export const isTimerKnown = (): boolean => state.known;

const known = (): Extract<TimerState, { known: true }> =>
  state.known ? state : { known: true, timer: null, clockOffsetMs: 0, notice: null, endTimeRequested: false };

// サーバーから読んだ今のタイマーで置き換える。now はサーバーの時刻。
export const applyCurrentTimer = (current: CurrentTimer): void => {
  update({ ...known(), timer: current.timer, clockOffsetMs: Date.parse(current.now) - Date.now() });
};

export const setTimer = (timer: TimerView | null): void => {
  update({ ...known(), timer, endTimeRequested: timer === null ? false : known().endTimeRequested });
};

export const showTimerNotice = (notice: TimerNotice | null): void => {
  update({ ...known(), notice });
};

export const requestEndTime = (requested: boolean): void => {
  update({ ...known(), endTimeRequested: requested });
};

// 保存できない状態（担当を外れた・取消・アーカイブ・作業単位がない）を表すエラー。停止では、破棄へ案内する。
export const UNSAVABLE_CODES = new Set(["FORBIDDEN", "TASK_CANCELED", "PROJECT_ARCHIVED", "NOT_FOUND"]);

export type TimerResponse<T> = { ok: true; body: T } | { ok: false; error: ApiError };

// タイマーの API を呼ぶ。ログイン切れ・デモの期限切れ・デモの画面が古いときは、画面を移動して null を返す。
export const callTimerApi = async <T>(
  schema: z.ZodType<T>,
  method: "GET" | "POST" | "DELETE",
  path: string,
  body?: unknown,
): Promise<TimerResponse<T> | null> => {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      cache: "no-store",
      // デモでは、表示したときの世代番号と人物も送る（古い画面からの書き込みをサーバーが拒否する）。
      headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...demoRequestHeaders() },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    return {
      ok: false,
      error: { code: "NETWORK", message: "通信に失敗しました。時間をおいてもう一度お試しください。" },
    };
  }
  if (response.ok) {
    const parsed = schema.safeParse(await response.json().catch(() => null));
    return parsed.success
      ? { ok: true, body: parsed.data }
      : { ok: false, error: { code: "UNKNOWN", message: "処理に失敗しました。画面を読み込み直してください。" } };
  }
  const error = await readApiError(response);
  if (error.code === "UNAUTHENTICATED") {
    window.location.replace("/login");
    return null;
  }
  if (error.code === "MFA_REQUIRED") {
    window.location.replace(mfaChallengePath(window.location.pathname));
    return null;
  }
  if (error.code === "DEMO_EXPIRED") {
    window.location.replace("/demo-expired");
    return null;
  }
  if (isDemoStaleError(error.code)) {
    showTimerNotice({ tone: "error", text: error.message });
    window.setTimeout(() => window.location.replace("/"), 1500);
    return null;
  }
  return { ok: false, error };
};

// 今のタイマーを読み直す。読めたら状態を置き換えて返す。
export const reloadTimer = async (): Promise<CurrentTimer | null> => {
  const result = await callTimerApi(currentTimerSchema, "GET", "/api/me/timer");
  if (!result?.ok) {
    return null;
  }
  applyCurrentTimer(result.body);
  return result.body;
};

const CHANNEL_NAME = "estimate-tracker-timer";

// 別のタブに、タイマーが変わったことを知らせる。BroadcastChannel がない環境では何もしない。
export const notifyTimerChanged = (): void => {
  if (typeof BroadcastChannel === "undefined") {
    return;
  }
  const channel = new BroadcastChannel(CHANNEL_NAME);
  channel.postMessage("changed");
  channel.close();
};

export const listenTimerChanged = (onChanged: () => void): (() => void) => {
  if (typeof BroadcastChannel === "undefined") {
    return () => {};
  }
  const channel = new BroadcastChannel(CHANNEL_NAME);
  channel.onmessage = () => onChanged();
  return () => channel.close();
};

// 開始のときの作業種別の初期値として、前回選んだものを覚えておく（この端末だけ。使えなければ覚えない）。
const LAST_ACTIVITY_KEY = "estimate-tracker:last-timer-activity";

export const readLastActivity = (): string | null => {
  try {
    return window.localStorage.getItem(LAST_ACTIVITY_KEY);
  } catch {
    return null;
  }
};

export const saveLastActivity = (activityType: string): void => {
  try {
    window.localStorage.setItem(LAST_ACTIVITY_KEY, activityType);
  } catch {
    // 覚えられなくても、開始はできる。
  }
};
