// Hono のリクエストから、ログイン状態と所属を確かめる。Cookie は Hono の Request から読み書きする。
import "server-only";
import { createServerClient, parseCookieHeader, serializeCookieHeader } from "@supabase/ssr";
import type { Context } from "hono";
import { getSupabaseEnv } from "@/lib/supabase/env";
import { resolveActor, type ActorContext } from "@/server/auth/actor";
import { lookupUserWith, requireSufficientAssurance } from "@/server/auth/assurance";
import { authenticatedUserFromClaims, type AuthenticatedUser } from "@/server/auth/principal";

export const authenticatedUserFromRequest = async (c: Context): Promise<AuthenticatedUser> => {
  const { url, publishableKey } = getSupabaseEnv();
  const supabase = createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        return parseCookieHeader(c.req.header("cookie") ?? "").map(({ name, value }) => ({
          name,
          value: value ?? "",
        }));
      },
      setAll(cookiesToSet, headers) {
        for (const { name, value, options } of cookiesToSet) {
          c.header("Set-Cookie", serializeCookieHeader(name, value, options), { append: true });
        }
        // セッションを含む応答が共有のキャッシュに残らないように、Cache-Control などを付ける。
        for (const [key, value] of Object.entries(headers)) {
          c.header(key, value);
        }
      },
    },
  });
  const { data } = await supabase.auth.getClaims();
  // 2 段階認証を有効にした利用者は、コードの入力を済ませるまで API を使えない（403 MFA_REQUIRED）。
  return requireSufficientAssurance(authenticatedUserFromClaims(data?.claims), lookupUserWith(supabase));
};

export const actorFromRequest = async (c: Context): Promise<ActorContext> =>
  resolveActor(await authenticatedUserFromRequest(c));
