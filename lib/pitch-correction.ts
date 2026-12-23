// Pure TypeScript monophonic vocal pitch detection (YIN) + formant-preserving TD-PSOLA pitch correction.
// Runs identically in Node.js (for automated verification) and in browsers (zero DOM dependencies).

export type MusicalScale = "major" | "minor" | "chromatic";

export const NOTE_NAMES = [
  "C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B",
] as const;

export const SCALE_INTERVALS: Record<MusicalScale, readonly number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
};

// Krumhansl-Schmuckler tonal hierarchy weights for automatic key/scale detection.
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

export type PitchCorrectionParams = {
  key: number; // 0..11 (C..B)
  scale: MusicalScale;
  retuneSpeed: number; // 0 (slow/natural) .. 100 (instant hard-tune)
  amount: number; // 0..100 (% correction strength)
  humanize: number; // 0..100 (% natural vibrato / micro-inflection preservation)
};

export type PitchPresetId = "natural" | "pop" | "hard" | "gentle";

export const PITCH_PRESETS: Record<
  PitchPresetId,
  { label: string; tagline: string; params: Pick<PitchCorrectionParams, "retuneSpeed" | "amount" | "humanize"> }
> = {
  natural: {
    label: "Natural Studio",
    tagline: "Smooth, transparent correction that keeps vocal warmth",
    params: { retuneSpeed: 48, amount: 85, humanize: 45 },
  },
  pop: {
    label: "Tight Pop Vocal",
    tagline: "Polished, modern chart-ready intonation",
    params: { retuneSpeed: 74, amount: 94, humanize: 20 },
  },
  hard: {
    label: "Classic Hard-Tune",
    tagline: "Instant zero-glide robotic step transitions",
    params: { retuneSpeed: 100, amount: 100, humanize: 0 },
  },
  gentle: {
    label: "Gentle Touch",
    tagline: "Light nudge on drifted notes while keeping full expression",
    params: { retuneSpeed: 28, amount: 65, humanize: 70 },
  },
};

export type PitchFrame = {
  time: number; // seconds (center of frame)
  sample: number; // center sample index
  f0: number; // detected Hz (0 if unvoiced)
  midi: number; // detected fractional MIDI note (0 if unvoiced)
  voiced: boolean;
  confidence: number; // 0..1
  rms: number;
};

export type PitchCurvePoint = {
  time: number;
  origMidi: number; // 0 if unvoiced
  targetMidi: number; // 0 if unvoiced
  voiced: boolean;
  confidence: number;
};

export type PitchAnalysis = {
  sampleRate: number;
  length: number;
  hopSize: number;
  frameSize: number;
  frames: PitchFrame[];
  detectedKey: number;
  detectedScale: Exclude<MusicalScale, "chromatic">;
  keyConfidence: number;
  voicedCount: number;
  minMidi: number;
  maxMidi: number;
};

export type PitchCorrectionResult = {
  channels: Float32Array[];
  sampleRate: number;
  curve: PitchCurvePoint[];
  avgCentsBefore: number;
  avgCentsAfter: number;
  medianCentsBefore: number;
  medianCentsAfter: number;
  voicedFrames: number;
};

export function hzToMidi(hz: number): number {
  if (hz <= 0) return 0;
  return 69 + 12 * Math.log2(hz / 440);
}

export function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function midiToNoteLabel(midi: number): string {
  const rounded = Math.round(midi);
  const note = NOTE_NAMES[((rounded % 12) + 12) % 12];
  const octave = Math.floor(rounded / 12) - 1;
  return `${note}${octave}`;
}

export function isPitchClassInScale(pitchClass: number, key: number, scale: MusicalScale): boolean {
  const pc = ((pitchClass % 12) + 12) % 12;
  const rel = ((pc - key) % 12 + 12) % 12;
  return SCALE_INTERVALS[scale].includes(rel);
}

