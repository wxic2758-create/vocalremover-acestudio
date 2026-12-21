/* The local Demucs worker. Only the public model is fetched. */
const MODEL_IDLE_MS = 25_000;
const MODEL_RETRY_DELAYS = [700, 1_700];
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
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value.length) continue;
      if (offset + value.length > size) throw new Error("Model length mismatch");
      bytes.set(value, offset);
      offset += value.length;
      progress(offset);
    }
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  if (offset !== size) throw new Error("Model download incomplete");
  return bytes;
}

async function downloadPart(url, part, reload, signal, progress) {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener("abort", abort, { once: true });
    let idle;
    const touch = () => {
      clearTimeout(idle);
      idle = setTimeout(abort, MODEL_IDLE_MS);
    };
    touch();
    try {
      const response = await fetch(url, {
        cache: reload || attempt > 0 ? "reload" : "force-cache",
        credentials: "omit", referrerPolicy: "no-referrer", signal: controller.signal,
      });
      touch();
      const bytes = await readBytes(response, part.bytes, size => {
        touch();
        progress(size);
      });
      clearTimeout(idle);
      if (await checksum(bytes) !== part.hash) throw new Error("Model checksum mismatch");
      signal.throwIfAborted();
      return bytes;
    } catch (error) {
      if (signal.aborted || attempt === MODEL_RETRY_DELAYS.length) throw error;
      progress(0);
    } finally {
      clearTimeout(idle);
      signal.removeEventListener("abort", abort);
      abort();
    }
    await new Promise(resolve => setTimeout(resolve, MODEL_RETRY_DELAYS[attempt]));
  }
}

async function loadModel(refreshNetwork) {
  if (typeof PACKED_MODEL === "undefined") throw new Error("Stage the local weights before separation");
  if (typeof DecompressionStream !== "function") importScripts("./fflate-0.8.3.js");
  const parts = PACKED_MODEL;
  const total = parts.reduce((sum, part) => sum + part.bytes, 0);
  const loaded = parts.map(() => 0);
  const saved = parts.map(() => false);
  let lastStep = -1;
  const model = new Uint8Array(MODEL_BYTES);
  const job = new AbortController();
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
    const url = "./weights-" + part.hash.slice(0, 12) + "/" + part.offset + ".bin";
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
      bytes = await downloadPart(url, part, stored || refreshNetwork, job.signal, size => report(index, size));
      try { await cache?.put(key, new Response(bytes)); } catch { /* Quota or private mode. */ }
    }
    // Unshuffle directly into the final model. Do not hold a full second
    // decompressed part for each of the in-flight gzip readers.
    const high = Math.ceil(part.length / 2);
    let written = 0;
    function unpack(chunk) {
      if (written + chunk.length > part.length) throw new Error("Model length mismatch");
      for (let i = 0; i < chunk.length; i++, written++) {
        const j = written < high ? 2 * written : 2 * (written - high) + 1;
        model[part.offset + j] = chunk[i];
      }
    }
    if (typeof DecompressionStream === "function") {
      const source = new ReadableStream({ start(c) { c.enqueue(bytes); c.close(); } });
      const reader = source.pipeThrough(new DecompressionStream("gzip")).getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        unpack(value);
      }
    } else {
      unpack(self.fflate.gunzipSync(bytes));
    }
    if (written !== part.length) throw new Error("Model length mismatch");
  }

  let next = 0;
  async function consume() {
    while (next < parts.length) {
      job.signal.throwIfAborted();
      await loadPart(next++);
    }
  }
  const concurrency = modelConcurrency();
  const deadline = setTimeout(() => job.abort(), 15 * 60 * 1000);
  try {
    await Promise.all(Array.from({ length: Math.min(concurrency, parts.length) }, consume));
  } finally {
    clearTimeout(deadline);
    job.abort();
  }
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

