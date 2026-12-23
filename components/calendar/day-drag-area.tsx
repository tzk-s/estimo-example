"use client";
// 週のカレンダーの 1 日の時刻の欄。空いた時間を上下にドラッグすると、その時間の実績を追加する入力欄を開く
// （docs/requirements.md の「週のカレンダー」）。時刻は 15 分刻み。押しただけ（ドラッグなし）なら、そこから 1 時間にする。
// 実績のブロックはこの上に重ねて置き、ブロックを押したときはここでは何もしない（calendar-editor.tsx の EditEntryButton）。
import { useRef, useState, type PointerEvent } from "react";
import { SNAP_MINUTES, snapMinute, toTimeInput } from "@/lib/calendar-time";
import { useCalendarEditor } from "./calendar-editor";

const DEFAULT_LENGTH_MINUTES = 60;

export function DayDragArea({
  date,
  hourHeight,
  fromMinute,
  label,
}: {
  date: string;
  hourHeight: number;
  // 時刻の欄の一番上の時刻（分）。
  fromMinute: number;
  label: string;
}) {
  const { openCreate } = useCalendarEditor();
  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ anchor: number; current: number } | null>(null);

  const minuteAt = (event: PointerEvent<HTMLDivElement>): number => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) {
      return 0;
    }
    return fromMinute + ((event.clientY - rect.top) / hourHeight) * 60;
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    // タッチでは、縦のスクロールと区別できないので、ドラッグは使わない（押したところから 1 時間で開く）。
    const start = Math.floor(minuteAt(event) / SNAP_MINUTES) * SNAP_MINUTES;
    if (event.pointerType === "touch") {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ anchor: start, current: start });
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag) {
      return;
    }
    // pointermove は細かく届くので、15 分に丸めた値が変わったときだけ描き直す。
    const current = snapMinute(minuteAt(event));
    if (current !== drag.current) {
      setDrag({ ...drag, current });
    }
  };

  const finish = (startMinute: number, endMinute: number) => {
    setDrag(null);
    openCreate(date, startMinute, Math.min(endMinute, 24 * 60));
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "touch") {
      const start = Math.floor(minuteAt(event) / SNAP_MINUTES) * SNAP_MINUTES;
      finish(start, start + DEFAULT_LENGTH_MINUTES);
      return;
    }
    if (!drag) {
      return;
    }
    const low = Math.min(drag.anchor, drag.current);
    const high = Math.max(drag.anchor, drag.current);
    // 押しただけなら、そこから 1 時間。
    finish(low, high - low < SNAP_MINUTES ? low + DEFAULT_LENGTH_MINUTES : high);
  };

  const selection = drag
    ? { start: Math.min(drag.anchor, drag.current), end: Math.max(drag.anchor, drag.current, Math.min(drag.anchor, drag.current) + SNAP_MINUTES) }
    : null;

  return (
    <div
      ref={ref}
      className="absolute inset-0 cursor-crosshair touch-pan-y"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => setDrag(null)}
      aria-hidden="true"
      data-testid={`drag-area-${date}`}
      data-from-minute={fromMinute}
      data-hour-height={hourHeight}
      title={`${label}：ドラッグして実績を追加`}
    >
      {selection ? (
        <div
          className="pointer-events-none absolute inset-x-0.5 rounded-md border-2 border-dashed border-primary bg-primary-soft/70 px-1.5 py-0.5 text-xs font-semibold text-primary"
          style={{
            top: ((selection.start - fromMinute) / 60) * hourHeight,
            height: ((selection.end - selection.start) / 60) * hourHeight,
          }}
        >
          {toTimeInput(selection.start)}〜{toTimeInput(selection.end)}
        </div>
      ) : null}
    </div>
  );
}