/** Find the nearest MIDI integer belonging to (key, scale) for a continuous MIDI note. */
export function snapMidiToScale(
  midi: number,
  key: number,
  scale: MusicalScale,
  prevSnapped?: number,
  hysteresisCents = 0,
): number {
  const intervals = SCALE_INTERVALS[scale];
  const baseOctave = Math.floor(midi / 12) * 12;
  let best = Math.round(midi);
  let bestDist = Infinity;

  for (let oct = baseOctave - 12; oct <= baseOctave + 12; oct += 12) {
    for (let i = 0; i < intervals.length; i++) {
      const candidate = oct + ((key + intervals[i]) % 12);
      const dist = Math.abs(midi - candidate);
      if (dist < bestDist) {
        bestDist = dist;
        best = candidate;
      }
    }
  }

  if (
    prevSnapped !== undefined &&
    hysteresisCents > 0 &&
    best !== prevSnapped &&
    isPitchClassInScale(prevSnapped, key, scale)
  ) {
    const prevDist = Math.abs(midi - prevSnapped);
    // Stay on previous note unless the new note is clearly closer by hysteresis margin.
    if (prevDist - bestDist < hysteresisCents / 100) {
      return prevSnapped;
    }
  }
  return best;
}

function toMono(channels: readonly Float32Array[]): Float32Array {
  const len = channels[0].length;
  if (channels.length === 1) return channels[0];
  const mono = new Float32Array(len);
  const c0 = channels[0];
  const c1 = channels[1];
  for (let i = 0; i < len; i++) {
    mono[i] = 0.5 * (c0[i] + c1[i]);
  }
  return mono;
}

/**
 * Simple 2nd-order Butterworth low-pass filter to clean up high-frequency sibilance
 * and upper harmonics during pitch-mark peak alignment.
 */
function lowpassFilter(signal: Float32Array, sampleRate: number, cutoffHz: number): Float32Array {
  const w0 = (2 * Math.PI * cutoffHz) / sampleRate;
  const cosW0 = Math.cos(w0);
  const alpha = Math.sin(w0) / Math.SQRT2;
  const b0 = (1 - cosW0) * 0.5;
  const b1 = 1 - cosW0;
  const b2 = (1 - cosW0) * 0.5;
  const a0 = 1 + alpha;
  const a1 = -2 * cosW0;
  const a2 = 1 - alpha;

  const nb0 = b0 / a0;
  const nb1 = b1 / a0;
  const nb2 = b2 / a0;
  const na1 = a1 / a0;
  const na2 = a2 / a0;

  const out = new Float32Array(signal.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < signal.length; i++) {
    const x0 = signal[i];
    const y0 = nb0 * x0 + nb1 * x1 + nb2 * x2 - na1 * y1 - na2 * y2;
    out[i] = y0;
    x2 = x1; x1 = x0;
    y2 = y1; y1 = y0;
  }
  return out;
}

/**
 * Analyze monophonic vocal pitch contour using the YIN algorithm with
 * cumulative mean normalized difference (CMNDF) and parabolic interpolation.
 */
