const SAMPLE_RATE = 44_100;

export class UnreadableSong extends Error {}

export type SplitProgress = { stage: "loading" | "splitting"; progress: number | null };

type SplitWorkerMessage =
  | SplitProgress
  | { stage: "done"; vocals: ArrayBuffer; instrumental: ArrayBuffer }
  | { stage: "error" };

function runWorker(
  left: Float32Array<ArrayBuffer>,
  right: Float32Array<ArrayBuffer>,
  signal: AbortSignal,
  onProgress: (progress: SplitProgress) => void,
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
    worker.onmessage = ({ data }: MessageEvent<SplitWorkerMessage>) => {
      if (data.stage === "done") {
        finish();
        resolve(data);
      } else if (data.stage === "error") {
        fail();
      } else if (data.stage === "loading" || data.stage === "splitting") {
        onProgress(data);
      }
    };

    try {
      worker.postMessage({ left, right, sampleRate: SAMPLE_RATE }, [left.buffer, right.buffer]);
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
) {
  const context = new AudioContext({ sampleRate: SAMPLE_RATE });
  let audio: AudioBuffer;
  try {
    audio = await context.decodeAudioData(await file.arrayBuffer());
    if (!audio.length) throw new Error("Empty audio");
  } catch {
    throw new UnreadableSong();
  } finally {
    await context.close();
  }
  signal.throwIfAborted();

  const left = new Float32Array(audio.getChannelData(0));
  const right = new Float32Array(audio.getChannelData(audio.numberOfChannels === 1 ? 0 : 1));
  return runWorker(left, right, signal, onProgress);
}

export function acceptsSong(file: File): boolean {
  return /\.(mp3|wav)$/i.test(file.name)
    || ["audio/mpeg", "audio/wav", "audio/wave", "audio/x-wav"].includes(file.type);
}