function wav(frames, sampleRate) {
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
  function write(block, left, right) {
    const { start, begin, end, fade } = block;
    for (let frame = begin; frame < end; frame++) {
      const i = frame - start, offset = 44 + frame * 4;
      let l = left(i), r = right(i);
      if (frame < begin + fade) {
        const w = (1 - Math.cos(Math.PI * (frame - begin) / (fade - 1))) / 2;
        l = (1 - w) * view.getInt16(offset, true) / 32768 + w * l;
        r = (1 - w) * view.getInt16(offset + 2, true) / 32768 + w * r;
      }
      view.setInt16(offset, quantize(l), true);
      view.setInt16(offset + 2, quantize(r), true);
    }
  }
  return { out, write };
}

async function separate(engine, left, right, sampleRate, consume, skip = 0) {
  const frames = left.length + skip;
  if (!left.length || right.length !== left.length || sampleRate !== 44100) {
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
    const heap = engine.HEAPF32;
    function load(channel, ptr) {
      const i = ptr >>> 2;
      if (skip) heap.fill(0, i, i + skip);
      heap.set(channel, i + skip);
    }
    load(left, inputLeft);
    load(right, inputRight);
    await engine._modelDemixSegment(inputLeft, inputRight, frames, ...stems, 0, 0, 0, 0, 0, 0, false);
    if (!consume) return;
    // Drop the exact number of prepended frames before combining passes.
    const [dl, dr, bl, br, ol, or, vl, vr] = stems.map(address =>
      new Float32Array(engine.HEAPF32.buffer, address + 4 * skip, left.length));
    consume(vl, vr, i => dl[i] + bl[i] + ol[i], i => dr[i] + br[i] + or[i]);
  } finally {
    for (const pointer of allocations) engine._free(pointer);
  }
}

function desktop() {
  return navigator.deviceMemory >= 8 && navigator.hardwareConcurrency >= 8 &&
    !navigator.userAgentData?.mobile && !/Android|Mobile/i.test(navigator.userAgent);
}

function modelConcurrency() {
  const connection = navigator.connection;
  if (connection?.saveData) return 1;
  if (desktop()) return 3;
  const memory = navigator.deviceMemory;
  const slowLink = connection?.effectiveType === "2g" || connection?.effectiveType === "slow-2g";
  // One extra part overlaps CDN response latency without running three
  // compressed buffers and cache writes on a phone.
  if (navigator.hardwareConcurrency >= 4 && (memory === undefined || memory >= 4) && !slowLink) return 2;
  return 1;
}

const WINDOW_FRAMES = 343980;
const STRIDE = 257985;
const SHIFT = 22050; // first and only call per instance starts with zero offset
const PREVIEW_FRAMES = 5 * 44100;

// The native overlap accumulator is [frames, stereo, four sources]. The
// first stride includes half a second of alignment padding. Mirror Demucs'
// FP32 normalization and the final WAV quantizer, without another inference.
function firstFive(heap, output, weights, scale, mean) {
  const stems = (output >>> 2) + SHIFT * 8;
  const weight = (weights >>> 2) + SHIFT;
  const sample = (i, channel) => Math.fround(
    Math.fround(Math.fround(heap[stems + i * 8 + channel] / heap[weight + i]) * scale) + mean);
  const band = (i, ch) => sample(i, ch) + sample(i, ch + 1) + sample(i, ch + 2);
  const block = { start: 0, begin: 0, end: PREVIEW_FRAMES, fade: 0 };
  const vocals = wav(PREVIEW_FRAMES, 44100), instrumental = wav(PREVIEW_FRAMES, 44100);
  vocals.write(block, i => sample(i, 3), i => sample(i, 7));
  instrumental.write(block, i => band(i, 0), i => band(i, 4));
  return { vocals: vocals.out, instrumental: instrumental.out };
}