export function analyzePitch(
  channels: readonly Float32Array[],
  sampleRate: number,
  options?: { minHz?: number; maxHz?: number; hopSize?: number; frameSize?: number },
): PitchAnalysis {
  const mono = toMono(channels);
  const length = mono.length;
  const minHz = options?.minHz ?? 75;
  const maxHz = options?.maxHz ?? 1050;
  const frameSize = options?.frameSize ?? (sampleRate >= 40000 ? 2048 : 1024);
  const hopSize = options?.hopSize ?? (sampleRate >= 40000 ? 384 : 192);
  const halfFrame = frameSize >> 1;
  const yinStride = sampleRate >= 40000 ? 2 : 1;

  const minTau = Math.max(2, Math.floor(sampleRate / maxHz));
  const maxTau = Math.min(halfFrame - 2, Math.ceil(sampleRate / minHz));

  // Global peak RMS to establish an adaptive silence floor.
  let globalMaxAbs = 0;
  for (let i = 0; i < length; i++) {
    const a = Math.abs(mono[i]);
    if (a > globalMaxAbs) globalMaxAbs = a;
  }
  const rmsGate = Math.max(0.004, globalMaxAbs * 0.025);

  const diff = new Float32Array(maxTau + 2);
  const cmndf = new Float32Array(maxTau + 2);
  const frames: PitchFrame[] = [];

  for (let start = 0; start + frameSize <= length; start += hopSize) {
    const center = start + halfFrame;
    const time = center / sampleRate;

    // Frame RMS and zero-crossing rate (high ZCR = unvoiced fricative / sibilant).
    let sumSq = 0;
    let zc = 0;
    let prev = mono[start];
    for (let i = 0; i < halfFrame; i++) {
      const s = mono[start + i];
      sumSq += s * s;
      if ((s >= 0 && prev < 0) || (s < 0 && prev >= 0)) zc++;
      prev = s;
    }
    const rms = Math.sqrt(sumSq / halfFrame);
    const zcr = zc / halfFrame;

    if (rms < rmsGate || zcr > 0.34) {
      frames.push({ time, sample: center, f0: 0, midi: 0, voiced: false, confidence: 0, rms });
      continue;
    }

    // YIN difference function over integration window W = halfFrame (strided for 2x speed, zero F0 loss).
    diff[0] = 0;
    cmndf[0] = 1;
    let runningSum = 0;
    for (let tau = 1; tau <= maxTau + 1; tau++) {
      let sum = 0;
      for (let j = 0; j < halfFrame; j += yinStride) {
        const d = mono[start + j] - mono[start + j + tau];
        sum += d * d;
      }
      diff[tau] = sum;
      runningSum += sum;
      cmndf[tau] = runningSum > 1e-12 ? (sum * tau) / runningSum : 1;
    }

    // Absolute threshold search (first dip below 0.16, fallback global min below 0.28).
    let tauEstimate = -1;
    for (let tau = minTau; tau <= maxTau; tau++) {
      if (cmndf[tau] < 0.16) {
        while (tau + 1 <= maxTau && cmndf[tau + 1] < cmndf[tau]) {
          tau++;
        }
        tauEstimate = tau;
        break;
      }
    }

    if (tauEstimate === -1) {
      let minVal = 1;
      for (let tau = minTau; tau <= maxTau; tau++) {
        if (cmndf[tau] < minVal) {
          minVal = cmndf[tau];
          tauEstimate = tau;
        }
      }
      if (minVal > 0.28) {
        frames.push({ time, sample: center, f0: 0, midi: 0, voiced: false, confidence: 0, rms });
        continue;
      }
    }

    // Parabolic interpolation around tauEstimate for sub-sample precision.
    let betterTau = tauEstimate;
    if (tauEstimate > 1 && tauEstimate <= maxTau) {
      const s0 = cmndf[tauEstimate - 1];
      const s1 = cmndf[tauEstimate];
      const s2 = cmndf[tauEstimate + 1];
      const denom = 2 * (2 * s1 - s2 - s0);
      if (Math.abs(denom) > 1e-12) {
        const delta = (s2 - s0) / denom;
        if (Math.abs(delta) <= 1) {
          betterTau = tauEstimate + delta;
        }
      }
    }

    const f0 = sampleRate / betterTau;
    const confidence = Math.max(0, Math.min(1, 1 - cmndf[tauEstimate]));
    if (f0 < minHz || f0 > maxHz || confidence < 0.55) {
      frames.push({ time, sample: center, f0: 0, midi: 0, voiced: false, confidence: 0, rms });
      continue;
    }

    frames.push({
      time,
      sample: center,
      f0,
      midi: hzToMidi(f0),
      voiced: true,
      confidence,
      rms,
    });
  }

  // Median filter + isolated-spike cleanup on voiced frames (removes 1-frame glitches & octave flips).
  smoothVoicedFrames(frames);

  const { key: detectedKey, scale: detectedScale, confidence: keyConfidence } = detectKeyAndScale(frames);

  let voicedCount = 0;
  let minMidi = 72;
  let maxMidi = 48;
  for (const f of frames) {
    if (f.voiced) {
      voicedCount++;
      if (f.midi < minMidi) minMidi = f.midi;
      if (f.midi > maxMidi) maxMidi = f.midi;
    }
  }
  if (voicedCount === 0) {
    minMidi = 52;
    maxMidi = 76;
  }

  return {
    sampleRate,
    length,
    hopSize,
    frameSize,
    frames,
    detectedKey,
    detectedScale,
    keyConfidence,
    voicedCount,
    minMidi,
    maxMidi,
  };
}

