import test from "node:test";
import assert from "node:assert/strict";
import { clock, full, practiceTime, readCue, renderWave } from "../lib/practice.ts";
import { acceptsSong, isSupportedContainer } from "../lib/split-song.ts";

test("a cue contains only valid times and gains", () => {
  const cue = { start: 1.25, end: 3.75, levels: full };
  assert.deepEqual(readCue(JSON.stringify({ ...cue, filename: "ignore" })), cue);
  for (const value of [null, "{", "{}", '{"levels":null}', ...[
    { start: -1 }, { end: 301 }, { end: 1.25 },
    { levels: { ...full, vocals: 2 } }, { levels: { ...full, original: 0 } },
  ].map(change => JSON.stringify({ ...cue, ...change }))]) assert.equal(readCue(value), null);
});

test("the playhead wraps to A and can stop at B without rounding the selection", () => {
  const range = { start: 1.25, end: 3.75 };
  assert.equal(practiceTime(2.5, 1.25, range, true), 1.25);
  assert.equal(practiceTime(5.25, 2, range, true), 2.25);
  assert.equal(practiceTime(5, 2, range, false), 3.75);
  assert.equal(clock(1.25, true), "0:01.25");
  assert.equal(clock(59.999, true), "1:00.00");
});

test("PCM WAV uses only the requested frames, applies levels, duplicates mono and clips", async () => {
  const buffer = (...samples: number[]) => ({
    length: samples.length, sampleRate: 44100, numberOfChannels: 1,
    getChannelData: () => new Float32Array(samples),
    duration: samples.length / 44100,
    copyFromChannel() { throw new Error("unexpected read"); },
    copyToChannel() { throw new Error("unexpected write"); },
  } satisfies AudioBuffer);
  const audio = {
    original: buffer(0, 0, 0, 0), vocals: buffer(0, 1, -1, 0), instrumental: buffer(0, 0, -1, 0),
  };
  const range = { start: 1/44100, end: 3/44100 };
  const wav = renderWave(audio, { original: 0, vocals: 0.5, instrumental: 1 }, range);
  const bytes = await wav.arrayBuffer();
  assert.equal(bytes.byteLength, 52);
  assert(isSupportedContainer("take.WAV", bytes));
  const view = new DataView(bytes);
  assert.equal(view.getUint32(24, true), 44100);
  assert.deepEqual([44, 46, 48, 50].map(i => view.getInt16(i, true)), [16384, 16384, -32768, -32768]);
  assert.throws(() => renderWave(audio, full, { start: 0, end: 0 }));
});

test("reject disguised audio, malformed M4A lengths and unsupported extensions", () => {
  assert(acceptsSong(new File([], "test.M4A")));
  assert(!acceptsSong(new File([], "song.mp4")));
  const fake = new Uint8Array(16);
  fake.set([0, 0, 0, 1, 102, 116, 121, 112, 255, 255, 255, 255]);
  for (const ext of ["mp3", "wav", "flac", "m4a"]) assert(!isSupportedContainer("bad." + ext, fake.buffer));
});

test("multi-part export preserves the final short chunk and earlier snapshots", async () => {
  const length=262144*2+17;
  const samples=Float32Array.from({length},(_,i)=>(i%1049)/1100);
  const original={
    length, sampleRate:44100, duration:length/44100, numberOfChannels:1, getChannelData:()=>samples,
    copyFromChannel(){throw Error("unexpected read");}, copyToChannel(){throw Error("unexpected write");},
  } satisfies AudioBuffer;
  const blob=renderWave({original},full,{start:0,end:length/44100});
  const bytes=await blob.arrayBuffer(), view=new DataView(bytes);
  assert.equal(view.getUint32(4,true),bytes.byteLength-8);
  assert.equal(view.getUint32(40,true),length*4);
  for (const i of [0,10,262143,262144,524287,524288,length-1]) {
    for(const c of [0,2]) assert.equal(view.getInt16(44+i*4+c,true),Math.round(samples[i]*32767));
  }
});
