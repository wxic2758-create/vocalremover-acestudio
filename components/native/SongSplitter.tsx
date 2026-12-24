"use client";

import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import type { StudioStart } from "./studio-start";
import { useStudioNotices } from "./StudioNotices";
import { formatMessage, formatNumber, type UiStrings } from "../../lib/ui-strings";
import {acceptsSong, decodeSong, MAX_BYTES, ModelUnavailable, type SplitPreview, type SplitProgress, type Quality, UnreadableSong, UnsupportedLength} from "../../lib/split-song";
import {clock, cueKey, demoSources, featured, readCue, renderWave, type Cue} from "../../lib/practice";
import { StemMixer, type Mix, type Stem } from "./StemMixer";
import {demoSongs,practiceSong} from "../../lib/demoSongs";
import { DemoDeck } from "./DemoDeck";
import { Icon } from "./Icons";
import { decodeStem, pair, replaceSection, type Patch, type WaveFiles } from "../../lib/refine";
import { Balance, Estimate, StudioPlans, Suggestion } from "./plans/StudioPlans";
import { BatchStudio } from "./plans/BatchStudio";
import { useAccess, useMinutes } from "./plans/useAccess";
import { separate, release } from "./plans/job";
import { AccessError } from "../../lib/plans/access";
import { planRequired } from "../../lib/plans/quality";
import { catalog } from "../../lib/plans/catalog.mjs";
import { splitStatus } from "./SplitStatus";

type Phase = "example" | "idle" | "reading" | "loading" | "initializing" | "splitting" | "success" | "error";

