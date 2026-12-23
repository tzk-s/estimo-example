// 週のカレンダーの入力で使う、日付・時刻の変換（docs/requirements.md の「週のカレンダー」）。画面だけで使う、DB を使わない関数。
import { formatMinutes } from "./duration";

// 組織のタイムゾーン（初期版は Asia/Tokyo に固定。夏時間はない）の UTC との差。
const ORGANIZATION_UTC_OFFSET = "+09:00";
const DAY_MS = 24 * 60 * 60 * 1000;

// これより短いブロックは、1 行だけで出す（1 時間の高さ 36px では、3 行が入るのは 75 分から）。
export const COMPACT_BELOW_MINUTES = 75;

// カレンダーでドラッグしたときの時刻の刻み（分）。
export const SNAP_MINUTES = 15;

export const snapMinute = (minute: number): number =>
  Math.min(24 * 60, Math.max(0, Math.round(minute / SNAP_MINUTES) * SNAP_MINUTES));

// 0〜1440 の分を `HH:mm` にする（時刻の入力欄の値）。1440 は `00:00`（翌日の 0 時）。
export const toTimeInput = (minute: number): string => {
  const value = ((minute % 1440) + 1440) % 1440;
  return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
};

const parseTime = (value: string): number | null => {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) {
    return null;
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours < 24 && minutes < 60 ? hours * 60 + minutes : null;
};

// 日付と開始・終了の時刻（入力欄の値）を、API に送る日時（ISO 8601、時差つき）にする。
// 終了が開始と同じか前なら、翌日の時刻とみなす（日をまたぐ作業）。読めなければ null。
export const toTimeRange = (date: string, start: string, end: string): { startedAt: string; endedAt: string } | null => {
  const startMinute = parseTime(start);
  const endMinute = parseTime(end);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || startMinute === null || endMinute === null) {
    return null;
  }
  const startedAt = new Date(`${date}T${start}:00${ORGANIZATION_UTC_OFFSET}`);
  const endBase = new Date(`${date}T${end}:00${ORGANIZATION_UTC_OFFSET}`);
  if (Number.isNaN(startedAt.getTime()) || Number.isNaN(endBase.getTime())) {
    return null;
  }
  const endedAt = endMinute <= startMinute ? new Date(endBase.getTime() + DAY_MS) : endBase;
  return { startedAt: startedAt.toISOString(), endedAt: endedAt.toISOString() };
};

// 入力中の時間の長さの表示（例：`1:30`）。読めなければ null。
export const rangeLength = (date: string, start: string, end: string): string | null => {
  const range = toTimeRange(date, start, end);
  if (!range) {
    return null;
  }
  return formatMinutes(Math.round((Date.parse(range.endedAt) - Date.parse(range.startedAt)) / 60_000));
};

// 週のカレンダーで出す時間帯（時）。ふだんは 7 時〜21 時だけを出し、スクロールせずに 1 画面で見られるようにする。
// その週に、この外の実績・予定・動いているタイマーがあれば、それが入るところまで広げる（隠さない）。
export const DEFAULT_VISIBLE_HOURS = { from: 7, to: 21 } as const;

export const visibleHours = (ranges: readonly { startMinute: number; endMinute: number }[]): { from: number; to: number } => {
  let from: number = DEFAULT_VISIBLE_HOURS.from;
  let to: number = DEFAULT_VISIBLE_HOURS.to;
  for (const range of ranges) {
    from = Math.min(from, Math.floor(range.startMinute / 60));
    to = Math.max(to, Math.ceil(range.endMinute / 60));
  }
  return { from: Math.max(0, from), to: Math.min(24, to) };
};
