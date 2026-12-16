export const N = 2048,
  hop = N / 4,
  bins = N / 2 + 1;
const sine = Float64Array.from({ length: N }, (_, i) => Math.sin((i * Math.PI * 2) / N));
export const windowFn = Float64Array.from({ length: N }, (_, i) => Math.sin(((i + 0.5) * Math.PI) / N));
const reverse = Uint16Array.from({ length: N }, (_, i) => {
  let j = 0;
  for (let n = N; n > 1; n >>= 1, i >>= 1) j = 2 * j + (i & 1);
  return j;
});

export function fft(real, imag, inverse) {
  for (let i = 0; i < N; i++) {
    const j = reverse[i];
    if (i >= j) continue;
    const r = real[j],
      s = imag[j];
    real[j] = real[i];
    imag[j] = imag[i];
    real[i] = r;
    imag[i] = s;
  }
  for (let width = 2; width <= N; width *= 2) {
    const half = width / 2,
      stride = N / width;
    for (let offset = 0; offset < N; offset += width) {
      for (let i = offset, k = 0; i < offset + half; i++, k += stride) {
        const j = i + half,
          c = sine[k + N / 4],
          s = inverse ? sine[k] : -sine[k];
        const re = c * real[j] - s * imag[j],
          im = s * real[j] + c * imag[j];
        real[j] = real[i] - re;
        imag[j] = imag[i] - im;
        real[i] += re;
        imag[i] += im;
      }
    }
  }
}
