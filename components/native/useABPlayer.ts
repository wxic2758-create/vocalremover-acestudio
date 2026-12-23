"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type ABTrackMap = Record<string, AudioBuffer | null | undefined>;

type ActiveNode = {
  key: string;
  source: AudioBufferSourceNode;
  gain: GainNode;
};

/**
 * Sample-accurate synchronized A/B Web Audio player.
 * Plays all provided tracks in parallel on one AudioContext clock and switches
 * between active keys via smooth 8ms gain crossfades (zero click, zero drift).
 */
export function useABPlayer(activeKey: string, loop = false) {
  const ctxRef = useRef<AudioContext | null>(null);
  const nodesRef = useRef<ActiveNode[]>([]);
  const buffersRef = useRef<ABTrackMap>({});
  const activeKeyRef = useRef(activeKey);
  const loopRef = useRef(loop);
  const serialRef = useRef(0);
  const rafRef = useRef(0);
  const startedAtRef = useRef(0);
  const startOffsetRef = useRef(0);
  const durationRef = useRef(0);
  const cursorRef = useRef(0);

  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [error, setError] = useState("");

  activeKeyRef.current = activeKey;
  loopRef.current = loop;

  // Smooth click-free A/B switch on activeKey change.
  useEffect(() => {
    const ctx = ctxRef.current;
    if (!ctx || !nodesRef.current.length) return;
    const now = ctx.currentTime;
    for (const node of nodesRef.current) {
      const target = node.key === activeKey ? 1 : 0;
      node.gain.gain.cancelScheduledValues(now);
      node.gain.gain.setTargetAtTime(target, now, 0.008);
    }
  }, [activeKey]);

  const stopNodes = useCallback(() => {
    serialRef.current += 1;
    cancelAnimationFrame(rafRef.current);
    for (const { source, gain } of nodesRef.current) {
      source.onended = null;
      try { source.stop(); } catch { /* Already stopped */ }
      try { source.disconnect(); } catch { /* Ignored */ }
      try { gain.disconnect(); } catch { /* Ignored */ }
    }
    nodesRef.current = [];
  }, []);

  useEffect(() => () => {
    stopNodes();
    void ctxRef.current?.close();
    ctxRef.current = null;
  }, [stopNodes]);

  const pause = useCallback(() => {
    stopNodes();
    setPlaying(false);
  }, [stopNodes]);

  const jump = useCallback((sec: number) => {
    const clamped = Math.max(0, Math.min(durationRef.current || sec, sec));
    cursorRef.current = clamped;
    setPosition(clamped);
  }, []);

  const startPlayback = useCallback(async (tracks: ABTrackMap, fromSeconds?: number, overrideKey?: string) => {
    buffersRef.current = tracks;
    const entries = Object.entries(tracks).filter((e): e is [string, AudioBuffer] => Boolean(e[1]));
    if (!entries.length) return;

    const dur = entries[0][1].duration;
    durationRef.current = dur;
    const desiredKey = overrideKey ?? activeKeyRef.current;

    stopNodes();
    const id = serialRef.current;
    const rawStart = fromSeconds !== undefined ? fromSeconds : cursorRef.current;
    const offset = rawStart >= dur - 0.02 || rawStart < 0 ? 0 : rawStart;

    try {
      const ctx = (ctxRef.current ??= new AudioContext());
      if (ctx.state === "suspended") await ctx.resume();
      if (id !== serialRef.current) return;

      const when = ctx.currentTime + 0.016;
      startedAtRef.current = when;
      startOffsetRef.current = offset;

      const isLoop = loopRef.current;
      const created: ActiveNode[] = [];
      for (const [key, buffer] of entries) {
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.loop = isLoop;
        if (isLoop) {
          source.loopStart = 0;
          source.loopEnd = buffer.duration;
        }
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(key === desiredKey ? 1 : 0, when);
        source.connect(gain).connect(ctx.destination);
        if (!created.length && !isLoop) {
          source.onended = () => {
            if (serialRef.current !== id) return;
            stopNodes();
            setPlaying(false);
            cursorRef.current = 0;
            setPosition(0);
          };
        }
        source.start(when, offset);
        created.push({ key, source, gain });
      }

      nodesRef.current = created;
      setError("");
      setPlaying(true);

      const paint = () => {
        if (serialRef.current !== id) return;
        const elapsed = Math.max(0, ctx.currentTime - when);
        const pos = isLoop
          ? (offset + elapsed) % dur
          : Math.min(dur, offset + elapsed);
        cursorRef.current = pos;
        setPosition(pos);
        rafRef.current = requestAnimationFrame(paint);
      };
      paint();
    } catch {
      if (serialRef.current !== id) return;
      pause();
      setError("Playback could not start. Click Play again to resume audio.");
    }
  }, [pause, stopNodes]);

  /** Hot-swap updated buffers while preserving exact playhead if currently playing. */
  const updateBuffers = useCallback((tracks: ABTrackMap) => {
    buffersRef.current = tracks;
    const first = Object.values(tracks).find((b): b is AudioBuffer => Boolean(b));
    if (first) durationRef.current = first.duration;
    if (nodesRef.current.length > 0) {
      void startPlayback(tracks, cursorRef.current);
    }
  }, [startPlayback]);

  const seek = useCallback((sec: number) => {
    const dur = durationRef.current;
    const clamped = Math.max(0, Math.min(dur, sec));
    cursorRef.current = clamped;
    setPosition(clamped);
    if (nodesRef.current.length > 0) {
      void startPlayback(buffersRef.current, clamped);
    }
  }, [startPlayback]);

  return {
    play: startPlayback,
    pause,
    seek,
    jump,
    updateBuffers,
    playing,
    position,
    error,
  };
}
