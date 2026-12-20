"use client";

import {useEffect,useRef,useState} from "react";
import {acceptsSong,decodeSong,MAX_BYTES,type Quality} from "../../../lib/split-song";
import {downloadStem} from "../../../lib/download-stem";
import {decodeStem,pair,replaceSection} from "../../../lib/refine";
import {Queue,type QueueState} from "../../../lib/plans/queue";
import {type Access, AccessError,usage} from "../../../lib/plans/access";
import {planRequired} from "../../../lib/plans/quality";
import {catalog as c,minutesFor} from "../../../lib/plans/catalog.mjs";
import {StemMixer,type Mix,type Stem} from "../StemMixer";
import {splitStatus} from "../SplitStatus";
import {Icon} from "../Icons";
import {separate,release} from "./job";
import {Balance,Suggestion} from "./StudioPlans";
import type {useAccess} from "./useAccess";

type Result=Omit<Mix,"buffers">;
type Item={file:File;quality:Quality;minutes:number;state:QueueState;note?:string;result?:Result};
const make=(file:File):Item=>({file,quality:"standard",state:"waiting",minutes:0});
const invalid=(file:File)=>!file.size||!acceptsSong(file)||file.size>MAX_BYTES;
const highBlocked=(row:Item,view:Access)=>row.quality==="high" &&
  (row.minutes<=0 || (view.grant ? row.minutes>view.grant.remaining : planRequired(view)));
const freeBlocked=(view:Access)=>!view.grant && view.enforce && !view.count?.remaining;

