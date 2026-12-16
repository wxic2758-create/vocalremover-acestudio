// Exercise the packing, padding and reduction order with deterministic
// non-musical inputs. No model, network or browser needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import wabtFactory from "wabt";
import createEngine from "../public/audio-engine/demucs_free.js";
import { tileDecoder } from "../scripts/tile-engine.mjs";
import { normalizeEngine } from "../scripts/normalize-engine.mjs";
import { attentionEngine } from "../scripts/attention-engine.mjs";

async function kernels() {
  const wabt = await wabtFactory();
  const binary = await readFile(new URL("../public/audio-engine/demucs_free.wasm", import.meta.url));
  const original = wabt.readWasm(binary, {readDebugNames:false});
  original.generateNames();
  original.applyNames();
  const wat = original.toText({foldExprs:false,inlineExport:false});
  original.destroy();
  const reference = wat.match(/  \(func \$f262 \(type \$t6\)[\s\S]*?(?=\n  \(func )/)[0]
    .replace("$f262","$referenceNorm");
  const names = ["f37","f117","f205","f262","referenceNorm","deferExpansion","sparseProduct",
    "deferConv","convProduct","rowSum","rowMax"];
  const exports = names.map(name => `(export "${name}" (func $${name}))`).join("\n");
  const patched = attentionEngine(normalizeEngine(tileDecoder(wat)))
    .replace("  (func $v (type", reference+"\n"+exports+"\n  (func $v (type");
  const probe = wabt.parseWat("kernels",patched);
  probe.validate();
  const module = await WebAssembly.compile(probe.toBinary({}).buffer);
  probe.destroy();
  let wasm;
  const engine = await createEngine({print(){},instantiateWasm(imports,receive){
    const instance = new WebAssembly.Instance(module,imports);
    wasm = instance.exports;
    return receive(instance);
  }});
  let seed=42;
  const allocations=[];
  function allocate(count, random=false) {
    const addr=engine._malloc(count*4);
    assert(addr>0);
    allocations.push(addr);
    if (random) {
      for (let i=0;i<count;i++) {
        seed=(Math.imul(1664525,seed)+1013904223)>>>0;
        engine.HEAPF32[addr/4+i]=seed/2**32-.5;
      }
    }
    return addr;
  }
  function descriptor(...values) {
    const p=allocate(values.length);
    engine.HEAP32.set(values,p/4);
    return p;
  }
  const floats=(addr,count)=>engine.HEAPF32.subarray(addr/4,addr/4+count);
  const data=p=>engine.HEAP32[p/4];
  function reset(...owned) {
    for(const p of owned)engine._free(data(p)-engine.HEAPU8[data(p)-1]);
    for(const p of allocations.splice(0))engine._free(p);
  }
  return {wasm,allocate,descriptor,floats,data,reset};
}

test("sparse decoder, sliding 3x3, SIMD normalization and attention agree with FP32 reference kernels",async()=>{
  const {wasm,allocate,descriptor,floats,data,reset}=await kernels();
  // Include partial panels, both native time dimensions, all channel
  // counts, and reductions large enough to span multiple Eigen blocks.
  for(const [c,f,t,n,conv] of [[48,12,1,8],[96,17,1,48],[192,16,1,96],[384,9,1,192],
      [48,3,336,16],[96,2,336,48],[48,4,336,96,true],[96,2,336,192,true]]) {
    const m=conv?f*t:4*(f+1)*t, k=conv?9*c:8*c;
    const src=descriptor(allocate(c*f*t,true),c,f,t),w=descriptor(allocate(k*n,true),n,k);
    const a=descriptor(0,0,0),out=allocate(m*n),result=descriptor(out,m,n),pair=descriptor(a,w);
    (conv?wasm.f205:wasm.f117)(a,src);
    wasm.f37(result,pair);
    const expected=floats(out,m*n).slice();
    const expanded=descriptor(data(a));
    floats(out,m*n).fill(NaN);
    (conv?wasm.deferConv:wasm.deferExpansion)(a,src);
    (conv?wasm.convProduct:wasm.sparseProduct)(result,pair);
    assert.equal(data(a),0);
    assert(Buffer.from(expected.buffer).equals(Buffer.from(floats(out,m*n).slice().buffer)),
      `Product mismatch at C=${c}, F=${f}, T=${t}, N=${n}`);
    reset(expanded);
  }
  for(const [f,c,t] of [[1,96,349],[1,512,1344],[8,768,336],[128,192,24],[512,96,32]]) {
    const src=descriptor(allocate(f*c*t,true),f,c,t),gain=descriptor(allocate(c,true),c),bias=descriptor(allocate(c,true),c);
    const a=descriptor(0,0,0,0),b=descriptor(0,0,0,0);
    wasm.referenceNorm(a,src,gain,bias);
    wasm.f262(b,src,gain,bias);
    assert(Buffer.from(floats(data(a),c*f*t).slice().buffer).equals(Buffer.from(floats(data(b),c*f*t).slice().buffer)));
    reset(a,b);
  }
  for(const [m,n] of [[16,8],[32,1344],[64,2688]]) {
    const src=allocate(m*n,true), out=allocate(m), x=floats(src,m*n);
    for(const [method,combine] of [[wasm.rowSum,(a,b)=>Math.fround(a+b)],[wasm.rowMax,Math.max]]) {
      method(out,src,m,n);
      for(let i=0;i<m;i++){
        const v=j=>x[i+j*m];
        let s=v(0),j=1;
        for(;j+3<n;j+=4)s=combine(s,combine(combine(v(j),v(j+1)),combine(v(j+2),v(j+3))));
        for(;j<n;j++)s=combine(s,v(j));
        assert.equal(floats(out,m)[i],s);
      }
    }
    reset();
  }
});
