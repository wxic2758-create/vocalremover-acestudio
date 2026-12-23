"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";
import { Icon } from "./Icons";
import { Timeline } from "./Timeline";
import { useABPlayer } from "./useABPlayer";
import { clock } from "../../lib/practice";
import { acceptsSong, decodeSong, MAX_BYTES, UnreadableSong, UnsupportedLength } from "../../lib/split-song";
import {
  ENHANCER_PRESETS,
  enhanceVocal,
  type EnhancerPresetId,
  type VocalEnhancerMetrics,
  type VocalEnhancerParams,
  type VocalEnhancerResult,
} from "../../lib/vocal-enhancer";
import { audioBufferToChannels, channelsToAudioBuffer, encodeWavPcm16 } from "../../lib/wav-encode";
import { clearVocalHandoff, loadVocalHandoff, saveVocalHandoff } from "../../lib/vocal-handoff";

type LoadedEnhancerAudio = {
  filename: string;
  sourceLabel: string;
  isDemo: boolean;
  buffer: AudioBuffer;
  channels: Float32Array[];
};

function SpectrumCanvas({
  metrics,
  showEnhanced,
}: {
  metrics: VocalEnhancerMetrics;
  showEnhanced: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const draw = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(280, Math.round(rect.width));
      const h = Math.max(110, Math.round(rect.height));
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      const g = canvas.getContext("2d");
      if (!g) return;
      g.scale(dpr, dpr);

      g.fillStyle = "#faf9ff";
      g.fillRect(0, 0, w, h);

      const padX = 12;
      const padTop = 12;
      const padBottom = 22;
      const plotW = w - padX * 2;
      const plotH = h - padTop - padBottom;
      const n = metrics.bandFreqs.length;
      const colW = plotW / n;

      // Horizontal reference lines
      g.strokeStyle = "rgba(23, 22, 28, 0.07)";
      g.lineWidth = 1;
      for (const frac of [0.25, 0.5, 0.75]) {
        const y = padTop + plotH * frac;
        g.beginPath();
        g.moveTo(padX, y);
        g.lineTo(w - padX, y);
        g.stroke();
      }

      const dbToHeight = (db: number) => {
        const norm = Math.max(0.04, Math.min(1, (db + 84) / 64));
        return norm * plotH;
      };

      for (let i = 0; i < n; i++) {
        const x = padX + i * colW + 2;
        const barW = Math.max(3, colW - 4);
        const hBefore = dbToHeight(metrics.spectrumBeforeDb[i]);
        const hAfter = dbToHeight(metrics.spectrumAfterDb[i]);

        // Original bar (warm neutral)
        g.fillStyle = "rgba(187, 61, 104, 0.28)";
        g.fillRect(x, padTop + plotH - hBefore, barW, hBefore);

        // Enhanced bar (royal purple)
        if (showEnhanced) {
          g.fillStyle = "rgba(87, 54, 238, 0.78)";
          g.fillRect(x + barW * 0.18, padTop + plotH - hAfter, barW * 0.64, hAfter);
        }
      }

      // Frequency axis markers
      g.fillStyle = "#656370";
      g.font = "600 10px Manrope, sans-serif";
      g.textAlign = "center";
      g.textBaseline = "bottom";
      const labels: Array<[number, string]> = [
        [0, "80 Hz"],
        [Math.floor(n * 0.25), "250 Hz"],
        [Math.floor(n * 0.52), "1 kHz"],
        [Math.floor(n * 0.76), "3.5 kHz"],
        [n - 1, "12 kHz"],
      ];
      for (const [idx, text] of labels) {
        const x = padX + (idx + 0.5) * colW;
        g.fillText(text, Math.max(24, Math.min(w - 24, x)), h - 4);
      }
    };

    draw();
    const obs = new ResizeObserver(draw);
    obs.observe(canvas);
    return () => obs.disconnect();
  }, [metrics, showEnhanced]);

  return (
    <div className="vt-spectrum-wrap">
      <canvas ref={canvasRef} className="vt-spectrum-canvas" aria-hidden="true" />
      <div className="pitch-legend">
        <span><i className="swatch-orig" />Original spectrum</span>
        <span><i className="swatch-tuned" />Enhanced EQ &amp; noise profile</span>
      </div>
    </div>
  );
}

