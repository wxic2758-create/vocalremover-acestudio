"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useStudioNotices } from "./StudioNotices";
import { formatMessage, formatNumber, type UiStrings } from "../../lib/ui-strings";
import {
  acceptsSong,
  MAX_BYTES,
  ModelUnavailable,
  type SplitProgress,
  splitSong,
  UnreadableSong,
  UnsupportedLength,
} from "../../lib/split-song";
import { StemMixer, type Mix, type Stem } from "./StemMixer";

type Phase = "example" | "idle" | "reading" | "loading" | "initializing" | "splitting" | "success" | "error";
function release(mix: Mix | null) {
  if (mix) Object.values(mix.urls).forEach((url) => URL.revokeObjectURL(url));
}

export function SongSplitter({ t, initialStem }: { t: UiStrings; initialStem: Stem }) {
  const { locale, messages, dir } = useStudioNotices();
  const megabytes = (bytes: number) => formatNumber(bytes / 1e6, locale, {
    style: "unit", unit: "megabyte", maximumFractionDigits: 1,
  });
  const [file, setFile] = useState<File | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState<number | null>(null);
  const [transfer, setTransfer] = useState<SplitProgress | null>(null);
  const [detail, setDetail] = useState("");
  const [mix, setMix] = useState<Mix | null>(null);
  const [primary, setPrimary] = useState<Stem>(initialStem);
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const task = useRef<AbortController | null>(null);
  const currentMix = useRef<Mix | null>(null);
  const busy = phase === "example" || phase === "reading" || phase === "loading" || phase === "initializing" || phase === "splitting";
  useEffect(
    () => () => {
      task.current?.abort();
      release(currentMix.current);
    },
    [],
  );
  function reset() {
    release(currentMix.current);
    currentMix.current = null;
    setMix(null);
    setFile(null);
    setDetail("");
    setProgress(null);
    setPhase("idle");
  }
  function choose(files: ArrayLike<File> | null) {
    if (task.current || !files?.length) return;
    release(currentMix.current);
    currentMix.current = null;
    setMix(null);
    const next = files[0];
    const error =
      files.length !== 1
        ? "Choose one song at a time."
        : !acceptsSong(next)
          ? t.songFormatError
          : !next.size
            ? "This file is empty. Choose another recording."
            : next.size > MAX_BYTES
              ? "This file exceeds 80 MiB. Choose a smaller recording."
              : "";
    setFile(error ? null : next);
    setPhase(error ? "error" : "idle");
    setDetail(error);
    setProgress(null);
  }
  async function loadExample() {
    if (task.current) return;
    const controller = new AbortController();
    task.current = controller;
    setPhase("example");
    setDetail("");
    try {
      const response = await fetch("/examples/practice-take.mp3", { signal: controller.signal });
      if (!response.ok) throw new Error("Example unavailable");
      const audio = await response.blob();
      controller.signal.throwIfAborted();
      task.current = null;
      choose([new File([audio], "Practice take.mp3", { type: "audio/mpeg" })]);
    } catch {
      if (controller.signal.aborted) return;
      task.current = null;
      setPhase("error");
      setDetail("The practice clip could not be loaded. Try again or choose a file.");
    }
  }
  function cancel() {
    task.current?.abort();
    task.current = null;
    setPhase("idle");
    setDetail(t.songCancelled);
    setProgress(null);
  }
  async function start(event: FormEvent) {
    event.preventDefault();
    if (!file || task.current) return;
    const controller = new AbortController();
    task.current = controller;
    setDetail("");
    setProgress(null);
    setTransfer(null);
    setPhase("reading");
    window.dispatchEvent(new CustomEvent("trackvocal-usage", { detail: "task_start" }));
    try {
      const result = await splitSong(file, controller.signal, (message) => {
        if (!controller.signal.aborted) {
          setPhase(message.stage);
          setProgress(message.progress);
          setTransfer(message.stage === "loading" ? message : null);
        }
      }, phase === "error");
      controller.signal.throwIfAborted();
      const decoder = new OfflineAudioContext(2, 1, 44100);
      const vocalBlob = new Blob([result.vocals], { type: "audio/wav" });
      const backingBlob = new Blob([result.instrumental], { type: "audio/wav" });
      const [vocals, instrumental] = await Promise.all([
        decoder.decodeAudioData(result.vocals),
        decoder.decodeAudioData(result.instrumental),
      ]);
      controller.signal.throwIfAborted();
      const next = {
        buffers: { original: result.original, vocals, instrumental },
        urls: { vocals: URL.createObjectURL(vocalBlob), instrumental: URL.createObjectURL(backingBlob) },
        filename: file.name.replace(/\.[^.]+$/, ""),
      };
      currentMix.current = next;
      setMix(next);
      setPhase("success");
      window.dispatchEvent(new CustomEvent("trackvocal-usage", { detail: "task_complete" }));
    } catch (error) {
      if (controller.signal.aborted) return;
      setPhase("error");
      setDetail(
        error instanceof UnsupportedLength
          ? "Choose a mono or stereo recording up to 5 minutes long."
          : error instanceof ModelUnavailable
            ? "The separation model could not be loaded. Check your connection and retry."
            : error instanceof UnreadableSong
              ? t.songReadError
              : t.songEngineError,
      );
    } finally {
      if (task.current === controller) task.current = null;
    }
  }
  const status =
    phase === "example"
      ? "Opening practice clip"
      : phase === "reading"
        ? t.songRead
        : phase === "loading"
          ? "Loading separation model"
          : phase === "initializing" ? messages.modelInitializing
          : phase === "splitting"
            ? "Separating on this device. Keep this tab open."
            : detail;
  return (
    <section className="studio-panel" id="tool" aria-label="Audio workspace" data-capability="split-song">
      <form onSubmit={start}>
        <div className="studio-mode">
          <h2>{mix ? "Session mixer" : "Set up your session"}</h2>
          {!mix && (
            <fieldset disabled={busy}>
              <legend className="sr-only">Listening mode</legend>
              {(["instrumental", "vocals"] as const).map((key) => (
                <label key={key}>
                  <input
                    type="radio"
                    name="mode"
                    checked={primary === key}
                    onChange={() => setPrimary(key)}
                  />
                  <span>{key === "instrumental" ? "Remove vocals" : "Extract vocals"}</span>
                </label>
              ))}
            </fieldset>
          )}
        </div>
        <input
          type="file"
          className="studio-file"
          id="song-input"
          ref={picker}
          accept=".mp3,.wav"
          tabIndex={-1}
          disabled={busy}
          onChange={(e) => {
            choose(e.target.files);
            e.target.value = "";
          }}
          aria-label="Choose song"
        />
        {!mix ? (
          <div
            className={"studio-drop" + (dragging ? " over" : "")}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(!busy);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              choose(e.dataTransfer.files);
            }}
          >
            <div className="source-icon" aria-hidden="true">
              ♪
            </div>
            <div className="source-name">
              <strong>{file ? file.name : "Drop your song here"}</strong>
              <small>
                {file ? (file.size / 1048576).toFixed(2) + " MiB · " : ""}MP3 or PCM WAV · 80 MiB · 5 min max
              </small>
            </div>
            <button
              className="studio-pick"
              type="button"
              disabled={busy}
              onClick={() => picker.current?.click()}
            >
              {file ? "Change file" : "Choose file"}
            </button>
          </div>
        ) : (
          <div className="studio-selected">
            <strong>{file?.name}</strong>
            <button type="button" onClick={reset}>
              Clear session
            </button>
            <button type="button" onClick={() => picker.current?.click()}>
              Change file
            </button>
          </div>
        )}
        {!mix && (
          <div className="studio-run">
            <p>
              Local processing · Mono or stereo
              <br />
              <small lang={locale} dir={dir}>{messages.modelFirstUse}</small>
            </p>
            {!file && !busy && (
              <button type="button" onClick={() => void loadExample()}>
                Use practice clip
              </button>
            )}
            {file && !busy && (
              <button type="button" onClick={reset}>
                Clear file
              </button>
            )}
            {busy ? (
              <button
                key="cancel"
                type="button"
                onClick={(event) => {
                  event.preventDefault();
                  cancel();
                }}
              >
                {t.songCancel}
              </button>
            ) : (
              file && (
                <button key="separate" type="submit" className="studio-primary" data-operation="split-song">
                  {phase === "error" ? "Retry separation" : "Separate tracks"}
                </button>
              )
            )}
          </div>
        )}
      </form>
      <div data-tool-output="" data-state={phase}>
        {status && (
          <p lang={phase === "initializing" ? locale : undefined} dir={phase === "initializing" ? dir : undefined} role={phase === "error" ? "alert" : "status"}>
            {status}
            {busy && progress !== null ? " · " + Math.floor(progress * 100) + "%" : ""}
          </p>
        )}
        {phase === "loading" && transfer?.total && (
          <small className="studio-bytes" lang={locale} dir={dir}>
            {formatMessage(messages.modelReadyBytes, { ready: megabytes(transfer.ready ?? 0), total: megabytes(transfer.total) })}
            {transfer.fromCache ? " · " + formatMessage(messages.modelCachedBytes, { size: megabytes(transfer.fromCache) }) : ""}
          </small>
        )}
        {busy && <progress max={1} value={progress ?? undefined} aria-label={status} />}
        {mix && (
          <p role="status" className="sr-only">
            Two tracks ready for playback and download.
          </p>
        )}
        {mix && <StemMixer mix={mix} primary={primary} />}
      </div>
    </section>
  );
}