function lanesFor(frames) {
  // Every lane needs its own model and scratch space. Unknown memory, mobile
  // and browsers without JS promise integration always use the original path.
  if (!desktop() || !(navigator.deviceMemory >= 16) ||
      typeof WINDOW_WASM === "undefined" || typeof Worker !== "function" ||
      typeof WebAssembly.Suspending !== "function" || typeof WebAssembly.promising !== "function") return 1;
  const count = Math.ceil((frames + SHIFT) / STRIDE);
  // A full-song mixer plus fixed-size inference workspaces. Keep the
  // conservative path when the browser's memory estimate is low or absent.
  if (navigator.deviceMemory < 32 && frames > 44100 * 60) return 1;
  const high = navigator.deviceMemory >= 32 && navigator.hardwareConcurrency >= 12;
  // Use the smallest pool achieving the same number of batches (e.g. 4
  // for 8 windows and 5 for 10). Six raised peak RSS on long recordings.
  const limit = high ? 5 : 2;
  return Math.ceil(count / Math.ceil(count / limit));
}

async function compile(file) {
  const response = await fetch("./" + file, { cache: "force-cache" });
  if (!response.ok) throw new Error("Missing audio engine");
  return WebAssembly.compile(await response.arrayBuffer());
}

function supportsMatrixPeer() {
  return (!!navigator.userAgentData?.mobile || /Android|Mobile/i.test(navigator.userAgent)) &&
    navigator.hardwareConcurrency >= 4 &&
    (navigator.deviceMemory === undefined || navigator.deviceMemory >= 4) &&
    typeof MATRIX_WASM !== "undefined" && typeof MATRIX_KERNEL !== "undefined" &&
    typeof Worker === "function" && typeof WebAssembly.Suspending === "function" &&
    typeof WebAssembly.promising === "function";
}

function matrixPeerLimit(frames) {
  // Longer jobs amortize helper startup. With an absent memory hint retain
  // the existing single helper even if the browser reports many cores.
  if (frames < 30 * 44100 || navigator.deviceMemory < 8 ||
      navigator.deviceMemory === undefined || navigator.hardwareConcurrency < 8) return 1;
  return navigator.deviceMemory >= 16 && navigator.hardwareConcurrency >= 12 ? 3 : 2;
}

