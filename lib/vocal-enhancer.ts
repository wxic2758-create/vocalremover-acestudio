// Pure TypeScript multi-stage vocal noise reduction & studio voice enhancer DSP.
// Signal chain:
//   1. 4th-order Butterworth High-Pass Rumble Filter (85-115 Hz)
//   2. Adaptive STFT Wiener Spectral Noise Reduction (minimum-statistics noise profile) + Soft Pause Expander
//   3. Multi-band Vocal Sculpting EQ (mud cut 240 Hz, warmth 175 Hz, presence 3.2 kHz, air shelf 10.5 kHz)
//   4. Split-band Dynamic De-Esser (7.2 kHz sibilance detector & attenuation)
//   5. Soft-knee Vocal Compressor + Active Loudness Normalization + Soft True-Peak Limiter (-0.8 dBFS)

export type EnhancerPresetId = "studio" | "podcast" | "warm" | "cleanup";

export type VocalEnhancerParams = {
  noiseReduction: number; // 0..100
  clarity: number; // 0..100 (presence + air + mud cleanup)
  warmth: number; // 0..100 (50 = neutral, <50 leaner, >50 fuller chest warmth)
  deEss: number; // 0..100 (sibilance reduction)
  compression: number; // 0..100 (dynamic leveling + broadcast punch)
  rumbleFilter: boolean; // high-pass filter toggle (default true)
};

export const ENHANCER_PRESETS: Record<
  EnhancerPresetId,
  { label: string; tagline: string; params: VocalEnhancerParams }
> = {
  studio: {
    label: "Clean Studio Vocal",
    tagline: "Clear room cleanup, crisp presence and controlled peaks",
    params: {
      noiseReduction: 60,
      clarity: 68,
      warmth: 54,
      deEss: 50,
      compression: 55,
      rumbleFilter: true,
    },
  },
  podcast: {
    label: "Crisp Podcast Voice",
    tagline: "Tighter noise gate, warm radio body and broadcast leveling",
    params: {
      noiseReduction: 76,
      clarity: 74,
      warmth: 68,
      deEss: 62,
      compression: 74,
      rumbleFilter: true,
    },
  },
  warm: {
    label: "Warm Singing",
    tagline: "Gentle cleanup, rich low-mid body and silky top-end air",
    params: {
      noiseReduction: 38,
      clarity: 56,
      warmth: 72,
      deEss: 42,
      compression: 46,
      rumbleFilter: true,
    },
  },
  cleanup: {
    label: "Noise Cleanup",
    tagline: "Focused hum, hiss and bedroom fan removal with minimal coloration",
    params: {
      noiseReduction: 88,
      clarity: 36,
      warmth: 48,
      deEss: 34,
      compression: 30,
      rumbleFilter: true,
    },
  },
};

export type VocalEnhancerMetrics = {
  noiseFloorBeforeDb: number;
  noiseFloorAfterDb: number;
  noiseReductionDb: number;
  rmsBeforeDb: number;
  rmsAfterDb: number;
  peakAfterDb: number;
  bandFreqs: number[];
  spectrumBeforeDb: number[];
  spectrumAfterDb: number[];
};

export type VocalEnhancerResult = {
  channels: Float32Array[];
  sampleRate: number;
  metrics: VocalEnhancerMetrics;
};

type BiquadCoeffs = { b0: number; b1: number; b2: number; a1: number; a2: number };

function designHighpass(fs: number, freq: number, q = Math.SQRT1_2): BiquadCoeffs {
  const w0 = (2 * Math.PI * freq) / fs;
  const c = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: ((1 + c) * 0.5) / a0,
    b1: -(1 + c) / a0,
    b2: ((1 + c) * 0.5) / a0,
    a1: (-2 * c) / a0,
    a2: (1 - alpha) / a0,
  };
}

