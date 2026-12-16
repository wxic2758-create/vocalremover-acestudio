export const SAMPLE_RATE = 44_100;

export const MAX_SECONDS = 300;
export const MAX_BYTES = 80 * 1024 * 1024;
export class UnsupportedLength extends Error {}
export class ModelUnavailable extends Error {}
export class UnreadableSong extends Error {}

export type Quality = "standard" | "high";
export type SplitProgress = {
  stage: "loading" | "initializing" | "splitting";
  progress: number | null;
  ready?: number;
  total?: number;
  fromCache?: number;
  lanes?: number;
  pass?: number;
  span?: number;
  compact?: boolean;
  refining?: boolean;
  retrying?: boolean;
};

type Separated = { stage: "done"; vocals: ArrayBuffer; instrumental: ArrayBuffer; quality: Quality; lanes: number };
export type SplitPreview = { stage: "preview"; vocals: ArrayBuffer; instrumental: ArrayBuffer };
type SplitWorkerMessage =
  | SplitProgress
  | Separated
  | SplitPreview
  | { stage: "serial" }
  | { stage: "error"; reason?: "model" };

// WebKit can lose access to entries after the last worker holding the
// cache is terminated. Keep a page-scoped handle, never the model bytes
// or an inference heap. Opening storage must not block an offline job.
let modelCache: Cache | undefined;
async function retainModelCache() {
  if (typeof window === "undefined" || modelCache) return;
  try {
    modelCache = await window.caches.open("trackvocal-weights-v1");
  } catch { /* Model caching is optional in private or restricted contexts. */ }
}

function runWorker(
  left: Float32Array<ArrayBuffer>,
  right: Float32Array<ArrayBuffer>,
  signal: AbortSignal,
  onProgress: (progress: SplitProgress) => void,
  quality: Quality,
  refreshNetwork: boolean,
  compact: boolean,
  onPreview?: (clip: SplitPreview | null) => void,
): Promise<Separated> {
  signal.throwIfAborted();
  void retainModelCache();
  return new Promise((resolve, reject) => {
    const worker = new Worker("/audio-engine/split-worker.js");
    let stage: SplitProgress = { stage: "loading", progress: null };
    let last = 0;
    const finish = () => {
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      signal.removeEventListener("abort", abort);
      worker.terminate();
    };
    const abort = () => {
      finish();
      reject(signal.reason);
    };
    const fail = () => {
      finish();
      reject(new Error("Audio separation failed"));
    };

    signal.addEventListener("abort", abort, { once: true });
    worker.onerror = fail;
    worker.onmessageerror = fail;
    worker.onmessage = ({ data }: MessageEvent<SplitWorkerMessage | { msg: string; data: number }>) => {
      if ("msg" in data) {
        if (
          data.msg === "PROGRESS_UPDATE" &&
          Number.isFinite(data.data) &&
          data.data >= 0 &&
          data.data <= 1
        ) {
          if (stage.stage !== "splitting" || stage.refining) return;
          last = Math.max(last, (stage.progress ?? 0) + data.data * (stage.span ?? 1));
          onProgress({ ...stage, progress: Math.min(0.999, last) });
        }
        return;
      }
      if (data.stage === "preview") {
        if (!signal.aborted) onPreview?.(data);
      } else if (data.stage === "done") {
        finish();
        if (data.quality !== quality) reject(new Error("Wrong separation mode"));
        else resolve(data);
      } else if (data.stage === "error") {
        finish();
        reject(data.reason === "model" ? new ModelUnavailable() : new Error("Audio separation failed"));
      } else if (data.stage === "serial") {
        stage = { ...stage, lanes: 1 };
        onProgress({ ...stage, progress: last });
      } else if (data.stage === "loading" || data.stage === "initializing" || data.stage === "splitting") {
        stage = data;
        if (data.stage === "splitting") last = data.progress ?? 0;
        onProgress(stage);
      }
    };

    try {
      worker.postMessage({ left, right, sampleRate: SAMPLE_RATE, refreshNetwork, quality, compact, preview: !!onPreview },
        left === right ? [left.buffer] : [left.buffer, right.buffer]);
    } catch (error) {
      finish();
      reject(error);
    }
  });
}

export async function decodeSong(file: File, signal: AbortSignal) {
  const bytes = await file.arrayBuffer();
  signal.throwIfAborted();
  if (!isSupportedContainer(file.name, bytes)) throw new UnreadableSong();
  let audio: AudioBuffer;
  try {
    audio = await new OfflineAudioContext(2, 1, SAMPLE_RATE).decodeAudioData(bytes);
    if (!audio.length) throw new UnreadableSong();
  } catch {
    throw new UnreadableSong();
  }
  signal.throwIfAborted();

  if (audio.duration > MAX_SECONDS || audio.numberOfChannels > 2) throw new UnsupportedLength();
  return audio;
}

