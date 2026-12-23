"use client";
// 週のカレンダーでの実績の追加・修正・削除（docs/requirements.md の「週のカレンダー」）。
// 空いた時間のドラッグ（day-drag-area.tsx）・「実績を追加」・実績のブロックを押したときに、同じ入力欄（ダイアログ）を開く。
// 時刻のある実績は開始・終了の時刻で送り、作業日と時間はサーバーが時刻から決める。時刻のない実績は、作業日と時間で直す。
import Link from "next/link";
import { createContext, use, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { z } from "zod";
import { useApiForm } from "@/components/forms/use-api-form";
import { Field, FormMessage, inputClass, SecondaryButton, Select, SubmitButton, TextArea } from "@/components/ui";
import { rangeLength, toTimeInput, toTimeRange } from "@/lib/calendar-time";
import { DURATION_HINT, formatMinutes, parseDuration } from "@/lib/duration";
import { activityTypeOptions } from "@/lib/labels";
import { createTimeEntrySchema, updateTimeEntrySchema, type activityTypes } from "@/server/schemas/time-entry";

type ActivityType = (typeof activityTypes)[number];

// 実績を入れられる作業単位（自分が担当していて、取消・アーカイブされていないもの）。
export type AssignableTask = { taskId: string; title: string; projectName: string };

// カレンダーに出している自分の実績（server/usecases/week.ts の WeekEntry から、入力欄で使う項目だけ）。
export type EditableEntry = {
  timeEntryId: string;
  taskId: string;
  taskTitle: string;
  projectName: string;
  workDate: string;
  minutes: number;
  activityType: ActivityType;
  note: string | null;
  // 時刻のある実績の、開始した日と開始・終了の時刻（`HH:mm`）。時刻のない実績は null。
  time: { date: string; start: string; end: string } | null;
};

type DialogState =
  | { mode: "create"; date: string; startMinute: number; endMinute: number; taskId?: string; fromPlan?: string }
  | { mode: "edit"; entry: EditableEntry }
  | null;

type CalendarEditorValue = {
  // 予定から作るときは、予定の作業単位（あれば）と題名を初期値にする。
  openCreate: (date: string, startMinute: number, endMinute: number, plan?: { taskId: string | null; title: string }) => void;
  openEdit: (entry: EditableEntry) => void;
};

const CalendarEditorContext = createContext<CalendarEditorValue | null>(null);

export const useCalendarEditor = (): CalendarEditorValue => {
  const value = use(CalendarEditorContext);
  if (!value) {
    throw new Error("CalendarEditor の中で使ってください。");
  }
  return value;
};

export function CalendarEditor({ tasks, children }: { tasks: AssignableTask[]; children: ReactNode }) {
  const [state, setState] = useState<DialogState>(null);
  // 開くたびに入力欄を作り直す（前回の入力とエラーを残さない）。
  const [serial, setSerial] = useState(0);
  const open = (next: DialogState) => {
    setSerial((value) => value + 1);
    setState(next);
  };
  const value: CalendarEditorValue = {
    openCreate: (date, startMinute, endMinute, plan) =>
      open({
        mode: "create",
        date,
        startMinute,
        endMinute,
        ...(plan?.taskId ? { taskId: plan.taskId } : {}),
        ...(plan ? { fromPlan: plan.title } : {}),
      }),
    openEdit: (entry) => open({ mode: "edit", entry }),
  };
  return (
    <CalendarEditorContext value={value}>
      {children}
      <EntryDialog key={serial} state={state} tasks={tasks} onClose={() => setState(null)} />
    </CalendarEditorContext>
  );
}

// 「実績を追加」のボタン。表示している日の 9:00〜10:00 を初期値にする（あとで直せる）。
export function AddEntryButton({ date }: { date: string }) {
  const { openCreate } = useCalendarEditor();
  return (
    <button
      type="button"
      onClick={() => openCreate(date, 9 * 60, 10 * 60)}
      className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-zinc-300 bg-surface px-3 py-1.5 text-sm font-medium hover:bg-surface-muted dark:border-zinc-600"
    >
      <span aria-hidden="true">＋</span>
      実績を追加
    </button>
  );
}

// 実績のブロック（時刻のある実績・時刻のない実績）。押すと修正の入力欄を開く。
export function EditEntryButton({
  entry,
  className,
  title,
  children,
}: {
  entry: EditableEntry;
  className: string;
  title: string;
  children: ReactNode;
}) {
  const { openEdit } = useCalendarEditor();
  return (
    <button
      type="button"
      onClick={(event) => {
        // 下にある空いた時間のドラッグを始めない。
        event.stopPropagation();
        openEdit(entry);
      }}
      onPointerDown={(event) => event.stopPropagation()}
      className={`${className} w-full text-left`}
      title={title}
      aria-label={`${title}：修正する`}
    >
      {children}
    </button>
  );
}

// 予定のブロック。押すと、予定の時間で実績を追加する入力欄を開く。
export function PlanBlockButton({
  date,
  startMinute,
  endMinute,
  taskId,
  title,
  className,
  label,
  children,
}: {
  date: string;
  startMinute: number;
  endMinute: number;
  taskId: string | null;
  title: string;
  className: string;
  label: string;
  children: ReactNode;
}) {
  const { openCreate } = useCalendarEditor();
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        openCreate(date, startMinute, endMinute, { taskId, title });
      }}
      onPointerDown={(event) => event.stopPropagation()}
      className={`${className} w-full text-left`}
      title={label}
      aria-label={`${label}：この予定から実績を追加する`}
    >
      {children}
    </button>
  );
}

