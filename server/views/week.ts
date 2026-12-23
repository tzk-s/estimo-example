// 週のカレンダーの画面に渡す形（型だけ）。値を作るのは server/usecases/week.ts。
// 画面（Client Components を含む）は、業務処理のモジュールではなく、この型だけを読む。
import type { ActivityType } from "@/generated/prisma/client";

// Google カレンダーとの接続の状態（値を決めるのは server/usecases/google-calendar.ts）。
// disabled：この環境に設定がない、またはデモ。not_connected：まだつないでいない。
// reconnect：トークンが使えない（Google 側で取り消した・期限切れ）。unavailable：Google が一時的に答えない。
export type GoogleCalendarStatus = "disabled" | "not_connected" | "connected" | "reconnect" | "unavailable";

export type WeekEntry = {
  timeEntryId: string;
  taskId: string;
  taskTitle: string;
  projectId: string;
  projectName: string;
  workDate: string;
  minutes: number;
  activityType: ActivityType;
  note: string | null;
  // タイマーで記録した実績だけが持つ。手で入力した実績は null（カレンダーでは日ごとの「時刻なし」の欄に出す）。
  startedAt: string | null;
  endedAt: string | null;
};

export type WeekTaskSummary = {
  taskId: string;
  taskTitle: string;
  projectName: string;
  // その週の自分の実績（作業日で数える）。
  weekMinutes: number;
  // 自分の実績の合計（週にかかわらず）と、自分の現在の見積もり（未入力は null）。
  totalActualMinutes: number;
  estimateMinutes: number | null;
};

// 自分の予定と、実績との比べ（server/domain/plan.ts）。デモの見本の予定（SAMPLE）と、Google カレンダーの予定（GOOGLE。保存しない）。
export type WeekPlannedEvent = {
  plannedEventId: string;
  title: string;
  taskId: string | null;
  taskTitle: string | null;
  startsAt: string;
  endsAt: string;
  source: "SAMPLE" | "GOOGLE";
  plannedMinutes: number;
  matchedMinutes: number;
  shortMinutes: number;
  past: boolean;
};

export type MyWeek = {
  weekStart: string;
  // plannedMinutes は、その日に始まる予定の合計。
  days: { date: string; totalMinutes: number; plannedMinutes: number }[];
  totalMinutes: number;
  // 週の前後にまたがる実績も、表示する週に入る部分があれば含める。
  entries: WeekEntry[];
  running: { timerId: string; taskId: string; taskTitle: string; projectName: string; activityType: ActivityType; startedAt: string } | null;
  tasks: WeekTaskSummary[];
  plannedEvents: WeekPlannedEvent[];
  // Google カレンダーとの接続の状態（server/usecases/google-calendar.ts）。
  googleCalendar: GoogleCalendarStatus;
  now: string;
};
