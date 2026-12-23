// 日付と日時の表示。組織のタイムゾーンは、初期版では Asia/Tokyo に固定（docs/requirements.md）。
export const ORGANIZATION_TIME_ZONE = "Asia/Tokyo";

// 組織のタイムゾーンでの今日（YYYY-MM-DD）。
export const todayInOrganization = (now: Date = new Date()): string =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: ORGANIZATION_TIME_ZONE }).format(now);

// ISO の日時を、組織のタイムゾーンの「YYYY-MM-DD HH:mm」で表す。
export const formatDateTime = (iso: string): string =>
  new Intl.DateTimeFormat("sv-SE", {
    timeZone: ORGANIZATION_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));

// デモの有効期限の表示（例：「11月16日 16:25」）。組織のタイムゾーンで表す。
export const formatMonthDayTime = (iso: string): string => {
  const parts = new Intl.DateTimeFormat("ja-JP", {
    timeZone: ORGANIZATION_TIME_ZONE,
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("month")}月${part("day")}日 ${part("hour")}:${part("minute")}`;
};