function designPeaking(fs: number, freq: number, q: number, gainDb: number): BiquadCoeffs {
  const A = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * freq) / fs;
  const c = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha / A;
  return {
    b0: (1 + alpha * A) / a0,
    b1: (-2 * c) / a0,
    b2: (1 - alpha * A) / a0,
    a1: (-2 * c) / a0,
    a2: (1 - alpha / A) / a0,
  };
}

function designHighShelf(fs: number, freq: number, gainDb: number, slope = 0.85): BiquadCoeffs {
  const A = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * freq) / fs;
  const c = Math.cos(w0);
  const s = Math.sin(w0);
  const alpha = (s / 2) * Math.sqrt((A + 1 / A) * (1 / slope - 1) + 2);
  const twoSqrtAAlpha = 2 * Math.sqrt(A) * alpha;
  const a0 = A + 1 - (A - 1) * c + twoSqrtAAlpha;
  return {
    b0: (A * (A + 1 + (A - 1) * c + twoSqrtAAlpha)) / a0,
    b1: (-2 * A * (A - 1 + (A + 1) * c)) / a0,
    b2: (A * (A + 1 + (A - 1) * c - twoSqrtAAlpha)) / a0,
    a1: (2 * (A - 1 - (A + 1) * c)) / a0,
    a2: (A + 1 - (A - 1) * c - twoSqrtAAlpha) / a0,
  };
}

function designBandpass(fs: number, freq: number, q: number): BiquadCoeffs {
  const w0 = (2 * Math.PI * freq) / fs;
  const c = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: alpha / a0,
    b1: 0,
    b2: -alpha / a0,
    a1: (-2 * c) / a0,
    a2: (1 - alpha) / a0,
  };
}

function applyBiquad(input: Float32Array, coeffs: BiquadCoeffs): Float32Array {
  const out = new Float32Array(input.length);
  const { b0, b1, b2, a1, a2 } = coeffs;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x0 = input[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    out[i] = y0;
    x2 = x1; x1 = x0;
    y2 = y1; y1 = y0;
  }
  return out;
}

/** In-place iterative Cooley-Tukey Radix-2 FFT (inverse = true computes IFFT scaled by 1/N). */
export function fftRadix2(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length;
  // Bit-reversal permutation.
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }

  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angle = (sign * 2 * Math.PI) / len;
    const wStepRe = Math.cos(angle);
    const wStepIm = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextWRe = wRe * wStepRe - wIm * wStepIm;
        wIm = wRe * wStepIm + wIm * wStepRe;
        wRe = nextWRe;
      }
    }
  }

  if (inverse) {
    const invN = 1 / n;
    for (let i = 0; i < n; i++) {
      re[i] *= invN;
      im[i] *= invN;
    }
  }
}

/**
 * Adaptive STFT Spectral Noise Suppressor (Wiener / Ephraim-Malah style)
 * using automatic minimum-statistics percentile noise floor estimation.
 */