function smoothVoicedFrames(frames: PitchFrame[]) {
  const n = frames.length;
  if (n < 3) return;

  // Drop isolated single-frame voiced blips (almost always transient artifacts).
  for (let i = 1; i < n - 1; i++) {
    if (frames[i].voiced && !frames[i - 1].voiced && !frames[i + 1].voiced) {
      frames[i].voiced = false;
      frames[i].f0 = 0;
      frames[i].midi = 0;
      frames[i].confidence = 0;
    }
  }

  // 5-frame median filter on MIDI values within voiced islands to remove octave-jump spikes.
  const copy = frames.map((f) => f.midi);
  for (let i = 0; i < n; i++) {
    if (!frames[i].voiced) continue;
    const neighborhood: number[] = [];
    for (let k = Math.max(0, i - 2); k <= Math.min(n - 1, i + 2); k++) {
      if (frames[k].voiced) neighborhood.push(copy[k]);
    }
    if (neighborhood.length >= 3) {
      neighborhood.sort((a, b) => a - b);
      const med = neighborhood[neighborhood.length >> 1];
      // Only replace if outlier (> 1.5 semitones from neighborhood median, e.g. octave error).
      if (Math.abs(frames[i].midi - med) > 1.5) {
        frames[i].midi = med;
        frames[i].f0 = midiToHz(med);
      }
    }
  }
}

export function detectKeyAndScale(frames: readonly PitchFrame[]): {
  key: number;
  scale: Exclude<MusicalScale, "chromatic">;
  confidence: number;
} {
  const hist = new Float64Array(12);
  let totalWeight = 0;

  for (const f of frames) {
    if (!f.voiced || f.midi <= 0) continue;
    const nearest = Math.round(f.midi);
    const pc = ((nearest % 12) + 12) % 12;
    const dist = Math.abs(f.midi - nearest);
    // Weight strongly by energy, voicing confidence, and closeness to a semitone center.
    const w = f.rms * f.confidence * (1 - 0.5 * Math.min(1, dist * 2));
    hist[pc] += w;
    totalWeight += w;
  }

  if (totalWeight <= 1e-9) {
    return { key: 0, scale: "major", confidence: 0 };
  }

  // Normalize histogram.
  for (let i = 0; i < 12; i++) hist[i] /= totalWeight;

  const scoreProfile = (profile: readonly number[], shift: number): number => {
    let meanX = 0;
    let meanY = 0;
    for (let i = 0; i < 12; i++) {
      meanX += hist[(i + shift) % 12];
      meanY += profile[i];
    }
    meanX /= 12;
    meanY /= 12;
    let num = 0;
    let denX = 0;
    let denY = 0;
    for (let i = 0; i < 12; i++) {
      const dx = hist[(i + shift) % 12] - meanX;
      const dy = profile[i] - meanY;
      num += dx * dy;
      denX += dx * dx;
      denY += dy * dy;
    }
    return denX > 1e-12 && denY > 1e-12 ? num / Math.sqrt(denX * denY) : 0;
  };

  let bestKey = 0;
  let bestScale: Exclude<MusicalScale, "chromatic"> = "major";
  let bestScore = -Infinity;
  let secondScore = -Infinity;

  for (let key = 0; key < 12; key++) {
    for (const scale of ["major", "minor"] as const) {
      const profile = scale === "major" ? MAJOR_PROFILE : MINOR_PROFILE;
      // Blend Pearson correlation with direct in-scale mass so diatonic vocal melodies lock cleanly.
      const corr = scoreProfile(profile, key);
      let inScaleMass = 0;
      for (const interval of SCALE_INTERVALS[scale]) {
        inScaleMass += hist[(key + interval) % 12];
      }
      const combined = 0.65 * corr + 0.35 * inScaleMass;
      if (combined > bestScore) {
        secondScore = bestScore;
        bestScore = combined;
        bestKey = key;
        bestScale = scale;
      } else if (combined > secondScore) {
        secondScore = combined;
      }
    }
  }

  const confidence = Math.max(0, Math.min(1, 0.5 + (bestScore - Math.max(0, secondScore)) * 2.5));
  return { key: bestKey, scale: bestScale, confidence };
}