/** Lightweight zero-upload instant A/B hero preview card for Vocal Enhancer. */
function EnhancerHeroCard({
  onOpenWorkbench,
}: {
  onOpenWorkbench: (preloaded?: LoadedEnhancerAudio) => void;
}) {
  const [mode, setMode] = useState<"original" | "enhanced">("enhanced");
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [readyDuration, setReadyDuration] = useState(12);
  const [nrDb, setNrDb] = useState<number | null>(null);
  const loadedRef = useRef<LoadedEnhancerAudio | null>(null);
  const buffersRef = useRef<{ original: AudioBuffer; enhanced: AudioBuffer } | null>(null);
  const player = useABPlayer(mode, true);

  async function ensureDemoLoaded() {
    if (loadedRef.current && buffersRef.current) {
      return { loaded: loadedRef.current, buffers: buffersRef.current };
    }
    setLoading(true);
    setErr("");
    try {
      const res = await fetch("/examples/enhancer-demo-vocal.mp3", { credentials: "omit" });
      if (!res.ok) throw new Error("Demo unavailable");
      const bytes = await res.arrayBuffer();
      const buffer = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(bytes);
      const channels = audioBufferToChannels(buffer);
      const enhanced = enhanceVocal(channels, buffer.sampleRate, ENHANCER_PRESETS.studio.params);
      const loaded: LoadedEnhancerAudio = {
        filename: "I Used To Think (Room Mic Take)",
        sourceLabel: "Built-in noisy room demo",
        isDemo: true,
        buffer,
        channels,
      };
      const buffers = {
        original: buffer,
        enhanced: channelsToAudioBuffer(enhanced.channels, buffer.sampleRate),
      };
      loadedRef.current = loaded;
      buffersRef.current = buffers;
      setReadyDuration(buffer.duration);
      setNrDb(Math.round(enhanced.metrics.noiseReductionDb));
      return { loaded, buffers };
    } finally {
      setLoading(false);
    }
  }

  async function togglePlay(nextMode?: "original" | "enhanced") {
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
    <div className="vt-hero-card" aria-label="Instant vocal enhancer A/B demo">
      <div className="vt-card-head">
        <button
          type="button"
          className="round-play"
          disabled={loading}
          aria-label={player.playing ? "Pause enhancer demo" : "Play enhancer demo"}
          onClick={() => void togglePlay()}
        >
          <Icon name={player.playing ? "pause" : "play"} size={20} />
        </button>
        <div className="deck-info">
          <div>
            <strong>Room Mic Take</strong>
            <span>NOISY DEMO</span>
          </div>
          <span className="vt-credit-line">Kara Square · CC BY 3.0 · 60 Hz hum + fan hiss</span>
        </div>
        <output aria-live="off">
          {clock(player.position)} <span>/ {clock(readyDuration)}</span>
        </output>
      </div>

      {/* Interactive waveform / cleanup preview */}
      <div className="vt-mini-pitch" aria-label="Demo playback position">
        <svg viewBox="0 0 360 64" preserveAspectRatio="none" aria-hidden="true">
          {Array.from({ length: 48 }, (_, i) => {
            const x = i * 7.5 + 2;
            const voice = Math.abs(Math.sin(i * 0.42) * Math.cos(i * 0.17));
            const noiseBar = mode === "original" ? 13 : 2.5;
            const h = Math.max(noiseBar, 10 + voice * (mode === "enhanced" ? 44 : 34));
            return (
              <rect
                key={i}
                x={x}
                y={32 - h / 2}
                width="4.5"
                height={h}
                rx="2"
                fill={mode === "enhanced" ? "#5736ee" : "#b85b7a"}
                opacity={i / 48 <= pct / 100 ? 1 : 0.45}
              />
            );
          })}
        </svg>
        <i className="vt-mini-head" style={{ left: `${pct}%` }} aria-hidden="true" />
        <input
          type="range"
          min={0}
          max={readyDuration}
          step={0.05}
          value={player.position}
          aria-label="Enhancer demo playback position"
          onChange={(e) => player.seek(Number(e.target.value))}
        />
      </div>

      <div className="deck-switch" role="group" aria-label="Audition vocal enhancer">
        <button
          type="button"
          aria-pressed={mode === "original"}
          onClick={() => void togglePlay("original")}
        >
          Original (Noisy)
        </button>
        <button
          type="button"
          aria-pressed={mode === "enhanced"}
          onClick={() => void togglePlay("enhanced")}
        >
          Enhanced (Studio)
        </button>
      </div>

      <div className="vt-card-foot">
        <span className="vt-chip-stat">
          {loading
            ? "Running noise cleanup & EQ…"
            : nrDb !== null
            ? `Noise floor reduced by ${nrDb} dB`
            : "Click Play for instant A/B cleanup"}
        </span>
        <button type="button" className="demo-link" onClick={() => void openInStudio()} disabled={loading}>
          Open full studio <Icon name="arrow" size={15} />
        </button>
      </div>
      {err && <p role="alert" className="vt-inline-error">{err}</p>}
    </div>
  );
}

