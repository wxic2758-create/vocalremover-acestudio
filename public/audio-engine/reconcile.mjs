import { N, fft, windowFn } from "../audio-edit/fft.mjs";

// Project both estimates back onto the actual mix in complex STFT space.
// Stereo channels share every coefficient. In bins dominated by one stem,
// reassign a small part of the *correlated*, in-phase signal in the other.
// Do not gate quiet bins, boost a frequency band, or remove signal from the sum.
export function reconcile(left, right, stems, progress = () => {}) {
  const hop = N / 2;
  const inputs = [left, right, ...stems];
  const vector = () => new Float64Array(N);
  const real = inputs.map(vector), imag = inputs.map(vector);
  const prior = [vector(), vector()];
  const voice = vector(), backing = vector(), shared = vector();
  const smooth = (a, k) => 2 * a[k] + a[(k + N - 1) % N] + a[(k + 1) % N];
  const n = left.length;
  for (let start = -hop; start < n; start += hop) {
    for (let c = 0; c < 6; c++) {
      const channel = inputs[c], re = real[c];
      for (let j = 0; j < N; j++) re[j] = (channel[start + j] ?? 0) * windowFn[j];
      imag[c].fill(0);
      fft(re, imag[c], false);
    }
    for (let k = 0; k < N; k++) {
      let v = 0, b = 0;
      for (let c = 2; c < 6; c++) {
        const p = real[c][k] ** 2 + imag[c][k] ** 2;
        if (c < 4) v += p;
        else b += p;
      }
      const share = v / (v + b + 1e-16);
      let vv = 0, bb = 0, vb = 0;
      for (const part of [real, imag]) {
        for (let ch = 0; ch < 2; ch++) {
          const mix = part[ch][k];
          const x = part[ch + 2][k] + share * (mix - part[ch + 2][k] - part[ch + 4][k]);
          const y = mix - x;
          part[ch + 2][k] = x;
          part[ch + 4][k] = y;
          vv += x * x;
          bb += y * y;
          vb += x * y;
        }
      }
      voice[k] = vv;
      backing[k] = bb;
      shared[k] = vb;
    }
    for (let k = 0; k < N; k++) {
      const a = smooth(voice, k) + 1e-16, b = smooth(backing, k) + 1e-16;
      const ratio = a / (a + b);
      const dot = 0.25 * Math.max(0, smooth(shared, k));
      const add = dot * ratio ** 6 / a, subtract = dot * (1 - ratio) ** 6 / b;
      for (let ch = 2; ch < 4; ch++) {
        real[ch][k] += add * real[ch][k] - subtract * real[ch + 2][k];
        imag[ch][k] += add * imag[ch][k] - subtract * imag[ch + 2][k];
      }
    }
    for (let ch = 0; ch < 2; ch++) {
      const re = real[ch + 2];
      fft(re, imag[ch + 2], true);
      // The first half will never be read by a subsequent frame. Reuse it.
      for (let j = 0; j < hop; j++) {
        const i = start + j;
        if (i >= 0 && i < n) {
          const vocal = prior[ch][j] + re[j] * windowFn[j] / N;
          stems[ch][i] = vocal;
          stems[ch + 2][i] = inputs[ch][i] - vocal;
        }
        prior[ch][j] = re[j + hop] * windowFn[j + hop] / N;
      }
    }
    if (start % (hop * 64) === 0) progress(Math.max(0, start) / n);
  }
}
