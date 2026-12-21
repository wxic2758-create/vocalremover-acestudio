import type {DemoId} from "./demoSongs";
export type Stem = "instrumental" | "vocals";
export type Track = Stem | "original";
export type Sources = {original: AudioBuffer} & Partial<Record<Stem, AudioBuffer>>;
export type Levels = Record<Track, number>;
export type Range = { start: number; end: number };
export type Cue = Range & { levels: Levels };
export const tracks: Track[] = ["original", "instrumental", "vocals"];
export const full: Levels = {original:1, instrumental:0, vocals:0};
export const featured: Record<Track,Levels> = {
  original:full, vocals:{original:0,vocals:1,instrumental:0}, instrumental:{original:0,vocals:0,instrumental:1},
};
export const rounds = [
  {label:"Listen", hint:"Catch the first note and the rhythm.", guide:1},
  {label:"Sing along", hint:"A softer voice will guide you.", guide:0.32},
  {label:"Take the lead", hint:"The backing is yours. Sing it your way.", guide:0}
];
export const cueKey = "trackvocal.practice.cue.v1";
export function readCue(value: string | null): Cue | null {
  if (!value) return null;
  try {
    const {start,end,levels} = JSON.parse(value);
    if (![start,end].every(Number.isFinite) || start < 0 || end > 300 || end - start < 0.01 ||
        !tracks.every(t=>Number.isFinite(levels[t]) && levels[t]>=0 && levels[t]<=1) ||
        !tracks.some(t=>levels[t]>0)) return null;
    return {start, end, levels:{original:levels.original,vocals:levels.vocals,instrumental:levels.instrumental}};
  } catch { return null; }
}
export function clock(seconds: number, fine = false) {
  const ticks = Math.round(Math.max(seconds,0)*100);
  const s = fine ? Math.floor(ticks/100) : Math.floor(Math.max(0,seconds));
  return Math.floor(s/60) + ":" + String(s%60).padStart(2,"0") + (fine ? "."+String(ticks%100).padStart(2,"0") : "");
}
export function practiceTime(elapsed: number, from: number, span: Range, repeat: boolean) {
  if (!repeat) return Math.min(from+elapsed, span.end);
  return span.start + (from-span.start + elapsed)%(span.end-span.start);
}

// Export PCM16 directly from the shared source clock. The two full AI stems
// retain their original worker blobs. Only an explicit mix/clip export uses this.
export function renderWave(source: Sources, levels: Levels, range: Range) {
  const rate = source.original.sampleRate;
  const first = Math.max(0, Math.round(range.start*rate));
  const last = Math.min(source.original.length, Math.round(range.end*rate));
  const frames = last-first;
  const active = tracks.filter(k=>levels[k]>0 && source[k]);
  if (!Number.isSafeInteger(frames) || frames<1 || frames>rate*300 || !active.length) throw new Error("Empty audio");
  const data = new ArrayBuffer(44);
  const view = new DataView(data);
  function label(at:number,text:string) { for(let i=0;i<text.length;i++) view.setUint8(at+i,text.charCodeAt(i)); }
  label(0,"RIFF"); view.setUint32(4,36+frames*4,true); label(8,"WAVEfmt ");
  view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,2,true);
  view.setUint32(24,rate,true);view.setUint32(28,rate*4,true);view.setUint16(32,4,true);view.setUint16(34,16,true);
  label(36,"data");view.setUint32(40,frames*4,true);
  // Blob snapshots each chunk. Reuse one <= 1 MiB staging area instead of
  // keeping another song-length PCM buffer alive alongside the final Blob.
  const parts: BlobPart[] = [data];
  const chunk = Math.min(frames, 262144);
  const scratch = new ArrayBuffer(chunk * 4);
  const pcm = new DataView(scratch);
  const channels = [0,1].map(ch=>active.map(k=>{
    const b=source[k]!;
    return {samples:b.getChannelData(Math.min(ch,b.numberOfChannels-1)), level:levels[k]};
  }));
  for(let offset=0;offset<frames;offset+=chunk){
    const count=Math.min(chunk,frames-offset);
    for(let ch=0;ch<2;ch++){
      const sources=channels[ch];
      for(let i=0;i<count;i++){
        let sum=0;
        for(let j=0;j<sources.length;j++) sum+=(sources[j].samples[first+offset+i] ?? 0)*sources[j].level;
        const value=Math.max(-1,Math.min(1,sum));
        pcm.setInt16(4*i+2*ch,Math.round(value*(value<0?32768:32767)),true);
      }
    }
    parts.push(new Blob([new Uint8Array(scratch,0,count*4)]));
  }
  return new Blob(parts,{type:"audio/wav"});
}

// Keep only the latest public song decoded. The mixer gets a new
// container so editing or replacing a stem cannot change the preview.
let cachedSong:DemoId="think";
let samples:Partial<Record<Track,AudioBuffer>>={};
export async function demoTrack(t:Track,signal:AbortSignal,song:DemoId="think"):Promise<AudioBuffer> {
  signal.throwIfAborted();
  if(song!==cachedSong){cachedSong=song;samples={};}
  const cached=samples[t];
  if(cached)return cached;
  const response=await fetch("/examples/"+song+(t==="original"?"":"-"+t)+".mp3",{signal, credentials:"omit"});
  if(!response.ok)throw new Error("Sample unavailable");
  const audio=await new OfflineAudioContext(2,1,44100).decodeAudioData(await response.arrayBuffer());
  signal.throwIfAborted();
  if(cachedSong===song)samples[t]=audio;
  return audio;
}

export async function demoSources(signal: AbortSignal,song:DemoId="think"): Promise<Required<Sources>> {
  const [original, instrumental, vocals]=await Promise.all(tracks.map(t=>demoTrack(t,signal,song)));
  signal.throwIfAborted();
  return {original,instrumental,vocals};
}
