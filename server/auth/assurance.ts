// 2 段階認証（TOTP）を有効にした利用者に、コードの入力を済ませたセッション（AAL2）を求める。
// 2 段階認証は任意なので、有効にしていない利用者はパスワードだけのセッション（AAL1）のまま使える。
//
// 「有効にしているか」は、Supabase Auth に問い合わせた利用者の情報（getUser）で判定する。
// Cookie に入っているセッションの user（factors を含む）は、利用者が書き換えられるので使わない
// （supabase-js の getAuthenticatorAssuranceLevel は、引数なしだとこの値を使う）。
// 問い合わせは AAL1 のセッションのときだけ行う（AAL2 なら、検証済みの JWT だけで足りる）。
import type { SupabaseClient } from "@supabase/supabase-js";
import { AppError } from "@/server/errors";
import type { AuthenticatedUser } from "./principal";

type Factor = { status: string };

// 確認済みの要素（認証アプリの登録を最後まで済ませたもの）が 1 つでもあれば、2 段階認証を有効にしている。
// 登録の途中（unverified）の要素は数えない。Supabase Auth も、その要素では AAL2 を求めない。
export const hasVerifiedFactor = (factors: readonly Factor[] | undefined): boolean =>
  (factors ?? []).some((factor) => factor.status === "verified");

// Supabase Auth に問い合わせた、ログイン中の利用者（ID と要素）。取得できなければ null。
type VerifiedUser = { id: string; factors?: readonly Factor[] };
export type VerifiedUserLookup = () => Promise<VerifiedUser | null>;

export const lookupUserWith =
  (supabase: SupabaseClient): VerifiedUserLookup =>
  async () => {
    const { data, error } = await supabase.auth.getUser();
    return error ? null : data.user;
  };

export const requireSufficientAssurance = async (
  user: AuthenticatedUser,
  lookupUser: VerifiedUserLookup,
): Promise<AuthenticatedUser> => {
  if (user.assuranceLevel === "aal2") {
    return user;
  }
  const verified = await lookupUser();
  // 利用者が削除された・セッションが取り消された場合も、ここで拒否される。
  if (!verified || verified.id !== user.userId) {
    throw new AppError("UNAUTHENTICATED", "ログインしてください。");
  }
  if (hasVerifiedFactor(verified.factors)) {
    throw new AppError("MFA_REQUIRED", "2 段階認証のコードを入力してください。");
  }
  return user;
};