function spectralDenoiseChannel(
  input: Float32Array,
  strength: number, // 0..1
): Float32Array {
  if (strength <= 0.005) return new Float32Array(input);

  const length = input.length;
  const fftSize = 1024;
  const hopSize = 256;
  const bins = (fftSize >> 1) + 1;

  // Periodic Hann window (COLA at 75% overlap).
  const win = new Float64Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / fftSize));
  }

  const numFrames = Math.max(1, Math.ceil((length + fftSize) / hopSize));
  const frameEnergies = new Float64Array(numFrames);
  const magFrames: Float32Array[] = new Array(numFrames);
  const phaseReFrames: Float32Array[] = new Array(numFrames);
  const phaseImFrames: Float32Array[] = new Array(numFrames);

  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);

  for (let f = 0; f < numFrames; f++) {
    const start = f * hopSize - (fftSize >> 1);
    let energy = 0;
    for (let i = 0; i < fftSize; i++) {
      const idx = start + i;
      const sample = idx >= 0 && idx < length ? input[idx] : 0;
      const wSample = sample * win[i];
      re[i] = wSample;
      im[i] = 0;
      energy += wSample * wSample;
    }
    frameEnergies[f] = energy;
    fftRadix2(re, im, false);

    const mag = new Float32Array(bins);
    const pRe = new Float32Array(bins);
    const pIm = new Float32Array(bins);
    for (let k = 0; k < bins; k++) {
      const r = re[k];
      const m = im[k];
      const amp = Math.hypot(r, m);
      mag[k] = amp;
      if (amp > 1e-12) {
        pRe[k] = r / amp;
        pIm[k] = m / amp;
      }
    }
    magFrames[f] = mag;
    phaseReFrames[f] = pRe;
    phaseImFrames[f] = pIm;
  }

  // Estimate stationary noise power spectrum from the quietest 16% of non-zero frames.
  const order = Array.from({ length: numFrames }, (_, i) => i).filter((i) => frameEnergies[i] > 1e-12);
  order.sort((a, b) => frameEnergies[a] - frameEnergies[b]);
  const noiseCount = Math.max(3, Math.min(order.length, Math.ceil(order.length * 0.16)));

  const noisePower = new Float64Array(bins);
  if (order.length > 0) {
    for (let idx = 0; idx < noiseCount; idx++) {
      const mag = magFrames[order[idx]];
      for (let k = 0; k < bins; k++) {
        noisePower[k] += mag[k] * mag[k];
      }
    }
    for (let k = 0; k < bins; k++) {
      noisePower[k] /= noiseCount;
    }
  }

  // Over-subtraction & musical-noise floor controlled smoothly by strength.
  const overSub = 0.7 + 2.4 * strength;
  const gainFloor = Math.pow(10, (-3 - 25 * strength) / 20); // down to -28 dB at 100%
  const prevGain = new Float64Array(bins).fill(1);
  const smoothGain = new Float64Array(bins);

  const out = new Float32Array(length);
  const norm = new Float32Array(length);

  for (let f = 0; f < numFrames; f++) {
    const mag = magFrames[f];
    const pRe = phaseReFrames[f];
    const pIm = phaseImFrames[f];

    // Compute raw Wiener spectral gain per bin.
    for (let k = 0; k < bins; k++) {
      const p = mag[k] * mag[k];
      const nP = noisePower[k] * overSub;
      const cleanP = Math.max(0, p - nP);
      const wiener = p > 1e-15 ? cleanP / (cleanP + nP + 1e-15) : gainFloor;
      const rawG = Math.max(gainFloor, Math.min(1, Math.pow(wiener, 0.75)));
      // Temporal smoothing (faster attack on speech onset, smooth release to prevent burbling).
      const coeff = rawG > prevGain[k] ? 0.45 : 0.78;
      prevGain[k] = coeff * prevGain[k] + (1 - coeff) * rawG;
    }

    // 3-bin frequency smoothing to eliminate tonal "musical noise" speckles.
    for (let k = 0; k < bins; k++) {
      const left = prevGain[Math.max(0, k - 1)];
      const mid = prevGain[k];
      const right = prevGain[Math.min(bins - 1, k + 1)];
      smoothGain[k] = 0.2 * left + 0.6 * mid + 0.2 * right;
    }

    // Reconstruct Hermitian-symmetric spectrum and inverse FFT.
    for (let k = 0; k < bins; k++) {
      const m = mag[k] * smoothGain[k];
      re[k] = m * pRe[k];
      im[k] = m * pIm[k];
    }
    for (let k = 1; k < bins - 1; k++) {
      re[fftSize - k] = re[k];
      im[fftSize - k] = -im[k];
    }
    fftRadix2(re, im, true);

    const start = f * hopSize - (fftSize >> 1);
    for (let i = 0; i < fftSize; i++) {
      const idx = start + i;
      if (idx >= 0 && idx < length) {
        out[idx] += re[i] * win[i];
        norm[idx] += win[i] * win[i];
      }
    }
  }

  for (let i = 0; i < length; i++) {
    if (norm[i] > 1e-6) out[i] /= norm[i];
  }
  return out;
}

