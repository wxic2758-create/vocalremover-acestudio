import test from "node:test";
import assert from "node:assert/strict";
import {runInNewContext} from "node:vm";
import {studioStart, type StudioStart} from "../components/native/studio-start.ts";
import {demoSources, demoTrack} from "../lib/practice.ts";

test("the initial gesture opens the native picker and a pending demo can be cancelled", () => {
  let opened = 0, resumed = 0, closed = 0;
  const status = {textContent:""};
  const input = {files:["test.wav"],id:"song-input",click:()=>{opened++}};
  const listeners = new Map<string,(event:unknown)=>void>();
  const document = {
    getElementById: (id:string) => id===input.id ? input : status,
    addEventListener: listeners.set.bind(listeners),
    removeEventListener: listeners.delete.bind(listeners),
  };
  const window = {} as { trackVocalStart:StudioStart };
  class Context {
    async resume(){resumed++}
    async close(){closed++}
  }
  runInNewContext(studioStart, { document, window, AudioContext:Context });
  const pending = window.trackVocalStart;
  const send = (type:string,target:unknown) => {
    let handled = false;
    listeners.get(type)?.({target,stopPropagation:()=>{handled=true}});
    return handled;
  };
  const button = (start:string) => ({dataset:{start},closest(){return this}});
  const play = button("play");
  assert.equal(send("click",{closest:()=>null}),false);
  assert.ok(send("click",play));
  assert.equal(resumed,1);
  assert.equal(pending.button,play);
  assert.ok(send("click",play));
  assert.equal(closed,1);
  assert.ok(!pending.button);
  assert.ok(send("click",button("file")));
  assert.equal(opened,1);
  assert.ok(send("change",input));
  assert.match(status.textContent,/audio/);
  pending.detach();
  assert.equal(listeners.size,0);
  assert.equal(status.textContent.trim(),"");
});

test("listen to one public track, reuse its exact decoded buffer, isolate mixer edits", async t=>{
  const urls:string[]=[];
  const offline=Object.getOwnPropertyDescriptor(globalThis,"OfflineAudioContext");
  t.after(()=>{
    if(offline)Object.defineProperty(globalThis,"OfflineAudioContext",offline);
    else Reflect.deleteProperty(globalThis,"OfflineAudioContext");
  });
  Object.defineProperty(globalThis,"OfflineAudioContext",{configurable:true,value:class {
    async decodeAudioData(){return {sampleRate:44100}}
  }});
  t.mock.method(globalThis,"fetch",async(url:string,opts:RequestInit)=>{
    assert.equal(opts.credentials,"omit");
    urls.push(url);
    return new Response(new Uint8Array(4));
  });
  const signal=new AbortController().signal;
  const vocals=await demoTrack("vocals",signal);
  assert.deepEqual(urls,["/examples/think-vocals.mp3"]);
  const mix=await demoSources(signal);
  assert.equal(mix.vocals,vocals);
  mix.vocals=mix.instrumental;
  assert.equal((await demoSources(signal)).vocals,vocals);
  await assert.rejects(demoTrack("vocals",AbortSignal.abort()),{name:"AbortError"});
  assert.equal(urls.length,3);
});
