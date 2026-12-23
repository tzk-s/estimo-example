// ログイン済みの利用者（AuthenticatedUser）を作る条件のテスト。DB を使わない。
import { describe, expect, it } from "vitest";
import { AuthenticatedUser, authenticatedUserFromClaims } from "@/server/auth/principal";
import { AppError } from "@/server/errors";

const baseClaims = {
  iss: "http://127.0.0.1:54321/auth/v1",
  aud: "authenticated",
  exp: 2_000_000_000,
  iat: 1_900_000_000,
  role: "authenticated",
  aal: "aal1" as const,
  session_id: "00000000-0000-4000-8000-000000000001",
};

const errorCodeOf = (run: () => unknown): string | undefined => {
  try {
    run();
    return undefined;
  } catch (error) {
    return error instanceof AppError ? error.code : "NOT_APP_ERROR";
  }
};

describe("authenticatedUserFromClaims", () => {
  it("クレームがない（ログインしていない・検証に失敗した）場合は拒否する", () => {
    expect(errorCodeOf(() => authenticatedUserFromClaims(null))).toBe("UNAUTHENTICATED");
    expect(errorCodeOf(() => authenticatedUserFromClaims(undefined))).toBe("UNAUTHENTICATED");
  });

  it("利用者 ID（sub）が空の場合は拒否する", () => {
    expect(errorCodeOf(() => authenticatedUserFromClaims({ ...baseClaims, sub: "" }))).toBe("UNAUTHENTICATED");
  });

  it("匿名の利用者（デモの訪問者）は、匿名であることを付けて作る", () => {
    const user = authenticatedUserFromClaims({
      ...baseClaims,
      sub: "00000000-0000-4000-8000-000000000002",
      is_anonymous: true,
    });
    expect(user.userId).toBe("00000000-0000-4000-8000-000000000002");
    expect(user.isAnonymous).toBe(true);
    expect(user.email).toBeNull();
  });

  it("is_anonymous が偽かないときは、匿名として扱わない", () => {
    for (const isAnonymous of [false, undefined]) {
      const user = authenticatedUserFromClaims({
        ...baseClaims,
        sub: "00000000-0000-4000-8000-000000000004",
        email: "user@example.com",
        is_anonymous: isAnonymous,
      });
      expect(user.isAnonymous).toBe(false);
    }
  });

  it("メールアドレスは小文字にそろえる", () => {
    const user = authenticatedUserFromClaims({
      ...baseClaims,
      sub: "00000000-0000-4000-8000-000000000003",
      email: "User@Example.com",
    });
    expect(user.userId).toBe("00000000-0000-4000-8000-000000000003");
    expect(user.email).toBe("user@example.com");
  });

  it("認証の強さは、aal2 のときだけ 2 段階認証済みとする", () => {
    const sub = "00000000-0000-4000-8000-000000000004";
    expect(authenticatedUserFromClaims({ ...baseClaims, sub }).assuranceLevel).toBe("aal1");
    expect(authenticatedUserFromClaims({ ...baseClaims, sub, aal: "aal2" }).assuranceLevel).toBe("aal2");
  });

  it("AuthenticatedUser は、クレームからの変換以外では作れない", () => {
    expect(() => new AuthenticatedUser(Symbol("AuthenticatedUser"), { userId: "id", email: null, isAnonymous: false, assuranceLevel: "aal1" })).toThrow();
  });
});
