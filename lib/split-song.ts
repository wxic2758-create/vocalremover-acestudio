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

export async function splitSong(
  file: File,
  signal: AbortSignal,
  onProgress: (progress: SplitProgress) => void,
  refreshNetwork = false,
) {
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
  const left = new Float32Array(audio.getChannelData(0));
  const right = new Float32Array(audio.getChannelData(audio.numberOfChannels === 1 ? 0 : 1));
  const result = await runWorker(left, right, signal, onProgress, refreshNetwork);
  return { ...result, original: audio };
}

export function acceptsSong(file: File): boolean {
  return /\.(mp3|wav)$/i.test(file.name);
}

// Browser decoders can recognize formats even when the file was renamed.
function isSupportedContainer(name: string, bytes: ArrayBuffer) {
  const data = new Uint8Array(bytes);
  if (/\.mp3$/i.test(name)) {
    return (
      (data[0] === 0x49 && data[1] === 0x44 && data[2] === 0x33) ||
      (data[0] === 0xff && (data[1] & 0xe6) === 0xe2)
    );
  }
  const view = new DataView(bytes);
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
