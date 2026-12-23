// 画面で共通に使う、小さな部品。
import { useId, type ReactNode } from "react";

// wide は表を並べる画面（案件・作業単位・比較画面など）で使う。
// title を省くと見出しを出さない（案件名・作業単位名をその画面の主見出しにするとき）。
export function PageShell({ title, wide = false, children }: { title?: string; wide?: boolean; children: ReactNode }) {
  return (
    <main
      className={`mx-auto flex w-full ${wide ? "max-w-6xl gap-5 py-6 sm:py-8" : "max-w-md gap-6 py-12"} flex-1 flex-col px-4 sm:px-6`}
    >
      {title ? <h1 className="text-2xl font-semibold">{title}</h1> : null}
      {children}
    </main>
  );
}

export const inputClass =
  "rounded-lg border border-zinc-300 bg-surface px-3 py-2 text-base placeholder:text-zinc-500 dark:border-zinc-600";

export function FieldError({ id, errors }: { id: string; errors?: string[] }) {
  if (errors === undefined || errors.length === 0) {
    return null;
  }
  return (
    <span id={id} className="text-red-700 dark:text-red-400">
      {errors.join(" ")}
    </span>
  );
}

// 入力欄の見出しの横に置く「必須」「任意」の小さなラベル。必須は主の色の薄い背景、任意は灰色の枠で区別する。
export function FieldBadge({ kind }: { kind: "required" | "optional" }) {
  return kind === "required" ? (
    <span className="rounded bg-primary-soft px-1.5 py-0.5 text-[11px] leading-none font-medium text-primary">必須</span>
  ) : (
    <span className="rounded px-1.5 py-0.5 text-[11px] leading-none font-medium text-muted ring-1 ring-line ring-inset">任意</span>
  );
}

export function Field({
  label,
  name,
  type = "text",
  autoComplete,
  errors,
  defaultValue,
  required = true,
  hint,
  badge,
  placeholder,
}: {
  label: string;
  name: string;
  type?: "text" | "email" | "password" | "date" | "time";
  autoComplete?: string;
  errors?: string[];
  defaultValue?: string;
  required?: boolean;
  hint?: string;
  // 見出しの横の「必須」「任意」の小さなラベル。
  badge?: "required" | "optional";
  placeholder?: string;
}) {
  // 同じ画面に同じ名前の欄が複数あっても（実績の修正欄など）、ID が重ならないようにする。
  const id = useId();
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  const hasError = errors !== undefined && errors.length > 0;
  const describedBy = [hint ? hintId : null, hasError ? errorId : null].filter(Boolean).join(" ");
  // 入力欄の名前（アクセシブルな名前）にヒントが混ざらないように、label は見出しの文だけを囲む。
  return (
    <div className="flex flex-col gap-1 text-sm">
      {/* ヒントは見出しの横に置き、入力欄までの縦の長さを抑える（狭い画面では折り返す）。 */}
      <div className={`flex flex-wrap gap-x-2 ${badge ? "items-center" : "items-baseline"}`}>
        <label htmlFor={id} className="font-medium">
          {label}
        </label>
        {badge ? <FieldBadge kind={badge} /> : null}
        {hint ? (
          <span id={hintId} className="text-[13px] text-muted">
            {hint}
          </span>
        ) : null}
      </div>
      <input
        id={id}
        className={inputClass}
        name={name}
        type={type}
        autoComplete={autoComplete}
        defaultValue={defaultValue}
        placeholder={placeholder}
        required={required}
        aria-invalid={hasError}
        aria-describedby={describedBy || undefined}
      />
      <FieldError id={errorId} errors={errors} />
    </div>
  );
}

export function TextArea({
  label,
  name,
  errors,
  defaultValue,
  rows = 3,
}: {
  label: string;
  name: string;
  errors?: string[];
  defaultValue?: string;
  rows?: number;
}) {
  const errorId = `${useId()}-error`;
  const hasError = errors !== undefined && errors.length > 0;
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="font-medium">{label}</span>
      <textarea
        className={inputClass}
        name={name}
        rows={rows}
        defaultValue={defaultValue}
        aria-invalid={hasError}
        aria-describedby={hasError ? errorId : undefined}
      />
      <FieldError id={errorId} errors={errors} />
    </label>
  );
}

export function Select({
  label,
  name,
  options,
  errors,
  defaultValue,
}: {
  label: string;
  name: string;
  options: readonly { value: string; label: string }[];
  errors?: string[];
  defaultValue?: string;
}) {
  const errorId = `${useId()}-error`;
  const hasError = errors !== undefined && errors.length > 0;
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="font-medium">{label}</span>
      <select
        className={inputClass}
        name={name}
        defaultValue={defaultValue}
        aria-invalid={hasError}
        aria-describedby={hasError ? errorId : undefined}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <FieldError id={errorId} errors={errors} />
    </label>
  );
}

export function SubmitButton({
  pending,
  disabled = false,
  children,
}: {
  pending: boolean;
  // 送信の条件がそろうまで押せないようにするとき。
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="submit"
      disabled={pending || disabled}
      className={`${primaryButtonClass} disabled:cursor-not-allowed disabled:opacity-50`}
    >
      {pending ? "送信中…" : children}
    </button>
  );
}

