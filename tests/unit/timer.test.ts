// タイマーの規則のテスト（docs/requirements.md の「タイマー」）。DB を使わない。
import { describe, expect, it } from "vitest";
import { decideStop, elapsedMinutes, needsEndTime, remainingEstimateMinutes } from "@/server/domain/timer";

// 日時は日本時間で書く（作業日は組織のタイムゾーンで決まる）。
const at = (local: string): Date => new Date(`${local}+09:00`);

describe("経過時間", () => {
  it("秒は切り捨てる", () => {
    expect(elapsedMinutes(at("2026-12-02T10:00:00"), at("2026-12-02T10:00:59"))).toBe(0);
    expect(elapsedMinutes(at("2026-12-02T10:00:00"), at("2026-12-02T10:01:00"))).toBe(1);
    expect(elapsedMinutes(at("2026-12-02T10:00:30"), at("2026-12-02T11:30:29"))).toBe(89);
  });

  it("12 時間ちょうどまでは止め忘れとみなさず、少しでも超えたらみなす（秒を切り捨てない）", () => {
    const start = at("2026-12-02T08:00:00");
    expect(needsEndTime(start, at("2026-12-02T20:00:00"))).toBe(false);
    expect(needsEndTime(start, new Date(at("2026-12-02T20:00:00").getTime() + 1))).toBe(true);
    expect(needsEndTime(start, at("2026-12-02T20:00:59"))).toBe(true);
  });
});

describe("停止したときの扱い", () => {
  const start = at("2026-12-02T09:00:00");

  it("今の時刻までを、開始した日の実績にする", () => {
    expect(decideStop(start, at("2026-12-02T10:30:45"))).toEqual({
      kind: "save",
      minutes: 90,
      workDate: "2026-12-02",
      endedAt: at("2026-12-02T10:30:45"),
    });
  });

  it("1 分未満は保存しない", () => {
    expect(decideStop(start, at("2026-12-02T09:00:59"))).toEqual({ kind: "tooShort" });
  });

  it("日をまたいでも、作業日は開始した日（日本時間）", () => {
    const lateStart = at("2026-12-02T23:30:00");
    expect(decideStop(lateStart, at("2026-12-03T01:00:00"))).toMatchObject({ kind: "save", minutes: 90, workDate: "2026-12-02" });
    // UTC では前の日の 15 時台でも、日本時間の日付にする。
    expect(decideStop(at("2026-12-03T00:10:00"), at("2026-12-03T00:40:00"))).toMatchObject({ workDate: "2026-12-03" });
  });

  it("12 時間を超えたら、終了時刻の指定を求める", () => {
    expect(decideStop(start, at("2026-12-02T21:01:00"))).toEqual({ kind: "needsEndTime" });
  });

  it("指定した終了時刻で保存する", () => {
    expect(decideStop(start, at("2026-12-03T09:00:00"), at("2026-12-02T18:15:00"))).toEqual({
      kind: "save",
      minutes: 555,
      workDate: "2026-12-02",
      endedAt: at("2026-12-02T18:15:00"),
    });
  });

  it("終了時刻は、開始より後・今より前・24 時間以内", () => {
    const now = at("2026-12-04T12:00:00");
    expect(decideStop(start, now, at("2026-12-02T09:00:00"))).toMatchObject({ kind: "invalidEndTime" });
    expect(decideStop(start, now, at("2026-12-02T08:00:00"))).toMatchObject({ kind: "invalidEndTime" });
    expect(decideStop(start, now, at("2026-12-04T12:00:01"))).toMatchObject({ kind: "invalidEndTime" });
    expect(decideStop(start, now, at("2026-12-03T09:01:00"))).toMatchObject({ kind: "invalidEndTime" });
    expect(decideStop(start, now, at("2026-12-03T09:00:00"))).toMatchObject({ kind: "save", minutes: 1440 });
  });

  it("指定した終了時刻でも、1 分未満なら保存しない", () => {
    expect(decideStop(start, at("2026-12-02T22:00:00"), at("2026-12-02T09:00:30"))).toEqual({ kind: "tooShort" });
  });
});

describe("見積もりの残り", () => {
  it("見積もりから、実績とタイマーの分を引く。超えたら負の値", () => {
    expect(remainingEstimateMinutes(240, 60, 30)).toBe(150);
    expect(remainingEstimateMinutes(60, 50, 30)).toBe(-20);
  });

  it("見積もりがなければ null（0 分の見積もりとは区別する）", () => {
    expect(remainingEstimateMinutes(null, 60, 30)).toBeNull();
    expect(remainingEstimateMinutes(0, 0, 10)).toBe(-10);
  });
});