function matrixPeer(getEngine, limit) {
  const peers = [];
  let stopped = false, pending, settle;
  const started = new Promise(resolve => { settle = resolve; });

  function close(peer) {
    peer.ready = false;
    peer.closed = true;
    peer.worker.terminate();
    peer.resolve?.(null);
    if (peers.length === limit && peers.every(entry => entry.closed)) settle(false);
  }
  const stop = () => {
    stopped = true;
    settle(false);
    peers.forEach(close);
  };

  // All helpers share the compiled module. Each owns only a reusable tile.
  void compile(MATRIX_KERNEL).then(module => {
    if (stopped) return;
    for (let i = 0; i < limit; i++) {
      const worker = new Worker("./matrix-worker.js");
      const peer = { worker, ready: false };
      peers.push(peer);
      worker.onerror = event => { event.preventDefault(); close(peer); };
      worker.onmessageerror = () => close(peer);
      worker.onmessage = ({ data }) => {
        if (data === "ready") {
          peer.ready = true;
          settle(true);
        } else peer.resolve?.(data);
      };
      worker.postMessage(module);
    }
  }).catch(stop);

  function start(out, a, b, rows, depth, columns) {
    const work = rows * depth * columns;
    if (work < 18_000_000 || (rows & 3) || (columns & 7)) return 0;
    const available = peers.filter(peer => peer.ready);
    if (!available.length) return 0;
    const groups = columns / 4;
    // An extra trip is worthwhile only on larger products. Keep alignment
    // with Eigen's groups of four packed columns.
    const extraWork = limit > 2 ? 22_000_000 : 32_000_000;
    const count = Math.min(available.length, 1 + Math.floor((work - 18_000_000) / extraWork),
      Math.max(1, Math.floor(groups / 2) - 1));
    if (!count) return 0;
    const local = Math.ceil(groups / (count + 1)) * 4;
    const aLength = rows * depth;
    const tiles = [];
    for (let offset = local; offset < columns; offset += local) {
      const width = Math.min(local, columns - offset);
      const cOffset = aLength + width * depth;
      const bytes = (cOffset + rows * width) * Float32Array.BYTES_PER_ELEMENT;
      if (bytes > 8 * 1024 * 1024) return 0;
      tiles.push({ peer: available[tiles.length], offset, width, cOffset, bytes });
    }

    try {
      const { HEAPF32: heap, HEAPU32: words } = getEngine();
      const stride = words[(out + 4) >>> 2];
      const base = words[out >>> 2] >>> 2;
      const input = heap.subarray(a >>> 2, (a >>> 2) + aLength);
      for (const tile of tiles) {
        const { peer, offset, width, cOffset, bytes } = tile;
        if (!peer.buffer || peer.buffer.byteLength < bytes) peer.buffer = new ArrayBuffer(bytes);
        const packet = new Float32Array(peer.buffer);
        const destination = base + offset * stride;
        const right = (b >>> 2) + offset * depth;
        packet.set(input);
        packet.set(heap.subarray(right, right + width * depth), aLength);
        if (stride === rows) packet.set(heap.subarray(destination, destination + width * rows), cOffset);
        else for (let column = 0; column < width; column++) {
          const source = destination + column * stride;
          packet.set(heap.subarray(source, source + rows), cOffset + column * rows);
        }
        tile.result = new Promise(resolve => { peer.resolve = resolve; });
        peer.worker.postMessage({ buffer: peer.buffer, rows, depth, columns: width }, [peer.buffer]);
      }
      pending = { tiles, rows, stride, base };
      return local;
    } catch {
      stop();
      return 0;
    }
  }

  const join = new WebAssembly.Suspending(async () => {
    const { tiles, rows, stride, base } = pending;
    const timeout = setTimeout(() => tiles.forEach(({ peer }) => close(peer)), 5000);
    const replies = tiles.length === 1 ? [await tiles[0].result] : await Promise.all(tiles.map(tile => tile.result));
    clearTimeout(timeout);
    pending = undefined;
    let complete = true;
    for (let i = 0; i < tiles.length; i++) {
      const { peer, bytes } = tiles[i];
      const buffer = replies[i];
      if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < bytes) {
        close(peer);
        complete = false;
      } else peer.buffer = buffer;
    }
    // The native fallback starts at the first remote column. Leave the
    // destination intact unless all tiles arrived, so it can add them once.
    if (!complete) return 0;

    const heap = getEngine().HEAPF32;
    for (const { peer, offset, width, cOffset } of tiles) {
      const samples = new Float32Array(peer.buffer);
      const destination = base + offset * stride;
      if (stride === rows) heap.set(samples.subarray(cOffset, cOffset + width * rows), destination);
      else for (let column = 0; column < width; column++) {
        const source = cOffset + column * rows;
        heap.set(samples.subarray(source, source + rows), destination + column * stride);
      }
    }
    return 1;
  });

  async function wait() {
    // Wait for the first helper only. More can join after the song starts.
    const timer = setTimeout(stop, 2000);
    try { return await started && peers.some(peer => peer.ready); }
    finally { clearTimeout(timer); }
  }
  return { imports: { start, join }, wait, stop };
}

async function init(module, windows, preview = false, matrix) {
  let demix;
  const audition = {
    first(...args) {
      if (!preview) return;
      preview = false;
      try {
        const clip = firstFive(engine.HEAPF32, ...args);
        self.postMessage({ stage: "preview", ...clip }, [clip.vocals, clip.instrumental]);
      } catch { /* An optional preview must never interrupt the full pass. */ }
    },
  };
  const engine = await libdemucs({
    print() {},
    instantiateWasm(imports, receive) {
      const instance = new WebAssembly.Instance(module, { ...imports, windows, audition, matrix });
      if (windows || matrix) demix = WebAssembly.promising(instance.exports.x);
      return receive(instance);
    },
  });
  if (demix) engine._modelDemixSegment = demix;
  return engine;
}

