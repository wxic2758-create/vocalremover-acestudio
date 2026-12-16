import type { Range, Sources, Stem } from "./practice";

const RATE = 44100;
export const MIN_SECTION = 0.25;
export const MAX_SECTION = 45;
const CONTEXT = 2 * RATE;
const FADE = Math.round(0.06 * RATE);
export const pair = ["instrumental", "vocals"] as const;
export type StereoPair = Record<Stem, AudioBuffer>;
export type WaveFiles = Record<Stem, Blob>;
export type Section = {
  start: number;
  end: number;
  first: number;
  last: number;
};
export type Patch = { section: Section; before: StereoPair; after: StereoPair };

export function sectionFor(audio: AudioBuffer, range: Range): Section {
  const start = Math.round(range.start * RATE), end = Math.round(range.end * RATE);
  if (audio.sampleRate !== RATE || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
      start < 0 || end > audio.length || end - start < RATE * MIN_SECTION ||
      end - start > RATE * MAX_SECTION || end - start === audio.length)
    throw new RangeError("Invalid section");
  let first = Math.max(0, start - CONTEXT), last = Math.min(audio.length, end + CONTEXT);
  // On short songs the normal padding can accidentally cover the entire
  // recording. Use just half the available margin in that case.
  if (first === 0 && last === audio.length) {
    first = start - Math.floor(start / 2);
    last = end + Math.floor((audio.length - end) / 2);
  }
  return { start, end, first, last };
}

// Only accept the worker's canonical stereo PCM16 WAV. Decoding synchronously
// avoids retaining two additional full WAVs in decodeAudioData and lets a
// refinement discard the context samples without making AudioBuffers for them.
function pcm(wave: ArrayBuffer, length: number) {
  const view = new DataView(wave);
  if (wave.byteLength !== length * 4 + 44 || view.getUint32(0) !== 0x52494646 ||
      view.getUint32(8) !== 0x57415645 || view.getUint32(12) !== 0x666d7420 ||
      view.getUint16(20, true) !== 1 || view.getUint16(22, true) !== 2 ||
      view.getUint32(24, true) !== RATE || view.getUint16(34, true) !== 16 ||
      view.getUint32(36) !== 0x64617461 || view.getUint32(40, true) !== length * 4)
    throw Error("Incomplete stem");
  return new Int16Array(wave, 44);
}

function stereo(length: number) {
  return new AudioBuffer({ numberOfChannels: 2, length, sampleRate: RATE });
}

export function decodeStem(wave: ArrayBuffer, length: number) {
  const data = pcm(wave, length), buffer = stereo(length);
  for (let ch = 0; ch < 2; ch++) {
    const samples = buffer.getChannelData(ch);
    for (let i = 0; i < length; i++) samples[i] = data[i * 2 + ch] / 32768;
  }
  return buffer;
}

function assertPair(buffers: Sources): asserts buffers is Required<Sources> {
  for (const key of pair) {
    const audio = buffers[key];
    if (audio?.numberOfChannels !== 2 || audio.length !== buffers.original.length || audio.sampleRate !== RATE)
      throw Error("Unaligned stems");
  }
}

export function makePatch(buffers: Sources, section: Section, waves: Record<Stem, ArrayBuffer>): Patch {
  assertPair(buffers);
  const { start, end, first, last } = section;
  const length = end - start;
  const before = { vocals: stereo(length), instrumental: stereo(length) };
  const after = { vocals: stereo(length), instrumental: stereo(length) };
  for (const key of pair) {
    const data = pcm(waves[key], last - first);
    for (let ch = 0; ch < 2; ch++) {
      const old = before[key].getChannelData(ch), next = after[key].getChannelData(ch);
      buffers[key].copyFromChannel(old, ch, start);
      for (let i = 0; i < length; i++) {
        const distance = Math.min(start === 0 ? FADE : i, end === buffers.original.length ? FADE : length - 1 - i);
        const weight = distance >= FADE ? 1 : (1 - Math.cos(Math.PI * distance / FADE)) / 2;
        const sample = data[2 * (i + start - first) + ch];
        // Canonicalize negative zero the same way a PCM16 round trip does.
        next[i] = (Math.round((1 - weight) * old[i] * 32768 + weight * sample) | 0) / 32768;
      }
    }
  }
  return { before, after, section };
}

// Reuse the unchanged WAV payload via Blob slices. Prepare BOTH downloads
// before touching either live channel. An allocation error leaves no edits.
export function replaceSection(buffers: Sources, files: WaveFiles, patch: Patch, undo: boolean) {
  assertPair(buffers);
  const twins = undo ? patch.before : patch.after;
  const rollback = undo ? patch.after : patch.before;
  const { start, end } = patch.section;
  const next = {} as WaveFiles;
  const urls: Partial<Record<Stem, string>> = {};
  const writes: { target: Float32Array; samples: Float32Array; original: Float32Array }[] = [];
  try {
    for (const key of pair) {
      const wave = files[key];
      if (wave.size !== 44 + 4 * buffers.original.length || start < 0 || end > buffers.original.length ||
          twins[key].length !== end - start) throw Error("Stale section");
      const data = new Int16Array((end - start) * 2);
      for (let ch = 0; ch < 2; ch++) {
        const samples = twins[key].getChannelData(ch);
        const target = buffers[key].getChannelData(ch).subarray(start, end);
        const original = rollback[key].getChannelData(ch);
        if (target.length !== samples.length || original.length !== samples.length) throw Error("Invalid patch");
        for (let i = 0; i < samples.length; i++) {
          if (original[i] !== target[i]) throw Error("Stale section");
          data[i * 2 + ch] = Math.round(samples[i] * 32768);
        }
        writes.push({ target, samples, original });
      }
      next[key] = new Blob([wave.slice(0, 44 + 4 * start), data, wave.slice(44 + 4 * end)], { type: "audio/wav" });
      urls[key] = URL.createObjectURL(next[key]);
    }
    for (const { target, samples } of writes) target.set(samples);
    return { files: next, urls };
  } catch (error) {
    for (const { target, original } of writes) target.set(original);
    for (const url of Object.values(urls)) URL.revokeObjectURL(url);
    throw error;
  }
}
