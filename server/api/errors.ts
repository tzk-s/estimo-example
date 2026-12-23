// API のエラー応答。業務エラー（AppError）も Hono 自身のエラーも、
// `{ error: { code, message, fields } }` の形にそろえる（docs/architecture.md の「入力検証とエラー」）。
import "server-only";
import type { ErrorHandler, NotFoundHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { AppError } from "@/server/errors";

export type ErrorBody = {
  error: { code: string; message: string; fields?: Record<string, string[]> };
};

const errorBody = (code: string, message: string, fields?: Record<string, string[]>): ErrorBody => ({
  error: { code, message, ...(fields ? { fields } : {}) },
});

export const handleError: ErrorHandler = (error, c) => {
  if (error instanceof AppError) {
    return c.json(errorBody(error.code, error.message, error.fields), error.status);
  }
  // Hono 自身が投げるエラー（壊れた JSON、CSRF の確認での拒否など）。
  // 中身（内部のメッセージ）は返さず、業務エラーと同じコードに置き換える。
  if (error instanceof HTTPException && error.status === 400) {
    return c.json(errorBody("VALIDATION_ERROR", "リクエストの形式が正しくありません。"), 400);
  }
  if (error instanceof HTTPException && error.status === 403) {
    return c.json(errorBody("FORBIDDEN", "この操作は許可されていません。"), 403);
  }
  console.error(error);
  return c.json(errorBody("INTERNAL_ERROR", "処理に失敗しました。"), 500);
};

export const handleNotFound: NotFoundHandler = (c) => c.json(errorBody("NOT_FOUND", "見つかりません。"), 404);
