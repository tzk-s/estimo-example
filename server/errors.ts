// 業務エラー。usecases が投げ、Hono が HTTP の応答に変換する（docs/architecture.md の「入力検証とエラー」）。

export type AppErrorCode =
  | "VALIDATION_ERROR"
  | "UNAUTHENTICATED"
  | "MFA_REQUIRED"
  | "NO_MEMBERSHIP"
  | "MEMBERSHIP_DISABLED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "ALREADY_MEMBER"
  | "PROJECT_ARCHIVED"
  | "TASK_CANCELED"
  | "TASK_DONE"
  | "TIMER_END_TIME_REQUIRED"
  | "TIMER_CHANGED"
  | "COMPARISON_UNAVAILABLE"
  | "GOOGLE_CALENDAR_DISABLED"
  | "INVITATION_EMAIL_MISMATCH"
  | "INVITATION_UNAVAILABLE"
  | "INVITATION_NOT_PENDING"
  | "LAST_ADMIN"
  | "DEMO_NOT_ALLOWED"
  | "DEMO_EXPIRED"
  | "DEMO_BUSY"
  | "DEMO_RESET"
  | "DEMO_PERSONA_CHANGED"
  | "DEMO_RESET_LIMIT"
  | "CONTACT_UNAVAILABLE"
  | "CONTACT_CAPTCHA_FAILED"
  | "CONTACT_RATE_LIMITED"
  | "CONTACT_DAILY_LIMIT"
  | "ACCOUNT_DELETION_UNAVAILABLE"
  | "DEMO_END_UNAVAILABLE";

const statusByCode = {
  VALIDATION_ERROR: 400,
  UNAUTHENTICATED: 401,
  // 2 段階認証を有効にした利用者が、パスワードだけでログインした段階（AAL1）。コードの入力を求める。
  MFA_REQUIRED: 403,
  NO_MEMBERSHIP: 403,
  MEMBERSHIP_DISABLED: 403,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  ALREADY_MEMBER: 409,
  PROJECT_ARCHIVED: 409,
  TASK_CANCELED: 409,
  // 完了した作業単位で、タイマーを開始しようとした。
  TASK_DONE: 409,
  // タイマーが 12 時間を超えて動いている（止め忘れの疑い）。終了時刻を指定して止める。
  TIMER_END_TIME_REQUIRED: 409,
  // 停止・破棄しようとしたタイマーが、動いているタイマーと違う（別の画面で切り替えた）。最新の状態を読み直す。
  TIMER_CHANGED: 409,
  COMPARISON_UNAVAILABLE: 409,
  // この環境には Google カレンダーとの接続の設定がない（公開するデモの環境など。docs/deploy.md）。
  GOOGLE_CALENDAR_DISABLED: 409,
  // 招待のメールアドレスと、ログイン中のアカウントのメールアドレスが違う。
  INVITATION_EMAIL_MISMATCH: 403,
  // 招待が使えない（期限切れ・取り消し済み・使用済み）。
  INVITATION_UNAVAILABLE: 410,
  // 取り消そうとした招待が、すでに受諾または取り消しされている。
  INVITATION_NOT_PENDING: 409,
  // 有効な管理者が 1 人だけのとき、その人を降格・無効化しようとした。
  LAST_ADMIN: 409,
  // デモでは使えない処理（docs/demo-design.md の「デモで使える処理」）。
  DEMO_NOT_ALLOWED: 403,
  // デモの有効期限が切れた（またはデモのデータが削除された）。
  DEMO_EXPIRED: 410,
  // 同時に有効なデモが上限に達した。
  DEMO_BUSY: 503,
  // 画面を表示した後に、デモがリセットされた（世代番号が違う）。
  DEMO_RESET: 409,
  // 画面を表示した後に、演じる人物が切り替わった。
  DEMO_PERSONA_CHANGED: 409,
  // リセットの回数制限を超えた。
  DEMO_RESET_LIMIT: 429,
  // お問い合わせのフォームを使えない環境（本番でボット対策などの設定がない。docs/contact-operations.md）。
  CONTACT_UNAVAILABLE: 503,
  // お問い合わせのボット対策（Turnstile）の確認が通らなかった。
  CONTACT_CAPTCHA_FAILED: 403,
  // 同じ送信元から短い間に送りすぎた。
  CONTACT_RATE_LIMITED: 429,
  // 全体の 1 日の上限に達した。時間をおいて送ってもらう。
  CONTACT_DAILY_LIMIT: 429,
  // アカウントを削除する DB の関数（supabase/account-operations.sql）が、この環境にまだない。
  ACCOUNT_DELETION_UNAVAILABLE: 503,
  DEMO_END_UNAVAILABLE: 503,
} as const satisfies Record<AppErrorCode, number>;

export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly status: (typeof statusByCode)[AppErrorCode];
  readonly fields: Record<string, string[]> | undefined;

  constructor(code: AppErrorCode, message: string, fields?: Record<string, string[]>) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = statusByCode[code];
    this.fields = fields;
  }
}
