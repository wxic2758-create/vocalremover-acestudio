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

async function checksum(bytes) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("");
}

async function readBytes(response, size, progress) {
  if (!response?.ok || !response.body) throw new Error("Model unavailable");
  const bytes = new Uint8Array(size);
  const reader = response.body.getReader();
  let offset = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (offset + value.length > size) throw new Error("Model length mismatch");
    bytes.set(value, offset);
    offset += value.length;
    progress(offset);
  }
  if (offset !== size) throw new Error("Model download incomplete");
  return bytes;
}

async function loadModel(refreshNetwork) {
  const packed = typeof PACKED_MODEL !== "undefined";
  if (packed && typeof DecompressionStream !== "function") importScripts("./fflate-0.8.3.js");
  const parts = packed ? PACKED_MODEL : [{ offset: 0, length: MODEL_BYTES, bytes: MODEL_BYTES, hash: MODEL_SHA256 }];
  const total = parts.reduce((sum, part) => sum + part.bytes, 0);
  const loaded = parts.map(() => 0);
  const saved = parts.map(() => false);
  let lastStep = -1;
  const model = packed ? new Uint8Array(MODEL_BYTES) : null;
  const signal = AbortSignal.timeout(15 * 60 * 1000);
  let cache;
  try { cache = await caches.open("trackvocal-weights-v1"); } catch { /* Optional storage. */ }

  function report(index, size) {
    loaded[index] = size;
    const ready = loaded.reduce((sum, value) => sum + value, 0);
    const step = Math.floor(100 * ready / total);
    if (step === lastStep) return;
    lastStep = step;
    const fromCache = loaded.reduce((sum, value, i) => sum + (saved[i] ? value : 0), 0);
    self.postMessage({ stage: "loading", progress: ready / total, ready, total, fromCache });
  }

  async function loadPart(index) {
    const part = parts[index];
    const key = new URL("/audio-engine/model-cache/" + part.hash, self.location.origin).href;
    const url = packed ? "./weights-" + part.hash.slice(0, 12) + "/" + part.offset + ".bin" : MODEL_URL;
    const stored = await cache?.match(key).catch(() => undefined);
    let bytes;
    if (stored) {
      try {
        saved[index] = true;
        const candidate = await readBytes(stored, part.bytes, size => report(index, size));
        if (await checksum(candidate) === part.hash) bytes = candidate;
      } catch { /* A truncated cached response is recoverable. */ }
      if (!bytes) {
        saved[index] = false;
        report(index, 0);
        await cache.delete(key).catch(() => {});
      }
    }
    if (!bytes) {
      const response = await fetch(url, {
        cache: stored || refreshNetwork ? "reload" : "force-cache", credentials: "omit", referrerPolicy: "no-referrer", signal,
      });
      bytes = await readBytes(response, part.bytes, size => report(index, size));
      if (await checksum(bytes) !== part.hash) throw new Error("Model checksum mismatch");
      try { await cache?.put(key, new Response(bytes)); } catch { /* Quota or private mode. */ }
    }
    if (!packed) return bytes;
    let lanes;
    if (typeof DecompressionStream === "function") {
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
      lanes = await readBytes(new Response(stream), part.length, () => {});
    } else {
      lanes = self.fflate.gunzipSync(bytes);
      if (lanes.length !== part.length) throw new Error("Model length mismatch");
    }
    const high = Math.ceil(part.length / 2);
    for (let i = 0; i < part.length; i++) model[part.offset + i] = lanes[(i >>> 1) + (i % 2 ? high : 0)];
  }

  if (!packed) return loadPart(0);
  let next = 0;
  async function consume() {
    while (next < parts.length) await loadPart(next++);
  }
  // Limit concurrent connections and in-flight decompression buffers.
  await Promise.all(Array.from({ length: Math.min(3, parts.length) }, consume));
  if (await checksum(model) !== MODEL_SHA256) throw new Error("Reassembled model checksum mismatch");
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

self.onmessage = async ({ data: { left, right, sampleRate, refreshNetwork } }) => {
  try {
    self.postMessage({ stage: "loading", progress: null });
    importScripts("./demucs_free.js");
    const engine = await libdemucs({ print() {} });
    let model;
    try {
      model = await loadModel(refreshNetwork);
    } catch {
      self.postMessage({ stage: "error", reason: "model" });
      return;
    }
    self.postMessage({ stage: "initializing", progress: null });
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