/**
 * Compute target MIDI pitch trajectory from analyzed pitch frames and user settings.
 */
export function computeTargetPitchCurve(
  analysis: PitchAnalysis,
  params: PitchCorrectionParams,
): PitchCurvePoint[] {
  const { frames, hopSize, sampleRate } = analysis;
  const n = frames.length;
  const dt = hopSize / sampleRate; // ~5.8 ms per frame

  const speedNorm = Math.max(0, Math.min(1, params.retuneSpeed / 100));
  const amountNorm = Math.max(0, Math.min(1, params.amount / 100));
  const humanizeNorm = Math.max(0, Math.min(1, params.humanize / 100));

  // Time constant for retune smoothing:
  // retuneSpeed = 100 -> 0 ms (instant hard-tune step)
  // retuneSpeed = 50  -> ~38 ms (natural studio vocal)
  // retuneSpeed = 0   -> ~180 ms (gentle slow glide)
  const tauSec = speedNorm >= 0.98 ? 0 : 0.18 * Math.pow(1 - speedNorm, 2.2);
  const alpha = tauSec <= 1e-4 ? 1 : 1 - Math.exp(-dt / tauSec);
  const hysteresisCents = speedNorm >= 0.9 ? 4 : 18 * (1 - speedNorm * 0.5);

  // Extract local slow-moving pitch baseline (moving average ~110ms) to separate
  // fast natural vibrato / expression from steady pitch drift when Humanize > 0.
  const vibratoRadius = Math.max(2, Math.round(0.06 / dt));
  const slowMidi = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    if (!frames[i].voiced) continue;
    let sum = 0;
    let cnt = 0;
    for (let k = Math.max(0, i - vibratoRadius); k <= Math.min(n - 1, i + vibratoRadius); k++) {
      if (frames[k].voiced && Math.abs(frames[k].midi - frames[i].midi) < 2.2) {
        sum += frames[k].midi;
        cnt++;
      }
    }
    slowMidi[i] = cnt > 0 ? sum / cnt : frames[i].midi;
  }

  const curve: PitchCurvePoint[] = new Array(n);
  let prevSnapped: number | undefined = undefined;
  let smoothedTarget = 0;

  for (let i = 0; i < n; i++) {
    const f = frames[i];
    if (!f.voiced || f.midi <= 0) {
      prevSnapped = undefined;
      smoothedTarget = 0;
      curve[i] = {
        time: f.time,
        origMidi: 0,
        targetMidi: 0,
        voiced: false,
        confidence: 0,
      };
      continue;
    }

    // Snap the baseline pitch to the nearest note in the chosen key & scale.
    const refMidi = humanizeNorm > 0.05 ? slowMidi[i] : f.midi;
    const snapped = snapMidiToScale(refMidi, params.key, params.scale, prevSnapped, hysteresisCents);
    prevSnapped = snapped;

    // Vibrato/micro-expression component (clamped to +-0.65 semitones).
    const vibrato = Math.max(-0.65, Math.min(0.65, f.midi - slowMidi[i]));

    // Desired ideal target note before retune-speed smoothing:
    // Pull original pitch toward snapped note by `amountNorm`, preserving `humanizeNorm` of fast vibrato.
    const fullyTuned = snapped + vibrato * humanizeNorm * 0.85;
    const rawTarget = f.midi + (fullyTuned - f.midi) * amountNorm;

    if (smoothedTarget === 0) {
      // On voiced onset, jump immediately toward rawTarget when retuneSpeed is high,
      // or start blended when slow.
      smoothedTarget = speedNorm >= 0.85 ? rawTarget : f.midi + (rawTarget - f.midi) * Math.max(0.35, alpha);
    } else {
      smoothedTarget = smoothedTarget + alpha * (rawTarget - smoothedTarget);
    }

    // Clamp shift to a sensible musical range (+-5 semitones) to avoid extreme artifacts.
    const delta = Math.max(-5, Math.min(5, smoothedTarget - f.midi));
    curve[i] = {
      time: f.time,
      origMidi: f.midi,
      targetMidi: f.midi + delta,
      voiced: true,
      confidence: f.confidence,
    };
  }

  return curve;
}

