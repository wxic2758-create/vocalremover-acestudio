"use client";

import { useEffect, useRef, useState } from "react";

export type Stem = "instrumental" | "vocals";
export type Mix = {
  buffers: Record<Stem | "original", AudioBuffer>;
  urls: Record<Stem, string>;
  filename: string;
};
const stems: Stem[] = ["instrumental", "vocals"];
const title = { instrumental: "Instrumental", vocals: "Vocals" };
const time = (value: number) =>
  Math.floor(value / 60) + ":" + String(Math.floor(value % 60)).padStart(2, "0");

function Envelope({ buffer }: { buffer: AudioBuffer }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
    ctx.clearRect(0, 0, 800, 56);
    ctx.fillStyle = "#8eae9f";
    for (let x = 0; x < 400; x++) {
      const start = Math.floor((x * buffer.length) / 400);
      const end = Math.floor(((x + 1) * buffer.length) / 400);
      let peak = 0;
      for (const channel of channels)
        for (let i = start; i < end; i++) peak = Math.max(peak, Math.abs(channel[i]));
      ctx.fillRect(x * 2, 28 - 28 * peak, 1.6, 56 * peak);
    }
  }, [buffer]);
  return <canvas ref={canvas} width="800" height="56" aria-hidden="true" />;
}

export function StemMixer({ mix, primary }: { mix: Mix; primary: Stem }) {
  const [solo, setSolo] = useState<Stem | null>(primary);
  const [muted, setMuted] = useState({ instrumental: false, vocals: false });
  const [volume, setVolume] = useState({ instrumental: 1, vocals: 1 });
  const [original, setOriginal] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [error, setError] = useState("");
  const context = useRef<AudioContext | null>(null);
  const nodes = useRef<AudioBufferSourceNode[]>([]);
  const gains = useRef<Partial<Record<Stem | "original", GainNode>>>({});
  const offset = useRef(0);
  const startTime = useRef(0);
  const generation = useRef(0);
  const duration = mix.buffers.original.duration;
  function level(key: Stem | "original") {
    if (key === "original") return Number(original);
    return original || muted[key] || (solo && solo !== key) ? 0 : volume[key];
  }
  useEffect(() => {
    for (const key of [...stems, "original"] as const) {
      const gain = gains.current[key];
      if (gain) gain.gain.setTargetAtTime(level(key), gain.context.currentTime, 0.006);
    }
  }, [original, muted, solo, volume]);
  function stop() {
    generation.current++;
    for (const node of nodes.current) {
      node.stop();
      node.disconnect();
    }
    for (const gain of Object.values(gains.current)) gain.disconnect();
    nodes.current = [];
    gains.current = {};
  }
  useEffect(
    () => () => {
      stop();
      void context.current?.close();
    },
    [],
  );
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    function update() {
      const now = Math.min(duration, Math.max(0, (context.current?.currentTime ?? 0) - startTime.current));
      offset.current = now;
      setPosition(now);
      if (now >= duration) {
        stop();
        setPlaying(false);
      } else frame = requestAnimationFrame(update);
    }
    frame = requestAnimationFrame(update);
    return () => cancelAnimationFrame(frame);
  }, [playing, duration]);
  async function play(from: number) {
    stop();
    const id = generation.current;
    try {
      const ctx = (context.current ??= new AudioContext());
      await ctx.resume();
      if (id !== generation.current) return;
      const when = ctx.currentTime + 0.02;
      startTime.current = when - from;
      for (const key of [...stems, "original"] as const) {
        const node = ctx.createBufferSource();
        node.buffer = mix.buffers[key];
        const gain = ctx.createGain();
        gain.gain.value = level(key);
        node.connect(gain).connect(ctx.destination);
        gains.current[key] = gain;
        nodes.current.push(node);
        node.start(when, from);
      }
      setPlaying(true);
      setError("");
    } catch {
      if (id !== generation.current) return;
      stop();
      setPlaying(false);
      setError("Playback could not start. Try playing again.");
    }
  }
  function seek(value: number) {
    offset.current = value;
    setPosition(value);
    if (playing && value < duration) void play(value);
    else if (playing) {
      stop();
      setPlaying(false);
    }
  }
  return (
    <section className="studio-mixer" aria-label="Result mixer">
      <div className="mix-transport">
        <button
          type="button"
          onClick={() => {
            if (playing) {
              stop();
              setPlaying(false);
            } else void play(offset.current >= duration ? 0 : offset.current);
          }}
        >
          {playing ? "Pause" : "Play mix"}
        </button>
        <output>
          {time(position)} / {time(duration)}
        </output>
        <button type="button" aria-pressed={original} onClick={() => setOriginal(!original)}>
          Compare original
        </button>
      </div>
      <label className="mix-timeline">
        Timeline
        <Envelope buffer={mix.buffers.original} />
        <input
          aria-label="Playback position"
          type="range"
          min={0}
          max={duration}
          step="0.01"
          value={position}
          onChange={(e) => seek(Number(e.target.value))}
        />
      </label>
      {stems.map((key) => (
        <div className="mix-strip" key={key}>
          <strong>{title[key]}</strong>
          <div className="mix-buttons">
            <button
              aria-label={"Mute " + key}
              aria-pressed={muted[key]}
              onClick={() => setMuted({ ...muted, [key]: !muted[key] })}
            >
              Mute
            </button>
            <button
              aria-label={"Solo " + key}
              aria-pressed={solo === key}
              onClick={() => setSolo(solo === key ? null : key)}
            >
              Solo
            </button>
          </div>
          <label>
            Volume{" "}
            <input
              type="range"
              aria-label={title[key] + " volume"}
              min="0"
              max="1"
              step=".01"
              value={volume[key]}
              onChange={(e) => setVolume({ ...volume, [key]: Number(e.target.value) })}
            />
          </label>
          <a
            href={mix.urls[key]}
            aria-label={"Download " + key + " WAV"}
            download={mix.filename + "-" + key + ".wav"}
            onClick={() => window.dispatchEvent(new CustomEvent("trackvocal-usage", { detail: "export" }))}
          >
            ↓ WAV
          </a>
        </div>
      ))}
      <p>Downloads contain the full isolated tracks at their original export level.</p>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
