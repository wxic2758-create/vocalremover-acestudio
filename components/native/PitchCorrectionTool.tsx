"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";
import { Icon } from "./Icons";
import { useABPlayer } from "./useABPlayer";
import { clock } from "../../lib/practice";
import { acceptsSong, decodeSong, MAX_BYTES, UnreadableSong, UnsupportedLength } from "../../lib/split-song";
import {
  analyzePitch,
  applyPitchCorrection,
  isPitchClassInScale,
  midiToNoteLabel,
  NOTE_NAMES,
  PITCH_PRESETS,
  type MusicalScale,
  type PitchAnalysis,
  type PitchCorrectionParams,
  type PitchCorrectionResult,
  type PitchCurvePoint,
  type PitchPresetId,
} from "../../lib/pitch-correction";
import { audioBufferToChannels, channelsToAudioBuffer, encodeWavPcm16 } from "../../lib/wav-encode";
import { clearVocalHandoff, loadVocalHandoff, saveVocalHandoff } from "../../lib/vocal-handoff";

type LoadedAudio = {
  filename: string;
  sourceLabel: string;
  isDemo: boolean;
  buffer: AudioBuffer;
  channels: Float32Array[];
  analysis: PitchAnalysis;
};

type DemoAuditionMode = "original" | "natural" | "hard";

