import assert from "node:assert/strict";
import { createHash, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { gzipSync } from "node:zlib";

const worker = readFileSync(new URL("../public/audio-engine/split-worker.js", import.meta.url), "utf8");
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const raw = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]);
const packed = [gzipSync(Buffer.from([1, 3, 2, 4])), gzipSync(Buffer.from([5, 7, 6, 8]))];
const manifest = packed.map((bytes, index) => ({ offset: index * 4, length: 4, bytes: bytes.length, hash: sha256(bytes) }));
const fixture = worker.replace(/^const MODEL_BYTES = .*;$/m, "const MODEL_BYTES = 8;")
  .replace(/^const MODEL_SHA256 = .*;$/m, 'const MODEL_SHA256 = "' + sha256(raw) + '";');
const responseHeaders = bytes => ({ "Content-Length": bytes.length });

async function downloadHarness(t, respond, navigator = { hardwareConcurrency: 2, userAgent: "Mobile" }) {
  const attempts = [0, 0];
  const entries = new Map();
  const server = createServer((request, response) => {
    const index = request.url.endsWith("/0.bin") ? 0 : 1;
    const bytes = packed[index];
    if (!respond(index, ++attempts[index], response, bytes)) {
      response.writeHead(200, responseHeaders(bytes)).end(bytes);
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const origin = "http://127.0.0.1:" + server.address().port;
  const load = runInNewContext(fixture + "\nloadModel", {
    PACKED_MODEL: manifest,
    self: { location: { origin }, postMessage() {} },
    navigator,
    caches: { open: async () => ({
      match: async key => entries.get(key)?.clone(),
      put: async (key, response) => { entries.set(key, response); },
      delete: async key => entries.delete(key),
    }) },
    crypto: webcrypto, AbortSignal, AbortController, DecompressionStream, ReadableStream, Response, URL,
    fetch: (path, options) => fetch(new URL(path, origin + "/audio-engine/"), options),
    // Shrink timeouts/backoff so a stalled response is tested in under a second.
    setTimeout: (fn, ms) => setTimeout(fn, Math.max(5, ms / 100)),
    clearTimeout,
  });
  return { async load(refresh = false) { assert.deepEqual(Buffer.from(await load(refresh)), raw); }, attempts, entries };
}

for (const [name, fault] of [
  ["connection closes before headers", response => response.destroy()],
  ["response closes after bytes arrived", (response, bytes) => {
    response.writeHead(200, responseHeaders(bytes)).write(bytes.subarray(0, 4));
    setTimeout(() => response.destroy(), 20);
  }],
  ["response stops sending bytes", (response, bytes) => {
    response.writeHead(200, responseHeaders(bytes)).write(bytes.subarray(0, 4));
  }],
  ["complete response has the wrong checksum", (response, bytes) => {
    response.writeHead(200, responseHeaders(bytes)).end(Buffer.alloc(bytes.length));
  }],
]) {
  test(name + " then recovers", { timeout: 2500 }, async t => {
    const harness = await downloadHarness(t, (index, attempt, response, bytes) => {
      if (index !== 0 || attempt !== 1) return false;
      fault(response, bytes);
      return true;
    });
    await harness.load();
    assert.deepEqual(harness.attempts, [2, 1]);
    assert.equal(harness.entries.size, 2);
    await harness.load();
    assert.deepEqual(harness.attempts, [2, 1]);
  });
}

test("persistent failure stops and a new run reuses only verified parts", { timeout: 2500 }, async t => {
  let connected = false;
  const harness = await downloadHarness(t, (index, _attempt, response, bytes) => {
    if (index === 0 || connected) return false;
    response.writeHead(200, responseHeaders(bytes)).end(Buffer.alloc(bytes.length));
    return true;
  });
  await assert.rejects(() => harness.load());
  assert.deepEqual(harness.attempts, [1, 3]);
  assert.equal(harness.entries.size, 1);
  connected = true;
  await harness.load(true);
  assert.deepEqual(harness.attempts, [1, 4]);
  assert.equal(harness.entries.size, 2);
});

for (const [label, capabilities, parallel] of [
  ["eligible phone", { hardwareConcurrency: 8 }, 2],
  ["data saving", { hardwareConcurrency: 8, deviceMemory: 8, connection: { saveData: true } }, 1],
  ["low memory", { hardwareConcurrency: 8, deviceMemory: 2 }, 1],
  ["slow connection", { hardwareConcurrency: 8, connection: { effectiveType: "2g" } }, 1],
]) {
  test(label + " bounds simultaneous model requests", { timeout: 2500 }, async t => {
    let active = 0;
    let peak = 0;
    const harness = await downloadHarness(t, (_index, _attempt, response, bytes) => {
      peak = Math.max(peak, ++active);
      response.on("finish", () => { active--; });
      setTimeout(() => response.writeHead(200, responseHeaders(bytes)).end(bytes), 100);
      return true;
    }, { userAgent: "Mobile", ...capabilities });
    await harness.load();
    assert.equal(peak, parallel);
  });
}
