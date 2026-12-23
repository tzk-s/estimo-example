// 時間の入力と表示（docs/requirements.md の「時間・日付の規則」）。画面とサーバーの両方で使う。
// 保存は分単位の整数。入力欄は `90`（分）、`1:30`、`1.5h` を受け付け、表示は `h:mm`。

// 見積もりの入力欄のそばに表示する文（docs/requirements.md の「見積もり入力の案内」）。
export const ESTIMATE_GUIDANCE = "予算に合わせず、必要と考える時間を入力してください。";

// 時間の入力欄のそばに表示する、受け付ける書き方の例。
export const DURATION_HINT = "例：90（分）、1:30、1.5h";

// 入力を分に直す。読めない入力や、分が整数にならない入力（例：`0.01h`）は null。
export const parseDuration = (input: string): number | null => {
  const text = input.trim();
  const minutesOnly = /^(\d+)$/.exec(text);
  if (minutesOnly) {
    return Number(minutesOnly[1]);
  }
  const hoursAndMinutes = /^(\d+):([0-5]\d)$/.exec(text);
  if (hoursAndMinutes) {
    return Number(hoursAndMinutes[1]) * 60 + Number(hoursAndMinutes[2]);
  }
  const hours = /^(\d+(?:\.\d+)?)h$/i.exec(text);
  if (hours) {
    const minutes = Number(hours[1]) * 60;
    // 浮動小数の誤差（例：1.1 * 60 = 66.00000000000001）を吸収してから、整数かどうかを見る。
    const rounded = Math.round(minutes);
    return Math.abs(minutes - rounded) < 1e-9 ? rounded : null;
  }
  return null;
};

// 分を `h:mm` で表す（例：840 → `14:00`、90 → `1:30`）。丸めはしない。
export const formatMinutes = (minutes: number): string => {
  const sign = minutes < 0 ? "-" : "";
  const absolute = Math.abs(minutes);
  return `${sign}${Math.floor(absolute / 60)}:${String(absolute % 60).padStart(2, "0")}`;
};

// 差を符号つきで表す（例：120 → `+2:00`、-30 → `-0:30`、0 → `0:00`）。
export const formatDifference = (minutes: number): string =>
  minutes > 0 ? `+${formatMinutes(minutes)}` : formatMinutes(minutes);

// 分を「時間」「分」の単位つきで表す（例：480 → `8時間`、795 → `13時間15分`、45 → `45分`）。
// 数字だけでは何の値か分かりにくい、紹介ページなどの説明用。アプリの画面の表示は `h:mm` のまま。
export const formatMinutesJa = (minutes: number): string => {
  const sign = minutes < 0 ? "-" : "";
  const absolute = Math.abs(minutes);
  const hours = Math.floor(absolute / 60);
  const rest = absolute % 60;
  if (hours === 0) {
    return `${sign}${rest}分`;
  }
  return rest === 0 ? `${sign}${hours}時間` : `${sign}${hours}時間${rest}分`;
};

// 差を符号つきの単位で表す（例：240 → `+4時間`、75 → `+1時間15分`、0 → `0分`）。
export const formatDifferenceJa = (minutes: number): string =>
  minutes > 0 ? `+${formatMinutesJa(minutes)}` : formatMinutesJa(minutes);