export function SecondaryButton({
  pending = false,
  onClick,
  children,
}: {
  pending?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={pending}
      className="self-start rounded-lg border border-zinc-300 bg-surface px-3 py-1.5 text-sm disabled:opacity-50 dark:border-zinc-600"
    >
      {children}
    </button>
  );
}

export function Section({ title, children, id }: { title: string; children: ReactNode; id?: string }) {
  return (
    <section id={id} className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

// 主要な操作（1 つの画面に 1 つ）と、それ以外の操作のボタン・リンクの見た目。
export const primaryButtonClass =
  "inline-flex min-h-11 items-center justify-center rounded-lg bg-primary px-4 py-2 font-semibold text-white hover:bg-primary-hover dark:text-zinc-950";
export const secondaryButtonClass =
  "inline-flex min-h-11 items-center justify-center rounded-lg border border-zinc-300 bg-surface px-4 py-2 font-medium hover:bg-surface-muted dark:border-zinc-600";

// 白い作業面。title を渡すと見出し（h2）を付ける。
export function Card({
  title,
  id,
  children,
  emphasis = false,
  className = "",
}: {
  title?: ReactNode;
  id?: string;
  children: ReactNode;
  // 主要な入力の欄など、目を向けてほしい作業面。
  emphasis?: boolean;
  className?: string;
}) {
  // 見出しを領域の名前にする（スクリーンリーダーで領域として移動できるように）。
  const headingId = useId();
  return (
    <section
      id={id}
      aria-labelledby={title ? headingId : undefined}
      className={`flex flex-col gap-3 rounded-xl bg-surface p-4 shadow-sm ring-1 sm:p-5 ${
        emphasis ? "ring-2 ring-primary/40" : "ring-black/5 dark:ring-white/10"
      } ${className}`}
    >
      {title ? (
        <h2 id={headingId} className="text-base font-bold">
          {title}
        </h2>
      ) : null}
      {children}
    </section>
  );
}

export type BadgeTone = "neutral" | "info" | "success" | "attention" | "outline";

const badgeToneClass: Record<BadgeTone, string> = {
  neutral: "bg-neutral-soft text-foreground",
  info: "bg-primary-soft text-primary",
  success: "bg-success-soft text-success",
  attention: "bg-attention-soft text-attention font-bold",
  outline: "ring-1 ring-inset ring-zinc-300 text-foreground dark:ring-zinc-600",
};

// 状態や注意を表すラベル。色だけに頼らず、必ず文字で意味を書く。
export function Badge({ tone = "neutral", children }: { tone?: BadgeTone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 text-[13px] ${badgeToneClass[tone]}`}
    >
      {children}
    </span>
  );
}

// 必要なときに開く欄（履歴・明細・管理など）。summary の右に件数などを添えられる。
export function Disclosure({
  title,
  meta,
  id,
  open = false,
  children,
}: {
  title: ReactNode;
  meta?: ReactNode;
  id?: string;
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <details id={id} open={open} className="group border-t border-line first:border-t-0">
      <summary className="flex min-h-12 cursor-pointer items-center gap-2 px-4 py-3 font-medium sm:px-5">
        <span aria-hidden="true" className="disclosure-mark inline-block text-muted">
          ▸
        </span>
        <span>{title}</span>
        {meta ? <span className="ml-auto text-sm font-normal text-muted">{meta}</span> : null}
      </summary>
      <div className="flex flex-col gap-4 px-4 pb-5 sm:px-5">{children}</div>
    </details>
  );
}

// 開閉できる欄をまとめる白い作業面。
export function DisclosureGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section aria-label={label} className="rounded-xl bg-surface shadow-sm ring-1 ring-black/5 dark:ring-white/10">
      {children}
    </section>
  );
}

// 判断に使う数字。label の下に、大きめの等幅数字で値を出す。
export function Metric({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col">
      <span className="text-[13px] text-muted">{label}</span>
      <span className="text-xl font-bold tabular-nums sm:text-2xl">{value}</span>
      {note ? <span className="text-xs text-muted">{note}</span> : null}
    </div>
  );
}

// 画面の上部に出す、作業単位や案件の状態の知らせ。
export function Notice({ children }: { children: ReactNode }) {
  return <p className="rounded-lg bg-surface-muted px-3 py-2 text-sm ring-1 ring-line">{children}</p>;
}

export const tableClass = "w-full border-collapse text-sm";
export const cellClass = "border-b border-line px-2 py-1.5 align-top";
export const headCellClass = `${cellClass} text-left font-medium`;
export const numberCellClass = `${cellClass} text-right tabular-nums`;

export function FormMessage({ message, tone = "error" }: { message: string | null; tone?: "error" | "info" }) {
  if (!message) {
    return null;
  }
  return (
    <p
      role={tone === "error" ? "alert" : "status"}
      className={tone === "error" ? "text-sm text-red-700 dark:text-red-400" : "text-sm text-zinc-700 dark:text-zinc-300"}
    >
      {message}
    </p>
  );
}