/** Soft downward expander/gate to attenuate residual room tone in pauses without cutting breaths abruptly. */
function applySoftNoiseGate(
  channels: Float32Array[],
  sampleRate: number,
  strength: number, // 0..1
): void {
  if (strength <= 0.15) return;
  const len = channels[0].length;
  const winSize = Math.round(sampleRate * 0.02); // 20 ms RMS blocks
  const blocks = Math.max(1, Math.floor(len / winSize));
  const blockRms = new Float64Array(blocks);

  for (let b = 0; b < blocks; b++) {
    let sum = 0;
    const base = b * winSize;
    for (let i = 0; i < winSize; i++) {
      const s = channels[0][base + i];
      sum += s * s;
    }
    blockRms[b] = Math.sqrt(sum / winSize);
  }
  const sorted = Float64Array.from(blockRms).sort();
  const noiseFloor = sorted[Math.floor(blocks * 0.14)] || 1e-5;
  const vocalPeak = sorted[Math.floor(blocks * 0.92)] || 0.1;
  // Set threshold slightly above noise floor, safely below vocal speech level.
  const threshold = Math.min(vocalPeak * 0.18, noiseFloor * (1.8 + 1.6 * strength));
  const maxAtten = Math.pow(10, (-12 * strength) / 20); // up to -12 dB pause cleanup

  const attack = Math.exp(-1 / (sampleRate * 0.006));
  const release = Math.exp(-1 / (sampleRate * 0.11));
  let env = 0;
  let gain = 1;

  for (let i = 0; i < len; i++) {
    let monoAbs = Math.abs(channels[0][i]);
    if (channels.length > 1) monoAbs = 0.5 * (monoAbs + Math.abs(channels[1][i]));
    const coeff = monoAbs > env ? attack : release;
    env = coeff * env + (1 - coeff) * monoAbs;

    let targetGain = 1;
    if (env < threshold && threshold > 1e-7) {
      const ratio = env / threshold;
      targetGain = maxAtten + (1 - maxAtten) * (ratio * ratio);
    }
    const gCoeff = targetGain > gain ? attack : release;
    gain = gCoeff * gain + (1 - gCoeff) * targetGain;

    for (let ch = 0; ch < channels.length; ch++) {
      channels[ch][i] *= gain;
    }
  }
}

/** Split-band dynamic de-esser attenuating harsh 5.5-9.5 kHz sibilant spikes. */
function applyDeEsser(
  channel: Float32Array,
  sampleRate: number,
  amount: number, // 0..1
): Float32Array {
  if (amount <= 0.01) return channel;
  const sibBand = applyBiquad(channel, designBandpass(sampleRate, 7200, 1.35));
  const out = new Float32Array(channel.length);

  const atk = Math.exp(-1 / (sampleRate * 0.002));
  const rel = Math.exp(-1 / (sampleRate * 0.045));
  const threshold = 0.018 * (1.3 - 0.85 * amount); // lower threshold as deEss increases
  const maxCut = 0.78 * amount; // subtract up to 78% of excess sibilant band

  let sibEnv = 0;
  let fullEnv = 0;

  for (let i = 0; i < channel.length; i++) {
    const sAbs = Math.abs(sibBand[i]);
    const fAbs = Math.abs(channel[i]);
    sibEnv = (sAbs > sibEnv ? atk : rel) * sibEnv + (1 - (sAbs > sibEnv ? atk : rel)) * sAbs;
    fullEnv = (fAbs > fullEnv ? atk : rel) * fullEnv + (1 - (fAbs > fullEnv ? atk : rel)) * fAbs;

    // Trigger when sibilant energy exceeds threshold and represents a noticeable fraction of vocal energy.
    const ratio = fullEnv > 1e-6 ? sibEnv / fullEnv : 0;
    let reduction = 0;
    if (sibEnv > threshold && ratio > 0.14) {
      const excess = Math.min(1, (sibEnv - threshold) / (threshold * 2.5 + 1e-6));
      reduction = excess * maxCut;
    }
    out[i] = channel[i] - sibBand[i] * reduction;
  }
  return out;
}

