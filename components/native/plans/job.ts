import {splitSong, type Quality, type SplitPreview, type SplitProgress} from "../../../lib/split-song";
import {decodeStem, pair} from "../../../lib/refine";
import {admit, usage, type Access} from "../../../lib/plans/access";
import {minutesFor} from "../../../lib/plans/catalog.mjs";
import type {Mix} from "../StemMixer";

export function release(mix:Mix|null){
  if(mix)Object.values(mix.urls).forEach(url=>URL.revokeObjectURL(url));
}

// This is the sole bridge to whole-song separation. Demos, local edits,
// replays and repeated downloads never reach either accounting path.
export async function separate({file,quality,minutes,access,batch,signal,progress,retry,deliver,preview}:{
  file:File;quality:Quality;minutes:number;access:Access;batch:boolean;signal:AbortSignal;
  preview?:(clip:SplitPreview|null)=>void;
  progress:(message:SplitProgress)=>void;retry:boolean;deliver:(mix:Mix)=>void;
}) {
  const lease=await admit(access,quality,minutes,batch,signal);
  let mix:Mix|null=null;
  try {
    signal.throwIfAborted();
    usage("task_start");
    const result=await splitSong(file,signal,progress,retry,quality,preview);
    signal.throwIfAborted();
    const original=result.original;
    if(quality==="high" && minutes!==minutesFor(original.duration))throw Error("Length changed");
    const files={
      vocals:new Blob([result.vocals],{type:"audio/wav"}),
      instrumental:new Blob([result.instrumental],{type:"audio/wav"}),
    };
    const vocals=decodeStem(result.vocals,original.length);
    const instrumental=decodeStem(result.instrumental,original.length);
    mix={buffers:{original,vocals,instrumental},urls:{},files,
      filename:file.name.replace(/\.[^.]+$/,""),quality:result.quality};
    for(const key of pair)mix.urls[key]=URL.createObjectURL(files[key]);
    deliver(mix);
    mix=null;
    usage("task_complete");
    return await lease.complete();
  } catch(error) {
    release(mix);
    await lease.release();
    throw error;
  }
}
