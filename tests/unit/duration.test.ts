// 時間の入力と表示のテスト。DB を使わない。
import { describe, expect, it } from "vitest";
import {
  ESTIMATE_GUIDANCE,
  formatDifference,
  formatDifferenceJa,
  formatMinutes,
  formatMinutesJa,
  parseDuration,
} from "@/lib/duration";

describe("parseDuration", () => {
  it.each([
    ["90", 90],
    ["0", 0],
    [" 1:30 ", 90],
    ["0:05", 5],
    ["12:00", 720],
    ["1.5h", 90],
    ["2H", 120],
    ["0.25h", 15],
    ["1.1h", 66],
  ])("%s は %i 分", (input, minutes) => {
    expect(parseDuration(input)).toBe(minutes);
  });

  it.each(["", "abc", "-30", "1:60", "1:5", "1.5", "0.01h", "1,5h", "1h30m"])("%s は読めない（null）", (input) => {
    expect(parseDuration(input)).toBeNull();
  });
});

describe("formatMinutes・formatDifference", () => {
  it("h:mm で表し、丸めない", () => {
    expect(formatMinutes(840)).toBe("14:00");
    expect(formatMinutes(90)).toBe("1:30");
    expect(formatMinutes(0)).toBe("0:00");
    expect(formatMinutes(61)).toBe("1:01");
  });

  it("差は符号つき", () => {
    expect(formatDifference(120)).toBe("+2:00");
    expect(formatDifference(-30)).toBe("-0:30");
    expect(formatDifference(0)).toBe("0:00");
  });
});

describe("formatMinutesJa・formatDifferenceJa", () => {
  it("時間と分の単位を付け、0 の部分は書かない", () => {
    expect(formatMinutesJa(480)).toBe("8時間");
    expect(formatMinutesJa(795)).toBe("13時間15分");
    expect(formatMinutesJa(45)).toBe("45分");
    expect(formatMinutesJa(0)).toBe("0分");
  });

  it("差は符号つき", () => {
    expect(formatDifferenceJa(240)).toBe("+4時間");
    expect(formatDifferenceJa(75)).toBe("+1時間15分");
    expect(formatDifferenceJa(-30)).toBe("-30分");
    expect(formatDifferenceJa(0)).toBe("0分");
  });
});

describe("見積もり入力の案内", () => {
  it("要件の文と一致する", () => {
    expect(ESTIMATE_GUIDANCE).toBe("予算に合わせず、必要と考える時間を入力してください。");
  });
});
