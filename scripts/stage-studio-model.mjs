// Include the pinned weights in the static assets for preview or production.
// Pass a previously verified model path to avoid downloading it again.
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { windowEngine } from "./window-engine.mjs";

const source = await readFile("public/audio-engine/split-worker.js", "utf8");
const constant = name => {
  const value = source.match(new RegExp('^const ' + name + ' = "([^"]+)";', "m"));
  if (!value) throw new Error("Missing worker constant " + name);
  return value[1];
};
const digest = constant("MODEL_SHA256");
const url = "https://huggingface.co/datasets/Retrobear/demucs.cpp/resolve/8f58ac0491bbea657275bcd3e38af1ab3a27bfc9/ggml-model-htdemucs-4s-f16.bin";
let bytes;
const localModel = process.argv[2] || process.env.TRACKVOCAL_MODEL_FILE;
if (localModel) {
  bytes = await readFile(localModel);
} else {
  const response = await fetch(url, { signal: AbortSignal.timeout(900000) });
  if (!response.ok) throw new Error("Model download returned " + response.status);
  bytes = Buffer.from(await response.arrayBuffer());
}
if (createHash("sha256").update(bytes).digest("hex") !== digest) throw new Error("Model digest mismatch");
const partSize = 16 * 1024 * 1024;
// Group the two byte lanes of 16-bit weights before gzip. Every byte is
// restored in the worker, including the final odd byte of the model file.
const parts = [];
for (let offset = 0; offset < bytes.length; offset += partSize) {
  const raw = bytes.subarray(offset, offset + partSize);
  const lanes = Buffer.allocUnsafe(raw.length);
  const high = Math.ceil(raw.length / 2);
  for (let i = 0; i < raw.length; i++) {
    lanes[(i >>> 1) + (i % 2 ? high : 0)] = raw[i];
  }
  const packed = gzipSync(lanes, { level: 5 });
  const hash = createHash("sha256").update(packed).digest("hex");
  const dir = "dist/audio-engine/weights-" + hash.slice(0, 12);
  await mkdir(dir, { recursive: true });
  await writeFile(dir + "/" + offset + ".bin", packed);
  parts.push({ offset, length: raw.length, bytes: packed.length, hash });
}
// Older browsers without streaming gzip can still use the same-origin package.
await copyFile("node_modules/fflate/umd/index.js", "dist/audio-engine/fflate-0.8.3.js");
await copyFile("node_modules/fflate/LICENSE", "dist/audio-engine/FFLATE-LICENSE.txt");
const original = await readFile("public/audio-engine/demucs_free.wasm");
const parallel = await windowEngine(original, { preview: true });
const serial = await windowEngine(original, { parallel: false, preview: true });
const matrix = await windowEngine(original, { parallel: false, preview: true, matrix: true });
const hash = file => createHash("sha256").update(file).digest("hex").slice(0, 12);
const runtime = await readFile("public/audio-engine/demucs_free.js", "utf8");
const windows = "windows-" + hash(parallel) + ".wasm";
const compact = "compact-" + hash(serial) + ".wasm";
const mobile = "matrix-" + hash(matrix.leader) + ".wasm";
const kernel = "product-" + hash(matrix.helper) + ".wasm";
await writeFile("dist/audio-engine/" + windows, parallel);
await writeFile("dist/audio-engine/" + mobile, matrix.leader);
await writeFile("dist/audio-engine/" + kernel, matrix.helper);
await writeFile("dist/audio-engine/" + compact, serial);
const bundle = `const PACKED_MODEL = ${JSON.stringify(parts)};
const WINDOW_WASM = "${windows}";
const SERIAL_WASM = "${compact}";
const MATRIX_WASM = "${mobile}";
const MATRIX_KERNEL = "${kernel}";
${runtime}
${source}`;
await writeFile("dist/audio-engine/split-worker.js", bundle);
