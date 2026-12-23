// カレンダーで時刻を指定して入れる実績の規則のテスト（docs/requirements.md の「週のカレンダー」）。DB を使わない。
import { describe, expect, it } from "vitest";
import { rangeLength, snapMinute, toTimeInput, toTimeRange, visibleHours } from "@/lib/calendar-time";
import { decideTimeRange } from "@/server/domain/timer";
import { createTimeEntrySchema, updateTimeEntrySchema } from "@/server/schemas/time-entry";

const now = new Date("2026-12-14T12:00:00+09:00");

describe("decideTimeRange", () => {
  it("秒を切り捨て、開始した日を作業日にする", () => {
    expect(decideTimeRange(new Date("2026-12-14T09:00:40+09:00"), new Date("2026-12-14T10:30:59+09:00"), now)).toEqual({
      kind: "ok",
      startedAt: new Date("2026-12-14T09:00:00+09:00"),
      endedAt: new Date("2026-12-14T10:30:00+09:00"),
      minutes: 90,
      workDate: "2026-12-14",
    });
  });

  it("日をまたぐ実績は、開始した日の作業日になる", () => {
    const result = decideTimeRange(new Date("2026-12-12T23:00:00+09:00"), new Date("2026-12-13T01:00:00+09:00"), now);
    expect(result).toMatchObject({ kind: "ok", minutes: 120, workDate: "2026-12-12" });
  });

  it("終了が開始と同じか前、1 分未満なら使えない", () => {
    expect(decideTimeRange(new Date("2026-12-14T09:00:00+09:00"), new Date("2026-12-14T09:00:00+09:00"), now)).toMatchObject({
      kind: "invalid",
      field: "endedAt",
    });
    expect(decideTimeRange(new Date("2026-12-14T09:00:10+09:00"), new Date("2026-12-14T09:00:50+09:00"), now)).toMatchObject({
      kind: "invalid",
    });
  });

  it("今より後に終わる実績と、1440 分を超える実績は使えない", () => {
    expect(decideTimeRange(new Date("2026-12-14T11:00:00+09:00"), new Date("2026-12-14T12:01:00+09:00"), now)).toMatchObject({
      kind: "invalid",
      message: "終了時刻は、今より前にしてください。",
    });
    expect(decideTimeRange(new Date("2026-12-12T09:00:00+09:00"), new Date("2026-12-13T09:01:00+09:00"), now)).toMatchObject({
      kind: "invalid",
      message: "実績は 1 件 1440 分（24 時間）以内で入力してください。",
    });
    expect(decideTimeRange(new Date("2026-12-12T09:00:00+09:00"), new Date("2026-12-13T09:00:00+09:00"), now)).toMatchObject({
      kind: "ok",
      minutes: 1440,
    });
  });
});

describe("実績の入力のスキーマ", () => {
  const base = { activityType: "IMPLEMENTATION" };

  it("作業日と時間、または開始・終了の時刻のどちらかで入れる", () => {
    expect(createTimeEntrySchema.safeParse({ ...base, workDate: "2026-12-14", minutes: 30 }).success).toBe(true);
    expect(
      createTimeEntrySchema.safeParse({ ...base, startedAt: "2026-12-14T09:00:00+09:00", endedAt: "2026-12-14T10:00:00+09:00" })
        .success,
    ).toBe(true);
    expect(createTimeEntrySchema.safeParse({ ...base }).success).toBe(false);
  });

  it("時刻は両方そろえ、作業日・時間と一緒には送らない", () => {
    expect(createTimeEntrySchema.safeParse({ ...base, startedAt: "2026-12-14T09:00:00+09:00" }).success).toBe(false);
    expect(
      createTimeEntrySchema.safeParse({
        ...base,
        workDate: "2026-12-14",
        minutes: 60,
        startedAt: "2026-12-14T09:00:00+09:00",
        endedAt: "2026-12-14T10:00:00+09:00",
      }).success,
    ).toBe(false);
    expect(updateTimeEntrySchema.safeParse({ endedAt: "2026-12-14T10:00:00+09:00" }).success).toBe(false);
    expect(updateTimeEntrySchema.safeParse({ note: "メモだけ" }).success).toBe(true);
  });

  it("時差のない日時は受け付けない", () => {
    expect(
      createTimeEntrySchema.safeParse({ ...base, startedAt: "2026-12-14T09:00:00", endedAt: "2026-12-14T10:00:00" }).success,
    ).toBe(false);
  });
});

describe("カレンダーの時刻の変換", () => {
  it("15 分刻みにそろえ、0〜24 時に収める", () => {
    expect(snapMinute(7)).toBe(0);
    expect(snapMinute(8)).toBe(15);
    expect(snapMinute(-30)).toBe(0);
    expect(snapMinute(1500)).toBe(1440);
  });

  it("分を時刻の入力欄の値にする（24:00 は 00:00）", () => {
    expect(toTimeInput(9 * 60 + 5)).toBe("09:05");
    expect(toTimeInput(1440)).toBe("00:00");
  });

  it("日付と時刻を、時差つきの日時にする。終了が開始以前なら翌日", () => {
    expect(toTimeRange("2026-12-14", "09:00", "10:30")).toEqual({
      startedAt: "2026-12-14T00:00:00.000Z",
      endedAt: "2026-12-14T01:30:00.000Z",
    });
    expect(toTimeRange("2026-12-14", "23:00", "01:00")).toEqual({
      startedAt: "2026-12-14T14:00:00.000Z",
      endedAt: "2026-12-14T16:00:00.000Z",
    });
    expect(toTimeRange("2026-12-14", "9:00", "10:00")).toBeNull();
    expect(rangeLength("2026-12-14", "23:00", "00:00")).toBe("1:00");
  });
});

describe("visibleHours", () => {
  it("ふだんは 7 時〜21 時で、外に実績や予定があればそこまで広げる（0 時〜24 時の中）", () => {
    expect(visibleHours([])).toEqual({ from: 7, to: 21 });
    expect(visibleHours([{ startMinute: 9 * 60, endMinute: 18 * 60 }])).toEqual({ from: 7, to: 21 });
    expect(visibleHours([{ startMinute: 5 * 60 + 30, endMinute: 6 * 60 }])).toEqual({ from: 5, to: 21 });
    expect(visibleHours([{ startMinute: 21 * 60, endMinute: 22 * 60 + 15 }])).toEqual({ from: 7, to: 23 });
    expect(visibleHours([{ startMinute: 0, endMinute: 24 * 60 }])).toEqual({ from: 0, to: 24 });
  });
});