/** Soft-knee vocal compressor + active-region loudness normalization + soft true-peak limiter. */
function applyDynamicsAndLimiter(
  channels: Float32Array[],
  sampleRate: number,
  compressionAmount: number, // 0..1
): void {
  const len = channels[0].length;
  const numCh = channels.length;

  if (compressionAmount > 0.01) {
    const thresholdDb = -14 - 14 * compressionAmount; // -14 dB down to -28 dB
    const ratio = 1.4 + 3.6 * compressionAmount; // 1.4:1 up to 5:1
    const kneeDb = 6;
    const halfKnee = kneeDb * 0.5;
    const atk = Math.exp(-1 / (sampleRate * 0.008));
    const rel = Math.exp(-1 / (sampleRate * 0.095));

    let envDb = -80;
    for (let i = 0; i < len; i++) {
      let peak = Math.abs(channels[0][i]);
      if (numCh > 1) peak = Math.max(peak, Math.abs(channels[1][i]));
      const inDb = 20 * Math.log10(peak + 1e-7);
      const c = inDb > envDb ? atk : rel;
      envDb = c * envDb + (1 - c) * inDb;

      let gainReductionDb = 0;
      const diff = envDb - thresholdDb;
      if (diff > halfKnee) {
        gainReductionDb = diff * (1 - 1 / ratio);
      } else if (diff > -halfKnee) {
        const x = diff + halfKnee;
        gainReductionDb = ((1 - 1 / ratio) * x * x) / (2 * kneeDb);
      }
      const linGain = Math.pow(10, -gainReductionDb / 20);
      for (let ch = 0; ch < numCh; ch++) {
        channels[ch][i] *= linGain;
      }
    }
  }

  // Active-region RMS loudness normalization (targets ~ -16.5 dBFS active speech RMS, capped makeup gain).
  const activeRms = measureActiveRms(channels[0], sampleRate);
  if (activeRms > 1e-4) {
    const targetRms = Math.pow(10, (-17.5 + 2.2 * compressionAmount) / 20);
    const makeup = Math.max(0.5, Math.min(3.5, targetRms / activeRms));
    for (let ch = 0; ch < numCh; ch++) {
      const data = channels[ch];
      for (let i = 0; i < len; i++) data[i] *= makeup;
    }
  }

  // Smooth brickwall soft-clipper / limiter at -0.8 dBFS (~0.912).
  const ceiling = 0.912;
  const knee = 0.82;
  for (let ch = 0; ch < numCh; ch++) {
    const data = channels[ch];
    for (let i = 0; i < len; i++) {
      const s = data[i];
      const a = Math.abs(s);
      if (a > knee) {
        const sign = s >= 0 ? 1 : -1;
        const shaped = knee + (ceiling - knee) * Math.tanh((a - knee) / (ceiling - knee));
        data[i] = sign * shaped;
      }
    }
  }
}

function measureActiveRms(signal: Float32Array, sampleRate: number): number {
  const win = Math.max(64, Math.round(sampleRate * 0.04));
  const blocks = Math.max(1, Math.floor(signal.length / win));
  const energies: number[] = [];
  for (let b = 0; b < blocks; b++) {
    let sum = 0;
    const base = b * win;
    for (let i = 0; i < win; i++) {
      const v = signal[base + i];
      sum += v * v;
    }
    energies.push(Math.sqrt(sum / win));
  }
  energies.sort((a, b) => a - b);
  // Active vocal energy = top 45% of frames (excluding pauses).
  const start = Math.floor(blocks * 0.55);
  let sum = 0;
  let cnt = 0;
  for (let i = start; i < blocks; i++) {
    sum += energies[i] * energies[i];
    cnt++;
  }
  return cnt > 0 ? Math.sqrt(sum / cnt) : 0;
}

