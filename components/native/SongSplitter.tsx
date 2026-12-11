"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ToolSpec } from "../../lib/site-config";
import type { UiStrings } from "../../lib/ui-strings";
import { acceptsSong, splitSong, UnreadableSong } from "../../lib/split-song";

type Phase = "idle" | "reading" | "loading" | "splitting" | "success" | "error";
type Tracks = { vocals: string; instrumental: string; filename: string };

function releaseTracks(tracks: Tracks | null) {
  if (!tracks) return;
  URL.revokeObjectURL(tracks.vocals);
  URL.revokeObjectURL(tracks.instrumental);
}

export function SongSplitter({ spec, t }: {
  spec: Pick<ToolSpec, "title" | "inputs" | "privacyNote">;
  t: UiStrings;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState<number | null>(null);
  const [detail, setDetail] = useState("");
  const [tracks, setTracks] = useState<Tracks | null>(null);
  const task = useRef<AbortController | null>(null);
  const currentTracks = useRef<Tracks | null>(null);
  const busy = phase === "reading" || phase === "loading" || phase === "splitting";

  useEffect(() => () => {
    task.current?.abort();
    releaseTracks(currentTracks.current);
  }, []);

  function clearTracks() {
    releaseTracks(currentTracks.current);
    currentTracks.current = null;
    setTracks(null);
  }

  function chooseSong(selected: File | null) {
    clearTracks();
    setProgress(null);
    if (selected && !acceptsSong(selected)) {
      setFile(null);
      setPhase("error");
      setDetail(t.songFormatError);
      return;
    }
    setFile(selected);
    setPhase("idle");
    setDetail("");
  }

  function cancel() {
    task.current?.abort();
    task.current = null;
    setPhase("idle");
    setDetail(t.songCancelled);
  }

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || task.current) return;
    clearTracks();
    const controller = new AbortController();
    task.current = controller;
    setDetail("");
    setProgress(null);
    setPhase("reading");
    window.dispatchEvent(new CustomEvent("trackvocal-usage", { detail: "task_start" }));
    try {
      const result = await splitSong(file, controller.signal, (message) => {
        if (controller.signal.aborted) return;
        setPhase(message.stage);
        setProgress(message.progress);
      });
      if (controller.signal.aborted) return;
      const split = {
        vocals: URL.createObjectURL(new Blob([result.vocals], { type: "audio/wav" })),
        instrumental: URL.createObjectURL(new Blob([result.instrumental], { type: "audio/wav" })),
        filename: file.name.replace(/\.[^.]+$/, ""),
      };
      currentTracks.current = split;
      setTracks(split);
      setPhase("success");
      window.dispatchEvent(new CustomEvent("trackvocal-usage", { detail: "task_complete" }));
    } catch (error) {
      if (controller.signal.aborted) return;
      setPhase("error");
      setDetail(error instanceof UnreadableSong ? t.songReadError : t.songEngineError);
    } finally {
      if (task.current === controller) task.current = null;
    }
  }

  const statusText = {
    idle: detail,
    reading: t.songRead,
    loading: t.songModel,
    splitting: t.songSplit,
    success: "",
    error: detail,
  }[phase];

  return (
    <section className="vocal-tool" id="tool" aria-labelledby="tool-title" data-capability="split-song">
      <h2 id="tool-title">{spec.title}</h2>
      <form onSubmit={start}>
        <div className="vocal-controls">
          <div className="vocal-tool-input">
            <label htmlFor="song-input">{spec.inputs.find(({ id }) => id === "song")?.label ?? t.songChoose}</label>
            <input
              id="song-input"
              data-tool-input="song"
              name="song"
              type="file"
              accept=".mp3,.wav,audio/mpeg,audio/wav"
              aria-describedby="song-formats"
              disabled={busy}
              required
              onChange={(event) => {
                const selected = event.currentTarget.files?.[0] ?? null;
                chooseSong(selected);
                if (selected && !acceptsSong(selected)) event.currentTarget.value = "";
              }}
            />
          </div>
          <button type="submit" data-tool-primary="" data-operation="split-song" disabled={!file || busy}>
            {spec.title}
          </button>
          {busy ? <button type="button" onClick={cancel}>{t.songCancel}</button> : null}
        </div>
      </form>
      <p id="song-formats">{t.songFormats}. {spec.privacyNote}</p>
      <div data-tool-output="" data-state={phase} aria-busy={busy}>
        {statusText ? <p role={phase === "error" ? "alert" : "status"}>{statusText}</p> : null}
        {phase === "loading" || phase === "splitting" ? (
          <progress max={1} value={progress ?? undefined} aria-label={statusText} />
        ) : null}
        {tracks ? (
          <div className="vocal-tracks">
            <Track key={tracks.vocals} url={tracks.vocals} filename={tracks.filename + "-vocals.wav"}
              title={t.vocals} playLabel={t.vocalsPlay} pauseLabel={t.vocalsPause}
              downloadLabel={t.vocalsDownload} playbackError={t.songPlaybackError} />
            <Track key={tracks.instrumental} url={tracks.instrumental} filename={tracks.filename + "-instrumental.wav"}
              title={t.instrumental} playLabel={t.instrumentalPlay} pauseLabel={t.instrumentalPause}
              downloadLabel={t.instrumentalDownload} playbackError={t.songPlaybackError} />
          </div>
        ) : null}
      </div>
    </section>
  );
}

function Track({ url, filename, title, playLabel, pauseLabel, downloadLabel, playbackError }: {
  url: string;
  filename: string;
  title: string;
  playLabel: string;
  pauseLabel: string;
  downloadLabel: string;
  playbackError: string;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState(false);

  async function togglePlayback() {
    if (!audio.current) return;
    if (playing) {
      audio.current.pause();
      return;
    }
    setError(false);
    try {
      await audio.current.play();
    } catch {
      setError(true);
    }
  }

  return (
    <div className="vocal-track">
      <h3>{title}</h3>
      <audio
        src={url}
        ref={audio}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      />
      <div className="vocal-actions">
        <button type="button" onClick={togglePlayback}>{playing ? pauseLabel : playLabel}</button>
        <a href={url} download={filename} onClick={() => window.dispatchEvent(new CustomEvent("trackvocal-usage", { detail: "export" }))}>{downloadLabel}</a>
      </div>
      {error ? <p role="alert">{playbackError}</p> : null}
    </div>
  );
}
