"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";
import { useStudioNotices } from "./StudioNotices";
import { formatMessage, formatNumber, type UiStrings } from "../../lib/ui-strings";
import {acceptsSong, decodeSong, MAX_BYTES, ModelUnavailable, type SplitProgress, splitSong, UnreadableSong, UnsupportedLength} from "../../lib/split-song";
import {clock, cueKey, demoSources, featured, readCue, renderWave, type Cue} from "../../lib/practice";
import { StemMixer, type Mix, type Stem } from "./StemMixer";
import { DemoDeck } from "./DemoDeck";
import { Icon } from "./Icons";

type Phase = "example" | "idle" | "reading" | "loading" | "initializing" | "splitting" | "success" | "error";

function release(mix:Mix|null){
  if(mix)Object.values(mix.urls).forEach(url=>URL.revokeObjectURL(url));
}
function FileAudio({file}:{file:File}){
  const [url,setUrl]=useState("");
  useEffect(()=>{const src=URL.createObjectURL(file);setUrl(src);return ()=>URL.revokeObjectURL(src);},[file]);
  return url?<audio aria-label="Listen to selected audio" controls preload="metadata" src={url}/>:null;
}
export function SongSplitter({ t, path, h1, intro, label }: {t:UiStrings;path:string;h1:string;intro:string;label:string}) {
  const {locale,messages,dir}=useStudioNotices();
  const megabytes=(bytes:number)=>formatNumber(bytes/1e6,locale,{style:"unit",unit:"megabyte",maximumFractionDigits:1});
  const single=path==="/audio-looper",karaoke=path==="/karaoke-maker";
  const [file,setFile]=useState<File|null>(null);
  const [phase,setPhase]=useState<Phase>("idle");
  const [status,setStatus]=useState("");
  const [transfer,setTransfer]=useState<SplitProgress|null>(null);
  const [mix,setMix]=useState<Mix|null>(null);
  const [primary,setPrimary]=useState<Stem>(path==="/acapella-extractor"?"vocals":"instrumental");
  const [cue,setCue]=useState<Cue|null>(null);
  const [dragging,setDragging]=useState(false);
  const picker=useRef<HTMLInputElement>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  const task=useRef<AbortController|null>(null);
  const currentMix=useRef<Mix|null>(null);
  const busy=phase!=="idle"&&phase!=="error"&&phase!=="success";
  const ready=!!mix;
  useEffect(()=>()=>{task.current?.abort();release(currentMix.current);},[]);
  useEffect(()=>{
    if(!ready){
      try{setCue(readCue(localStorage.getItem(cueKey)))}catch{/* Storage may be disabled. */}
    }
  },[ready]);
  function focusStudio(){
    requestAnimationFrame(()=>{
      heading.current?.focus({preventScroll:true});
      document.getElementById("tool")?.scrollIntoView({block:"start"});
    });
  }
  function reset(){
    task.current?.abort(); task.current=null;
    release(currentMix.current);currentMix.current=null;
    setMix(null);setFile(null);setStatus("");setPhase("idle");setTransfer(null);
  }
  function choose(files:ArrayLike<File>|null){
    if(task.current||!files?.length)return;
    const next=files[0];
    const error=files.length!==1?"Choose one song at a time.":!acceptsSong(next)?t.songFormatError:
      !next.size?"This file is empty. Choose another recording.":next.size>MAX_BYTES?"This file exceeds 80 MiB. Choose a smaller recording.":"";
    if(error){setStatus(error);setPhase(mix?"success":"error");return;}
    reset();setFile(next);focusStudio();
  }
  function drop(e:DragEvent){
    e.preventDefault();setDragging(false);
    if(!ready)choose(e.dataTransfer.files);
  }
  function cancel(){
    task.current?.abort();task.current=null;
    setPhase("idle");setTransfer(null);setStatus(file&&!single?t.songCancelled:"Cancelled.");focusStudio();
  }
  async function start(demo=false){
    if(task.current||(!file&&!demo))return;
    const controller=task.current=new AbortController();
    const {signal}=controller;
    setStatus("");setTransfer(null);setPhase(demo?"example":"reading");focusStudio();
    const filename=demo?"I Used To Think":file!.name.replace(/\.[^.]+$/,"");
    let next:Mix|undefined;
    try{
      if(demo){
        const source=await demoSources(signal);
        signal.throwIfAborted();
        const span={start:0,end:source.original.duration};
        next={buffers:single?{original:source.original}:source,urls:{},filename,demo:true};
        if(!single) for(const stem of ["instrumental","vocals"] as const)
          next.urls[stem]=URL.createObjectURL(renderWave(source,featured[stem],span));
      }else if(single){
        const original=await decodeSong(file!,signal);
        next={buffers:{original},filename,urls:{}};
      }else{
        window.dispatchEvent(new CustomEvent("trackvocal-usage",{detail:"task_start"}));
        const result=await splitSong(file!,signal,message=>{
          if(!signal.aborted){setPhase(message.stage);setTransfer(message);}
        },phase==="error");
        signal.throwIfAborted();
        const decoder=new OfflineAudioContext(2,1,44100);
        const vocalBlob=new Blob([result.vocals],{type:"audio/wav"});
        const backingBlob=new Blob([result.instrumental],{type:"audio/wav"});
        const [vocals,instrumental]=await Promise.all([decoder.decodeAudioData(result.vocals),decoder.decodeAudioData(result.instrumental)]);
        signal.throwIfAborted();
        next={buffers:{original:result.original,vocals,instrumental},urls:{},filename};
        next.urls.vocals=URL.createObjectURL(vocalBlob);
        next.urls.instrumental=URL.createObjectURL(backingBlob);
      }
      signal.throwIfAborted();
      release(currentMix.current);currentMix.current=next;setMix(next);setPhase("success");focusStudio();
      if(!demo&&!single)window.dispatchEvent(new CustomEvent("trackvocal-usage",{detail:"task_complete"}));
    }catch(error){
      if(next)release(next);
      if(signal.aborted)return;
      setPhase("error");focusStudio();
      setStatus(demo?"The demo could not load. Check your connection and try again.":
        error instanceof UnsupportedLength?"Choose a mono or stereo recording up to 5 minutes long.":
        error instanceof ModelUnavailable?"The separation model could not load. Check your connection and retry.":
        error instanceof UnreadableSong?t.songReadError:t.songEngineError);
    }finally{if(task.current===controller)task.current=null;}
  }
  const feedback=phase==="example"?"Opening demo tracks":phase==="reading"?t.songRead:
    phase==="loading"?"Loading the separation model":phase==="initializing"?messages.modelInitializing:
    phase==="splitting"?"Separating on this device. Keep the tab open.":status;
  const pickerButton=<button type="button" className="flat" onClick={()=>picker.current?.click()} disabled={busy}><Icon name="upload" size={17}/>{mix?.demo?"Choose your song":"Change file"}</button>;
  const cut=h1.indexOf(". ")+1;
  const message=feedback?<p role={phase==="error"||mix?"alert":"status"} className="feedback" lang={phase==="initializing"?locale:undefined} dir={phase==="initializing"?dir:undefined}>{feedback}</p>:null;
  return <section className={"studio-panel"+(dragging?" dragging":"")} id="tool" aria-label={label}
    data-capability={single?"loop-audio":"split-song"} onKeyDown={e=>{if(busy&&e.key==="Escape")cancel();}}
    onDragOver={e=>{e.preventDefault();if(!busy&&!mix)setDragging(true);}}
    onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDragging(false);}} onDrop={drop}>
    <input id="song-input" type="file" hidden ref={picker} accept=".mp3,.wav,.flac,.m4a" disabled={busy} onChange={e=>{choose(e.target.files);e.target.value="";}}/>
    {dragging&&<div className="drop-hint"><Icon name="upload" size={36}/>Drop your song here</div>}
    <div data-tool-output="" data-state={phase}>
      {!file&&!busy&&!mix?<div className="intro-grid">
        <div className="hero-copy">
          <p className="overline"><Icon name="wave" size={20}/>{label}</p>
          <h1 ref={heading} tabIndex={-1}>{cut?h1.slice(0,cut):h1}{" "}{cut>0&&<span>{h1.slice(cut+1)}</span>}</h1>
          <p className="hero-desc">{intro}</p>
          <div className="hero-actions actions">
            <button className="cta" type="button" onClick={()=>picker.current?.click()}><Icon name="upload" size={21}/>Choose audio</button>
            <button className="flat" type="button" onClick={()=>void start(true)}><Icon name="wave" size={18}/>{single?"Try looper":"Try mixer"}</button>
          </div>
          <p className="formats"><span>Or drop a file here · </span>MP3, WAV, FLAC, M4A · 5 min · 80 MiB</p>
          <p className="fine-print"><Icon name="lock" size={15}/>Your audio stays on your device</p>
          {message}
          {cue&&<div className="cue-hint"><Icon name="save" size={16}/>Saved cue {clock(cue.start,true)} – {clock(cue.end,true)}. Reopen your recording to restore it.
            <button type="button" className="text-link" onClick={()=>{try{localStorage.removeItem(cueKey);setCue(null);}catch{setStatus("Your browser has disabled storage.");}}}>Forget</button></div>}
        </div>
        <DemoDeck single={single} open={()=>void start(true)} first={path==="/acapella-extractor"?"vocals":karaoke?"instrumental":"original"}/>
      </div>:<div className="active-session">
        <div className="session-head">
          <div>
            <p className="overline"><Icon name="wave" size={19}/>{mix?.demo?"Pre-separated demo":label}</p>
            <h1 ref={heading} tabIndex={-1}>{mix?mix.filename:busy&&!file?"Demo mix":file?.name}</h1>
            {file&&<p className="file-details">{file.name.split(".").pop()?.toUpperCase()} · {megabytes(file.size)}{mix?" · "+clock(mix.buffers.original.duration,true):""}</p>}
          </div>
          {!busy&&<div className="actions">{pickerButton}<button type="button" className="flat" onClick={()=>{reset();focusStudio();}}><Icon name="x" size={17}/>{mix?"Clear session":"Clear file"}</button></div>}
        </div>
        {mix?<>{message}<p className="sr-only" role="status">{single?"Audio ready.":"Two tracks ready for playback and download."}</p><StemMixer mix={mix} primary={primary} karaoke={karaoke}/></>:
        <div className="setup">
          {busy?<div className="preparing">
            <span className="loading-record" aria-hidden="true"><Icon name="disk" size={46}/></span>
            {message}
            <progress max={1} value={transfer?.progress??undefined} aria-label={feedback}/>
            {phase==="loading"&&transfer?.total?<small lang={locale} dir={dir}>{formatMessage(messages.modelReadyBytes,{ready:megabytes(transfer.ready??0),total:megabytes(transfer.total)})}
              {transfer.fromCache?" · "+formatMessage(messages.modelCachedBytes,{size:megabytes(transfer.fromCache)}):""}</small>:null}
            {phase==="splitting"&&transfer?.progress!=null&&<small>{Math.floor(transfer.progress*100)}%</small>}
            <button type="button" aria-keyshortcuts="Escape" className="flat" onClick={cancel}>{t.songCancel}</button>
          </div>:<>
            {file&&<FileAudio file={file}/>}
            {file&&/\.(flac|m4a)$/i.test(file.name)&&<small>Playback and decoding depend on your browser’s codec support. If needed, try MP3 or PCM WAV.</small>}
            {!single&&(karaoke?<p>Start with the backing and a quiet vocal guide. Both full stems are included.</p>:
            <fieldset className="modes"><legend>What would you like to hear first?</legend>
              {(["instrumental","vocals"] as const).map(key=><label key={key}>
                <input type="radio" name="mode" checked={primary===key} onChange={()=>setPrimary(key)}/>
                <span><Icon name={key==="vocals"?"mic":"music"} size={17}/>{key==="instrumental"?"Remove vocals":"Extract vocals"}</span>
              </label>)}
            </fieldset>)}
            <div className="start-row">
              {single?<small>Set two points and loop the original audio. No AI model needed.</small>:<small lang={locale} dir={dir}>{messages.modelFirstUse}</small>}
              <button type="button" className="cta" data-operation={single?"loop-audio":"split-song"} onClick={()=>void start()}>{phase==="error"?"Retry":single?"Open looper":"Separate tracks"}<Icon name="arrow"/></button>
            </div>
            {message}
          </>}
        </div>}
      </div>}
    </div>
  </section>;
}
