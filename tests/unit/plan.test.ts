// 予定と実績の比べ方のテスト（docs/requirements.md の「週のカレンダー」）。DB を使わない。
import { describe, expect, it } from "vitest";
import { comparePlans, plannedMinutesByDate } from "@/server/domain/plan";

const at = (time: string) => new Date(`2026-12-14T${time}:00+09:00`);
const now = at("18:00");

describe("comparePlans", () => {
  it("作業単位に結び付けた予定は、その作業単位の実績とだけ重なりを数える", () => {
    const [result] = comparePlans(
      [{ id: "p", taskId: "t1", startsAt: at("10:00"), endsAt: at("12:00") }],
      [
        { taskId: "t1", startedAt: at("10:30"), endedAt: at("11:30") },
        { taskId: "t2", startedAt: at("11:30"), endedAt: at("12:00") },
      ],
      now,
    );
    expect(result).toEqual({ id: "p", plannedMinutes: 120, matchedMinutes: 60, shortMinutes: 60, past: true });
  });

  it("結び付けていない予定は、どの実績とも比べ、重なる実績は二重に数えない", () => {
    const [result] = comparePlans(
      [{ id: "p", taskId: null, startsAt: at("13:00"), endsAt: at("14:00") }],
      [
        { taskId: "t1", startedAt: at("12:30"), endedAt: at("13:40") },
        { taskId: "t2", startedAt: at("13:20"), endedAt: at("13:50") },
      ],
      now,
    );
    expect(result).toMatchObject({ plannedMinutes: 60, matchedMinutes: 50, shortMinutes: 10 });
  });

  it("実績がなければ全部が不足。これからの予定は past が false", () => {
    const results = comparePlans(
      [
        { id: "a", taskId: null, startsAt: at("09:00"), endsAt: at("09:30") },
        { id: "b", taskId: null, startsAt: at("17:30"), endsAt: at("19:00") },
      ],
      [],
      now,
    );
    expect(results).toEqual([
      { id: "a", plannedMinutes: 30, matchedMinutes: 0, shortMinutes: 30, past: true },
      { id: "b", plannedMinutes: 90, matchedMinutes: 0, shortMinutes: 90, past: false },
    ]);
  });

  it("予定より長い実績でも、重なった分は予定の長さまで", () => {
    const [result] = comparePlans(
      [{ id: "p", taskId: "t1", startsAt: at("10:00"), endsAt: at("11:00") }],
      [{ taskId: "t1", startedAt: at("09:00"), endedAt: at("12:00") }],
      now,
    );
    expect(result).toMatchObject({ matchedMinutes: 60, shortMinutes: 0 });
  });
});

describe("plannedMinutesByDate", () => {
  it("開始した日に、予定の長さを足す", () => {
    const totals = plannedMinutesByDate(
      [
        { startsAt: at("10:00"), endsAt: at("12:00") },
        { startsAt: at("23:00"), endsAt: new Date("2026-12-15T01:00:00+09:00") },
      ],
      (date) => (date.getTime() < new Date("2026-12-15T00:00:00+09:00").getTime() ? "2026-12-14" : "2026-12-15"),
    );
    expect(totals.get("2026-12-14")).toBe(240);
  });
});
