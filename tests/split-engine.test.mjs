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
  const serial = await WebAssembly.compile(await windowEngine(runtime, { parallel:false }));
  assert.deepEqual(WebAssembly.Module.imports(serial), WebAssembly.Module.imports(original));
  assert.deepEqual(WebAssembly.Module.exports(serial), WebAssembly.Module.exports(original));
  for (const parallel of [false,true]) {
    const packaged=await WebAssembly.compile(await windowEngine(runtime,{parallel,preview:true}));
    const imports=WebAssembly.Module.imports(packaged);
    assert.deepEqual(imports.filter(i=>i.module==="audition"),[
      {module:"audition",name:"first",kind:"function"},
    ]);
    assert.deepEqual(imports.filter(i=>i.module!=="audition"),WebAssembly.Module.imports(parallel?variant:serial));
  }
  await assert.rejects(windowEngine(runtime.subarray(1)), /Unrecognized/);
});

function worker(overrides = {}) {
  return runInNewContext(source + "\n;({lanesFor,startLane,sendWindow,blocksFor,firstFive})", {
    Float32Array,
    self: {}, navigator: desktop, WINDOW_WASM: "test.wasm", Worker: class {},
    WebAssembly: { Suspending() {}, promising() {} }, setTimeout, clearTimeout, ...overrides,
  });
}

test("first stride audition trims the shift, restores normalization and leaves native PCM alone",()=>{
  const {firstFive}=worker();
  const n=5*44100, offset=22050, weights=(n+offset)*8;
  assert(n+offset<=257985);
  const heap=new Float32Array(weights+n+offset);
  heap.fill(0.5,weights);
  heap.set([0.25,0.125,0.125,0.5,-0.25,-0.25,-0.25,-0.5],offset*8);
  heap[weights-1]=0.125;
  const copy=heap.slice();
  const {vocals,instrumental}=firstFive(heap,0,weights*4,0.5,0.125);
  assert.deepEqual(heap,copy);
  for(const wave of [vocals,instrumental])assert.equal(wave.byteLength,44+n*4);
  const v=new Int16Array(vocals,44),b=new Int16Array(instrumental,44);
  assert.deepEqual([...v.slice(0,2)],[20479,-12288]);
  assert.deepEqual([...b.slice(0,2)],[28671,-12288]);
  assert.equal(v.at(-1),8192);
});

test("only eligible desktops use multiple windows, with memory and length limits", () => {
  const { lanesFor } = worker();
  assert.equal(lanesFor(257985 - 22050), 1);
  assert.equal(lanesFor(257985 - 22050 + 1), 2);
  assert.equal(lanesFor(12 * 44100), 3);
  assert.equal(lanesFor(5 * 257985 - 22050), 5);
  assert.equal(lanesFor(6 * 257985 - 22050), 3);
  assert.equal(lanesFor(7 * 257985 - 22050), 4);
  assert.equal(lanesFor(7 * 257985 - 22050 + 1), 4);
  assert.equal(lanesFor(60 * 44100), 4);
  for (const frames of [120 * 44100, 120 * 44100 + 1, 7922530, 300 * 44100]) {
    assert.equal(lanesFor(frames), 5);
  }
  for (const change of [{ deviceMemory: 8 }, { deviceMemory: undefined },
    { hardwareConcurrency: 4 }, { userAgent: "Mobile" }, { userAgentData: { mobile: true } }]) {
    const guarded = worker({ navigator: { ...desktop, ...change } });
    assert.equal(guarded.lanesFor(529200), 1);
    assert.equal(guarded.lanesFor(7922530), 1);
  }
  assert.equal(worker({ WebAssembly: {} }).lanesFor(529200), 1);
  assert.equal(worker({ Worker: undefined }).lanesFor(529200), 1);
  const medium = worker({ navigator: { ...desktop, deviceMemory: 16 } });
  assert.equal(medium.lanesFor(529200), 2);
  assert.equal(medium.lanesFor(44100 * 60), 2);
  assert.equal(medium.lanesFor(44100 * 60 + 1), 1);
  assert.equal(worker({ navigator: { ...desktop, hardwareConcurrency: 8 } }).lanesFor(7922530), 2);
});

test("each peer gets exactly one reusable tensor with the right stereo prefix, overlap and tail", () => {
  const { sendWindow } = worker();
  const step = 257985;
  const total = 2 * step + 343980;
  const address = 512;
  const HEAPF32 = new Float32Array(total * 2 + address / 4);
  for (let i = 0; i < HEAPF32.length; i++) HEAPF32[i] = i;
  let packet;
  const peer = { postMessage: (data, transfer) => { packet = structuredClone(data, { transfer }); } };
  sendWindow(peer, { HEAPF32 }, address, total, 1);
  const { samples, frames } = packet;
  assert.equal(frames, 343980);
  assert.equal(samples.length, 8 * frames);
  assert.equal(samples[0], address / 4 + step * 2);
  assert.equal(samples[2 * frames - 1], address / 4 + (step + frames) * 2 - 1);
  sendWindow(peer, { HEAPF32 }, address, total, 2, samples.buffer);
  assert.equal(samples.byteLength, 0);
  assert.equal(packet.samples[2 * frames - 1], HEAPF32.length - 1);
  sendWindow(peer, { HEAPF32 }, address, total, 3, packet.samples.buffer);
  assert.equal(packet.frames, 343980 - step);
  assert.equal(packet.samples[2 * packet.frames - 1], HEAPF32.length - 1);
  assert.throws(() => sendWindow(peer, { HEAPF32 }, address, total, 4));
  assert.throws(() => sendWindow(peer, { HEAPF32 }, address, total + 1, 3));
});

test("accept only the expected full, ordered float window, without queuing another job", async () => {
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
  assert.deepEqual(sent, ["start"]);
  lane.onmessage({ data: { index: 4, samples } });
  await assert.rejects(peer.take(4, 12), /Window unavailable/);
  const failed = worker().startLane(lane, "again");
  lane.onerror({ preventDefault() {} });
  assert.equal(await failed.ready, false);
});

test("compact blocks cap native buffers and crossfade only contiguous center ranges", () => {
  const { blocksFor } = worker();
  const stride = 257985;
  for (const n of [100, stride * 8, stride * 8 + 1, stride * 12 + 1, 7922530, 300 * 44100]) {
    assert.equal(blocksFor(n, false).length, 1);
    const blocks = blocksFor(n, true);
    let last = 0;
    for (const {begin, end, start, stop, fade} of blocks) {
      assert(begin >= start && end <= stop && stop <= n);
      assert(stop - start <= 8 * stride);
      assert(begin <= last && last - begin <= 4410);
      assert.equal(fade, last - begin);
      if(begin)assert.equal(fade,4410);
      last = end;
    }
    assert.equal(last, n);
  }
});

test("open PR 6 tabs retain Standard, explicit current quality is preserved",async()=>{
  const seen=[];
  const self={postMessage(){throw Error("Unexpected worker error");}};
  runInNewContext(source+"\nrun = job => record(job.quality);",{self,record:mode=>seen.push(mode)});
  await self.onmessage({data:{}});
  await self.onmessage({data:{quality:"high"}});
  await self.onmessage({data:{quality:"bad"}});
  assert.deepEqual(seen,["standard","high","bad"]);
});
