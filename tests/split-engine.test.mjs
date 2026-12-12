import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { windowEngine } from "../scripts/window-engine.mjs";

const source = await readFile(new URL("../public/audio-engine/split-worker.js", import.meta.url), "utf8");
const runtime = await readFile(new URL("../public/audio-engine/demucs_free.wasm", import.meta.url));
const desktop = { deviceMemory: 32, hardwareConcurrency: 14, userAgent: "Desktop" };

test("the optional window build preserves exports, adds exactly two imports, and rejects other builds", async () => {
  const original = await WebAssembly.compile(runtime);
  const variant = await WebAssembly.compile(await windowEngine(runtime));
  assert.deepEqual(WebAssembly.Module.exports(variant), WebAssembly.Module.exports(original));
  assert.deepEqual(WebAssembly.Module.imports(variant), [
    ...WebAssembly.Module.imports(original),
    ...["receive", "publish"].map(name => ({ module: "windows", name, kind: "function" })),
  ]);
  await assert.rejects(windowEngine(runtime.subarray(1)), /Unrecognized/);
});

function worker(overrides = {}) {
  return runInNewContext(source + "\n;({lanesFor,startLane})", {
    self: {}, navigator: desktop, WINDOW_WASM: "test.wasm", Worker: class {},
    WebAssembly: { Suspending() {}, promising() {} }, setTimeout, clearTimeout, ...overrides,
  });
}

test("only eligible desktops use multiple windows, with memory and length limits", () => {
  const { lanesFor } = worker();
  assert.equal(lanesFor(257985 - 22050), 1);
  assert.equal(lanesFor(257985 - 22050 + 1), 2);
  assert.equal(lanesFor(12 * 44100), 3);
  assert.equal(lanesFor(61 * 44100), 2);
  assert.equal(lanesFor(121 * 44100), 1);
  for (const change of [{ deviceMemory: 8 }, { deviceMemory: undefined },
    { hardwareConcurrency: 4 }, { userAgent: "Mobile" }, { userAgentData: { mobile: true } }]) {
    assert.equal(worker({ navigator: { ...desktop, ...change } }).lanesFor(529200), 1);
  }
  assert.equal(worker({ WebAssembly: {} }).lanesFor(529200), 1);
  assert.equal(worker({ Worker: undefined }).lanesFor(529200), 1);
  const medium = worker({ navigator: { ...desktop, deviceMemory: 16 } });
  assert.equal(medium.lanesFor(529200), 2);
  assert.equal(medium.lanesFor(44100 * 61), 1);
});

test("accept only the expected full, ordered float window and acknowledge consumption", async () => {
  const sent = [];
  const lane = { postMessage: value => sent.push(value) };
  const peer = worker().startLane(lane, "start");
  lane.onmessage({ data: { stage: "started" } });
  assert.equal(await peer.ready, true);
  lane.onmessage({ data: { msg: "PROGRESS_UPDATE", data: 0.1 } });
  const samples = new Float32Array(8 * 11);
  lane.onmessage({ data: { index: 1, samples } });
  assert.deepEqual(sent, ["start"]);
  assert.equal(await peer.take(1, 11), samples);
  assert.deepEqual(sent, ["start", "continue"]);
  lane.onmessage({ data: { index: 4, samples } });
  await assert.rejects(peer.take(4, 12), /Window unavailable/);
  const failed = worker().startLane(lane, "again");
  lane.onerror();
  assert.equal(await failed.ready, false);
});