const text = (value: FormDataEntryValue | null): string => (typeof value === "string" ? value : "");

function EntryDialog({ state, tasks, onClose }: { state: DialogState; tasks: AssignableTask[]; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) {
      return;
    }
    if (state && !dialog.open) {
      dialog.showModal();
    } else if (!state && dialog.open) {
      dialog.close();
    }
  }, [state]);

  const heading = state?.mode === "edit" ? "実績を修正する" : "実績を追加する";
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-xl bg-surface p-0 text-foreground shadow-xl ring-1 ring-black/10 backdrop:bg-black/40 dark:ring-white/10"
    >
      {state ? (
        <div className="flex flex-col gap-4 p-5">
          <div className="flex items-start justify-between gap-3">
            <h2 id={titleId} className="text-lg font-semibold">
              {heading}
            </h2>
            <button type="button" onClick={onClose} className="rounded px-2 text-muted hover:text-foreground" aria-label="閉じる">
              ×
            </button>
          </div>
          {state.mode === "create" ? (
            <CreateForm state={state} tasks={tasks} onDone={onClose} />
          ) : (
            <EditForm entry={state.entry} onDone={onClose} />
          )}
        </div>
      ) : null}
    </dialog>
  );
}

// 開始・終了の時刻の欄。長さを横に出す。
function TimeRangeFields({
  date,
  start,
  end,
  errors,
}: {
  date: string;
  start: string;
  end: string;
  errors: Partial<Record<string, string[]>>;
}) {
  const [values, setValues] = useState({ date, start, end });
  const length = rangeLength(values.date, values.start, values.end);
  const onChange = (event: FormEvent<HTMLDivElement>) => {
    const target = event.target;
    if (target instanceof HTMLInputElement && (target.name === "date" || target.name === "start" || target.name === "end")) {
      setValues((current) => ({ ...current, [target.name]: target.value }));
    }
  };
  return (
    <div className="flex flex-col gap-1" onChange={onChange}>
      <div className="grid grid-cols-[1.4fr_1fr_1fr] items-start gap-2">
        <Field label="開始した日" name="date" type="date" defaultValue={date} errors={errors.workDate} />
        <Field label="開始" name="start" type="time" defaultValue={start} errors={errors.startedAt} />
        <Field label="終了" name="end" type="time" defaultValue={end} errors={errors.endedAt} />
      </div>
      <p className="text-[13px] text-muted" aria-live="polite">
        {length ? `時間 ${length}` : "開始と終了の時刻を入力してください。"}
        {"　"}終了が開始より前なら、翌日の時刻として扱います。
      </p>
    </div>
  );
}

