// Include the pinned weights in an isolated preview's static assets.
// Pass a previously verified model path to avoid downloading it again.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const source = await readFile("public/audio-engine/split-worker.js", "utf8");
const constant = name => {
  const value = source.match(new RegExp('^const ' + name + ' = "([^"]+)";', "m"));
  if (!value) throw new Error("Missing worker constant " + name);
  return value[1];
};
const digest = constant("MODEL_SHA256");
const url = constant("MODEL_URL");
let bytes;
if (process.argv[2]) {
  bytes = await readFile(process.argv[2]);
} else {
  const response = await fetch(url, { signal: AbortSignal.timeout(900000) });
  if (!response.ok) throw new Error("Model download returned " + response.status);
  bytes = Buffer.from(await response.arrayBuffer());
}
if (createHash("sha256").update(bytes).digest("hex") !== digest) throw new Error("Model digest mismatch");
const partSize = 16 * 1024 * 1024;
const dir = "dist/audio-engine/weights-" + digest.slice(0, 12);
await mkdir(dir, { recursive: true });
for (let offset = 0; offset < bytes.length; offset += partSize) {
  await writeFile(dir + "/" + offset + ".bin", bytes.subarray(offset, offset + partSize));
}
await writeFile("dist/audio-engine/split-worker.js", 'const BUNDLED_MODEL_PART_SIZE = ' + partSize + ';\n' + source);