function FileAudio({file}:{file:File}){
  const [url,setUrl]=useState("");
  useEffect(()=>{const src=URL.createObjectURL(file);setUrl(src);return ()=>URL.revokeObjectURL(src);},[file]);
  return url?<audio data-clarity-mask="true" aria-label="Listen to selected audio" controls preload="metadata" src={url}/>:null;
}
function FirstFive({clip,primary,quality}:{clip:SplitPreview;primary:Stem;quality:Quality}){
  const [stem,setStem]=useState(primary);
  const player=useRef<HTMLAudioElement>(null);
  useEffect(()=>{
    const el=player.current!;
    const url=URL.createObjectURL(new Blob([clip[stem]],{type:"audio/wav"}));
    el.src=url;
    return ()=>{
      el.pause();
      el.removeAttribute("src");
      el.load();
      URL.revokeObjectURL(url);
    };
  },[clip,stem]);
  return <div className="first-five" role="group" aria-label="Preview first five seconds">
    <small>{quality==="high"?"First pass preview · 5 sec":"Preview · 5 sec"} · Full tracks still processing</small>
    <div className="modes">
      {pair.map(key=><label key={key}>
        <input type="radio" name="preview" checked={stem===key} onChange={()=>setStem(key)}/>
        {key==="vocals"?"Vocals":"Instrumental"}
      </label>)}
    </div>
    <audio ref={player} data-clarity-mask="true" controls controlsList="nodownload" aria-label={`Preview ${stem}`}/>
  </div>;
}
export function SongSplitter({ t, path, h1, intro, label }: {t:UiStrings;path:string;h1:string;intro:string;label:string}) {
  const {locale,messages,dir}=useStudioNotices();
  const megabytes=(bytes:number)=>formatNumber(bytes/1e6,locale,{style:"unit",unit:"megabyte",maximumFractionDigits:1});
  const [songIndex,setSongIndex]=useState(0);
  const song=path==="/"?demoSongs[songIndex]:practiceSong;
  const single=path==="/audio-looper",karaoke=path==="/karaoke-maker";
  const [file,setFile]=useState<File|null>(null);
  const [quality,setQuality]=useState<Quality>("standard");
  const [phase,setPhase]=useState<Phase>("idle");
  const [status,setStatus]=useState("");
  const [transfer,setTransfer]=useState<SplitProgress|null>(null);
  const [clip,setClip]=useState<SplitPreview|null>(null);
  const [mix,setMix]=useState<Mix|null>(null);
  const [primary,setPrimary]=useState<Stem>(path==="/acapella-extractor"?"vocals":"instrumental");
  const [cue,setCue]=useState<Cue|null>(null);
  const [dragging,setDragging]=useState(false);
  const picker=useRef<HTMLInputElement>(null);
  const firstContext=useRef<AudioContext|null>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  const task=useRef<AbortController|null>(null);
  const currentMix=useRef<Mix|null>(null);
  const busy=phase!=="idle"&&phase!=="error"&&phase!=="success";
  const ready=!!mix;
  const [songs,setSongs]=useState<File[]>([]);
  const add=useRef<HTMLInputElement>(null);
  const priorFile=useRef<File|null>(null);
  const access=useAccess(!single);
  const {view}=access;
  const high=quality==="high";
  const minutes=useMinutes(high&&!mix&&!busy&&!songs.length?file:null);
  const setup=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    // Reveal the reason for “Use Standard” above the dock when quality changes.
    if(high&&access.ready){
      const card=setup.current;
      const note=card?.querySelector(".suggestion")??card?.querySelector(".usage-estimate");
      note?.scrollIntoView({block:"nearest"});
    }
  },[high,access.ready,minutes]);
  const full=!view.grant && view.count?.remaining===0;
  const blocked=!single && (!access.ready || (high ? minutes<=0 || (view.grant?
    view.grant.remaining<minutes:planRequired(view)) : view.enforce && (full||!view.count)));
  const previous=!mix&&currentMix.current?()=>{
    setMix(currentMix.current);setFile(priorFile.current);setSongs([]);setStatus("");setPhase("success");focusStudio();
  }:undefined;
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
    setSongs([]);priorFile.current=null;setMix(null);setFile(null);setStatus("");setPhase("idle");setTransfer(null);
  }
  function commit(source: Mix, patch: Patch, undo: boolean) {
    if (source !== currentMix.current || !source.files) throw Error("Session changed");
    const updated = { ...source, ...replaceSection(source.buffers,source.files,patch,undo) };
    currentMix.current=updated;
    setMix(updated);
    release(source);
  }
  function choose(files:ArrayLike<File>|null){
    if(task.current||!files?.length||songs.length)return;
    if(!single&&files.length>1){
      if(files.length>catalog.batch){setStatus("Choose up to "+catalog.batch+" songs at a time.");setPhase(mix?"success":"error");return;}
      if(mix)priorFile.current=file;
      setMix(null);setFile(null);setSongs(Array.from(files));setStatus("");setPhase("idle");focusStudio();return;
    }
    const next=files[0];
    const error=files.length!==1?"Choose one song at a time.":!acceptsSong(next)?t.songFormatError:
      !next.size?"This file is empty. Choose another recording.":next.size>MAX_BYTES?"This file exceeds 80 MiB. Choose a smaller recording.":"";
    if(error){setStatus(error);setPhase(mix?"success":"error");return;}
    if(mix)priorFile.current=file;
    setMix(null);setPhase("idle");setTransfer(null);setStatus("");setFile(next);focusStudio();
  }
  function drop(e:DragEvent){
    e.preventDefault();setDragging(false);
    if(!ready)choose(e.dataTransfer.files);
  }
  useLayoutEffect(()=>{
    const host=window as Window & {trackVocalStart?:StudioStart};
    const pending=host.trackVocalStart;
    if(!pending)return;
    delete host.trackVocalStart;
    pending.detach();
    const input=picker.current;
    if(input?.files?.length){
      choose(input.files);
      input.value="";
    }else if(pending.button?.isConnected){
      firstContext.current=pending.context??null;
      pending.button.click();
    }
    if(pending.context && (!pending.button?.isConnected||firstContext.current))void pending.context.close().catch(()=>{});
    firstContext.current=null;
  },[]);
  function cancel(){
    task.current?.abort();task.current=null;
    setClip(null);setPhase("idle");setTransfer(null);setStatus(file&&!single?t.songCancelled:"Cancelled.");focusStudio();
  }
  async function start(demo=false){
    if(task.current||(!file&&!demo))return;
    const controller=task.current=new AbortController();
    const {signal}=controller;
    setStatus("");setTransfer(null);setPhase(demo?"example":"reading");focusStudio();
    const filename=demo?song.title:file!.name.replace(/\.[^.]+$/,"");
    let next:Mix|undefined;
    try{
      if(demo){
        const source=await demoSources(signal,song.id);
        signal.throwIfAborted();
        const span={start:0,end:source.original.duration};
        next={buffers:single?{original:source.original}:source,urls:{},filename,demo:true,demoId:song.id};
        if(!single) {
          const files = {} as WaveFiles;
          for (const stem of pair) {
            const blob = files[stem] = renderWave(source,featured[stem],span);
            const wave = await blob.arrayBuffer();
            signal.throwIfAborted();
            source[stem] = decodeStem(wave,source.original.length);
            next.urls[stem]=URL.createObjectURL(blob);
          }
          next.files = files;
        }
      }else if(single){
        const original=await decodeSong(file!,signal);
        next={buffers:{original},filename,urls:{}};
      }else{
        const confirmed=await separate({
          file:file!,signal,quality,minutes,access:view,preview:setClip,batch:false,retry:phase==="error",
          progress:message=>{if(!signal.aborted){setPhase(message.stage);setTransfer(message);}},
          deliver:result=>{
            release(currentMix.current);currentMix.current=result;setMix(result);setPhase("success");focusStudio();
            setClip(null);task.current=null;
          },
        });
        if(!confirmed&&!signal.aborted)setStatus("Usage confirmation failed. You can still save both tracks.");
        return;
      }
      signal.throwIfAborted();
      release(currentMix.current);currentMix.current=next;setMix(next);setPhase("success");focusStudio();
    }catch(error){
      if(next)release(next);
      if(signal.aborted)return;
      setPhase("error");focusStudio();
      setStatus(demo?"The demo could not load. Check your connection and try again.":
        error instanceof AccessError?error.message:
        error instanceof UnsupportedLength?"Choose a mono or stereo recording up to 5 minutes long.":
        error instanceof ModelUnavailable?"The separation model could not load. Check your connection and retry.":
        error instanceof UnreadableSong?t.songReadError:t.songEngineError);
    }finally{if(task.current===controller){task.current=null;setClip(null);}if(!demo&&!single)void access.refresh();}
  }
  const feedback=phase==="example"?"Opening demo tracks":phase==="reading"?t.songRead:
    phase==="loading"?"Loading the separation model":phase==="initializing"?messages.modelInitializing:
    phase==="splitting"&&transfer?splitStatus(quality,transfer):status;
  const pickerButton=<button type="button" className="flat" onClick={()=>picker.current?.click()} disabled={busy}><Icon name="upload" size={17}/>{mix?.demo?"Choose your song":"Change file"}</button>;
  const cut=h1.indexOf(". ")+1;
  const message=feedback?<p role={phase==="error"||mix?"alert":"status"} className="feedback" lang={phase==="initializing"?locale:undefined} dir={phase==="initializing"?dir:undefined}>{feedback}</p>:null;
  return <section className={"studio-panel"+(dragging?" dragging":"")} id="tool" aria-label={label}
    data-capability={single?"loop-audio":"split-song"} onKeyDown={e=>{if(busy&&e.key==="Escape"&&!(e.target as Element).closest("dialog"))cancel();}}
    onDragOver={e=>{e.preventDefault();if(!busy&&!mix&&!songs.length)setDragging(true);}}
    onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDragging(false);}} onDrop={drop}>
    <StudioPlans active={!!(file||mix||busy||songs.length)} view={view} ready={access.ready}/>
    {songs.length?<BatchStudio files={songs} access={access} primary={primary} karaoke={karaoke} clear={reset} back={previous}/>:<>
    <input hidden ref={add} type="file" multiple accept=".mp3,.wav,.flac,.m4a" onChange={e=>{
      if(file&&e.target.files?.length)choose([file,...Array.from(e.target.files)]);e.target.value="";
    }}/>
    <input id="song-input" multiple={!single} type="file" hidden ref={picker} accept=".mp3,.wav,.flac,.m4a" disabled={busy} onChange={e=>{choose(e.target.files);e.target.value="";}}/>
    {dragging&&<div className="drop-hint"><Icon name="upload" size={36}/>Drop your song here</div>}
    <div data-tool-output="" data-state={phase}>
      {!file&&!busy&&!mix?<div className="intro-grid">
        <div className="hero-copy">
          <p className="overline"><Icon name="wave" size={20}/>{label}</p>
          <h1 ref={heading} tabIndex={-1}>{cut?h1.slice(0,cut):h1}{" "}{cut>0&&<span>{h1.slice(cut+1)}</span>}</h1>
          <p className="hero-desc">{intro}</p>
          <div className="hero-actions actions">
            <button className="cta" type="button" data-start="file" onClick={()=>picker.current?.click()}><Icon name="upload" size={21}/>Choose audio</button>
            <button className="flat" type="button" data-start="mixer" onClick={()=>void start(true)}><Icon name="wave" size={18}/>{single?"Try looper":"Try mixer"}</button>
          </div>
          <p className="formats"><span>Or drop a file here · </span>MP3, WAV, FLAC, M4A · 5 min · 80 MiB</p>
          <p className="fine-print"><Icon name="lock" size={15}/>Your audio stays on your device</p>
          <div className={single?undefined:"plan-space"}>
            <span id="studio-start-status" role="status" suppressHydrationWarning>{" "}</span>
            {!single&&<Balance view={view} ready={access.ready}/>}
          </div>
          {message}
          {cue&&<div className="cue-hint"><Icon name="save" size={16}/>Saved cue {clock(cue.start,true)} – {clock(cue.end,true)}. Reopen your recording to restore it.
            <button type="button" className="text-link" onClick={()=>{try{localStorage.removeItem(cueKey);setCue(null);}catch{setStatus("Your browser has disabled storage.");}}}>Forget</button></div>}
        </div>
        <DemoDeck songIndex={songIndex} selectSong={path==="/"?setSongIndex:undefined} single={single} firstContext={firstContext} open={()=>void start(true)} first={path==="/acapella-extractor"?"vocals":karaoke?"instrumental":"original"}/>
      </div>:<div className="active-session">
        <div className="session-head">
          <div>
            <p className="overline"><Icon name="wave" size={19}/>{mix?.demo?"Pre-separated demo":label}</p>
            <h1 ref={heading} tabIndex={-1} data-clarity-mask="true">{mix?mix.filename:busy&&!file?"Demo mix":file?.name}</h1>
            {file&&<p className="file-details">{file.name.split(".").pop()?.toUpperCase()} · {megabytes(file.size)}{mix?" · "+clock(mix.buffers.original.duration,true):""}</p>}
          </div>
          {!busy&&<div className="actions">
            {previous&&<button type="button" className="flat" onClick={previous}>Back to tracks</button>}
            {file&&!mix&&!single&&<button type="button" className="flat" onClick={()=>add.current?.click()}><Icon name="plus" size={17}/>Add song</button>}
            {pickerButton}<button type="button" className="flat" onClick={()=>{if(previous)previous();else{reset();focusStudio();}}}><Icon name="x" size={17}/>{mix?"Clear session":"Clear file"}</button></div>}
        </div>
        {!single&&!busy&&<Balance view={view} ready={access.ready}/>}
        {mix?<>{message}<p className="sr-only" role="status">{single?"Audio ready.":"Two tracks ready for playback and download."}</p><StemMixer mix={mix} commit={commit} primary={primary} karaoke={karaoke}/></>:
        <div className="setup" ref={setup}>
          {busy?<div className="preparing">
            <span className="loading-record" aria-hidden="true"><Icon name="disk" size={46}/></span>
            {message}
            {transfer?.retrying&&<small>Retrying with less memory. The selected quality stays the same.</small>}
            {(!file||single)&&<progress max={1} value={transfer?.progress??undefined} aria-label={feedback}/>}
            {phase==="loading"&&transfer?.total?<small lang={locale} dir={dir}>{formatMessage(messages.modelReadyBytes,{ready:megabytes(transfer.ready??0),total:megabytes(transfer.total)})}
              {transfer.fromCache?" · "+formatMessage(messages.modelCachedBytes,{size:megabytes(transfer.fromCache)}):""}</small>:null}
            {phase==="splitting"&&clip&&<FirstFive clip={clip} primary={primary} quality={quality}/>}
            <SplitAction enabled={!!file&&!single} processing>
              {file&&!single&&<div className="split-meter">
                <span>{phase==="loading"?"Loading model":phase==="splitting"?"Separating tracks":"Preparing audio"}
                  {transfer?.progress!=null&&` · ${Math.floor(transfer.progress*100)}%`}</span>
                <progress max={1} value={transfer?.progress??undefined} aria-label={feedback}/>
              </div>}
              <button type="button" aria-keyshortcuts="Escape" className="flat" onClick={cancel}>{t.songCancel}</button>
            </SplitAction>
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
            {!single&&<fieldset className="modes separation-quality">
              <legend>Separation quality</legend>
              <div className="quality-options">
                {(["standard","high"] as const).map(key=><label key={key}>
                  <input type="radio" name="quality" checked={quality===key} onChange={()=>setQuality(key)}/>
                  <span><strong>{key==="standard"?"Standard":"High quality"}</strong>
                    <small>{key==="standard"?"One pass · faster":"Two passes · about 2× the time"}</small>
                  </span>
                </label>)}
              </div>
              <small>Both WAVs use this setting. You can refine a section later.</small>
            </fieldset>}
            {!single&&high&&<Estimate minutes={minutes} view={view}/>}
            {!single&&access.ready&&(high&&!view.grant||!high&&full&&(view.enforce||!view.checkout)||high&&view.grant&&minutes>view.grant.remaining)&&
              <Suggestion view={view} reason={high?(view.grant?"minutes":"high"):"daily"}/>}
            <div className="start-row">
              {single?<small>Set two points and loop the original audio. No AI model needed.</small>:<small lang={locale} dir={dir}>{messages.modelFirstUse}</small>}
              <SplitAction enabled={!!file&&!single}>
              {blocked&&high?<button type="button" className="cta" onClick={()=>setQuality("standard")}>Use Standard</button>:
              blocked&&full&&view.enforce?(previous?
                <button type="button" className="cta" onClick={previous}>Return to your WAVs</button>:
                <button type="button" className="flat" onClick={()=>{setFile(null);void start(true);}}>Try mixer free</button>):
              <button type="button" disabled={blocked} className="cta" data-operation={single?"loop-audio":"split-song"} onClick={()=>void start()}>{phase==="error"?"Retry":single?"Open looper":"Separate tracks"}<Icon name="arrow"/></button>}
              </SplitAction>
            </div>
            {message}
          </>}
        </div>}
      </div>}
    </div>
    </>}
  </section>;
}

// Keep a stable slot in the setup card so that moving the single live control
// never changes the geometry used to decide when it can return.
function SplitAction({enabled,processing=false,children}:{
  enabled:boolean; processing?:boolean; children:ReactNode;
}){
  const slot=useRef<HTMLDivElement>(null);
  const [floating,setFloating]=useState(false);
  useLayoutEffect(()=>{
    const anchor=slot.current;
    if(!enabled||!anchor)return;
    const phone=window.matchMedia("(max-width: 760px), (pointer: coarse) and (max-height: 540px)");
    const update=()=>{
      const rect=anchor.getBoundingClientRect();
      setFloating(phone.matches||rect.top<0||rect.bottom>window.innerHeight);
    };
    update();
    const observer=new IntersectionObserver(update,{threshold:1});
    observer.observe(anchor);
    window.addEventListener("resize",update);
    phone.addEventListener("change",update);
    return ()=>{
      observer.disconnect();
      window.removeEventListener("resize",update);
      phone.removeEventListener("change",update);
    };
  },[enabled]);
  if(!enabled)return <>{children}</>;
  return <div ref={slot} className="split-slot" data-processing={processing}>
    <div className="split-action" data-floating={floating}>{children}</div>
  </div>;
}
