/* The local Demucs worker. Only the public model is fetched. */
const MODEL_URL = "https://huggingface.co/datasets/Retrobear/demucs.cpp/resolve/8f58ac0491bbea657275bcd3e38af1ab3a27bfc9/ggml-model-htdemucs-4s-f16.bin";
const MODEL_BYTES = 83_994_361;
const MODEL_SHA256 = "72b17c42d308982ddb5069bc3bf48b81a5aac4cb6516e4366c0fa7cef6df0064";

function allocate(engine, bytes, pointers) {
  const address = engine._malloc(bytes);
  if (!address) throw new Error("Not enough memory to split this song");
  pointers.push(address);
  return address;
}

async function loadModel() {
  const model = new Uint8Array(MODEL_BYTES);
  const bundled = typeof BUNDLED_MODEL_PART_SIZE !== "undefined";
  const chunkSize = bundled ? BUNDLED_MODEL_PART_SIZE : MODEL_BYTES;
  const signal = AbortSignal.timeout(15 * 60 * 1000);
  let received = 0;
  let lastStep = -1;
  async function readPart(offset) {
    const expected = Math.min(chunkSize, MODEL_BYTES - offset);
    const url = bundled ? "./weights-" + MODEL_SHA256.slice(0, 12) + "/" + offset + ".bin" : MODEL_URL;
    const response = await fetch(url, { cache: "force-cache", credentials: "omit", referrerPolicy: "no-referrer", signal });
    if (!response.ok || !response.body) throw new Error("Audio model could not be downloaded");
    const reader = response.body.getReader();
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.length > expected) throw new Error("Audio model has the wrong size");
      model.set(value, offset + size);
      size += value.length;
      received += value.length;
      const progress = received / MODEL_BYTES;
      const step = Math.floor(progress * 20);
      if (step !== lastStep) {
        self.postMessage({ stage: "loading", progress });
        lastStep = step;
      }
    }
    if (size !== expected) throw new Error("Audio model is incomplete");
  }
  await Promise.all(Array.from({ length: Math.ceil(MODEL_BYTES / chunkSize) }, (_, i) => readPart(i * chunkSize)));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", model));
  const hex = Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
  if (hex !== MODEL_SHA256) throw new Error("Audio model failed its checksum");
  return model;
}

function prepareEngine(engine, model) {
  const pointers = [];
  try {
    const modelData = allocate(engine, model.byteLength, pointers);
    engine.HEAPU8.set(model, modelData);
    engine._modelInit(modelData, model.byteLength);
  } finally {
    for (const pointer of pointers) engine._free(pointer);
  }
}

function wav(frames, sampleRate, left, right) {
  const out = new ArrayBuffer(44 + frames * 4);
  const view = new DataView(out);
  function ascii(offset, text) {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  }
  ascii(0, "RIFF");
  view.setUint32(4, out.byteLength - 8, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, frames * 4, true);
  const quantize = (sample) => {
    if (!Number.isFinite(sample)) throw new Error("Invalid separated audio");
    const clipped = Math.max(-1, Math.min(1, sample));
    return Math.round(clipped * (clipped < 0 ? 32768 : 32767));
  };
  for (let i = 0; i < frames; i++) {
    view.setInt16(44 + i * 4, quantize(left(i)), true);
    view.setInt16(46 + i * 4, quantize(right(i)), true);
  }
  return out;
}

function separate(engine, left, right, sampleRate) {
  const frames = left.length;
  if (!frames || right.length !== frames || sampleRate !== 44100) {
    throw new Error("Unsupported audio input");
  }

  const allocations = [];
  const inputBytes = frames * Float32Array.BYTES_PER_ELEMENT;
  function reserve() {
    return allocate(engine, inputBytes, allocations);
  }
  try {
    const inputLeft = reserve();
    const inputRight = reserve();
    const stems = Array.from({ length: 8 }, reserve);
    engine.HEAPF32.set(left, inputLeft / Float32Array.BYTES_PER_ELEMENT);
    engine.HEAPF32.set(right, inputRight / Float32Array.BYTES_PER_ELEMENT);
    engine._modelDemixSegment(inputLeft, inputRight, frames, ...stems, 0, 0, 0, 0, 0, 0, false);

    const [drumLeft, drumRight, bassLeft, bassRight, otherLeft, otherRight, vocalLeft, vocalRight] =
      stems.map((address) => new Float32Array(engine.HEAPF32.buffer, address, frames));
    return {
      vocals: wav(frames, sampleRate, (i) => vocalLeft[i], (i) => vocalRight[i]),
      instrumental: wav(frames, sampleRate,
        (i) => drumLeft[i] + bassLeft[i] + otherLeft[i],
        (i) => drumRight[i] + bassRight[i] + otherRight[i]),
    };
  } finally {
    for (const pointer of allocations) engine._free(pointer);
  }
}

self.onmessage = async ({ data: { left, right, sampleRate } }) => {
  try {
    self.postMessage({ stage: "loading", progress: null });
    importScripts("./demucs_free.js");
    const engine = await libdemucs({ print() {} });
    let model;
    try {
      model = await loadModel();
    } catch {
      self.postMessage({ stage: "error", reason: "model" });
      return;
    }
    prepareEngine(engine, model);
    model = null;

    self.postMessage({ stage: "splitting", progress: null });
    const { vocals, instrumental } = separate(engine, left, right, sampleRate);
    self.postMessage({ stage: "done", vocals, instrumental }, [vocals, instrumental]);
  } catch (error) {
    console.error("Demucs separation failed", error);
    self.postMessage({ stage: "error" });
  }
};
