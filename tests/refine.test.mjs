import test from "node:test";
import assert from "node:assert/strict";
import { decodeStem, makePatch, pair, replaceSection, sectionFor } from "../lib/refine.ts";
import { splitFrames } from "../lib/split-song.ts";
import { reconcile } from "../public/audio-engine/reconcile.mjs";

const rate = 44100;
class MemoryAudio {
  constructor({ length, numberOfChannels = 2, sampleRate = rate }) {
    this.numberOfChannels = numberOfChannels;
    this.length = length;
    this.duration = length / sampleRate;
    this.sampleRate = sampleRate;
    this.channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }
  getChannelData(index) { return this.channels[index]; }
  copyFromChannel(dest, index, first) { dest.set(this.channels[index].subarray(first, first + dest.length)); }
}
globalThis.AudioBuffer = MemoryAudio;

function wav(n, seed) {
  const b = Buffer.alloc(44 + 4 * n);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + n * 4, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(2, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 4, 28);
  b.writeUInt16LE(4, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n * 2; i++) b.writeInt16LE(((i + seed) * 7 % 20000) - 10000, 44 + 2 * i);
  return b.buffer;
}
function setup(seconds, start, end) {
  const length = Math.round(seconds * rate);
  const original = new MemoryAudio({length});
  const input = { vocals:wav(length, 123), instrumental:wav(length, 321) };
  const files = {}, buffers = { original };
  for (const key of pair) {
    files[key] = new Blob([input[key]]);
    buffers[key] = decodeStem(input[key], length);
  }
  const section = sectionFor(original,{start,end});
  const n=section.last-section.first;
  const waves={vocals:wav(n,875),instrumental:wav(n,777)};
  const patch = makePatch(buffers,section,waves);
  return {input,buffers,files,waves,patch,section};
}

test("section inference includes only the selected original PCM and up to two seconds at either edge", async () => {
  const original=new MemoryAudio({length:rate*90});
  for(const ch of [0,1]) {
    const samples=original.getChannelData(ch);
    for(let j=0;j<samples.length;j++)samples[j]=j+ch;
  }
  const section=sectionFor(original,{start:40,end:60});
  assert.deepEqual(section,{start:40*rate,end:60*rate,first:38*rate,last:62*rate});
  const calls=[];
  globalThis.Worker=class {
    postMessage(data,transfer) {
      const packet=structuredClone(data,{transfer});
      calls.push([packet.quality,packet.left.length,packet.left[0],packet.right.at(-1)]);
      this.onmessage({data:{stage:"done",quality:packet.quality}});
    }
    terminate(){}
  };
  await splitFrames(original,section.first,section.last,"high",new AbortController().signal,()=>{});
  assert.deepEqual(calls,[["high",24*rate,38*rate,62*rate]]);
  assert.equal(original.getChannelData(0).length,90*rate);
  const short = new MemoryAudio({length:3*rate});
  for(const range of [{start:0,end:2},{start:1,end:2},{start:1,end:3}]) {
    const {first,last,start,end}=sectionFor(short,range);
    assert(last-first<short.length && first<=start && last>=end);
  }
  for (const invalid of [{start:0,end:.249},{start:2,end:47.1},{start:1,end:1},{start:-1,end:2},{start:89,end:91},{start:NaN,end:3}])
    assert.throws(()=>sectionFor(original,invalid),RangeError);
});

for(const [start,end] of [[0,.25],[5.001,7.876],[8,9],[.5,8.5]]) {
  test("preview, apply, exact WAV splicing and undo at "+start+"–"+end,async()=>{
    const {buffers,input,files,waves,section,patch}=setup(9,start,end);
    const a=section.start,b=section.end;
    const old=pair.map(key=>buffers[key].getChannelData(0).slice());
    const applied=replaceSection(buffers,files,patch,false);
    for (const [k,key] of pair.entries()) {
      const data=await applied.files[key].arrayBuffer();
      assert.equal(data.byteLength,input[key].byteLength);
      assert.deepEqual(data.slice(0,44+a*4),input[key].slice(0,44+a*4));
      assert.deepEqual(data.slice(44+b*4),input[key].slice(44+b*4));
      const live=buffers[key], saved=decodeStem(data,live.length);
      for(const c of [0,1]) {
        const samples=live.getChannelData(c);
        assert.deepEqual(samples,saved.getChannelData(c));
        const center=Math.floor((a+b)/2);
        assert.equal(samples[center],new Int16Array(waves[key],44)[(center-section.first)*2+c]/32768);
      }
      if (a>0) assert.equal(live.getChannelData(0)[a],old[k][a]);
      if (b<live.length) assert.equal(live.getChannelData(0)[b-1],old[k][b-1]);
      assert.notDeepEqual(data,input[key]);
    }
    assert.throws(()=>replaceSection(buffers,applied.files,patch,false),/Stale/);
    const restored=replaceSection(buffers,applied.files,patch,true);
    for(const key of pair){
      assert.deepEqual(await restored.files[key].arrayBuffer(),input[key]);
      URL.revokeObjectURL(applied.urls[key]); URL.revokeObjectURL(restored.urls[key]);
    }
  });
}

