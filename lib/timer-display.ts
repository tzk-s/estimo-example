// タイマーの画面の表示と入力の変換（docs/requirements.md の「タイマー」）。画面だけで使う、DB を使わない関数。
import { ORGANIZATION_TIME_ZONE } from "./dates";
import { formatMinutes } from "./duration";

// 組織のタイムゾーン（初期版は Asia/Tokyo に固定。夏時間はない）の UTC との差。終了時刻の入力欄の値に付ける。
const ORGANIZATION_UTC_OFFSET = "+09:00";

// 経過時間を `h:mm:ss` で表す（例：3723 秒 → `1:02:03`）。負の値（時計のずれ）は 0 にする。
export const formatElapsed = (elapsedMs: number): string => {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
};

export type RemainingView =
  // 見積もりがない。残りは出さない。
  | { kind: "noEstimate" }
  | { kind: "remaining"; text: string }
  // 見積もりを超えた。text は超えた分（例：`+0:20`）。
  | { kind: "over"; text: string };

// 見積もりの残りの表示。remainingMinutes は server/domain/timer.ts の remainingEstimateMinutes の値。
export const remainingView = (remainingMinutes: number | null): RemainingView => {
  if (remainingMinutes === null) {
    return { kind: "noEstimate" };
  }
  if (remainingMinutes < 0) {
    return { kind: "over", text: `+${formatMinutes(-remainingMinutes)}` };
  }
  return { kind: "remaining", text: formatMinutes(remainingMinutes) };
};

// 日時を、終了時刻の入力欄（datetime-local）の値（組織のタイムゾーンの `YYYY-MM-DDTHH:mm`）にする。
export const toEndTimeInput = (date: Date): string =>
  new Intl.DateTimeFormat("sv-SE", {
    timeZone: ORGANIZATION_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  })
    .format(date)
    .replace(" ", "T");

// 終了時刻の入力欄の値を、API に送る ISO 8601（時差つき）にする。読めない値は null。
export const fromEndTimeInput = (value: string): string | null => {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::\d{2})?$/.exec(value.trim());
  return match ? `${match[1]}:00${ORGANIZATION_UTC_OFFSET}` : null;
};