export function BatchStudio({files,access,primary,karaoke,clear,back}:{
  files:File[];access:ReturnType<typeof useAccess>;primary:Stem;karaoke:boolean;clear:()=>void;back?:()=>void;
}) {
  const {view,ready,refresh}=access;
  const [rows,setRows]=useState(()=>files.map(make));
  const [working,setWorking]=useState(false);
  const [message,setMessage]=useState("");
  const [mixer,setMixer]=useState<{index:number;mix:Mix}|null>(null);
  const queue=useRef<Queue|null>(null);
  const restoring=useRef<AbortController|null>(null);
  const results=useRef(new Map<number,Result>());
  const heading=useRef<HTMLHeadingElement>(null);
  const add=useRef<HTMLInputElement>(null);
  useEffect(()=>{
    heading.current?.focus({preventScroll:true});
    const held=results.current;
    return ()=>{
      queue.current?.stop();
      restoring.current?.abort();
      held.forEach(result=>Object.values(result.urls).forEach(url=>URL.revokeObjectURL(url)));
      held.clear();
    };
  },[]);
  function patch(index:number,values:Partial<Item>) {
    setRows(items=>items.map((item,i)=>i===index?{...item,...values}:item));
  }
  // Quote at most one song at a time. Discard the decoded audio immediately.
  const checking=rows.findIndex(r=>!r.result && r.quality==="high" && !r.minutes && !invalid(r.file));
  const probe=rows[checking]?.file;
  useEffect(()=>{
    if(!probe || working)return;
    const controller=new AbortController();
    decodeSong(probe,controller.signal).then(audio=>{
      if(!controller.signal.aborted)patch(checking,{minutes:minutesFor(audio.duration)});
    }).catch(()=>{if(!controller.signal.aborted)patch(checking,{minutes:-1});});
    return ()=>controller.abort();
  },[checking,probe,working]);
  const pending=rows.flatMap((r,i)=>r.state==="waiting"&&!invalid(r.file)?[i]:[]);
  const minutes=pending.reduce((sum,i)=>sum+(rows[i].quality==="high"?Math.max(0,rows[i].minutes):0),0);
  const tooMany=view.grant && minutes>view.grant.remaining;
  const allReady=pending.length>0 && !pending.some(i=>highBlocked(rows[i],view)) && !tooMany;

  async function run(indices:number[],batch:boolean) {
    if(queue.current || !indices.length || working || (batch && !view.grant))return;
    const scheduler=queue.current=new Queue();
    setWorking(true);
    setMessage("");
    try {
      await scheduler.run(indices,async(index,signal)=>{
        const row=rows[index];
        const ok=await separate({
          file:row.file,quality:row.quality,minutes:row.minutes,access:view,batch,signal,
          retry:row.state==="failed",
          progress:p=>{if(!signal.aborted)patch(index,{note:splitStatus(row.quality,p)});},
          deliver:({files,urls,filename,quality})=>{
            // Keep only the WAV blobs, never three sets of decoded buffers.
            const result={files,urls,filename,quality};
            results.current.set(index,result);
            patch(index,{result,note:"",state:"ready"});
          }
        });
        if(!ok)setMessage("Usage confirmation failed. Download finished songs now and check your balance before continuing.");
        if(!ok)scheduler.stop();
      },(index,state,error)=>{
        const note=state==="failed"?(error instanceof AccessError?error.message:"Couldn’t split this song. Check the recording and retry."):
          state==="running"?"Preparing…":"";
        patch(index,{state,note});
        if(error instanceof AccessError)scheduler.stop();
        if(state!=="running")void refresh();
      });
    } finally {
      queue.current=null;
      setWorking(false);
      void refresh();
    }
  }
  async function open(index:number) {
    const {file,result}=rows[index];
    if(!result?.files || working || restoring.current)return;
    const controller=restoring.current=new AbortController();
    setWorking(true);
    try {
      const original=await decodeSong(file,controller.signal);
      const vocals=decodeStem(await result.files.vocals.arrayBuffer(),original.length);
      const instrumental=decodeStem(await result.files.instrumental.arrayBuffer(),original.length);
      if(!controller.signal.aborted)setMixer({index,mix:{...result,buffers:{original,vocals,instrumental}}});
    } catch {
      setMessage("Can’t reopen the mixer here. Both full WAVs are still available.");
    } finally {restoring.current=null;setWorking(false);}
  }
  if(mixer)return <div className="active-session" data-state="success">
    <div className="session-head">
      <h1 data-clarity-mask="true">{mixer.mix.filename}</h1>
      <button type="button" className="flat" onClick={()=>setMixer(null)}><Icon name="back"/>Back to songs</button>
    </div>
    <StemMixer mix={mixer.mix} primary={primary} karaoke={karaoke} commit={(source,edit,undo)=>{
      if(!source.files || source!==mixer.mix)throw Error("Changed song");
      const updated={...source,...replaceSection(source.buffers,source.files,edit,undo)};
      const {files,urls,filename,quality}=updated;
      const result={files,urls,filename,quality};
      results.current.set(mixer.index,result);
      patch(mixer.index,{result});
      setMixer({index:mixer.index,mix:updated});
      release(source);
    }}/>
  </div>;
  const wait=ready && !working && checking<0;
  return <div className="active-session" data-tool-output="" data-state={working?"splitting":"songs"}>
    <div className="session-head">
      <div><p className="overline"><Icon name="wave"/>Local studio</p>
        <h1 ref={heading} tabIndex={-1}>{view.grant?"Batch queue":"Your songs"}</h1></div>
      <div className="actions">
        {back&&<button type="button" className="flat" disabled={working} onClick={back}>Back to tracks</button>}
        {rows.length<c.batch&&<button type="button" className="flat" disabled={working} onClick={()=>add.current?.click()}>Add song</button>}
        <input ref={add} type="file" hidden accept=".mp3,.wav,.flac,.m4a" onChange={e=>{
          const file=e.target.files?.[0];if(file&&rows.length<c.batch)setRows(items=>[...items,make(file)]);e.target.value="";
        }}/>
        <button type="button" className="flat" disabled={working} onClick={clear}>Clear session</button>
      </div>
    </div>
    <Balance view={view} ready={ready}/>
    <section className="mix-main batch" aria-label="Song list">
      <p>Up to {c.batch} songs · 5 min and 80 MiB each · Processed one at a time on this device.</p>
      {!view.grant && ready && !working && <Suggestion view={view} reason={freeBlocked(view)?"daily":"batch"}/>}
      {tooMany&&!working && <Suggestion reason="minutes" view={view}/>}
      <ol>{rows.map((row,i)=>{
        const {file,result,state,quality,note}=row;
        const retry=state==="failed"||state==="cancelled";
        const bad=invalid(file);
        const blocked=highBlocked(row,view) || quality==="standard" && freeBlocked(view);
        return <li key={i} data-state={bad?"invalid":state}>
          <div><h2 data-clarity-mask="true">{i+1}. {file.name}</h2>
            <p role="status" data-clarity-mask="true">{bad?"Choose a supported, nonempty file up to 80 MiB.":
              note|| (result?"Both WAVs ready":state==="cancelled"?"Canceled · no usage":state==="waiting"?"Waiting":"")}</p>
          </div>
          {!bad&&(result?<div className="actions">
            {pair.map(key=><a className="flat" key={key} href={result.urls[key]} data-clarity-mask="true"
              onClick={event=>{
                event.preventDefault();
                downloadStem(result.urls[key],result.filename+"-"+key+".wav");
                usage("export");
              }}><Icon name="download" size={16}/>{key==="vocals"?"Vocals":"Instrumental"} WAV</a>)}
            <button type="button" className="text-link" disabled={working} onClick={()=>void open(i)}>Open mixer</button>
          </div>:<div className="actions">
            <select aria-label={"Quality for song "+(i+1)} disabled={working} value={quality}
              onChange={e=>patch(i,{quality:e.target.value as Quality})}>
              <option value="standard">Standard</option><option value="high">High quality</option>
            </select>
            {quality==="high"&&<span>{row.minutes>0?row.minutes+" min":row.minutes<0?"Unreadable":"Checking…"}
              {blocked && row.minutes>0 && " · Use Standard"}</span>}
            {!working&&<button className="flat" type="button" disabled={!wait||blocked}
              onClick={()=>void run([i],false)}>{retry?"Retry song":"Separate song"}</button>}
            {(state==="running" || state==="waiting")&&<button type="button" className="text-link"
              onClick={()=>{queue.current?.cancel(i);if(state!=="running")patch(i,{state:"cancelled"});}}>Cancel song</button>}
          </div>)}
        </li>;
      })}</ol>
      {rows.some(r=>!r.result && r.quality==="high")&&<p>High quality rounds each song up to a whole minute on success, counting both passes and both WAVs once. {view.grant?
        "Waiting songs need "+minutes+" min of "+view.grant.remaining+" available.":planRequired(view)?"Use Standard for free.":"Free until plans open."}</p>}
      <div className="actions">
        {queue.current?<button type="button" className="flat" onClick={()=>queue.current?.stop()}>Stop queue</button>:
          view.grant&&pending.length>0?<button type="button" className="cta" disabled={!wait||!allReady}
            onClick={()=>void run(pending,true)}>{rows.some(r=>r.state!=="waiting")?"Continue queue":"Run queue"} <Icon name="arrow"/></button>:null}
        {rows.some(r=>!r.result&&r.quality==="high")&&<button type="button" className="flat" disabled={working}
          onClick={()=>setRows(items=>items.map(r=>r.result?r:{...r,quality:"standard"}))}>Use Standard for remaining songs</button>}
      </div>
      <p role="status">{message||"Save finished WAVs before clearing the session or closing this tab."}</p>
    </section>
  </div>;
}
