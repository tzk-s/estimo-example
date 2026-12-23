// 週のカレンダーの規則（docs/requirements.md の「週のカレンダー」）。DB を使わない関数にして、単体テストで確かめる。
// 週は月曜始まり。日付と時刻は組織のタイムゾーン（初期版は Asia/Tokyo）で扱う。
import { ORGANIZATION_TIME_ZONE } from "@/lib/dates";

export const MINUTES_PER_DAY = 24 * 60;

const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const toUtcDate = (date: string): Date => new Date(`${date}T00:00:00Z`);
const fromUtcDate = (date: Date): string => date.toISOString().slice(0, 10);

// 実在する YYYY-MM-DD か（2 月 30 日などは偽）。
export const isValidDate = (value: string): boolean =>
  DATE_PATTERN.test(value) && !Number.isNaN(toUtcDate(value).getTime()) && fromUtcDate(toUtcDate(value)) === value;

export const addDays = (date: string, days: number): string => fromUtcDate(new Date(toUtcDate(date).getTime() + days * DAY_MS));

// その日を含む週の月曜日。
export const weekStartOf = (date: string): string => {
  const weekday = toUtcDate(date).getUTCDay(); // 0 が日曜
  return addDays(date, weekday === 0 ? -6 : 1 - weekday);
};

// 月曜から日曜までの 7 日。
export const weekDays = (weekStart: string): string[] => Array.from({ length: 7 }, (_, index) => addDays(weekStart, index));

// URL の ?week= の値から、表示する週の月曜日を決める。不正な値や指定なしは、今日を含む週。
export const resolveWeekStart = (value: string | undefined, today: string): string =>
  value !== undefined && isValidDate(value) ? weekStartOf(value) : weekStartOf(today);

// 日時を、組織のタイムゾーンでの日付と、その日の 0 時からの分（秒は切り捨て）に分ける。
export const localDateAndMinute = (at: Date): { date: string; minute: number } => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: ORGANIZATION_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((item) => item.type === type)?.value ?? "";
  return {
    date: `${part("year")}-${part("month")}-${part("day")}`,
    minute: Number(part("hour")) * 60 + Number(part("minute")),
  };
};

// カレンダーに置く 1 件。時刻のある実績と、動いているタイマー。
export type TimedItem = { id: string; startedAt: Date; endedAt: Date };

// 1 日の中の区間。日をまたぐ実績は、日ごとに分けて置く。
export type DaySegment<T extends TimedItem> = {
  item: T;
  date: string;
  startMinute: number;
  endMinute: number;
  // 前の日から続いている・次の日へ続く。
  continuesFromPreviousDay: boolean;
  continuesToNextDay: boolean;
  // 重なる区間を横に並べるための列（0 から）と、その重なりの列の数。
  column: number;
  columns: number;
};

// 区間を日ごとに分ける。表示する日（days）に入らない部分は捨てる。
export const splitByDay = <T extends TimedItem>(items: T[], days: string[]): Omit<DaySegment<T>, "column" | "columns">[] => {
  const shown = new Set(days);
  const segments: Omit<DaySegment<T>, "column" | "columns">[] = [];
  for (const item of items) {
    const start = localDateAndMinute(item.startedAt);
    const end = localDateAndMinute(item.endedAt);
    // 終わりがちょうど 0 時なら、前の日の 24:00 までとして扱う。
    const lastDate = end.minute === 0 && end.date !== start.date ? addDays(end.date, -1) : end.date;
    for (let date = start.date; date <= lastDate; date = addDays(date, 1)) {
      const startMinute = date === start.date ? start.minute : 0;
      const endMinute = date === end.date ? end.minute : MINUTES_PER_DAY;
      if (shown.has(date) && endMinute > startMinute) {
        segments.push({
          item,
          date,
          startMinute,
          endMinute,
          continuesFromPreviousDay: date !== start.date,
          continuesToNextDay: date !== lastDate,
        });
      }
    }
  }
  return segments;
};

// 1 日の区間に、重なりを避ける列を割り当てる。重なりのない区間は 1 列で全幅を使う。
// 表示の高さに最低限の長さ（minVisibleMinutes）があるので、短い区間もその長さで重なりを判定する。
export const layoutDay = <S extends { startMinute: number; endMinute: number }>(
  segments: S[],
  minVisibleMinutes = 0,
): (S & { column: number; columns: number })[] => {
  const sorted = [...segments].sort((a, b) => a.startMinute - b.startMinute || b.endMinute - a.endMinute);
  const visibleEnd = (segment: S): number => Math.max(segment.endMinute, segment.startMinute + minVisibleMinutes);
  const result: (S & { column: number; columns: number })[] = [];
  let cluster: (S & { column: number; columns: number })[] = [];
  let clusterEnd = -1;
  const closeCluster = () => {
    const columns = Math.max(1, ...cluster.map((segment) => segment.column + 1));
    for (const segment of cluster) {
      segment.columns = columns;
    }
    result.push(...cluster);
    cluster = [];
  };
  for (const segment of sorted) {
    if (segment.startMinute >= clusterEnd && cluster.length > 0) {
      closeCluster();
    }
    // 空いている一番左の列に置く。
    const used = new Set(cluster.filter((other) => visibleEnd(other) > segment.startMinute).map((other) => other.column));
    let column = 0;
    while (used.has(column)) {
      column += 1;
    }
    cluster.push({ ...segment, column, columns: 1 });
    clusterEnd = Math.max(clusterEnd, visibleEnd(segment));
  }
  if (cluster.length > 0) {
    closeCluster();
  }
  return result;
};

// 週の中の日ごとに、区間を分けて列を割り当てる。
export const placeWeek = <T extends TimedItem>(
  items: T[],
  days: string[],
  minVisibleMinutes = 0,
): Map<string, DaySegment<T>[]> => {
  const byDay = new Map<string, Omit<DaySegment<T>, "column" | "columns">[]>(days.map((day) => [day, []]));
  for (const segment of splitByDay(items, days)) {
    byDay.get(segment.date)?.push(segment);
  }
  return new Map(days.map((day) => [day, layoutDay(byDay.get(day) ?? [], minVisibleMinutes)]));
};

// 作業日ごとの合計（分）。週の外の作業日は数えない。
export const totalsByWorkDate = (entries: { workDate: string; minutes: number }[], days: string[]): Map<string, number> => {
  const totals = new Map(days.map((day) => [day, 0]));
  for (const entry of entries) {
    const current = totals.get(entry.workDate);
    if (current !== undefined) {
      totals.set(entry.workDate, current + entry.minutes);
    }
  }
  return totals;
};
