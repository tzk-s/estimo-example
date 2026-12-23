// 入力検証。zod の検証に失敗したら、欄ごとのメッセージを持つ VALIDATION_ERROR（400）にする。
import "server-only";
import { zValidator } from "@hono/zod-validator";
import type { ValidationTargets } from "hono";
import type { ZodType } from "zod";
import { AppError } from "@/server/errors";

type Issue = { path: ReadonlyArray<PropertyKey>; message: string };

const fieldsFrom = (issues: ReadonlyArray<Issue>): Record<string, string[]> => {
  const fields: Record<string, string[]> = {};
  for (const issue of issues) {
    const key = issue.path.map(String).join(".") || "_";
    (fields[key] ??= []).push(issue.message);
  }
  return fields;
};

export const validate = <Target extends keyof ValidationTargets, Schema extends ZodType>(
  target: Target,
  schema: Schema,
) =>
  zValidator(target, schema, (result) => {
    if (!result.success) {
      throw new AppError("VALIDATION_ERROR", "入力内容を確認してください。", fieldsFrom(result.error.issues));
    }
  });