function PitchCanvas({
  curve,
  duration,
  position,
  keyIndex,
  scale,
  minMidi,
  maxMidi,
  showCorrected,
  onSeek,
}: {
  curve: PitchCurvePoint[];
  duration: number;
  position: number;
  keyIndex: number;
  scale: MusicalScale;
  minMidi: number;
  maxMidi: number;
  showCorrected: boolean;
  onSeek: (sec: number) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const draw = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(300, Math.round(rect.width));
      const h = Math.max(150, Math.round(rect.height));
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      const g = canvas.getContext("2d");
      if (!g) return;
      g.scale(dpr, dpr);

      const padLeft = 44;
      const padRight = 12;
      const padTop = 14;
      const padBottom = 18;
      const plotW = w - padLeft - padRight;
      const plotH = h - padTop - padBottom;

      // Background
      g.fillStyle = "#faf9ff";
      g.fillRect(0, 0, w, h);

      // Compute clean display range from 5th..95th percentile of voiced notes so rare
      // breath/subharmonic blips never squash the singing melody into the top third.
      const voicedMidis = curve.filter((pt) => pt.voiced && pt.origMidi > 0).map((pt) => pt.origMidi).sort((a, b) => a - b);
      const pLo = voicedMidis.length > 10 ? voicedMidis[Math.floor(voicedMidis.length * 0.04)] : minMidi;
      const pHi = voicedMidis.length > 10 ? voicedMidis[Math.floor(voicedMidis.length * 0.96)] : maxMidi;
      const lo = Math.floor(pLo) - 2;
      const hi = Math.max(lo + 10, Math.ceil(pHi) + 2);
      const midiToY = (m: number) => padTop + plotH * (1 - (m - lo) / (hi - lo));
      const timeToX = (t: number) => padLeft + (duration > 0 ? (t / duration) * plotW : 0);

      // Draw pitch scale grid rows
      const rowHeight = plotH / (hi - lo);
      g.font = "600 11px Manrope, sans-serif";
      g.textAlign = "right";
      g.textBaseline = "middle";
      let lastLabelY = Infinity;

      for (let m = lo; m <= hi; m++) {
        const y = midiToY(m);
        const inScale = isPitchClassInScale(m, keyIndex, scale);
        if (inScale) {
          g.fillStyle = "rgba(87, 54, 238, 0.055)";
          g.fillRect(padLeft, y - rowHeight * 0.5, plotW, rowHeight);
        }
        g.strokeStyle = inScale ? "rgba(87, 54, 238, 0.22)" : "rgba(23, 22, 28, 0.06)";
        g.lineWidth = inScale ? 1 : 0.75;
        g.beginPath();
        g.moveTo(padLeft, y);
        g.lineTo(w - padRight, y);
        g.stroke();

        // Only draw a note label when there is at least 15px clearance from the previous label.
        if (inScale && Math.abs(y - lastLabelY) >= 15) {
          g.fillStyle = "#565561";
          g.fillText(midiToNoteLabel(m), padLeft - 7, y);
          lastLabelY = y;
        }
      }

      // Draw original detected pitch curve (rose/coral)
      g.lineWidth = 2.1;
      g.strokeStyle = "rgba(217, 72, 114, 0.68)";
      g.setLineDash([4, 3]);
      g.beginPath();
      let drawing = false;
      let prevTime = -1;
      let prevMidi = 0;
      for (const pt of curve) {
        const inView = pt.voiced && pt.origMidi >= lo - 0.5 && pt.origMidi <= hi + 0.5;
        if (!inView || (prevTime >= 0 && (pt.time - prevTime > 0.08 || Math.abs(pt.origMidi - prevMidi) > 6))) {
          drawing = false;
        }
        if (inView) {
          const x = timeToX(pt.time);
          const y = midiToY(pt.origMidi);
          if (!drawing) {
            g.moveTo(x, y);
            drawing = true;
          } else {
            g.lineTo(x, y);
          }
          prevTime = pt.time;
          prevMidi = pt.origMidi;
        }
      }
      g.stroke();
      g.setLineDash([]);

      // Draw corrected target pitch curve (TrackVocal royal purple)
      if (showCorrected) {
        g.lineWidth = 2.8;
        g.strokeStyle = "#5736ee";
        g.beginPath();
        drawing = false;
        prevTime = -1;
        prevMidi = 0;
        for (const pt of curve) {
          const inView = pt.voiced && pt.targetMidi >= lo - 0.5 && pt.targetMidi <= hi + 0.5;
          if (!inView || (prevTime >= 0 && (pt.time - prevTime > 0.08 || Math.abs(pt.targetMidi - prevMidi) > 6))) {
            drawing = false;
          }
          if (inView) {
            const x = timeToX(pt.time);
            const y = midiToY(pt.targetMidi);
            if (!drawing) {
              g.moveTo(x, y);
              drawing = true;
            } else {
              g.lineTo(x, y);
            }
            prevTime = pt.time;
            prevMidi = pt.targetMidi;
          }
        }
        g.stroke();
      }

      // Left axis divider
      g.strokeStyle = "#dfdeda";
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(padLeft, padTop);
      g.lineTo(padLeft, h - padBottom);
      g.stroke();
    };

    draw();
    const obs = new ResizeObserver(draw);
    obs.observe(canvas);
    return () => obs.disconnect();
  }, [curve, duration, keyIndex, scale, minMidi, maxMidi, showCorrected]);

  const pct = duration > 0 ? Math.max(0, Math.min(100, (position / duration) * 100)) : 0;

  return (
    <div className="pitch-canvas-wrap">
      <div className="pitch-canvas-stage">
        <canvas ref={canvasRef} className="pitch-canvas" aria-hidden="true" />
        <div
          className="pitch-playhead"
          style={{ left: `calc(44px + (100% - 56px) * ${pct / 100})` }}
          aria-hidden="true"
        />
        <input
          type="range"
          className="pitch-seek"
          aria-label="Seek vocal playback"
          min={0}
          max={duration || 1}
          step={0.01}
          value={position}
          aria-valuetext={clock(position, true)}
          onChange={(e) => onSeek(Number(e.target.value))}
        />
      </div>
      <div className="pitch-legend">
        <span><i className="swatch-orig" />Original pitch</span>
        <span><i className="swatch-tuned" />Target scale curve ({NOTE_NAMES[keyIndex]} {scale})</span>
      </div>
    </div>
  );
}