// One input/output buffer per peer is shuttled back and forth. Its prefix
// carries interleaved normalized stereo in, all four Float32 stems come out.
// Ownership returns to the leader before another window can be submitted.
function sendWindow(worker, engine, address, total, index, buffer) {
  const start = index * STRIDE;
  const frames = Math.min(WINDOW_FRAMES, total - start);
  if (!Number.isInteger(index) || index < 1 || frames < 1 || address % 4)
    throw new Error("Invalid window request");
  const offset = (address >>> 2) + start * 2;
  const input = engine.HEAPF32.subarray(offset, offset + frames * 2);
  if (input.length !== frames * 2) throw new Error("Missing window input");
  const samples = new Float32Array(buffer ?? new ArrayBuffer(WINDOW_FRAMES * 8 * 4));
  samples.set(input);
  worker.postMessage({ index, frames, samples }, [samples.buffer]);
}

// Enter Demucs once with just enough storage for a single window. The JSPI
// receive hook overwrites its input after preprocessing, before any network
// layers run. The WASM loop releases the result and waits for the next job.
async function runLane({ module, model }) {
  let job;
  const engine = await init(module, {
    receive: new WebAssembly.Suspending((_index, _length, _song, _total, address) =>
      new Promise((resolve, reject) => {
        self.onmessage = ({ data }) => {
          const { frames, samples } = data;
          if (!Number.isInteger(frames) || frames < 1 || frames > WINDOW_FRAMES ||
              !(samples instanceof Float32Array) || samples.length !== WINDOW_FRAMES * 8) {
            reject(new Error("Invalid inference input"));
            return;
          }
          job = data;
          engine.HEAPF32.set(samples.subarray(0, frames * 2), address >>> 2);
          resolve(-frames);
        };
      })),
    publish(_index, frames, address) {
      const { index, samples } = job;
      if (job.frames !== frames) throw new Error("Window length changed");
      const offset = address >>> 2;
      const output = engine.HEAPF32.subarray(offset, offset + frames * 8);
      if (output.length !== frames * 8) throw new Error("Missing window output");
      samples.set(output);
      self.postMessage({ index, samples: samples.subarray(0, output.length) }, [samples.buffer]);
      job = null;
    },
  });
  prepareEngine(engine, model);
  model.buffer.transfer?.(0);
  model = null;
  const scratch = new Float32Array(WINDOW_FRAMES - SHIFT);
  self.postMessage({ stage: "started" });
  await separate(engine, scratch, scratch, 44100);
}

function startLane(worker, data) {
  let deliver, started;
  const ready = new Promise(resolve => { started = resolve; });
  const deadline = setTimeout(() => started(false), 30000);
  const pending = () => new Promise(resolve => { deliver = resolve; });
  let next = pending();
  const fail = () => { clearTimeout(deadline); started(false); deliver(null); };
  worker.onerror = event => { event.preventDefault(); fail(); };
  worker.onmessageerror = fail;
  worker.onmessage = ({ data }) => {
    if (data.stage === "started") { clearTimeout(deadline); started(true); }
    if (data.stage === "error") fail();
    if (data.samples) deliver(data);
  };
  worker.postMessage(data);
  const take = async (index, frames) => {
    const timeout = setTimeout(fail, 180000);
    const packet = await next;
    clearTimeout(timeout);
    if (packet?.index !== index || !(packet.samples instanceof Float32Array) ||
        packet.samples.length !== frames * 8 || frames > WINDOW_FRAMES)
      throw new Error("Window unavailable");
    next = pending();
    return packet.samples;
  };
  return { worker, ready, take };
}

const QUALITY_SHIFT = 11531;
const countWindows = length => Math.ceil((length + SHIFT) / STRIDE);

