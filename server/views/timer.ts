// タイマーの画面に渡す形（型だけ）。値を作るのは server/usecases/timer.ts。
// 画面（Client Components を含む）は、業務処理のモジュールではなく、この型だけを読む。
import type { ActivityType } from "@/generated/prisma/client";

export type TimerView = {
  // 停止・破棄のときに、画面が表示しているタイマーと同じかを確かめるための ID。
  timerId: string;
  taskId: string;
  taskTitle: string;
  projectId: string;
  projectName: string;
  activityType: ActivityType;
  note: string | null;
  startedAt: string;
  // 見積もりの残りを出すための、本人の現在の見積もり（未入力は null）と、本人の実績の合計（タイマーの分は含まない）。
  estimateMinutes: number | null;
  actualMinutes: number;
};

// now はサーバーの時刻。画面は、これと自分の時計の差を補正して経過時間を数える。
export type CurrentTimer = { timer: TimerView | null; now: string };