export function VocalEnhancerTool({
  h1,
  intro,
  label,
}: {
  h1: string;
  intro: string;
  label: string;
}) {
  const [loaded, setLoaded] = useState<LoadedEnhancerAudio | null>(null);
  const [loadingText, setLoadingText] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dragging, setDragging] = useState(false);

  const [activePreset, setActivePreset] = useState<EnhancerPresetId | "custom">("studio");
  const [params, setParams] = useState<VocalEnhancerParams>(ENHANCER_PRESETS.studio.params);
  const [listenMode, setListenMode] = useState<"enhanced" | "original">("enhanced");
  const [loop, setLoop] = useState(true);
  const [result, setResult] = useState<VocalEnhancerResult | null>(null);
  const [enhancedBuffer, setEnhancedBuffer] = useState<AudioBuffer | null>(null);
  const [busyExport, setBusyExport] = useState(false);

  const pickerRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const debounceRef = useRef<number>(0);

  const player = useABPlayer(listenMode, loop);

  function activateAudio(audio: LoadedEnhancerAudio, initialNotice = "") {
    player.pause();
    setError("");
    setNotice(initialNotice);
    setLoaded(audio);
    setActivePreset("studio");
    setListenMode("enhanced");
    const initParams = { ...ENHANCER_PRESETS.studio.params };
    setParams(initParams);
    const res = enhanceVocal(audio.channels, audio.buffer.sampleRate, initParams);
    const enhBuf = channelsToAudioBuffer(res.channels, audio.buffer.sampleRate);
    setResult(res);
    setEnhancedBuffer(enhBuf);
    player.jump(0);
    requestAnimationFrame(() => headingRef.current?.focus({ preventScroll: true }));
  }

  // Re-process multi-stage vocal enhancement cleanly when controls change.
  useEffect(() => {
    if (!loaded) return;
    window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      const res = enhanceVocal(loaded.channels, loaded.buffer.sampleRate, params);
      const enhBuf = channelsToAudioBuffer(res.channels, loaded.buffer.sampleRate);
      setResult(res);
      setEnhancedBuffer(enhBuf);
      player.updateBuffers({ original: loaded.buffer, enhanced: enhBuf });
    }, 85);
    return () => window.clearTimeout(debounceRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, params]);

  // Load handed-off vocal stem if arriving from Vocal Remover or Pitch Correction (?handoff=1)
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
        activateAudio(
          {
            filename: record.filename,
            sourceLabel: record.sourceLabel,
            isDemo: false,
            buffer,
            channels,
          },
          `Loaded vocals from ${record.sourceLabel}. Clean Studio Vocal chain applied.`,
        );
        window.history.replaceState(null, "", window.location.pathname);
        void clearVocalHandoff();
      } catch {
        if (!cancelled) setError("Could not read the handed-off vocal track. Upload a recording below.");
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
      setError("This file exceeds 80 MiB. Choose a smaller recording.");
      return;
    }
    player.pause();
    setError("");
    setLoadingText("Running spectral noise cleanup, EQ and dynamics…");
    const controller = new AbortController();
    try {
      const buffer = await decodeSong(file, controller.signal);
      const channels = audioBufferToChannels(buffer);
      await new Promise<void>((r) => requestAnimationFrame(() => r()));
      activateAudio({
        filename: file.name.replace(/\.[^.]+$/, ""),
        sourceLabel: "Local vocal file",
        isDemo: false,
        buffer,
        channels,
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
    setLoadingText("Loading noisy vocal demo & running studio cleanup…");
    try {
      const res = await fetch("/examples/enhancer-demo-vocal.mp3", { credentials: "omit" });
      if (!res.ok) throw new Error("Demo unavailable");
      const bytes = await res.arrayBuffer();
      const buffer = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(bytes);
      const channels = audioBufferToChannels(buffer);
      activateAudio({
        filename: "I Used To Think (Room Mic Take)",
        sourceLabel: "Built-in noisy room demo",
        isDemo: true,
        buffer,
        channels,
      });
    } catch {
      setError("Could not load the demo vocal. Check your connection and try again.");
    } finally {
      setLoadingText("");
    }
  }

  function applyPreset(id: EnhancerPresetId) {
    setActivePreset(id);
    setListenMode("enhanced");
    setParams({ ...ENHANCER_PRESETS[id].params });
  }

  function updateParam<K extends keyof VocalEnhancerParams>(key: K, value: VocalEnhancerParams[K]) {
    setActivePreset("custom");
    setParams((prev) => ({ ...prev, [key]: value }));
  }

  function togglePlay() {
    if (!loaded || !enhancedBuffer) return;
    if (player.playing) {
      player.pause();
    } else {
      void player.play({ original: loaded.buffer, enhanced: enhancedBuffer });
    }
  }

  function exportWav() {
    if (!loaded || !result || busyExport) return;
    setBusyExport(true);
    try {
      const wav = encodeWavPcm16(result.channels, result.sampleRate);
      const a = document.createElement("a");
      a.download = `${loaded.filename}-enhanced.wav`;
      a.href = URL.createObjectURL(wav);
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
      setNotice("Enhanced 44.1 kHz PCM WAV downloaded.");
    } finally {
      setBusyExport(false);
    }
  }

  async function sendToPitchCorrection() {
    if (!loaded || !result) return;
    const wav = encodeWavPcm16(result.channels, result.sampleRate);
    const saved = await saveVocalHandoff({
      blob: wav,
      filename: `${loaded.filename}-enhanced`,
      sourceLabel: "Vocal Enhancer",
      duration: loaded.buffer.duration,
    });
    if (saved) {
      window.location.href = "/vocal-pitch-correction/?handoff=1";
    } else {
      setError("Your browser blocked local transfer storage. Download the WAV and upload it in Pitch Correction.");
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
      data-capability="vocal-enhancer"
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }}
      onDrop={onDrop}
    >
      <input
        ref={pickerRef}
        id="enhancer-vocal-input"
        type="file"
        hidden
        accept=".mp3,.wav,.flac,.m4a"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleFile(f);
          e.target.value = "";
        }}
      />
      {dragging && <div className="drop-hint"><Icon name="upload" size={36} />Drop your vocal recording here</div>}

      {!loaded && !loadingText ? (
        <div className="intro-grid">
          <div className="hero-copy">
            <p className="overline"><Icon name="sparkles" size={18} />{label}</p>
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
                <Icon name="sparkles" size={18} />Open demo in studio
              </button>
            </div>
            <p className="formats"><span>Or drop a voice recording here · </span>MP3, WAV, FLAC, M4A · up to 5 min · 100% in-browser</p>
            <p className="fine-print"><Icon name="lock" size={15} />Your audio stays on your device</p>
            {error && <p role="alert">{error}</p>}
          </div>
          <EnhancerHeroCard onOpenWorkbench={(preloaded) => preloaded ? activateAudio(preloaded) : void openDemo()} />
        </div>
      ) : loadingText ? (
        <div className="active-session">
          <div className="setup">
            <div className="preparing">
              <span className="loading-record" aria-hidden="true"><Icon name="disk" size={44} /></span>
              <p role="status">{loadingText}</p>
              <small>Estimating room noise floor, filtering rumble and balancing vocal dynamics locally.</small>
            </div>
          </div>
        </div>
      ) : loaded && result && enhancedBuffer ? (
        <div className="active-session vt-workbench">
          <div className="session-head">
            <div>
              <p className="overline"><Icon name="sparkles" size={17} />{loaded.sourceLabel}</p>
              <h1 ref={headingRef} tabIndex={-1} data-clarity-mask="true">{loaded.filename}</h1>
              <p className="file-details">
                {clock(loaded.buffer.duration, true)} · {loaded.buffer.sampleRate} Hz ·{" "}
                <strong>{Math.round(result.metrics.noiseReductionDb)} dB</strong> noise floor reduction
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
                  setEnhancedBuffer(null);
                  setNotice("");
                  setError("");
                }}
              >
                <Icon name="x" size={16} />Clear
              </button>
            </div>
          </div>

          <div className="mix-main vt-panel-card">
            {/* Transport + Seamless Bypass A/B */}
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

              <div className="vt-ab-switch" role="group" aria-label="Original vs enhanced bypass">
                <button
                  type="button"
                  aria-pressed={listenMode === "original"}
                  onClick={() => setListenMode("original")}
                >
                  Bypass (Original)
                </button>
                <button
                  type="button"
                  aria-pressed={listenMode === "enhanced"}
                  onClick={() => setListenMode("enhanced")}
                >
                  Enhanced
                </button>
              </div>

              <button
                type="button"
                className="flat vt-loop-btn"
                aria-pressed={loop}
                onClick={() => {
                  const next = !loop;
                  setLoop(next);
                  if (player.playing) {
                    setTimeout(() => void player.play({ original: loaded.buffer, enhanced: enhancedBuffer }, player.position), 0);
                  }
                }}
              >
                <Icon name="loop" size={16} />Loop
              </button>
            </div>

            {/* Interactive Waveform Timeline */}
            <Timeline
              buffer={listenMode === "enhanced" ? enhancedBuffer : loaded.buffer}
              position={player.position}
              range={null}
              seek={(sec) => player.seek(sec)}
              locked={false}
            />

            {/* Before/After Spectral Feedback + Metrics */}
            <SpectrumCanvas metrics={result.metrics} showEnhanced={listenMode === "enhanced"} />

            <div className="vt-metrics-row" aria-label="Enhancer signal measurements">
              <div className="vt-metric-pill">
                <span>Noise floor</span>
                <strong>
                  {result.metrics.noiseFloorBeforeDb.toFixed(0)} dB → {result.metrics.noiseFloorAfterDb.toFixed(0)} dB
                </strong>
              </div>
              <div className="vt-metric-pill">
                <span>Active level</span>
                <strong>{result.metrics.rmsAfterDb.toFixed(1)} dBFS</strong>
              </div>
              <div className="vt-metric-pill">
                <span>Peak limiter</span>
                <strong>{result.metrics.peakAfterDb.toFixed(1)} dBFS</strong>
              </div>
            </div>

            {/* One-Click Scene Presets */}
            <div className="vt-section-block">
              <div className="vt-block-head">
                <h2>Enhancement presets</h2>
                <small>Start from a studio chain tailored to singing, podcasts, or noisy rooms.</small>
              </div>
              <div className="vt-preset-grid" role="group" aria-label="Vocal enhancer presets">
                {(Object.keys(ENHANCER_PRESETS) as EnhancerPresetId[]).map((id) => (
                  <button
                    key={id}
                    type="button"
                    className="vt-preset-btn"
                    aria-pressed={activePreset === id}
                    onClick={() => applyPreset(id)}
                  >
                    <strong>{ENHANCER_PRESETS[id].label}</strong>
                    <span>{ENHANCER_PRESETS[id].tagline}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Fine-Tune Signal Chain Sliders */}
            <div className="vt-sliders-grid vt-sliders-5">
              <label className="vt-slider">
                <div className="vt-slider-top">
                  <span>Noise Reduction</span>
                  <output>{params.noiseReduction}%</output>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={params.noiseReduction}
                  onChange={(e) => updateParam("noiseReduction", Number(e.target.value))}
                />
                <div className="vt-slider-ends"><span>Off</span><span>Deep cleanup</span></div>
              </label>

              <label className="vt-slider">
                <div className="vt-slider-top">
                  <span>Clarity &amp; Air</span>
                  <output>{params.clarity}%</output>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={params.clarity}
                  onChange={(e) => updateParam("clarity", Number(e.target.value))}
                />
                <div className="vt-slider-ends"><span>Natural</span><span>Crisp presence</span></div>
              </label>

              <label className="vt-slider">
                <div className="vt-slider-top">
                  <span>Warmth</span>
                  <output>{params.warmth}%</output>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={params.warmth}
                  onChange={(e) => updateParam("warmth", Number(e.target.value))}
                />
                <div className="vt-slider-ends"><span>Lean</span><span>Rich body</span></div>
              </label>

              <label className="vt-slider">
                <div className="vt-slider-top">
                  <span>De-Esser</span>
                  <output>{params.deEss}%</output>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={params.deEss}
                  onChange={(e) => updateParam("deEss", Number(e.target.value))}
                />
                <div className="vt-slider-ends"><span>Off</span><span>Smooth S-sounds</span></div>
              </label>

              <label className="vt-slider">
                <div className="vt-slider-top">
                  <span>Compression</span>
                  <output>{params.compression}%</output>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={params.compression}
                  onChange={(e) => updateParam("compression", Number(e.target.value))}
                />
                <div className="vt-slider-ends"><span>Dynamic</span><span>Broadcast punch</span></div>
              </label>

              <div className="vt-slider vt-toggle-card">
                <div className="vt-slider-top">
                  <span>Low-Cut Rumble Filter</span>
                  <output>{params.rumbleFilter ? "Active" : "Off"}</output>
                </div>
                <button
                  type="button"
                  className="flat vt-rumble-toggle"
                  aria-pressed={params.rumbleFilter}
                  onClick={() => updateParam("rumbleFilter", !params.rumbleFilter)}
                >
                  {params.rumbleFilter ? "85–110 Hz High-Pass On" : "Rumble Filter Bypassed"}
                </button>
                <div className="vt-slider-ends"><span>Removes mic bumps &amp; 60 Hz hum</span></div>
              </div>
            </div>

            {/* Export & Workflow Handoff */}
            <div className="mix-options vt-export-bar">
              <button type="button" className="cta" onClick={exportWav} disabled={busyExport}>
                <Icon name="download" size={18} />{busyExport ? "Exporting…" : "Download enhanced WAV"}
              </button>
              <button type="button" className="flat" onClick={() => void sendToPitchCorrection()}>
                <Icon name="tune" size={17} />Tune pitch in Pitch Correction
              </button>
              <small>44.1 kHz stereo PCM WAV · processed locally with zero upload.</small>
            </div>

            {loaded.isDemo && (
              <div className="song-by">
                <span>Demo vocal · Kara Square (&ldquo;I Used To Think&rdquo;, CC BY 3.0) with simulated room hum &amp; noise added for A/B audition.</span>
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