// On constrained devices bound the native song-sized tensors as well as the
// window working set. Keep a stride on each side, then join only the centers.
function blocksFor(frames, compact) {
  const stride = compact && frames > 8 * STRIDE ? 6 * STRIDE : frames;
  const blocks = [];
  for (let begin = 0; begin === 0 || begin + 4410 < frames; begin += stride) {
    blocks.push({
      start: Math.max(0, begin - STRIDE),
      stop: Math.min(frames, begin + stride + STRIDE),
      begin,
      end: Math.min(frames, begin + stride + 4410),
      fade: begin ? 4410 : 0,
    });
  }
  return blocks;
}

async function splitBlocks(engine, job, pool) {
  const { left, right, sampleRate, quality } = job;
  const high = quality === "high";
  const { reconcile } = high ? await import("./reconcile.mjs") : {};
  const blocks = blocksFor(left.length, pool.lanes === 1 && job.compact);
  const shifts = high ? [0, QUALITY_SHIFT] : [0];
  const totalWindows = blocks.reduce((sum, b) =>
    sum + shifts.reduce((n, skip) => n + countWindows(b.stop - b.start + skip), 0), 0);
  let completed = 0;
  const vocals = wav(left.length, sampleRate), instrumental = wav(left.length, sampleRate);
  for (const block of blocks) {
    const a = left.subarray(block.start, block.stop), b = right.subarray(block.start, block.stop);
    const average = high ? Array.from({ length: 4 }, () => new Float32Array(a.length)) : null;
    const before = completed;
    for (const skip of shifts) {
      pool.length = a.length + skip + SHIFT;
      pool.count = countWindows(a.length + skip);
      pool.final = completed + pool.count === totalWindows;
      const scale = high ? 0.98 : 1;
      const progress = (before + (completed - before) * scale) / totalWindows;
      self.postMessage({ stage: "splitting", quality, lanes: pool.lanes, progress,
        span: scale * pool.count / totalWindows, totalWindows, completed,
        pass: skip ? 2 : 1, compact: blocks.length > 1 });
      await separate(engine, a, b, sampleRate, (vl, vr, il, ir) => {
        if (!high) {
          vocals.write(block, i => vl[i], i => vr[i]);
          instrumental.write(block, il, ir);
          return;
        }
        for (let i = 0; i < a.length; i++) {
          average[0][i] += vl[i] * 0.5;
          average[1][i] += vr[i] * 0.5;
          average[2][i] += il(i) * 0.5;
          average[3][i] += ir(i) * 0.5;
        }
      }, skip);
      completed += pool.count;
    }
    if (high) {
      reconcile(a, b, average, fraction => self.postMessage({ stage: "splitting", quality,
        lanes: pool.lanes, refining: true, totalWindows, completed,
        progress: (before + (completed - before) * (0.98 + fraction * 0.02)) / totalWindows }));
      vocals.write(block, i => average[0][i], i => average[1][i]);
      instrumental.write(block, i => average[2][i], i => average[3][i]);
    }
  }
  return { vocals: vocals.out, instrumental: instrumental.out, quality, lanes: pool.lanes, totalWindows };
}

