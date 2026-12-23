// Supabase の接続先。ブラウザにも渡る値なので NEXT_PUBLIC_ を付ける。
// 公開してよいキー（publishable key）だけを使い、secret key・service_role key はアプリで使わない。
export const getSupabaseEnv = (): { url: string; publishableKey: string } => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !publishableKey) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL と NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY を設定してください（.env.example を参照）。",
    );
  }
  return { url, publishableKey };
};