/**
 * Locate glottal-cycle pitch marks across the audio using low-pass peak alignment
 * guided by the analyzed F0 trajectory.
 */
function findPitchMarks(
  mono: Float32Array,
  analysis: PitchAnalysis,
): { marks: number[]; periods: number[]; voiced: Uint8Array } {
  const { sampleRate, length, frames, hopSize, frameSize } = analysis;
  const halfFrame = frameSize >> 1;
  const lp = lowpassFilter(mono, sampleRate, 950);

  // Determine dominant polarity of voiced signal so marks consistently lock to the same peak side.
  let posEnergy = 0;
  let negEnergy = 0;
  for (let i = 0; i < length; i += 4) {
    const v = lp[i];
    if (v > 0) posEnergy += v * v;
    else negEnergy += v * v;
  }
  const sign = posEnergy >= negEnergy ? 1 : -1;

  const lookupFrame = (sampleIdx: number): PitchFrame | null => {
    const idx = Math.round((sampleIdx - halfFrame) / hopSize);
    if (idx < 0 || idx >= frames.length) return null;
    return frames[idx];
  };

  const marks: number[] = [];
  const periods: number[] = [];
  const voicedFlags: number[] = [];

  let pos = 0;
  while (pos < length) {
    const frame = lookupFrame(pos);
    if (!frame || !frame.voiced || frame.f0 <= 0) {
      const step = Math.round(sampleRate * 0.01); // 10 ms nominal unvoiced mark spacing
      marks.push(pos);
      periods.push(step);
      voicedFlags.push(0);
      pos += step;
      continue;
    }

    const period = Math.max(
      Math.round(sampleRate / 1100),
      Math.min(Math.round(sampleRate / 65), Math.round(sampleRate / frame.f0)),
    );

    // Search within +-35% of period around current expected mark for the strongest consistent peak.
    const searchRadius = Math.max(2, Math.round(period * 0.35));
    const lo = Math.max(marks.length ? marks[marks.length - 1] + Math.round(period * 0.55) : 0, pos - searchRadius);
    const hi = Math.min(length - 1, pos + searchRadius);

    let bestIdx = Math.min(length - 1, Math.max(0, pos));
    let bestVal = -Infinity;
    for (let i = lo; i <= hi; i++) {
      const v = lp[i] * sign;
      if (v > bestVal) {
        bestVal = v;
        bestIdx = i;
      }
    }

    marks.push(bestIdx);
    periods.push(period);
    voicedFlags.push(1);
    pos = bestIdx + period;
  }

  return { marks, periods, voiced: new Uint8Array(voicedFlags) };
}

/**
 * Synthesize pitch-corrected audio using formant-preserving TD-PSOLA with
 * overlap-add window normalization and smooth voiced/unvoiced crossfading.
 * Exact duration is preserved (`out[ch].length === channels[ch].length`).
 */