async function parallel(module, model, job, lanes) {
  const peers = [];
  const pool = { lanes };
  function stop() {
    peers.forEach(peer => peer.worker.terminate());
    peers.length = 0;
    pool.lanes = 1;
  }
  try {
    for (let lane = 1; lane < lanes; lane++) {
      const worker = new Worker(self.location.href);
      try {
        peers[lane] = startLane(worker, { module, model, lane });
        // Only one cloned model in transit. Reuse the initialized peers on
        // the second pass, never allocate a second pool for high quality.
        if (!await peers[lane].ready) {
          stop();
          break;
        }
      } catch (error) {
        worker.terminate();
        throw error;
      }
    }
    let scratch;
    const engine = await init(module, {
      receive: new WebAssembly.Suspending(async (index, frames, address, total) => {
        const { count } = pool;
        if (total !== pool.length || index >= count ||
            frames !== Math.min(WINDOW_FRAMES, total - index * STRIDE))
          throw new Error("Unexpected Demucs window geometry");
        try {
          if (index === 0) {
            peers.forEach(({ worker }, lane) => sendWindow(worker, engine, address, total, lane));
          }
          const peer = peers[index % lanes];
          if (!peer) return 0;
          const samples = await peer.take(index, frames);
          engine.HEAPF32.set(samples, scratch >>> 2);
          if (index + lanes < count) {
            sendWindow(peer.worker, engine, address, total, index + lanes, samples.buffer);
          } else if (pool.final) {
            peer.worker.terminate();
          }
          self.postMessage({ msg: "PROGRESS_UPDATE", data: (index + 1) / count });
          return scratch;
        } catch {
          // Keep completed overlap-add results. Process this and all remaining
          // windows locally if a peer fails, times out or cannot allocate.
          stop();
          self.postMessage({ stage: "serial" });
          return 0;
        }
      }),
      publish() { throw new Error("Leader cannot publish a helper window"); },
    }, job.preview);
    prepareEngine(engine, model);
    model.buffer.transfer?.(0);
    model = null;
    scratch = engine._malloc(WINDOW_FRAMES * 8 * 4);
    if (!scratch) throw new Error("Window allocation failed");
    try {
      return await splitBlocks(engine, job, pool);
    } finally {
      engine._free(scratch);
    }
  } finally {
    stop();
  }
}

async function run(job) {
  const { left, right, sampleRate, quality, refreshNetwork } = job;
  if (!(left instanceof Float32Array) || !(right instanceof Float32Array) || !left.length ||
      left.length !== right.length || left.length > 44100 * 300 || sampleRate !== 44100 ||
      !["standard", "high"].includes(quality)) throw new Error("Invalid separation request");
  const lanes = job.compact ? 1 : lanesFor(left.length);
  let engine;
  const matrix = lanes === 1 && !job.compact && supportsMatrixPeer()
    ? matrixPeer(() => engine, matrixPeerLimit(left.length)) : null;
  job.preview = !!job.preview && left.length > STRIDE && (quality === "high" || countWindows(left.length) > lanes);
  job.compact ||= !desktop() || navigator.deviceMemory < 16;
  self.postMessage({ stage: "loading", progress: null });
  const runtime = compile(lanes > 1 ? WINDOW_WASM : matrix ? MATRIX_WASM : SERIAL_WASM).catch(() => null);
  try {
    let model;
    try {
      model = await loadModel(refreshNetwork);
    } catch {
      self.postMessage({ stage: "error", reason: "model" });
      return;
    }
    self.postMessage({ stage: "initializing", progress: null, lanes });
    const module = await runtime;
    let result;
    if (lanes > 1 && module) {
      // The page retains the original audio for a compact retry if the leader fails.
      result = await parallel(module, model, job, lanes);
    } else {
      if (matrix && module && await matrix.wait()) {
        try {
          engine = await init(module, undefined, job.preview, matrix.imports);
        } catch {
          matrix.stop();
        }
      }
      if (!engine) {
        const compact = !matrix && lanes === 1 && module ? module : await compile(SERIAL_WASM);
        engine = await init(compact, undefined, job.preview);
      }
      prepareEngine(engine, model);
      model.buffer.transfer?.(0);
      model = null;
      result = await splitBlocks(engine, job, { lanes: 1 });
    }
    self.postMessage({ stage: "done", ...result }, [result.vocals, result.instrumental]);
  } finally {
    matrix?.stop();
  }
}

self.onmessage = async ({ data }) => {
  try {
    if (data.lane) return await runLane(data);
    // Tabs already open on PR 6 send the original Standard-only message.
    // Preserve this wire format across the rollout without changing inference.
    if (data.quality === undefined) data.quality = "standard";
    await run(data);
  } catch {
    self.postMessage({ stage: "error" });
  }
};