function CreateForm({
  state,
  tasks,
  onDone,
}: {
  state: Extract<DialogState, { mode: "create" }>;
  tasks: AssignableTask[];
  onDone: () => void;
}) {
  const form = useApiForm();
  // 予定の作業単位が選べる先にあれば、それを初期値にする。
  const [taskId, setTaskId] = useState(
    tasks.find((task) => task.taskId === state.taskId)?.taskId ?? tasks[0]?.taskId ?? "",
  );

  if (tasks.length === 0) {
    return <p className="text-sm">実績を入れられる作業単位がありません。担当している作業単位にだけ、自分の実績を入れられます。</p>;
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const range = toTimeRange(text(data.get("date")), text(data.get("start")), text(data.get("end")));
    const raw = {
      ...(range ?? { startedAt: "", endedAt: "" }),
      activityType: text(data.get("activityType")),
      note: text(data.get("note")),
    };
    const body = await form.submit(createTimeEntrySchema, raw, "POST", `/api/tasks/${taskId}/time-entries`);
    if (body !== null) {
      onDone();
    }
  };

  return (
    <form className="flex flex-col gap-3" onSubmit={handleSubmit} noValidate>
      {state.fromPlan ? (
        <p className="rounded-lg bg-surface-muted px-3 py-2 text-[13px]">
          予定「{state.fromPlan}」の時間を初期値にしています。実際に作業した時間に直してから追加してください。
        </p>
      ) : null}
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">作業単位</span>
        <select
          className={inputClass}
          value={taskId}
          onChange={(event) => setTaskId(event.target.value)}
        >
          {tasks.map((task) => (
            <option key={task.taskId} value={task.taskId}>
              {task.title}（{task.projectName}）
            </option>
          ))}
        </select>
        <FormMessage message={form.fieldErrors._?.join(" ") ?? null} />
      </label>
      <TimeRangeFields
        date={state.date}
        start={toTimeInput(state.startMinute)}
        end={toTimeInput(state.endMinute)}
        errors={form.fieldErrors}
      />
      <Select label="作業種別" name="activityType" options={activityTypeOptions} defaultValue="IMPLEMENTATION" errors={form.fieldErrors.activityType} />
      <TextArea label="メモ（任意）" name="note" rows={1} errors={form.fieldErrors.note} />
      <FormMessage message={form.error} />
      <SubmitButton pending={form.pending}>実績を追加する</SubmitButton>
    </form>
  );
}

function EditForm({ entry, onDone }: { entry: EditableEntry; onDone: () => void }) {
  const form = useApiForm();
  const remove = useApiForm();
  const [confirming, setConfirming] = useState(false);
  const path = `/api/time-entries/${entry.timeEntryId}`;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const common = { activityType: text(data.get("activityType")), note: text(data.get("note")) };
    let raw: Record<string, unknown>;
    if (entry.time) {
      const range = toTimeRange(text(data.get("date")), text(data.get("start")), text(data.get("end")));
      raw = { ...(range ?? { startedAt: "", endedAt: "" }), ...common };
    } else {
      raw = {
        workDate: text(data.get("workDate")),
        minutes: parseDuration(text(data.get("minutes"))) ?? undefined,
        ...common,
      };
    }
    const body = await form.submit(updateTimeEntrySchema, raw, "PATCH", path);
    if (body !== null) {
      onDone();
    }
  };

  const handleDelete = async () => {
    const body = await remove.submit(z.object({}), {}, "DELETE", path);
    if (body !== null) {
      onDone();
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm">
        <Link href={`/tasks/${entry.taskId}`} className="font-semibold text-primary underline-offset-2 hover:underline">
          {entry.taskTitle}
        </Link>
        <span className="text-muted">（{entry.projectName}）</span>
      </p>
      <form className="flex flex-col gap-3" onSubmit={handleSubmit} noValidate>
        {entry.time ? (
          <TimeRangeFields date={entry.time.date} start={entry.time.start} end={entry.time.end} errors={form.fieldErrors} />
        ) : (
          <div className="grid grid-cols-2 items-start gap-3">
            <Field label="作業日" name="workDate" type="date" defaultValue={entry.workDate} errors={form.fieldErrors.workDate} />
            <Field
              label="作業時間"
              name="minutes"
              hint={DURATION_HINT}
              defaultValue={formatMinutes(entry.minutes)}
              errors={form.fieldErrors.minutes}
            />
          </div>
        )}
        <Select
          label="作業種別"
          name="activityType"
          options={activityTypeOptions}
          defaultValue={entry.activityType}
          errors={form.fieldErrors.activityType}
        />
        <TextArea label="メモ（任意）" name="note" rows={1} defaultValue={entry.note ?? ""} errors={form.fieldErrors.note} />
        <FormMessage message={form.error} />
        <SubmitButton pending={form.pending}>修正を保存する</SubmitButton>
      </form>
      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
        {confirming ? (
          <>
            <SecondaryButton pending={remove.pending} onClick={() => void handleDelete()}>
              削除を確定する
            </SecondaryButton>
            <SecondaryButton onClick={() => setConfirming(false)}>やめる</SecondaryButton>
          </>
        ) : (
          <SecondaryButton onClick={() => setConfirming(true)}>この実績を削除</SecondaryButton>
        )}
        <FormMessage message={remove.error} />
      </div>
    </div>
  );
}
