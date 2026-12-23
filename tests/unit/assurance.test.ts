// 2 段階認証を求めるかの判定（server/auth/assurance.ts）のテスト。Supabase Auth への問い合わせは差し替える。
// Supabase Auth と組み合わせた確認は tests/db/mfa.test.ts。
import { describe, expect, it, vi } from "vitest";
import { hasVerifiedFactor, requireSufficientAssurance } from "@/server/auth/assurance";
import { authenticatedUserFromClaims } from "@/server/auth/principal";
import { AppError } from "@/server/errors";

const userId = "00000000-0000-4000-8000-000000000010";

const userWith = (aal: "aal1" | "aal2") =>
  authenticatedUserFromClaims({
    iss: "test",
    aud: "authenticated",
    exp: 2_000_000_000,
    iat: 1_900_000_000,
    role: "authenticated",
    aal,
    session_id: "00000000-0000-4000-8000-000000000011",
    sub: userId,
  });

type Lookup = { id: string; factors?: { status: string }[] } | null;

// 問い合わせの結果を返す関数。呼ばれた回数も数える。
const lookupReturning = (result: Lookup) => vi.fn(async () => result);

const codeOf = async (run: () => Promise<unknown>): Promise<string | undefined> => {
  try {
    await run();
    return undefined;
  } catch (error) {
    return error instanceof AppError ? error.code : "NOT_APP_ERROR";
  }
};

describe("hasVerifiedFactor", () => {
  it("確認済みの要素があるときだけ真（登録の途中の要素は数えない）", () => {
    expect(hasVerifiedFactor(undefined)).toBe(false);
    expect(hasVerifiedFactor([])).toBe(false);
    expect(hasVerifiedFactor([{ status: "unverified" }])).toBe(false);
    expect(hasVerifiedFactor([{ status: "unverified" }, { status: "verified" }])).toBe(true);
  });
});

describe("requireSufficientAssurance", () => {
  it("AAL2 のセッションは、Supabase Auth に問い合わせずに通す", async () => {
    const lookup = lookupReturning(null);
    await expect(requireSufficientAssurance(userWith("aal2"), lookup)).resolves.toBeDefined();
    expect(lookup).not.toHaveBeenCalled();
  });

  it("2 段階認証を有効にしていなければ、AAL1 のまま通す", async () => {
    const lookup = lookupReturning({ id: userId, factors: [{ status: "unverified" }] });
    await expect(requireSufficientAssurance(userWith("aal1"), lookup)).resolves.toBeDefined();
  });

  it("2 段階認証を有効にしていて AAL1 なら、MFA_REQUIRED", async () => {
    const lookup = lookupReturning({ id: userId, factors: [{ status: "verified" }] });
    expect(await codeOf(() => requireSufficientAssurance(userWith("aal1"), lookup))).toBe("MFA_REQUIRED");
  });

  it("Supabase Auth が利用者を返さない・別の利用者を返す場合は、ログインしていないとみなす", async () => {
    const failed = lookupReturning(null);
    expect(await codeOf(() => requireSufficientAssurance(userWith("aal1"), failed))).toBe("UNAUTHENTICATED");
    const other = lookupReturning({ id: "00000000-0000-4000-8000-000000000099", factors: [] });
    expect(await codeOf(() => requireSufficientAssurance(userWith("aal1"), other))).toBe("UNAUTHENTICATED");
  });
});
