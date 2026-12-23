"use client";
// 入力欄の値をスキーマで確かめてから API（Hono）に送り、成功したら画面を読み込み直す。
// 失敗したら、API のエラー（lib/api-error.ts）を入力欄ごとの文と全体の文に分けて返す。
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { z } from "zod";
import { readApiError } from "@/lib/api-error";
import { mfaChallengePath } from "@/lib/auth-redirect";
import { demoRequestHeaders, isDemoStaleError } from "@/lib/demo-client";

export type FieldErrors = Partial<Record<string, string[]>>;

type Method = "POST" | "PUT" | "PATCH" | "DELETE";

export type ApiFormState = {
  pending: boolean;
  error: string | null;
  fieldErrors: FieldErrors;
  // 成功したら API の応答の本文を返し、失敗したら null を返す。
  submit: <T>(schema: z.ZodType<T>, raw: unknown, method: Method, path: string) => Promise<unknown>;
};

const issuesToFieldErrors = (issues: readonly z.core.$ZodIssue[]): FieldErrors => {
  const errors: FieldErrors = {};
  for (const issue of issues) {
    const key = issue.path.length > 0 ? String(issue.path[0]) : "_";
    (errors[key] ??= []).push(issue.message);
  }
  return errors;
};

export function useApiForm(): ApiFormState {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  const submit = async <T,>(schema: z.ZodType<T>, raw: unknown, method: Method, path: string): Promise<unknown> => {
    setError(null);
    // サーバーと同じスキーマで、送信の前にも確かめる。
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      const errors = issuesToFieldErrors(parsed.error.issues);
      setFieldErrors(errors);
      setError(errors._?.join(" ") ?? null);
      return null;
    }
    setFieldErrors({});
    setPending(true);
    try {
      const response = await fetch(path, {
        method,
        // デモでは、表示したときの世代番号と人物も送る（古い画面からの書き込みをサーバーが拒否する）。
        headers: { "Content-Type": "application/json", ...demoRequestHeaders() },
        ...(method === "DELETE" ? {} : { body: JSON.stringify(parsed.data) }),
      });
      if (response.ok) {
        const body: unknown = await response.json().catch(() => ({}));
        router.refresh();
        return body;
      }
      const apiError = await readApiError(response);
      if (apiError.code === "UNAUTHENTICATED") {
        window.location.replace("/login");
        return null;
      }
      if (apiError.code === "MFA_REQUIRED") {
        window.location.replace(mfaChallengePath(window.location.pathname));
        return null;
      }
      if (apiError.code === "DEMO_EXPIRED") {
        window.location.replace("/demo-expired");
        return null;
      }
      if (isDemoStaleError(apiError.code)) {
        // 画面を表示した後にデモがリセットされた・人物が切り替わった。入力は送らず、ホームを読み込み直す。
        setError(apiError.message);
        window.setTimeout(() => window.location.replace("/"), 1500);
        return null;
      }
      setFieldErrors(apiError.fields ?? {});
      setError(apiError.message);
      return null;
    } catch {
      setError("通信に失敗しました。時間をおいてもう一度お試しください。");
      return null;
    } finally {
      setPending(false);
    }
  };

  return { pending, error, fieldErrors, submit };
}