test("a corrupt second stem, stale session or URL allocation failure never applies a partial edit",()=>{
  const {buffers,files,patch,section,waves,input}=setup(3,1,2);
  assert.throws(()=>makePatch(buffers,section,{...waves,vocals:waves.vocals.slice(4)}));
  assert.throws(()=>replaceSection(buffers,{...files,vocals:new Blob()},patch,false));
  const create=URL.createObjectURL;
  let n=0;
  try {
    URL.createObjectURL=(blob)=>{if(++n===2)throw Error("no memory");return create(blob);};
    assert.throws(()=>replaceSection(buffers,files,patch,false),/no memory/);
  } finally { URL.createObjectURL=create; }
  for(const key of pair)for(const c of [0,1])
    assert.deepEqual(buffers[key].getChannelData(c),decodeStem(input[key],rate*3).getChannelData(c));
});

test("abort and late completion cannot retry or finish an old job, retry preserves quality",async()=>{
  const original=new MemoryAudio({length:rate,numberOfChannels:1});
  const ops=[];
  globalThis.Worker=class {
    postMessage(data,transfer){
      assert.equal(transfer.length,1);
      ops.push({worker:this,compact:data.compact,quality:data.quality});
    }
    terminate(){this.terminated=true;}
  };
  const abort=new AbortController();
  const first=splitFrames(original,0,rate,"high",abort.signal,()=>{});
  abort.abort();
  await assert.rejects(first, {name:"AbortError"});
  assert.equal(ops[0].worker.onmessage,null);
  assert.equal(ops[0].worker.terminated,true);
  const next=splitFrames(original,0,rate,"high",new AbortController().signal,()=>{});
  ops[1].worker.onmessage({data:{stage:"error"}});
  await Promise.resolve();
  assert.equal(ops[2].compact,true);
  assert.equal(ops[2].quality,"high");
  ops[2].worker.onmessage({data:{stage:"done",quality:"standard"}});
  await assert.rejects(next,/Wrong separation mode/);
});

test("an audition is opt-in, cannot complete a job and is cleared on a compact retry",async()=>{
  const calls=[],seen=[];
  globalThis.Worker=class {
    postMessage(job){calls.push({worker:this,job})}
    terminate(){this.stopped=true}
  };
  const audio=new MemoryAudio({length:rate*8});
  const result=splitFrames(audio,0,audio.length,"high",new AbortController().signal,()=>{},false,d=>seen.push(d));
  const clip={stage:"preview",vocals:wav(5*rate,1),instrumental:wav(5*rate,2)};
  const {worker,job}=calls[0];
  assert.equal(job.preview,true);
  worker.onmessage({data:clip});
  assert.deepEqual(seen,[clip]);
  assert(!worker.stopped);
  worker.onmessage({data:{stage:"error"}});
  await Promise.resolve();
  assert.deepEqual(seen,[clip,null]);
  assert.equal(worker.stopped,true);
  assert.equal(calls[1].job.compact,true);
  calls[1].worker.onmessage({data:{stage:"done",quality:"high"}});
  assert.equal((await result).quality,"high");
});

test("cache failures never block a split and the page retains one open model cache",async()=>{
  const audio=new MemoryAudio({length:rate});
  const calls=[];
  globalThis.Worker=class {
    postMessage({quality}){this.onmessage({data:{stage:"done",quality}})}
    terminate(){}
  };
  globalThis.window={caches:{open:async name=>{
    calls.push(name);
    if(calls.length===1)throw Error("Storage disabled");
    return {};
  }}};
  try {
    for(let i=0;i<3;i++){
      const result=await splitFrames(audio,0,rate,"standard",new AbortController().signal,()=>{});
      assert.equal(result.quality,"standard");
    }
    assert.deepEqual(calls,["trackvocal-weights-v1","trackvocal-weights-v1"]);
  } finally {delete globalThis.window}
});

test("the two corrected stems reconstruct stereo, including partial final STFT frames",()=>{
  const n=rate+7;
  const input=[0,1].map(c=>Float32Array.from({length:n},(_,i)=>.4*Math.sin(i*.03+c)));
  const stems=[.8,.72,.1,.16].map((s,k)=>input[k%2].map(x=>s*x));
  reconcile(...input,stems);
  for(const ch of [0,1])for(let i=0;i<n;i++)
    assert(Math.abs(stems[ch][i]+stems[ch+2][i]-input[ch][i])<1e-7);
});