function measureNoiseFloorDb(signal: Float32Array, sampleRate: number): number {
  const win = Math.max(64, Math.round(sampleRate * 0.03));
  const blocks = Math.max(1, Math.floor(signal.length / win));
  const rmsList: number[] = [];
  for (let b = 0; b < blocks; b++) {
    let sum = 0;
    const base = b * win;
    for (let i = 0; i < win; i++) {
      const v = signal[base + i];
      sum += v * v;
    }
    const rms = Math.sqrt(sum / win);
    if (rms > 1e-7) rmsList.push(rms);
  }
  if (!rmsList.length) return -90;
  rmsList.sort((a, b) => a - b);
  // 10th percentile RMS represents background noise floor between words/phrases.
  const floor = rmsList[Math.floor(rmsList.length * 0.1)];
  return Math.max(-96, 20 * Math.log10(floor + 1e-7));
}

function computeAverageSpectrum(
  signal: Float32Array,
  sampleRate: number,
  bandCount = 24,
): { freqs: number[]; db: number[] } {
  const fftSize = 1024;
  const bins = (fftSize >> 1) + 1;
  const step = Math.max(fftSize, Math.floor(signal.length / 48));
  const avgPower = new Float64Array(bins);
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const win = new Float64Array(fftSize);
  for (let i = 0; i < fftSize; i++) win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / fftSize));

  let count = 0;
  for (let pos = 0; pos + fftSize <= signal.length; pos += step) {
    for (let i = 0; i < fftSize; i++) {
      re[i] = signal[pos + i] * win[i];
      im[i] = 0;
    }
    fftRadix2(re, im, false);
    for (let k = 0; k < bins; k++) {
      avgPower[k] += re[k] * re[k] + im[k] * im[k];
    }
    count++;
  }
  if (count > 0) {
    for (let k = 0; k < bins; k++) avgPower[k] /= count * fftSize * fftSize;
  }

  // Group FFT bins into log-spaced perceptual bands from 60 Hz to 16 kHz.
  const fMin = 60;
  const fMax = Math.min(16000, sampleRate * 0.45);
  const freqs: number[] = [];
  const db: number[] = [];
  for (let b = 0; b < bandCount; b++) {
    const f0 = fMin * Math.pow(fMax / fMin, b / bandCount);
    const f1 = fMin * Math.pow(fMax / fMin, (b + 1) / bandCount);
    freqs.push(Math.round(Math.sqrt(f0 * f1)));
    const k0 = Math.max(1, Math.floor((f0 * fftSize) / sampleRate));
    const k1 = Math.min(bins - 1, Math.max(k0, Math.ceil((f1 * fftSize) / sampleRate)));
    let p = 0;
    for (let k = k0; k <= k1; k++) p += avgPower[k];
    p /= k1 - k0 + 1;
    db.push(Math.max(-90, 10 * Math.log10(p + 1e-12)));
  }
  return { freqs, db };
}

