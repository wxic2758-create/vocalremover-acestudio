"use client";
import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { type Range } from "../../lib/practice";
import { Timeline } from "./Timeline";

function adjustRange({ start, end }: Range, duration: number, key: keyof Range, value: number): Range {
  const gap = Math.min(0.05, duration);
  if (!Number.isFinite(value)) return { start, end };
  return key === "start"
    ? { start: Math.max(0, Math.min(end - gap, value)), end }
    : { start, end: Math.min(duration, Math.max(start + gap, value)) };
}

type Point = keyof Range;
const points: Point[] = ["start", "end"];

function Seconds({
  value,
  label,
  save,
  onKey,
}: {
  value: number;
  label: string;
  save: (v: number) => void;
  onKey: (e: KeyboardEvent) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label={label + " seconds"}
      value={draft ?? value.toFixed(3)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== null && draft.trim()) save(Number(draft.replace(",", ".")));
        setDraft(null);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setDraft(null);
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          setDraft(null);
          onKey(e);
        }
      }}
    />
  );
}

export function EditRange({
  audio,
  range,
  position,
  seek,
  change,
  remove = false,
}: {
  audio: AudioBuffer;
  range: Range;
  position: number;
  seek: (n: number) => void;
  change: (v: Range) => void;
  remove?: boolean;
}) {
  const { duration } = audio;
  const [warning, setWarning] = useState("");
  function move(key: Point, value: number, precise = false) {
    const span = adjustRange(range, duration, key, value);
    setWarning(
      precise && (!Number.isFinite(value) || Math.abs(span[key] - value) > 0.0005)
        ? "Use seconds within the recording. Keep at least 0.050 s between handles."
        : "",
    );
    if (span[key] !== range[key]) change(span);
  }
  function drag(event: PointerEvent<HTMLDivElement>, key: Point) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const rect = event.currentTarget.parentElement!.getBoundingClientRect();
    move(key, ((event.clientX - rect.left) / rect.width) * duration);
  }
  function keys(event: KeyboardEvent, key: Point) {
    const step = event.shiftKey ? 0.1 : 0.001;
    const v = range[key];
    const target: Record<string, number> = {
      ArrowLeft: v - step,
      ArrowRight: v + step,
      ArrowDown: v - step,
      ArrowUp: v + step,
      Home: 0,
      End: duration,
      PageUp: v + 1,
      PageDown: v - 1,
    };
    if (Object.hasOwn(target, event.key)) {
      event.preventDefault();
      move(key, target[event.key]);
    }
  }
  return (
    <>
      <div className="edit-timeline" data-remove={remove}>
        <Timeline buffer={audio} range={range} position={position} locked={false} seek={seek} />
        {points.map((key, i) => (
          <div
            key={key}
            className={"edit-handle " + key}
            style={{ left: (100 * range[key]) / duration + "%" }}
            role="slider"
            tabIndex={0}
            aria-label={i ? "End marker" : "Start marker"}
            aria-valuemin={i ? Math.min(duration, range.start + 0.05) : 0}
            aria-valuemax={i ? duration : Math.max(0, range.end - 0.05)}
            aria-valuenow={range[key]}
            aria-valuetext={range[key].toFixed(3) + " seconds"}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              e.currentTarget.focus({ preventScroll: true });
            }}
            onPointerMove={(e) => drag(e, key)}
            onKeyDown={(e) => keys(e, key)}
          >
            <span>{i ? "B" : "A"}</span>
          </div>
        ))}
      </div>
      <div className="edit-points">
        {points.map((key, i) => (
          <div className="marker" key={key}>
            <button
              className="mark-label"
              type="button"
              aria-label={"Set " + key + " to playhead"}
              onClick={() => move(key, position, true)}
            >
              {i ? "Set B" : "Set A"}
            </button>
            <label>
              {i ? "End" : "Start"}
              <Seconds
                label={i ? "End" : "Start"}
                value={range[key]}
                onKey={(e) => keys(e, key)}
                save={(v) => move(key, v, true)}
              />{" "}
              s
            </label>
          </div>
        ))}
      </div>
      {warning && <p role="alert">{warning}</p>}
      <small>Drag A and B or enter seconds. Arrow keys on a marker move 1 ms. Hold Shift for 100 ms.</small>
    </>
  );
}
