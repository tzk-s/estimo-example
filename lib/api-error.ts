// API（Hono）のエラー応答 `{ error: { code, message, fields } }` を、画面で扱える形にする。
import { z } from "zod";

const errorBodySchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    fields: z.record(z.string(), z.array(z.string())).optional(),
  }),
});

export type ApiError = z.infer<typeof errorBodySchema>["error"];

export const readApiError = async (response: Response): Promise<ApiError> => {
  const fallback: ApiError = { code: "UNKNOWN", message: "処理に失敗しました。時間をおいてもう一度お試しください。" };
  try {
    const parsed = errorBodySchema.safeParse(await response.json());
    return parsed.success ? parsed.data.error : fallback;
  } catch {
    return fallback;
  }
};