/** Run the complete multi-stage Vocal Enhancer DSP chain on stereo or mono audio channels. */
export function enhanceVocal(
  channels: readonly Float32Array[],
  sampleRate: number,
  params: VocalEnhancerParams,
): VocalEnhancerResult {
  const nr = Math.max(0, Math.min(1, params.noiseReduction / 100));
  const clarity = Math.max(0, Math.min(1, params.clarity / 100));
  const warmth = Math.max(0, Math.min(1, params.warmth / 100));
  const deEss = Math.max(0, Math.min(1, params.deEss / 100));
  const comp = Math.max(0, Math.min(1, params.compression / 100));

  const beforeSpec = computeAverageSpectrum(channels[0], sampleRate);
  const noiseBeforeDb = measureNoiseFloorDb(channels[0], sampleRate);
  const rmsBeforeDb = Math.max(-96, 20 * Math.log10(measureActiveRms(channels[0], sampleRate) + 1e-7));

  // Filter designs shared across channels.
  const hp1 = designHighpass(sampleRate, 85 + 25 * nr, 0.5412); // 4th-order Butterworth cascade Q1
  const hp2 = designHighpass(sampleRate, 85 + 25 * nr, 1.3066); // 4th-order Butterworth cascade Q2
  const mudCutDb = -(1.0 + 3.8 * clarity); // -1.0 to -4.8 dB @ 240 Hz
  const mudEq = designPeaking(sampleRate, 240, 1.25, mudCutDb);
  const warmthDb = (warmth - 0.5) * 7.5; // -3.75 dB to +3.75 dB @ 175 Hz
  const warmthEq = designPeaking(sampleRate, 175, 0.9, warmthDb);
  const presenceDb = (clarity - 0.15) * 6.5; // up to +5.5 dB @ 3.2 kHz
  const presenceEq = designPeaking(sampleRate, 3200, 1.15, presenceDb);
  const airDb = (clarity - 0.1) * 5.8; // up to +5.2 dB @ 10.5 kHz
  const airEq = designHighShelf(sampleRate, 10500, airDb, 0.8);

  const processed: Float32Array[] = channels.map((ch) => {
    let buf: Float32Array = new Float32Array(ch);

    // Stage 1: 4th-order High-Pass Rumble Filter.
    if (params.rumbleFilter) {
      buf = applyBiquad(buf, hp1);
      buf = applyBiquad(buf, hp2);
    }

    // Stage 2a: Adaptive STFT Spectral Noise Reduction.
    if (nr > 0.005) {
      buf = spectralDenoiseChannel(buf, nr);
    }

    // Stage 3: Vocal Sculpting EQ.
    buf = applyBiquad(buf, mudEq);
    if (Math.abs(warmthDb) > 0.05) buf = applyBiquad(buf, warmthEq);
    if (Math.abs(presenceDb) > 0.05) buf = applyBiquad(buf, presenceEq);
    if (Math.abs(airDb) > 0.05) buf = applyBiquad(buf, airEq);

    // Stage 4: Dynamic De-Esser.
    if (deEss > 0.01) {
      buf = applyDeEsser(buf, sampleRate, deEss);
    }

    return buf;
  });

  // Stage 2b: Linked stereo soft pause gate/expander.
  applySoftNoiseGate(processed, sampleRate, nr);

  // Stage 5: Linked stereo vocal compressor + active loudness normalization + soft limiter.
  applyDynamicsAndLimiter(processed, sampleRate, comp);

  const afterSpec = computeAverageSpectrum(processed[0], sampleRate);
  const noiseAfterDb = measureNoiseFloorDb(processed[0], sampleRate);
  const rmsAfterDb = Math.max(-96, 20 * Math.log10(measureActiveRms(processed[0], sampleRate) + 1e-7));

  let peakAbs = 0;
  for (let ch = 0; ch < processed.length; ch++) {
    const d = processed[ch];
    for (let i = 0; i < d.length; i++) {
      const a = Math.abs(d[i]);
      if (a > peakAbs) peakAbs = a;
    }
  }
  const peakAfterDb = Math.max(-96, 20 * Math.log10(peakAbs + 1e-7));

  return {
    channels: processed,
    sampleRate,
    metrics: {
      noiseFloorBeforeDb: noiseBeforeDb,
      noiseFloorAfterDb: noiseAfterDb,
      noiseReductionDb: Math.max(0, noiseBeforeDb - noiseAfterDb),
      rmsBeforeDb,
      rmsAfterDb,
      peakAfterDb,
      bandFreqs: beforeSpec.freqs,
      spectrumBeforeDb: beforeSpec.db,
      spectrumAfterDb: afterSpec.db,
    },
  };
}
