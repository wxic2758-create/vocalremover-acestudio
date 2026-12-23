import assert from "node:assert/strict";
import test from "node:test";
import {
  analyzePitch,
  applyPitchCorrection,
  hzToMidi,
  midiToHz,
  NOTE_NAMES,
  snapMidiToScale,
} from "../lib/pitch-correction.ts";
import {
  ENHANCER_PRESETS,
  enhanceVocal,
  fftRadix2,
} from "../lib/vocal-enhancer.ts";
import { encodeWavPcm16 } from "../lib/wav-encode.ts";

/**
 * Generate a realistic vocal-like harmonic tone with formant shaping (3 vowel formants)
 * and controlled pitch trajectory (for testing pitch convergence and duration preservation).
 */
function synthesizeVocalPhrase(
  notes: Array<{ midi: number; durationSec: number }>,
  sampleRate = 44_100,
): Float32Array {
  const totalSamples = notes.reduce((sum, n) => sum + Math.round(n.durationSec * sampleRate), 0);
  const out = new Float32Array(totalSamples);
  let phase = 0;
  let offset = 0;
  // Vowel /a/ formant peaks around 750 Hz, 1250 Hz, 2650 Hz.
  const formants = [
    { f: 750, bw: 110, gain: 1.0 },
    { f: 1250, bw: 160, gain: 0.65 },
    { f: 2650, bw: 240, gain: 0.35 },
  ];

  for (const note of notes) {
    const count = Math.round(note.durationSec * sampleRate);
    const freq = midiToHz(note.midi);
    for (let i = 0; i < count; i++) {
      // Smooth 20ms attack/release envelope per note to mimic real singing articulation.
      const env = Math.min(1, i / (sampleRate * 0.02), (count - 1 - i) / (sampleRate * 0.02));
      let sample = 0;
      const maxHarm = Math.min(18, Math.floor((sampleRate * 0.42) / freq));
      for (let h = 1; h <= maxHarm; h++) {
        const hf = h * freq;
        let formantWeight = 0.08 / h;
        for (const fm of formants) {
          const d = (hf - fm.f) / fm.bw;
          formantWeight += fm.gain / (1 + d * d);
        }
        sample += (formantWeight / Math.pow(h, 0.45)) * Math.sin(h * phase);
      }
      out[offset + i] = sample * env * 0.22;
      phase += (2 * Math.PI * freq) / sampleRate;
      if (phase > 2 * Math.PI * 1000) phase -= 2 * Math.PI * 1000;
    }
    offset += count;
  }
  return out;
}

/** Measure fundamental frequency error (cents to nearest C major note) across voiced middle frames. */
function measureMedianCentsError(
  signal: Float32Array,
  sampleRate: number,
  key: number,
  scale: "major" | "minor" | "chromatic",
): { medianCents: number; avgCents: number; voicedFrames: number } {
  const analysis = analyzePitch([signal], sampleRate);
  const errors: number[] = [];
  for (const f of analysis.frames) {
    if (!f.voiced || f.midi <= 0) continue;
    const target = snapMidiToScale(f.midi, key, scale);
    errors.push(Math.abs(f.midi - target) * 100);
  }
  errors.sort((a, b) => a - b);
  return {
    medianCents: errors.length ? errors[errors.length >> 1] : 999,
    avgCents: errors.length ? errors.reduce((a, b) => a + b, 0) / errors.length : 999,
    voicedFrames: errors.length,
  };
}