export async function splitFrames(
  audio: AudioBuffer,
  first: number,
  last: number,
  quality: Quality,
  signal: AbortSignal,
  onProgress: (progress: SplitProgress) => void,
  refreshNetwork = false,
  onPreview?: (clip: SplitPreview | null) => void,
) {
  if (audio.sampleRate !== SAMPLE_RATE || !Number.isInteger(first) || !Number.isInteger(last) ||
      first < 0 || last > audio.length || last <= first) throw new RangeError("Invalid split range");
  const attempt = (compact: boolean) => {
    signal.throwIfAborted();
    const left = audio.getChannelData(0).slice(first, last);
    const right = audio.numberOfChannels === 1 ? left : audio.getChannelData(1).slice(first, last);
    return runWorker(left, right, signal, message => {
      if (!signal.aborted) onProgress({ ...message, retrying: compact });
    }, quality, refreshNetwork, compact, onPreview);
  };
  try {
    return await attempt(false);
  } catch (error) {
    if (signal.aborted || error instanceof ModelUnavailable || typeof Worker === "undefined") throw error;
    // Drop a failed heap before attempting a smaller job. Never silently
    // change the requested quality or transfer the original song itself.
    onPreview?.(null);
    return await attempt(true);
  }
}

export async function splitSong(
  file: File,
  signal: AbortSignal,
  onProgress: (progress: SplitProgress) => void,
  refreshNetwork = false,
  quality: Quality = "standard",
  onPreview?: (clip: SplitPreview | null) => void,
) {
  const audio = await decodeSong(file, signal);
  const result = await splitFrames(audio, 0, audio.length, quality, signal, onProgress, refreshNetwork, onPreview);
  return { ...result, original: audio };
}

export function acceptsSong(file: File): boolean {
  return /\.(mp3|wav|flac|m4a)$/i.test(file.name);
}

// Browser decoders can recognize formats even when the file was renamed.
export function isSupportedContainer(name: string, bytes: ArrayBuffer) {
  const data = new Uint8Array(bytes);
  if (/\.mp3$/i.test(name)) {
    return (
      (data[0] === 0x49 && data[1] === 0x44 && data[2] === 0x33) ||
      (data[0] === 0xff && (data[1] & 0xe6) === 0xe2)
    );
  }
  const view = new DataView(bytes);
  if (/\.flac$/i.test(name)) return data.length > 8 && view.getUint32(0) === 0x664c6143;
  if (/\.m4a$/i.test(name)) return audioOnlyMp4(view);
  if (!/\.wav$/i.test(name)) return false;
  if (data.length < 12 || view.getUint32(0) !== 0x52494646 || view.getUint32(8) !== 0x57415645) return false;
  for (let offset = 12; offset + 8 <= data.length; ) {
    const size = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (start + size > data.length) return false;
    if (view.getUint32(offset) === 0x666d7420 && size >= 16) {
      let format = view.getUint16(start, true);
      if (format === 0xfffe && size >= 40) format = view.getUint16(start + 24, true);
      return format === 1 || format === 3;
    }
    offset = start + size + (size % 2);
  }
  return false;
}

// Only accept audio M4A. Walk the movie's track headers without trusting
// extensions or scanning compressed samples for a coincidental signature.
function audioOnlyMp4(view: DataView) {
  if (view.byteLength < 16 || view.getUint32(4) !== 0x66747970) return false;
  const branch = [0x6d6f6f76, 0x7472616b, 0x6d646961]; // moov > trak > mdia
  let sound = false;
  function walk(start: number, end: number, depth: number): boolean {
    for (let i = start; i < end;) {
      if (i + 8 > end) return false;
      let size = view.getUint32(i);
      const type = view.getUint32(i + 4);
      let header = 8;
      if (size === 1) {
        if (i + 16 > end || view.getUint32(i + 8) !== 0) return false;
        size = view.getUint32(i + 12);
        header = 16;
      } else if (!size) size = end - i;
      if (size < header || i + size > end) return false;
      if (depth < branch.length && type === branch[depth]) {
        if (!walk(i + header, i + size, depth + 1)) return false;
      } else if (depth === branch.length && type === 0x68646c72) {
        if (size < header + 12 || view.getUint32(i + header + 8) !== 0x736f756e) return false;
        sound = true;
      }
      i += size;
    }
    return true;
  }
  return walk(0, view.byteLength, 0) && sound;
}