export function applyPitchCorrection(
  channels: readonly Float32Array[],
  analysis: PitchAnalysis,
  params: PitchCorrectionParams,
): PitchCorrectionResult {
  const { sampleRate, length, frames, hopSize, frameSize } = analysis;
  const halfFrame = frameSize >> 1;
  const numChannels = channels.length;
  const curve = computeTargetPitchCurve(analysis, params);

  // Measure pitch error stats before & after (in cents to nearest scale note).
  const errorsBefore: number[] = [];
  const errorsAfter: number[] = [];
  for (const pt of curve) {
    if (!pt.voiced || pt.origMidi <= 0) continue;
    const nearestScale = snapMidiToScale(pt.origMidi, params.key, params.scale);
    errorsBefore.push(Math.abs(pt.origMidi - nearestScale) * 100);
    const nearestAfter = snapMidiToScale(pt.targetMidi, params.key, params.scale);
    errorsAfter.push(Math.abs(pt.targetMidi - nearestAfter) * 100);
  }
  const avg = (arr: number[]) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);
  const med = (arr: number[]) => {
    if (!arr.length) return 0;
    const s = [...arr].sort((a, b) => a - b);
    return s[s.length >> 1];
  };

  // Fast bypass when amount === 0 or no voiced frames.
  if (params.amount <= 0 || analysis.voicedCount === 0) {
    return {
      channels: channels.map((c) => new Float32Array(c)),
      sampleRate,
      curve,
      avgCentsBefore: avg(errorsBefore),
      avgCentsAfter: avg(errorsBefore),
      medianCentsBefore: med(errorsBefore),
      medianCentsAfter: med(errorsBefore),
      voicedFrames: errorsBefore.length,
    };
  }

  const mono = toMono(channels);
  const { marks, periods, voiced } = findPitchMarks(mono, analysis);

  // Pre-collect voiced mark indices for O(log M) / monotonic nearest-mark lookup.
  const voicedMarkIdx: number[] = [];
  for (let i = 0; i < marks.length; i++) {
    if (voiced[i]) voicedMarkIdx.push(i);
  }

  const outChannels = Array.from({ length: numChannels }, () => new Float32Array(length));
  const winSum = new Float32Array(length);

  // Build smooth per-sample wet mask (1 on voiced frames needing shift, 0 on unvoiced/silence)
  // with ~10 ms linear ramp so transitions between consonants & vowels never click.
  const wetMask = new Float32Array(length);
  for (let i = 0; i < curve.length; i++) {
    const pt = curve[i];
    if (!pt.voiced || pt.origMidi <= 0) continue;
    const center = frames[i].sample;
    const s0 = Math.max(0, center - (hopSize >> 1));
    const s1 = Math.min(length, center + (hopSize >> 1));
    for (let s = s0; s < s1; s++) wetMask[s] = 1;
  }
  // Smooth wetMask with ~10ms boxcar (two passes -> triangular/raised-cosine-like ramp).
  const rampLen = Math.max(16, Math.round(sampleRate * 0.008));
  const smoothMask = (mask: Float32Array) => {
    const tmp = new Float32Array(mask.length);
    let acc = 0;
    const half = rampLen >> 1;
    for (let i = 0; i < mask.length; i++) {
      const addIdx = i + half;
      const remIdx = i - half - 1;
      if (addIdx < mask.length) acc += mask[addIdx];
      if (remIdx >= 0) acc -= mask[remIdx];
      const count = Math.min(mask.length - 1, i + half) - Math.max(0, i - half) + 1;
      tmp[i] = acc / count;
    }
    return tmp;
  };
  const finalWetMask = smoothMask(smoothMask(wetMask));

  const interpolateCurve = (samplePos: number): { voiced: boolean; origHz: number; targetHz: number } => {
    const fIdx = (samplePos - halfFrame) / hopSize;
    const i0 = Math.max(0, Math.min(curve.length - 1, Math.floor(fIdx)));
    const i1 = Math.min(curve.length - 1, i0 + 1);
    const frac = Math.max(0, Math.min(1, fIdx - i0));
    const c0 = curve[i0];
    const c1 = curve[i1];
    if (c0.voiced && c1.voiced) {
      const origMidi = c0.origMidi + frac * (c1.origMidi - c0.origMidi);
      const targetMidi = c0.targetMidi + frac * (c1.targetMidi - c0.targetMidi);
      return { voiced: true, origHz: midiToHz(origMidi), targetHz: midiToHz(targetMidi) };
    }
    if (c0.voiced) return { voiced: true, origHz: midiToHz(c0.origMidi), targetHz: midiToHz(c0.targetMidi) };
    if (c1.voiced) return { voiced: true, origHz: midiToHz(c1.origMidi), targetHz: midiToHz(c1.targetMidi) };
    return { voiced: false, origHz: 0, targetHz: 0 };
  };

  // TD-PSOLA synthesis loop across the full duration.
  let synPos = 0;
  let searchPtr = 0;

  while (synPos < length) {
    const info = interpolateCurve(synPos);
    if (!info.voiced || info.targetHz <= 0 || voicedMarkIdx.length === 0) {
      synPos += Math.round(sampleRate * 0.008);
      continue;
    }

    const synPeriod = sampleRate / info.targetHz;

    // Advance search pointer to nearest voiced analysis mark to synPos.
    while (
      searchPtr + 1 < voicedMarkIdx.length &&
      Math.abs(marks[voicedMarkIdx[searchPtr + 1]] - synPos) <= Math.abs(marks[voicedMarkIdx[searchPtr]] - synPos)
    ) {
      searchPtr++;
    }
    const markIdx = voicedMarkIdx[searchPtr];
    const anaMark = marks[markIdx];
    const anaPeriod = periods[markIdx];

    // Grain half-width = analysis period (with Hann window of total length 2 * W).
    // When pitching downward significantly, capping W to max(anaPeriod, synPeriod) ensures overlap continuity.
    const W = Math.max(16, Math.round(Math.max(anaPeriod, synPeriod * 0.92)));
    const synCenter = Math.round(synPos);
    const invTwoW = 1 / (2 * W);

    for (let k = -W; k <= W; k++) {
      const dst = synCenter + k;
      if (dst < 0 || dst >= length) continue;
      const src = anaMark + k;
      if (src < 0 || src >= length) continue;
      // Raised-cosine Hann window centered at the pitch mark.
      const w = 0.5 * (1 + Math.cos(Math.PI * (k * 2 * invTwoW)));
      winSum[dst] += w;
      for (let ch = 0; ch < numChannels; ch++) {
        outChannels[ch][dst] += channels[ch][src] * w;
      }
    }

    synPos += synPeriod;
  }

  // Normalize overlap-add energy, crossfade cleanly with dry signal on unvoiced regions, and soft-limit.
  for (let ch = 0; ch < numChannels; ch++) {
    const dry = channels[ch];
    const wet = outChannels[ch];
    for (let i = 0; i < length; i++) {
      const ws = winSum[i];
      const psolaSample = ws > 0.05 ? wet[i] / ws : dry[i];
      const m = finalWetMask[i];
      let sample = m * psolaSample + (1 - m) * dry[i];
      // Soft peak protection above 0.94 (-0.54 dBFS).
      if (sample > 0.94) sample = 0.94 + 0.05 * Math.tanh((sample - 0.94) / 0.05);
      else if (sample < -0.94) sample = -0.94 + 0.05 * Math.tanh((sample + 0.94) / 0.05);
      wet[i] = sample;
    }
  }

  return {
    channels: outChannels,
    sampleRate,
    curve,
    avgCentsBefore: avg(errorsBefore),
    avgCentsAfter: avg(errorsAfter),
    medianCentsBefore: med(errorsBefore),
    medianCentsAfter: med(errorsAfter),
    voicedFrames: errorsBefore.length,
  };
}