test("pitch correction converges +40 cent sharp and -38 cent flat notes onto scale while preserving exact duration", () => {
  const sr = 44_100;
  // C major phrase (C4, E4, G4, A4) intentionally sung +40 cents sharp / -38 cents flat.
  const phrase = synthesizeVocalPhrase(
    [
      { midi: 60.4, durationSec: 0.65 }, // C4 +40 cents sharp
      { midi: 63.62, durationSec: 0.65 }, // E4 -38 cents flat
      { midi: 67.42, durationSec: 0.65 }, // G4 +42 cents sharp
      { midi: 68.6, durationSec: 0.65 }, // A4 -40 cents flat
    ],
    sr,
  );

  const analysis = analyzePitch([phrase], sr);
  assert.ok(analysis.voicedCount > 180, `Expected >180 voiced frames, got ${analysis.voicedCount}`);

  const before = measureMedianCentsError(phrase, sr, 0, "major");
  assert.ok(
    before.medianCents >= 34 && before.medianCents <= 46,
    `Expected input median error ~38-42 cents, got ${before.medianCents.toFixed(1)} cents`,
  );

  // Classic Hard-Tune (instant, 100% amount, 0 humanize)
  const hardResult = applyPitchCorrection([phrase], analysis, {
    key: 0,
    scale: "major",
    retuneSpeed: 100,
    amount: 100,
    humanize: 0,
  });

  // Exact duration preservation (sample-for-sample).
  assert.equal(hardResult.channels[0].length, phrase.length);

  // Re-analyze the actual synthesized waveform with YIN to verify real acoustic pitch convergence!
  const afterHard = measureMedianCentsError(hardResult.channels[0], sr, 0, "major");
  assert.ok(
    afterHard.medianCents < 6,
    `Expected hard-tuned output median error < 6 cents, got ${afterHard.medianCents.toFixed(2)} cents`,
  );
  assert.ok(
    afterHard.avgCents < 12,
    `Expected hard-tuned output avg error < 12 cents, got ${afterHard.avgCents.toFixed(2)} cents`,
  );

  // Natural Studio mode also converges strongly while keeping natural glide.
  const naturalResult = applyPitchCorrection([phrase], analysis, {
    key: 0,
    scale: "major",
    retuneSpeed: 50,
    amount: 90,
    humanize: 30,
  });
  assert.equal(naturalResult.channels[0].length, phrase.length);
  const afterNatural = measureMedianCentsError(naturalResult.channels[0], sr, 0, "major");
  assert.ok(
    afterNatural.medianCents < 10,
    `Expected natural-tuned output median error < 10 cents, got ${afterNatural.medianCents.toFixed(2)} cents`,
  );
  assert.ok(
    afterNatural.medianCents < before.medianCents * 0.3,
    `Expected >70% pitch error reduction in natural mode`,
  );
});

test("automatic key detector identifies A minor melody accurately", () => {
  const sr = 44_100;
  // A natural minor phrase: A3, C4, D4, E4, G4, A4
  const phrase = synthesizeVocalPhrase(
    [
      { midi: 57, durationSec: 0.45 },
      { midi: 60, durationSec: 0.4 },
      { midi: 62, durationSec: 0.4 },
      { midi: 64, durationSec: 0.5 },
      { midi: 67, durationSec: 0.4 },
      { midi: 69, durationSec: 0.55 },
      { midi: 64, durationSec: 0.45 },
      { midi: 57, durationSec: 0.6 },
    ],
    sr,
  );
  const analysis = analyzePitch([phrase], sr);
  assert.equal(
    NOTE_NAMES[analysis.detectedKey],
    "A",
    `Expected detected key A, got ${NOTE_NAMES[analysis.detectedKey]} ${analysis.detectedScale}`,
  );
  assert.equal(analysis.detectedScale, "minor");
});

test("FFT round-trip is numerically exact", () => {
  const n = 256;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = Math.sin(0.17 * i) + 0.4 * Math.cos(0.63 * i);
  const orig = Float64Array.from(re);
  fftRadix2(re, im, false);
  fftRadix2(re, im, true);
  let maxErr = 0;
  for (let i = 0; i < n; i++) maxErr = Math.max(maxErr, Math.abs(re[i] - orig[i]));
  assert.ok(maxErr < 1e-11, `FFT roundtrip error too high: ${maxErr}`);
});

