const SAMPLE_RATE = 44_100;

export const MAX_SECONDS = 300;
export const MAX_BYTES = 80 * 1024 * 1024;
export class UnsupportedLength extends Error {}
export class ModelUnavailable extends Error {}
export class UnreadableSong extends Error {}

export type SplitProgress = {
  stage: "loading" | "initializing" | "splitting";
  progress: number | null;
  ready?: number;
  total?: number;
  fromCache?: number;
};

type SplitWorkerMessage =
  | SplitProgress
  | { stage: "done"; vocals: ArrayBuffer; instrumental: ArrayBuffer }
  | { stage: "error"; reason?: "model" };

function runWorker(
  left: Float32Array<ArrayBuffer>,
  right: Float32Array<ArrayBuffer>,
  signal: AbortSignal,
  onProgress: (progress: SplitProgress) => void,
  refreshNetwork = false,
): Promise<{ vocals: ArrayBuffer; instrumental: ArrayBuffer }> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = new Worker("/audio-engine/split-worker.js");
    const finish = () => {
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
          onProgress({ stage: "splitting", progress: data.data });
        }
        return;
      }
      if (data.stage === "done") {
        finish();
        resolve(data);
      } else if (data.stage === "error") {
        finish();
        reject(data.reason === "model" ? new ModelUnavailable() : new Error("Audio separation failed"));
      } else if (data.stage === "loading" || data.stage === "initializing" || data.stage === "splitting") {
        onProgress(data);
      }
    };

    try {
      worker.postMessage({ left, right, sampleRate: SAMPLE_RATE, refreshNetwork }, [left.buffer, right.buffer]);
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

export async function splitSong(
  file: File,
  signal: AbortSignal,
  onProgress: (progress: SplitProgress) => void,
  refreshNetwork = false,
) {
  const audio = await decodeSong(file, signal);
  const left = new Float32Array(audio.getChannelData(0));
  const right = new Float32Array(audio.getChannelData(audio.numberOfChannels === 1 ? 0 : 1));
  const result = await runWorker(left, right, signal, onProgress, refreshNetwork);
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
