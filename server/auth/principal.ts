// ログイン済みの利用者（所属の有無はまだ確かめていない段階）。
// Supabase Auth で検証したクレームからだけ作れる。所属を確かめた後の ActorContext は actor.ts。
import type { JwtPayload } from "@supabase/supabase-js";
import { AppError } from "@/server/errors";

// このモジュールの外から AuthenticatedUser を作れないようにするための値。
const constructionToken = Symbol("AuthenticatedUser");

type AuthenticatedUserFields = {
  userId: string;
  email: string | null;
  // Supabase Auth の匿名ログイン（デモの訪問者）かどうか。JWT の is_anonymous。
  isAnonymous: boolean;
  // 認証の強さ（JWT の aal）。aal2 は 2 段階認証を済ませたセッション。値がない・不明な値なら aal1 とみなす。
  assuranceLevel: AssuranceLevel;
};

export type AssuranceLevel = "aal1" | "aal2";

export class AuthenticatedUser {
  readonly userId: string;
  readonly email: string | null;
  readonly isAnonymous: boolean;
  readonly assuranceLevel: AssuranceLevel;

  constructor(token: symbol, fields: AuthenticatedUserFields) {
    if (token !== constructionToken) {
      throw new Error("AuthenticatedUser は authenticatedUserFromClaims でだけ作れます。");
    }
    this.userId = fields.userId;
    this.email = fields.email;
    this.isAnonymous = fields.isAnonymous;
    this.assuranceLevel = fields.assuranceLevel;
  }
}

// getClaims() の結果から作る。検証に失敗した・ログインしていない場合は拒否する。
// 匿名の利用者（デモの訪問者）も作る。匿名の利用者が通常の組織に入れないことは、
// 組織の作成と招待の受諾（server/auth/user-kind.ts）と、所属の確認（actor.ts）で確かめる（docs/demo-design.md）。
export const authenticatedUserFromClaims = (claims: JwtPayload | null | undefined): AuthenticatedUser => {
  if (!claims || typeof claims.sub !== "string" || claims.sub === "") {
    throw new AppError("UNAUTHENTICATED", "ログインしてください。");
  }
  const email = typeof claims.email === "string" && claims.email !== "" ? claims.email.toLowerCase() : null;
  // is_anonymous が真のときだけ匿名とする（値がない・真偽値でない場合は、匿名として扱わない）。
  // 匿名でないと判定された場合も、DEMO_VISITOR の Profile やデモのセッションがあれば通常の組織には入れない。
  return new AuthenticatedUser(constructionToken, {
    userId: claims.sub,
    email,
    isAnonymous: claims.is_anonymous === true,
    // aal2 のときだけ 2 段階認証済みとする（弱い側に倒す）。
    assuranceLevel: claims.aal === "aal2" ? "aal2" : "aal1",
  });
};