test("vocal enhancer significantly improves SNR, cuts 60 Hz rumble, boosts presence and avoids clipping", () => {
  const sr = 44_100;
  // 3.6 seconds: 0.8s room noise + 1.4s voiced singing + 0.6s room noise + 0.8s voiced singing.
  const voice1 = synthesizeVocalPhrase(
    [
      { midi: 60, durationSec: 0.7 },
      { midi: 64, durationSec: 0.7 },
    ],
    sr,
  );
  const voice2 = synthesizeVocalPhrase([{ midi: 67, durationSec: 0.8 }], sr);
  const total = Math.round(3.6 * sr);
  const noisy = new Float32Array(total);
  const cleanRef = new Float32Array(total);

  // Deterministic PRNG for reproducible white/pink background hiss + 60 Hz AC hum.
  let seed = 1337;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff - 0.5;
  };
  let pink = 0;
  for (let i = 0; i < total; i++) {
    const white = nextRand();
    pink = 0.88 * pink + 0.12 * white;
    const hum = 0.045 * Math.sin((2 * Math.PI * 60 * i) / sr);
    const hiss = 0.032 * pink + 0.014 * white;
    noisy[i] = hum + hiss;
  }
  const p1 = Math.round(0.8 * sr);
  const p2 = Math.round(2.8 * sr);
  for (let i = 0; i < voice1.length; i++) {
    noisy[p1 + i] += voice1[i];
    cleanRef[p1 + i] = voice1[i];
  }
  for (let i = 0; i < voice2.length && p2 + i < total; i++) {
    noisy[p2 + i] += voice2[i];
    cleanRef[p2 + i] = voice2[i];
  }

  const enhanced = enhanceVocal([noisy], sr, ENHANCER_PRESETS.studio.params);
  const out = enhanced.channels[0];
  assert.equal(out.length, noisy.length);

  // Measure SNR in pause (0.1s..0.7s) vs active speech (0.9s..2.1s).
  const rmsRange = (buf: Float32Array, t0: number, t1: number) => {
    const a = Math.round(t0 * sr);
    const b = Math.round(t1 * sr);
    let s = 0;
    for (let i = a; i < b; i++) s += buf[i] * buf[i];
    return Math.sqrt(s / (b - a));
  };

  const snrBefore = 20 * Math.log10(rmsRange(noisy, 0.9, 2.1) / rmsRange(noisy, 0.1, 0.7));
  const snrAfter = 20 * Math.log10(rmsRange(out, 0.9, 2.1) / rmsRange(out, 0.1, 0.7));
  const snrGain = snrAfter - snrBefore;

  assert.ok(
    snrGain > 10,
    `Expected SNR improvement > 10 dB, got +${snrGain.toFixed(2)} dB (before ${snrBefore.toFixed(1)} dB -> after ${snrAfter.toFixed(1)} dB)`,
  );

  // Verify 60 Hz rumble energy dropped substantially relative to 3.2 kHz presence band.
  const lowIdx = 0; // ~60-80 Hz band
  const presenceIdx = enhanced.metrics.bandFreqs.findIndex((f) => f >= 2500);
  assert.ok(presenceIdx > 0);
  const lowDelta = enhanced.metrics.spectrumAfterDb[lowIdx] - enhanced.metrics.spectrumBeforeDb[lowIdx];
  const presDelta = enhanced.metrics.spectrumAfterDb[presenceIdx] - enhanced.metrics.spectrumBeforeDb[presenceIdx];
  assert.ok(
    presDelta - lowDelta > 12,
    `Expected rumble cut + presence boost tilt > 12 dB, got ${(presDelta - lowDelta).toFixed(1)} dB`,
  );

  // Verify true peak stays safely below 0 dBFS (no clipping).
  assert.ok(enhanced.metrics.peakAfterDb < -0.5, `Peak exceeded limiter ceiling: ${enhanced.metrics.peakAfterDb} dBFS`);

  // Verify WAV encoder outputs valid RIFF PCM16 blob matching exact frame count.
  const wav = encodeWavPcm16(enhanced.channels, sr);
  assert.equal(wav.size, 44 + out.length * 2);
});
