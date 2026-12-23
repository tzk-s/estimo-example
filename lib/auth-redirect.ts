// ログイン・メールのリンク・2 段階認証の後に移動する先。
// URL の next（移動先）は利用者が書き換えられるので、このアプリの中のパスだけを受け付ける（オープンリダイレクトの防止）。

const ORIGIN = "https://estimo.invalid";

// "/" で始まる、このアプリの中のパスなら、そのパス（検索条件を含む）を返す。それ以外は null。
// "//evil.example" や "/\evil.example" のような、別のサイトに移る書き方は拒否する。
export const safeNextPath = (value: string | null | undefined): string | null => {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) {
    return null;
  }
  try {
    const url = new URL(value, ORIGIN);
    if (url.origin !== ORIGIN) {
      return null;
    }
    return `${url.pathname}${url.search}`;
  } catch {
    return null;
  }
};

// 2 段階認証のコードを入力する画面。入力の後に next へ戻る（ホームなら付けない）。
export const mfaChallengePath = (next?: string | null): string => {
  const path = safeNextPath(next);
  return path && path !== "/" ? `/login/mfa?next=${encodeURIComponent(path)}` : "/login/mfa";
};
