// 週のカレンダーの規則のテスト（docs/requirements.md の「週のカレンダー」）。DB を使わない。
import { describe, expect, it } from "vitest";
import {
  addDays,
  isValidDate,
  layoutDay,
  localDateAndMinute,
  placeWeek,
  resolveWeekStart,
  splitByDay,
  totalsByWorkDate,
  weekDays,
  weekStartOf,
} from "@/server/domain/week";

// 日時は日本時間で書く。
const at = (local: string): Date => new Date(`${local}+09:00`);
const item = (id: string, start: string, end: string) => ({ id, startedAt: at(start), endedAt: at(end) });

describe("週", () => {
  it("月曜始まり。日曜はその前の月曜からの週", () => {
    expect(weekStartOf("2026-12-14")).toBe("2026-12-14");
    expect(weekStartOf("2026-12-17")).toBe("2026-12-14");
    expect(weekStartOf("2026-12-20")).toBe("2026-12-14");
    expect(weekStartOf("2027-01-01")).toBe("2026-12-28");
  });

  it("7 日を並べ、月や年をまたぐ", () => {
    expect(weekDays("2026-12-28")).toEqual([
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
      "2027-01-03",
    ]);
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  });

  it("URL の週の指定が不正なら、今日を含む週", () => {
    expect(resolveWeekStart("2026-12-17", "2027-03-03")).toBe("2026-12-14");
    expect(resolveWeekStart(undefined, "2026-12-17")).toBe("2026-12-14");
    for (const bad of ["2026-02-30", "2026/12/14", "", "abc"]) {
      expect(isValidDate(bad)).toBe(false);
      expect(resolveWeekStart(bad, "2026-12-17")).toBe("2026-12-14");
    }
  });

  it("日時を日本時間の日付と分に分ける（UTC では前の日でも）", () => {
    expect(localDateAndMinute(new Date("2026-12-14T15:30:59Z"))).toEqual({ date: "2026-12-15", minute: 30 });
    expect(localDateAndMinute(at("2026-12-14T23:59:00"))).toEqual({ date: "2026-12-14", minute: 1439 });
  });
});

describe("日ごとに分ける", () => {
  const days = weekDays("2026-12-14");

  it("1 日の中の実績は、そのまま 1 つの区間", () => {
    expect(splitByDay([item("a", "2026-12-15T09:30:00", "2026-12-15T11:00:00")], days)).toEqual([
      expect.objectContaining({ date: "2026-12-15", startMinute: 570, endMinute: 660, continuesFromPreviousDay: false, continuesToNextDay: false }),
    ]);
  });

  it("日をまたぐ実績は、日ごとに分ける", () => {
    expect(splitByDay([item("a", "2026-12-15T23:00:00", "2026-12-16T01:30:00")], days)).toEqual([
      expect.objectContaining({ date: "2026-12-15", startMinute: 1380, endMinute: 1440, continuesToNextDay: true }),
      expect.objectContaining({ date: "2026-12-16", startMinute: 0, endMinute: 90, continuesFromPreviousDay: true }),
    ]);
  });

  it("ちょうど 0 時に終わる実績は、次の日に置かない", () => {
    expect(splitByDay([item("a", "2026-12-15T22:00:00", "2026-12-16T00:00:00")], days)).toEqual([
      expect.objectContaining({ date: "2026-12-15", startMinute: 1320, endMinute: 1440, continuesToNextDay: false }),
    ]);
  });

  it("週の外の部分は捨てる（前の週の日曜から続く分は、月曜にだけ置く）", () => {
    expect(splitByDay([item("a", "2026-12-13T23:00:00", "2026-12-14T01:00:00")], days)).toEqual([
      expect.objectContaining({ date: "2026-12-14", startMinute: 0, endMinute: 60, continuesFromPreviousDay: true }),
    ]);
    expect(splitByDay([item("b", "2026-12-21T09:00:00", "2026-12-21T10:00:00")], days)).toEqual([]);
  });
});

describe("重なりの列", () => {
  const seg = (id: string, startMinute: number, endMinute: number) => ({ id, startMinute, endMinute });

  it("重ならなければ、どれも 1 列で全幅", () => {
    const result = layoutDay([seg("a", 60, 120), seg("b", 120, 180)]);
    expect(result.map((s) => [s.id, s.column, s.columns])).toEqual([
      ["a", 0, 1],
      ["b", 0, 1],
    ]);
  });

  it("重なるものは横に並べ、空いた列を使い直す", () => {
    const result = layoutDay([seg("a", 60, 240), seg("b", 90, 120), seg("c", 150, 200), seg("d", 300, 330)]);
    expect(Object.fromEntries(result.map((s) => [s.id, [s.column, s.columns]]))).toEqual({
      a: [0, 2],
      b: [1, 2],
      c: [1, 2],
      d: [0, 1],
    });
  });

  it("表示の最低限の長さで、短い区間どうしの重なりも避ける", () => {
    const result = layoutDay([seg("a", 60, 61), seg("b", 65, 70)], 20);
    expect(result.map((s) => [s.id, s.column, s.columns])).toEqual([
      ["a", 0, 2],
      ["b", 1, 2],
    ]);
  });

  it("週の日ごとに分けてから列を決める", () => {
    const placed = placeWeek(
      [item("a", "2026-12-15T09:00:00", "2026-12-15T10:00:00"), item("b", "2026-12-15T09:30:00", "2026-12-15T11:00:00")],
      weekDays("2026-12-14"),
    );
    expect(placed.get("2026-12-14")).toEqual([]);
    expect(placed.get("2026-12-15")?.map((s) => [s.item.id, s.column, s.columns])).toEqual([
      ["a", 0, 2],
      ["b", 1, 2],
    ]);
  });
});

describe("日ごとの合計", () => {
  it("作業日で数え、週の外は数えない", () => {
    const totals = totalsByWorkDate(
      [
        { workDate: "2026-12-14", minutes: 60 },
        { workDate: "2026-12-14", minutes: 30 },
        { workDate: "2026-12-13", minutes: 120 },
        { workDate: "2026-12-20", minutes: 15 },
      ],
      weekDays("2026-12-14"),
    );
    expect(totals.get("2026-12-14")).toBe(90);
    expect(totals.get("2026-12-20")).toBe(15);
    expect(totals.has("2026-12-13")).toBe(false);
  });
});