/** Lightweight zero-upload instant A/B hero preview card (lazy-loads 236 KB demo on first click). */
function PitchHeroCard({
  onOpenWorkbench,
}: {
  onOpenWorkbench: (preloaded?: LoadedAudio) => void;
}) {
  const [mode, setMode] = useState<DemoAuditionMode>("natural");
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [readyDuration, setReadyDuration] = useState(12);
  const loadedRef = useRef<LoadedAudio | null>(null);
  const buffersRef = useRef<{ original: AudioBuffer; natural: AudioBuffer; hard: AudioBuffer } | null>(null);
  const player = useABPlayer(mode, true);

  async function ensureDemoLoaded(): Promise<{ loaded: LoadedAudio; buffers: { original: AudioBuffer; natural: AudioBuffer; hard: AudioBuffer } }> {
    if (loadedRef.current && buffersRef.current) {
      return { loaded: loadedRef.current, buffers: buffersRef.current };
    }
    setLoading(true);
    setErr("");
    try {
      const res = await fetch("/examples/pitch-demo-vocal.mp3", { credentials: "omit" });
      if (!res.ok) throw new Error("Demo unavailable");
      const bytes = await res.arrayBuffer();
      const buffer = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(bytes);
      const channels = audioBufferToChannels(buffer);
      const analysis = analyzePitch(channels, buffer.sampleRate);
      const nat = applyPitchCorrection(channels, analysis, {
        key: analysis.detectedKey,
        scale: analysis.detectedScale,
        ...PITCH_PRESETS.natural.params,
      });
      const hard = applyPitchCorrection(channels, analysis, {
        key: analysis.detectedKey,
        scale: analysis.detectedScale,
        ...PITCH_PRESETS.hard.params,
      });
      const loaded: LoadedAudio = {
        filename: "I Used To Think (Dry Take)",
        sourceLabel: "Built-in demo vocal",
        isDemo: true,
        buffer,
        channels,
        analysis,
      };
      const buffers = {
        original: buffer,
        natural: channelsToAudioBuffer(nat.channels, buffer.sampleRate),
        hard: channelsToAudioBuffer(hard.channels, buffer.sampleRate),
      };
      loadedRef.current = loaded;
      buffersRef.current = buffers;
      setReadyDuration(buffer.duration);
      return { loaded, buffers };
    } finally {
      setLoading(false);
    }
  }

  async function togglePlay(nextMode?: DemoAuditionMode) {
    const targetMode = nextMode ?? mode;
    if (nextMode) setMode(nextMode);
    if (!nextMode && player.playing) {
      player.pause();
      return;
    }
    try {
      const { buffers } = await ensureDemoLoaded();
      if (!player.playing) {
        await player.play(buffers, undefined, targetMode);
      }
    } catch {
      setErr("Could not load the demo vocal. Check your connection and try again.");
    }
  }

  async function openInStudio() {
    player.pause();
    try {
      const { loaded } = await ensureDemoLoaded();
      onOpenWorkbench(loaded);
    } catch {
      setErr("Could not open the demo vocal.");
    }
  }

  const pct = readyDuration > 0 ? Math.min(100, (player.position / readyDuration) * 100) : 0;

  return (
    <div className="vt-hero-card" aria-label="Instant vocal pitch comparison demo">
      <div className="vt-card-head">
        <button
          type="button"
          className="round-play"
          disabled={loading}
          aria-label={player.playing ? "Pause pitch demo" : "Play pitch demo"}
          onClick={() => void togglePlay()}
        >
          <Icon name={player.playing ? "pause" : "play"} size={20} />
        </button>
        <div className="deck-info">
          <div>
            <strong>I Used To Think</strong>
            <span>G MINOR DEMO</span>
          </div>
          <span className="vt-credit-line">Kara Square · CC BY 3.0 · ±38¢ raw take</span>
        </div>
        <output aria-live="off">
          {clock(player.position)} <span>/ {clock(readyDuration)}</span>
        </output>
      </div>

      {/* Stylized pitch-curve preview that acts as a real interactive scrubber */}
      <div className="vt-mini-pitch" aria-label="Demo playback position">
        <svg viewBox="0 0 360 64" preserveAspectRatio="none" aria-hidden="true">
          {[14, 26, 38, 50].map((y) => (
            <line key={y} x1="0" y1={y} x2="360" y2={y} stroke="#e7e3fb" strokeWidth="1" />
          ))}
          <path
            d="M0 44 C26 48 48 31 74 34 C98 37 118 22 148 25 C178 29 202 18 232 23 C262 28 286 41 316 37 C334 35 348 29 360 31"
            fill="none"
            stroke="rgba(217, 72, 114, 0.55)"
            strokeWidth="2"
            strokeDasharray="4 3"
          />
          <path
            d={
              mode === "hard"
                ? "M0 38 H56 V26 H112 V26 H168 V14 H224 V26 H280 V38 H332 V26 H360"
                : "M0 38 C28 38 42 26 70 26 C100 26 118 26 148 26 C175 26 196 14 226 14 C256 14 276 38 310 38 C332 38 344 26 360 26"
            }
            fill="none"
            stroke={mode === "original" ? "rgba(87,54,238,0.22)" : "#5736ee"}
            strokeWidth="2.6"
          />
        </svg>
        <i className="vt-mini-head" style={{ left: `${pct}%` }} aria-hidden="true" />
        <input
          type="range"
          min={0}
          max={readyDuration}
          step={0.05}
          value={player.position}
          aria-label="Demo pitch playback position"
          onChange={(e) => player.seek(Number(e.target.value))}
        />
      </div>

      <div className="deck-switch vt-3way" role="group" aria-label="Audition pitch mode">
        {([
          ["original", "Original"],
          ["natural", "Natural"],
          ["hard", "Hard-Tune"],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={mode === key}
            onClick={() => void togglePlay(key)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="vt-card-foot">
        <span className="vt-chip-stat">
          {loading
            ? "Analyzing vocal pitch…"
            : mode === "original"
            ? "Dry singing · ~38¢ drift"
            : mode === "natural"
            ? "Natural Studio · ~11¢ error"
            : "Classic Hard-Tune · ~5¢ lock"}
        </span>
        <button type="button" className="demo-link" onClick={() => void openInStudio()} disabled={loading}>
          Open full studio <Icon name="arrow" size={15} />
        </button>
      </div>
      {err && <p role="alert" className="vt-inline-error">{err}</p>}
    </div>
  );
}

export function PitchCorrectionTool({
  h1,
  intro,
  label,
}: {
  h1: string;
  intro: string;
  label: string;
}) {
  const [loaded, setLoaded] = useState<LoadedAudio | null>(null);
  const [loadingText, setLoadingText] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dragging, setDragging] = useState(false);

  const [params, setParams] = useState<PitchCorrectionParams>({
    key: 7, // updated immediately on load to auto-detected key
    scale: "minor",
    ...PITCH_PRESETS.natural.params,
  });
  const [activePreset, setActivePreset] = useState<PitchPresetId | "custom">("natural");
  const [listenMode, setListenMode] = useState<"corrected" | "original">("corrected");
  const [loop, setLoop] = useState(true);
  const [result, setResult] = useState<PitchCorrectionResult | null>(null);
  const [processedBuffer, setProcessedBuffer] = useState<AudioBuffer | null>(null);
  const [busyExport, setBusyExport] = useState(false);

  const pickerRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const debounceRef = useRef<number>(0);

  const player = useABPlayer(listenMode, loop);

  function activateAudio(audio: LoadedAudio, initialNotice = "") {
    player.pause();
    setError("");
    setNotice(initialNotice);
    setLoaded(audio);
    setActivePreset("natural");
    setListenMode("corrected");
    const nextParams: PitchCorrectionParams = {
      key: audio.analysis.detectedKey,
      scale: audio.analysis.detectedScale,
      ...PITCH_PRESETS.natural.params,
    };
    setParams(nextParams);
    const res = applyPitchCorrection(audio.channels, audio.analysis, nextParams);
    const procBuf = channelsToAudioBuffer(res.channels, audio.buffer.sampleRate);
    setResult(res);
    setProcessedBuffer(procBuf);
    player.jump(0);
    requestAnimationFrame(() => headingRef.current?.focus({ preventScroll: true }));
  }

  // Re-synthesize pitch correction smoothly whenever user changes key/scale/sliders.
  useEffect(() => {
    if (!loaded) return;
    window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      const res = applyPitchCorrection(loaded.channels, loaded.analysis, params);
      const procBuf = channelsToAudioBuffer(res.channels, loaded.buffer.sampleRate);
      setResult(res);
      setProcessedBuffer(procBuf);
      player.updateBuffers({ original: loaded.buffer, corrected: procBuf });
    }, 45);
    return () => window.clearTimeout(debounceRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, params]);

  // Check for incoming vocal stem handoff from Vocal Remover / Vocal Enhancer (?handoff=1)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const qs = new URLSearchParams(window.location.search);
    if (qs.get("handoff") !== "1") return;
    let cancelled = false;
    setLoadingText("Loading vocal stem from your session…");
    void (async () => {
      try {
        const record = await loadVocalHandoff();
        if (cancelled) return;
        if (!record) {
          setLoadingText("");
          return;
        }
        const bytes = await record.blob.arrayBuffer();
        const buffer = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(bytes);
        if (cancelled) return;
        const channels = audioBufferToChannels(buffer);
        const analysis = analyzePitch(channels, buffer.sampleRate);
        if (cancelled) return;
        activateAudio(
          {
            filename: record.filename,
            sourceLabel: record.sourceLabel,
            isDemo: false,
            buffer,
            channels,
            analysis,
          },
          `Loaded isolated vocals from ${record.sourceLabel}. Auto-detected key: ${NOTE_NAMES[analysis.detectedKey]} ${analysis.detectedScale}.`,
        );
        // Clean URL query param cleanly without reload
        window.history.replaceState(null, "", window.location.pathname);
        void clearVocalHandoff();
      } catch {
        if (!cancelled) setError("Could not read the handed-off vocal track. Upload a vocal file below.");
      } finally {
        if (!cancelled) setLoadingText("");
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleFile(file: File) {
    if (!acceptsSong(file)) {
      setError("Choose an MP3, WAV, FLAC, or M4A vocal file.");
      return;
    }
    if (!file.size) {
      setError("This file is empty. Choose another recording.");
      return;
    }
    if (file.size > MAX_BYTES) {
      setError("This file exceeds 80 MiB. Choose a shorter recording.");
      return;
    }
    player.pause();
    setError("");
    setLoadingText("Analyzing vocal pitch & detecting musical key…");
    const controller = new AbortController();
    try {
      const buffer = await decodeSong(file, controller.signal);
      const channels = audioBufferToChannels(buffer);
      // Let status text paint before synchronous YIN pass on long files.
      await new Promise<void>((r) => requestAnimationFrame(() => r()));
      const analysis = analyzePitch(channels, buffer.sampleRate);
      activateAudio({
        filename: file.name.replace(/\.[^.]+$/, ""),
        sourceLabel: "Local vocal file",
        isDemo: false,
        buffer,
        channels,
        analysis,
      });
    } catch (e) {
      setError(
        e instanceof UnsupportedLength
          ? "Choose a mono or stereo vocal recording up to 5 minutes long."
          : e instanceof UnreadableSong
          ? "Could not decode this audio file. Try MP3 or PCM WAV."
          : "Could not process this vocal file.",
      );
    } finally {
      setLoadingText("");
    }
  }

  async function openDemo() {
    player.pause();
    setError("");
    setLoadingText("Loading built-in vocal demo & analyzing pitch…");
    try {
      const res = await fetch("/examples/pitch-demo-vocal.mp3", { credentials: "omit" });
      if (!res.ok) throw new Error("Demo unavailable");
      const bytes = await res.arrayBuffer();
      const buffer = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(bytes);
      const channels = audioBufferToChannels(buffer);
      const analysis = analyzePitch(channels, buffer.sampleRate);
      activateAudio({
        filename: "I Used To Think (Dry Take)",
        sourceLabel: "Built-in demo vocal",
        isDemo: true,
        buffer,
        channels,
        analysis,
      });
    } catch {
      setError("Could not load the demo vocal. Check your connection and try again.");
    } finally {
      setLoadingText("");
    }
  }

  function applyPreset(presetId: PitchPresetId) {
    setActivePreset(presetId);
    setListenMode("corrected");
    setParams((prev) => ({ ...prev, ...PITCH_PRESETS[presetId].params }));
  }

  function updateParam<K extends keyof PitchCorrectionParams>(key: K, value: PitchCorrectionParams[K]) {
    if (key === "retuneSpeed" || key === "amount" || key === "humanize") {
      setActivePreset("custom");
    }
    setParams((prev) => ({ ...prev, [key]: value }));
  }

  function togglePlay() {
    if (!loaded || !processedBuffer) return;
    if (player.playing) {
      player.pause();
    } else {
      void player.play({ original: loaded.buffer, corrected: processedBuffer });
    }
  }

  function exportWav() {
    if (!loaded || !result || busyExport) return;
    setBusyExport(true);
    try {
      const wav = encodeWavPcm16(result.channels, result.sampleRate);
      const a = document.createElement("a");
      a.download = `${loaded.filename}-tuned-${NOTE_NAMES[params.key].replace("#", "sharp")}-${params.scale}.wav`;
      a.href = URL.createObjectURL(wav);
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
      setNotice("Tuned stereo 44.1 kHz PCM WAV downloaded.");
    } finally {
      setBusyExport(false);
    }
  }

  async function sendToEnhancer() {
    if (!loaded || !result) return;
    const wav = encodeWavPcm16(result.channels, result.sampleRate);
    const saved = await saveVocalHandoff({
      blob: wav,
      filename: `${loaded.filename}-tuned`,
      sourceLabel: "Vocal Pitch Correction",
      duration: loaded.buffer.duration,
    });
    if (saved) {
      window.location.href = "/vocal-enhancer/?handoff=1";
    } else {
      setError("Your browser blocked local transfer storage. Download the WAV and upload it in Vocal Enhancer.");
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleFile(file);
  }

  const cut = h1.indexOf(". ") + 1;

  return (
    <section
      className={"studio-panel" + (dragging ? " dragging" : "")}
      id="tool"
      aria-label={label}
      data-capability="vocal-pitch-correction"
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }}
      onDrop={onDrop}
    >
      <input
        ref={pickerRef}
        id="pitch-vocal-input"
        type="file"
        hidden
        accept=".mp3,.wav,.flac,.m4a"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleFile(f);
          e.target.value = "";
        }}
      />
      {dragging && <div className="drop-hint"><Icon name="upload" size={36} />Drop your vocal track here</div>}

      {!loaded && !loadingText ? (
        <div className="intro-grid">
          <div className="hero-copy">
            <p className="overline"><Icon name="tune" size={18} />{label}</p>
            <h1 ref={headingRef} tabIndex={-1}>
              {cut ? h1.slice(0, cut) : h1}{" "}
              {cut > 0 && <span>{h1.slice(cut + 1)}</span>}
            </h1>
            <p className="hero-desc">{intro}</p>
            <div className="hero-actions actions">
              <button className="cta" type="button" onClick={() => pickerRef.current?.click()}>
                <Icon name="upload" size={20} />Choose vocal audio
              </button>
              <button className="flat" type="button" onClick={() => void openDemo()}>
                <Icon name="tune" size={18} />Open demo in studio
              </button>
            </div>
            <p className="formats"><span>Or drop a vocal track here · </span>MP3, WAV, FLAC, M4A · up to 5 min · 100% in-browser</p>
            <p className="fine-print"><Icon name="lock" size={15} />Your audio stays on your device</p>
            {error && <p role="alert">{error}</p>}
          </div>
          <PitchHeroCard onOpenWorkbench={(preloaded) => preloaded ? activateAudio(preloaded) : void openDemo()} />
        </div>
      ) : loadingText ? (
        <div className="active-session">
          <div className="setup">
            <div className="preparing">
              <span className="loading-record" aria-hidden="true"><Icon name="disk" size={44} /></span>
              <p role="status">{loadingText}</p>
              <small>Running YIN pitch detection and key estimation locally in your browser.</small>
            </div>
          </div>
        </div>
      ) : loaded && result ? (
        <div className="active-session vt-workbench">
          <div className="session-head">
            <div>
              <p className="overline"><Icon name="tune" size={17} />{loaded.sourceLabel}</p>
              <h1 ref={headingRef} tabIndex={-1} data-clarity-mask="true">{loaded.filename}</h1>
              <p className="file-details">
                {clock(loaded.buffer.duration, true)} · {loaded.buffer.sampleRate} Hz · Auto-detected key:{" "}
                <strong>{NOTE_NAMES[loaded.analysis.detectedKey]} {loaded.analysis.detectedScale}</strong>
              </p>
            </div>
            <div className="actions">
              <button type="button" className="flat" onClick={() => pickerRef.current?.click()}>
                <Icon name="upload" size={16} />{loaded.isDemo ? "Upload your vocal" : "Change file"}
              </button>
              <button
                type="button"
                className="flat"
                onClick={() => {
                  player.pause();
                  setLoaded(null);
                  setResult(null);
                  setProcessedBuffer(null);
                  setNotice("");
                  setError("");
                }}
              >
                <Icon name="x" size={16} />Clear
              </button>
            </div>
          </div>

          <div className="mix-main vt-panel-card">
            {/* Transport + Seamless A/B Switch */}
            <div className="mix-transport vt-transport">
              <button
                type="button"
                className="round-play"
                aria-label={player.playing ? "Pause playback" : "Play vocal"}
                onClick={togglePlay}
              >
                <Icon name={player.playing ? "pause" : "play"} size={22} />
              </button>
              <output aria-live="off">
                {clock(player.position, true)} <span>/ {clock(loaded.buffer.duration, true)}</span>
              </output>

              <div className="vt-ab-switch" role="group" aria-label="A/B audio comparison">
                <button
                  type="button"
                  aria-pressed={listenMode === "original"}
                  onClick={() => setListenMode("original")}
                >
                  Original (Bypass)
                </button>
                <button
                  type="button"
                  aria-pressed={listenMode === "corrected"}
                  onClick={() => setListenMode("corrected")}
                >
                  Tuned Vocal
                </button>
              </div>

              <button
                type="button"
                className="flat vt-loop-btn"
                aria-pressed={loop}
                onClick={() => {
                  const next = !loop;
                  setLoop(next);
                  if (player.playing && processedBuffer) {
                    // Restart seamlessly with updated loop flag
                    setTimeout(() => void player.play({ original: loaded.buffer, corrected: processedBuffer }, player.position), 0);
                  }
                }}
              >
                <Icon name="loop" size={16} />Loop
              </button>
            </div>

            {/* Pitch Curve vs Scale Grid Canvas */}
            <PitchCanvas
              curve={result.curve}
              duration={loaded.buffer.duration}
              position={player.position}
              keyIndex={params.key}
              scale={params.scale}
              minMidi={loaded.analysis.minMidi}
              maxMidi={loaded.analysis.maxMidi}
              showCorrected={listenMode === "corrected"}
              onSeek={(sec) => player.seek(sec)}
            />

            {/* Acoustic Telemetry Pills */}
            <div className="vt-metrics-row" aria-label="Pitch correction measurements">
              <div className="vt-metric-pill">
                <span>Avg pitch offset</span>
                <strong>
                  {Math.round(result.avgCentsBefore)}¢ → {Math.round(result.avgCentsAfter)}¢
                </strong>
              </div>
              <div className="vt-metric-pill">
                <span>Active scale</span>
                <strong>{NOTE_NAMES[params.key]} {params.scale}</strong>
              </div>
              <div className="vt-metric-pill">
                <span>Duration lock</span>
                <strong>{loaded.buffer.duration.toFixed(2)} s (exact)</strong>
              </div>
            </div>

            {/* One-Click Style Presets */}
            <div className="vt-section-block">
              <div className="vt-block-head">
                <h2>Tuning style</h2>
                <small>Switch instantly between transparent studio correction and classic robotic hard-tune.</small>
              </div>
              <div className="vt-preset-grid" role="group" aria-label="Pitch correction presets">
                {(Object.keys(PITCH_PRESETS) as PitchPresetId[]).map((id) => (
                  <button
                    key={id}
                    type="button"
                    className="vt-preset-btn"
                    aria-pressed={activePreset === id}
                    onClick={() => applyPreset(id)}
                  >
                    <strong>{PITCH_PRESETS[id].label}</strong>
                    <span>{PITCH_PRESETS[id].tagline}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Key & Scale Selector */}
            <div className="vt-section-block">
              <div className="vt-block-head">
                <h2>Key &amp; scale</h2>
                <button
                  type="button"
                  className="text-link vt-detect-btn"
                  onClick={() =>
                    setParams((prev) => ({
                      ...prev,
                      key: loaded.analysis.detectedKey,
                      scale: loaded.analysis.detectedScale,
                    }))
                  }
                >
                  Use auto-detected ({NOTE_NAMES[loaded.analysis.detectedKey]} {loaded.analysis.detectedScale})
                </button>
              </div>
              <div className="vt-key-scale-row">
                <div className="vt-key-grid" role="group" aria-label="Musical key">
                  {NOTE_NAMES.map((note, idx) => (
                    <button
                      key={note}
                      type="button"
                      className="vt-note-btn"
                      aria-pressed={params.key === idx}
                      onClick={() => updateParam("key", idx)}
                    >
                      {note}
                    </button>
                  ))}
                </div>
                <div className="vt-scale-switch" role="group" aria-label="Musical scale">
                  {(["major", "minor", "chromatic"] as const).map((sc) => (
                    <button
                      key={sc}
                      type="button"
                      aria-pressed={params.scale === sc}
                      onClick={() => updateParam("scale", sc)}
                    >
                      {sc[0].toUpperCase() + sc.slice(1)}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Precision Sliders */}
            <div className="vt-sliders-grid">
              <label className="vt-slider">
                <div className="vt-slider-top">
                  <span>Retune Speed</span>
                  <output>{params.retuneSpeed >= 95 ? "Instant (Hard)" : params.retuneSpeed <= 30 ? "Slow (Natural)" : `${params.retuneSpeed}%`}</output>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={params.retuneSpeed}
                  onChange={(e) => updateParam("retuneSpeed", Number(e.target.value))}
                />
                <div className="vt-slider-ends"><span>Natural glide</span><span>Classic hard step</span></div>
              </label>

              <label className="vt-slider">
                <div className="vt-slider-top">
                  <span>Correction Amount</span>
                  <output>{params.amount}%</output>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={params.amount}
                  onChange={(e) => updateParam("amount", Number(e.target.value))}
                />
                <div className="vt-slider-ends"><span>Subtle pull</span><span>Full scale lock</span></div>
              </label>

              <label className="vt-slider">
                <div className="vt-slider-top">
                  <span>Humanize</span>
                  <output>{params.humanize}%</output>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={params.humanize}
                  onChange={(e) => updateParam("humanize", Number(e.target.value))}
                />
                <div className="vt-slider-ends"><span>Flat / robotic</span><span>Preserve vibrato</span></div>
              </label>
            </div>

            {/* Export & Workflow Handoff */}
            <div className="mix-options vt-export-bar">
              <button type="button" className="cta" onClick={exportWav} disabled={busyExport}>
                <Icon name="download" size={18} />{busyExport ? "Exporting…" : "Download tuned WAV"}
              </button>
              <button type="button" className="flat" onClick={() => void sendToEnhancer()}>
                <Icon name="sparkles" size={17} />Clean &amp; polish in Vocal Enhancer
              </button>
              <small>44.1 kHz stereo PCM WAV · processed locally with zero upload.</small>
            </div>

            {loaded.isDemo && (
              <div className="song-by">
                <span>Demo vocal · Kara Square (&ldquo;I Used To Think&rdquo;, CC BY 3.0) with ±38¢ drift added for audition.</span>
              </div>
            )}
            {notice && <p role="status" className="mix-notice">{notice}</p>}
            {(error || player.error) && <p role="alert">{error || player.error}</p>}
          </div>
        </div>
      ) : null}
    </section>
  );
}
