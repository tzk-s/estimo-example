// タイマーの画面の表示と入力の変換のテスト。DB を使わない。
import { describe, expect, it } from "vitest";
import { formatElapsed, fromEndTimeInput, remainingView, toEndTimeInput } from "@/lib/timer-display";

describe("経過時間の表示", () => {
  it("h:mm:ss で表し、秒は切り捨てる", () => {
    expect(formatElapsed(0)).toBe("0:00:00");
    expect(formatElapsed(59_999)).toBe("0:00:59");
    expect(formatElapsed(3_723_000)).toBe("1:02:03");
    expect(formatElapsed(13 * 3_600_000)).toBe("13:00:00");
  });

  it("時計のずれで負になったら 0 にする", () => {
    expect(formatElapsed(-5_000)).toBe("0:00:00");
  });
});

describe("見積もりの残り", () => {
  it("見積もりがなければ出さない", () => {
    expect(remainingView(null)).toEqual({ kind: "noEstimate" });
  });

  it("残りと、超えた分を分けて出す", () => {
    expect(remainingView(95)).toEqual({ kind: "remaining", text: "1:35" });
    expect(remainingView(0)).toEqual({ kind: "remaining", text: "0:00" });
    expect(remainingView(-20)).toEqual({ kind: "over", text: "+0:20" });
  });
});

describe("終了時刻の入力欄", () => {
  it("日時を日本時間の入力欄の値にする", () => {
    expect(toEndTimeInput(new Date("2026-12-02T23:30:00Z"))).toBe("2026-12-03T08:30");
  });

  it("入力欄の値を日本時間の ISO 8601 にする", () => {
    expect(fromEndTimeInput("2026-12-03T08:30")).toBe("2026-12-03T08:30:00+09:00");
    expect(fromEndTimeInput("2026-12-03T08:30:45")).toBe("2026-12-03T08:30:00+09:00");
    expect(new Date(fromEndTimeInput("2026-12-03T08:30") ?? "").toISOString()).toBe("2026-12-02T23:30:00.000Z");
  });

  it("空欄や読めない値は null", () => {
    expect(fromEndTimeInput("")).toBeNull();
    expect(fromEndTimeInput("2026/12/03 08:30")).toBeNull();
  });
});
