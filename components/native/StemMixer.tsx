"use client";

import { usage } from '../../lib/plans/access';
import { downloadStem } from '../../lib/download-stem';
import {useEffect,useRef,useState} from "react";
import {clock, cueKey, featured, full, readCue, renderWave, type Cue, type Range, type Sources, type Stem} from "../../lib/practice";
import { saveVocalHandoff } from "../../lib/vocal-handoff";
import { type Quality } from "../../lib/split-song";
import { MIN_SECTION, MAX_SECTION, type Patch, type WaveFiles } from "../../lib/refine";
import {usePlayer} from "./usePlayer";
import {Timeline} from "./Timeline";
import {Finish,RoundMeter} from "./Practice";
import {Credit} from "./DemoDeck";
import PassCard from "./PassCard";
import {Icon} from "./Icons";
import dynamic from "next/dynamic";
const RefineSection=dynamic(()=>import("./RefineSection").then(m=>m.RefineSection),{
  loading:()=><p role="status">Opening section…</p>
});

export type {Stem};
export type Mix = {
  buffers: Sources;
  urls: Partial<Record<Stem,string>>;
  files?: WaveFiles;
  quality?: Quality;
  filename:string;
  demo?:boolean;
  demoId?:import("../../lib/demoSongs").DemoId;
};
const stems:Stem[]=["instrumental","vocals"];
const title={instrumental:"Instrumental",vocals:"Vocals"};
const exportEvent=()=>usage("export");

export function StemMixer({mix,primary,karaoke=false,commit}:{
  mix:Mix;primary:Stem;karaoke?:boolean;commit:(mix:Mix,patch:Patch,undo:boolean)=>void;
}){
  const {buffers}=mix;
  const single=!buffers.vocals;
  const duration=buffers.original.duration;
  const whole={start:0,end:duration};
  const [solo,setSolo]=useState<Stem|null>(karaoke?null:primary);
  const [muted,setMuted]=useState({instrumental:false,vocals:false});
  const [volume,setVolume]=useState({instrumental:1,vocals:karaoke?.25:1});
  const [original,setOriginal]=useState(false);
  const [loop,setLoop]=useState(single);
  const [range,setRange]=useState<Range>(whole);
  const [cue,setCue]=useState<Cue|null>(null);
  const [notice,setNotice]=useState("");
  const [exporting,setExporting]=useState(false);
  const [handoffBusy,setHandoffBusy]=useState<""|"pitch"|"enhancer">("");
  const [refining,setRefining]=useState<Range|null>(null);
  const [lastChange,setLastChange]=useState<Patch|null>(null);
  const [revision,setRevision]=useState(0);
  const refineButton=useRef<HTMLButtonElement>(null);
  const fade=useRef(0);
  const container=useRef<HTMLElement>(null);
  const levels=(single||original)?full:{
    original:0, vocals:solo==="instrumental"||muted.vocals?0:volume.vocals,
    instrumental:solo==="vocals"||muted.instrumental?0:volume.instrumental
  };
  const player=usePlayer(levels);
  const {playing,position,round}=player;
  const playingRounds=playing&&round>=0;
  const selection=loop?range:whole;
  const roundSelection={start:selection.start,end:Math.min(selection.end,selection.start+12)};
  const min=Math.min(.25,duration);
  const silent=Object.values(levels).every(v=>!v);
  const schedule={range:selection,loop};
  useEffect(()=>{
    try{setCue(readCue(localStorage.getItem(cueKey)));}catch{/* Cue storage is optional. */}
    return ()=>clearTimeout(fade.current);
  },[]);
  function report(text:string){clearTimeout(fade.current);setNotice(text);fade.current=window.setTimeout(()=>setNotice(""),5500);}
  function seek(next:number){
    if(playingRounds)return;
    if(loop && (next<range.start||next>=range.end)) {
      setLoop(false);
      player.jump(next);
      if(playing)void player.play(buffers,{range:whole},next);
    }else{
      player.jump(next);
      if(playing)void player.play(buffers,schedule,next);
    }
  }
  function togglePlay(){
    if(playing)player.pause();else void player.play(buffers,schedule);
  }
  function changeLoop(next:Range,enabled=true){
    const {start,end}=next;
    if(start<0||end>duration||end-start<min-1e-8)return;
    const point=enabled&&(position<start||position>=end)?start:position;
    setRange(next);setLoop(enabled);player.jump(point);
    if(playing)void player.play(buffers,{range:enabled?next:whole,loop:enabled},point);
  }
  function setPoint(which:"start"|"end",v:number){
    if(which==="start")changeLoop({start:Math.max(0,Math.min(v,range.end-min)),end:range.end});
    else changeLoop({start:range.start,end:Math.min(duration,Math.max(v,range.start+min))});
  }
  function saveCue(){
    if(silent)return report("Turn up a track before saving.");
    const saved={...selection,levels};
    try{localStorage.setItem(cueKey,JSON.stringify(saved));setCue(saved);report("Cue saved. Reopen the same song here and choose Restore.");}
    catch{report("Your browser has disabled local storage. You can still export a WAV.");}
  }
  function forget(){
    try{localStorage.removeItem(cueKey);setCue(null); report("Saved cue removed.");}
    catch{report("Storage is unavailable.");}
  }
  function restore(){
    if(!cue)return;
    if(cue.end>duration+.01||cue.start+min>duration)return report("This cue is longer than the recording. Open the song you used to save it.");
    player.pause();setRange({start:cue.start,end:Math.min(duration,cue.end)});setLoop(true);player.jump(cue.start);
    setOriginal(cue.levels.original>0);
    setSolo(null);setMuted({instrumental:false,vocals:false});
    setVolume(cue.levels.original?{instrumental:1,vocals:1}:{instrumental:cue.levels.instrumental,vocals:cue.levels.vocals});
    report(single?"Restored loop times. This tool plays the original.":"Restored your saved cue.");
  }
  function reviseMix(){setOriginal(false);}
  function adjust(key:Stem,value:number){
    reviseMix();
    if(solo && solo!==key)setSolo(null);
    if(muted[key]&&value>0)setMuted({...muted,[key]:false});
    setVolume({...volume,[key]:value});
  }
  async function exportMix(){
    if(exporting||silent)return;
    setExporting(true);
    try{
      // Give the button time to repaint before encoding a long recording.
      await new Promise<void>(done=>requestAnimationFrame(()=>done()));
      if(!container.current)return;
      const wav=renderWave(buffers,levels,selection);
      const a=document.createElement("a");
      a.download=mix.filename+(loop?"-loop":"-mix")+".wav";
      a.href=URL.createObjectURL(wav);a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
      if(!mix.demo&&!single)exportEvent();
      report("WAV prepared with your current levels.");
    } catch{report("Could not create the WAV. Try a shorter loop.");}
    finally{setExporting(false);}
  }
  function startRounds(){void player.play(buffers,{range:roundSelection,challenge:true});}
  const returning=()=>{player.pause();player.jump(roundSelection.start);};
  const waveform=original||single||!solo||playingRounds?buffers.original:buffers[solo]!;
  const span=playingRounds?roundSelection:loop?range:null;
  function openSection(){
    player.pause();
    const length=Math.min(20,Math.max(MIN_SECTION,duration*.75));
    const start=Math.min(position,duration-length);
    const useLoop=loop&&range.end-range.start<=MAX_SECTION&&range.end-range.start<duration;
    setRefining(useLoop?range:{start,end:start+length});
  }
  async function handoffVocals(target:"pitch"|"enhancer"){
    if(single||handoffBusy)return;
    setHandoffBusy(target);
    player.pause();
    try{
      const blob=mix.files?.vocals??renderWave(buffers,featured.vocals,whole);
      const saved=await saveVocalHandoff({
        blob,
        filename:mix.filename+"-vocals",
        sourceLabel:mix.demo?"Demo Vocal Separation":"Vocal Separation",
        duration,
      });
      if(!saved){
        report("Browser storage is unavailable. Download the Vocals WAV and open it in the tool.");
        setHandoffBusy("");
        return;
      }
      window.location.href=target==="pitch"?"/vocal-pitch-correction/?handoff=1":"/vocal-enhancer/?handoff=1";
    }catch{
      report("Could not transfer the vocal stem. Download the Vocals WAV directly instead.");
      setHandoffBusy("");
    }
  }
  function closeSection(){
    setRefining(null);
    requestAnimationFrame(()=>refineButton.current?.focus());
  }
  function updateTracks(patch:Patch,undo=false){
    player.pause();
    commit(mix,patch,undo);
    setRevision(value=>value+1);
    setLastChange(undo?null:patch);
    report(undo?"Both tracks restored.":"Section applied to both full tracks.");
    closeSection();
  }
  if(refining)return <RefineSection buffers={buffers} primary={solo??primary} initial={refining}
    last={lastChange?.section} apply={patch=>updateTracks(patch)} close={closeSection}/>;
  return <section className="studio-mixer" aria-label="Result mixer" ref={container}>
    <div className="mix-main">
      <div className="mix-transport">
        <button type="button" className="round-play" disabled={!playing&&silent} aria-label={playing?(playingRounds?"Stop practice":"Pause"):"Play mix"} onClick={playingRounds?returning:togglePlay}>
          <Icon name={playingRounds?"stop":playing?"pause":"play"} size={23}/>
        </button>
        <output aria-live="off">{clock(position,true)} <span>/ {clock(duration,true)}</span></output>
        <div className="controls">
          {!single&&<button type="button" disabled={playingRounds} className="flat" aria-pressed={original} onClick={()=>setOriginal(!original)}><Icon name="headphones" size={17}/>Compare original</button>}
          <button type="button" disabled={playingRounds} className="flat" aria-pressed={loop} onClick={()=>changeLoop(range,!loop)}><Icon name="loop" size={18}/>A/B loop</button>
        </div>
      </div>
      <Timeline key={revision} buffer={waveform} position={position} range={span} seek={seek} locked={playingRounds}/>
      {loop&&!playingRounds&&<div className="boundaries">
        {(["start","end"] as const).map((key,i)=>
          <div className="marker" key={key}>
            <button className="mark-label" type="button" title="Set to playhead" onClick={()=>setPoint(key,position)}>{i===0?"Set A":"Set B"}</button>
            <input type="range" aria-label={"Loop "+key} min={i===0?0:range.start+min} max={i===0?range.end-min:duration} value={range[key]} step={.01}
              aria-valuetext={clock(range[key],true)} onChange={e=>setPoint(key,Number(e.target.value))}/>
            <output>{clock(range[key],true)}</output>
          </div>
        )}
        <button type="button" className="text-link" onClick={()=>changeLoop(whole)}>Reset</button>
        <small>Drag the sliders or set A and B at the playhead. Seeking outside the loop switches it off.</small>
      </div>}
      {!single&&!playingRounds&&<div className="mix-channels">
        {stems.map(key=><div className="mix-strip" key={key} data-track={key}>
          <div className="strip-title"><Icon name={key==="vocals"?"mic":"music"}/><strong>{title[key]}</strong></div>
          <div className="mix-buttons">
            <button type="button" aria-label={"Mute "+key} aria-pressed={muted[key]} onClick={()=>{
              reviseMix();setMuted({...muted,[key]:!muted[key]}); if(solo===key)setSolo(null);
            }}>Mute</button>
            <button type="button" aria-label={"Solo "+key} aria-pressed={solo===key} onClick={()=>{
              reviseMix();setSolo(solo===key?null:key);setMuted({...muted,[key]:false});
              if(!volume[key])setVolume({...volume,[key]:1});
            }}>Solo</button>
          </div>
          <label>
            <input type="range" aria-label={title[key]+" volume"} min="0" max="1" step=".01" value={volume[key]} onChange={e=>adjust(key,Number(e.target.value))}/>
            <span>{Math.round(volume[key]*100)}%</span>
          </label>
          <a className="stem-download" href={mix.urls[key]} aria-label={"Download "+key+" WAV"} data-clarity-mask="true" onClick={event=>{
            event.preventDefault();
            downloadStem(mix.urls[key],mix.filename+"-"+key+".wav");
            if(!mix.demo)exportEvent();
          }}>
            <Icon name="download" size={17}/>WAV
          </a>
        </div>)}
        <small>{original?"Playing the original. Adjust a channel to return to the mix.":silent?"The mix is silent. Unmute or raise a channel.":"The WAV beside each track downloads that full stem, independent of your mix."}</small>
      </div>}
      {!single&&!playingRounds&&<div className="refine-row">
        <div>
          <strong>{mix.demo?"Demo tracks":mix.quality==="high"?"High quality":"Standard"}</strong>
          <small>{lastChange?`Last change · ${clock(lastChange.section.start/44100,true)} – ${clock(lastChange.section.end/44100,true)}`:
            duration<=MIN_SECTION?"Choose a song longer than 0.25 s to refine a section.":"Try a second separation on a tricky phrase."}</small>
        </div>
        <div className="actions">
          {lastChange&&<button type="button" className="flat" onClick={()=>{
            try{updateTracks(lastChange,true);}catch{report("Could not undo this section. Both tracks are unchanged.");}
          }}><Icon name="restore" size={17}/>Undo refinement</button>}
          <button type="button" className="flat" ref={refineButton} disabled={duration<=MIN_SECTION||exporting} onClick={openSection}>
            <Icon name="wave" size={17}/>Refine section</button>
        </div>
      </div>}
      {playingRounds&&<RoundMeter round={round} progress={(position-roundSelection.start)/(roundSelection.end-roundSelection.start)} stop={returning}/>}
      {!playingRounds&&<div className="mix-options">
        <button type="button" className="cta" onClick={exportMix} disabled={exporting||silent}><Icon name="download" size={18}/>{exporting?"Preparing…":loop?"Export loop WAV":single||original?"Export audio WAV":"Export mix WAV"}</button>
        <button type="button" className="flat" onClick={saveCue}><Icon name="save" size={17}/>{cue?"Replace cue":"Save cue"}</button>
        <small>{cue?"Reopen the same recording and choose Restore.":"Remember timing and levels here. No audio or names."}</small>
      </div>}
      {cue&&!playingRounds&&<div className="saved-cue">
        <strong>Saved • {clock(cue.start,true)} – {clock(cue.end,true)}</strong>
        <button type="button" className="text-link" onClick={restore}>Restore</button>
        <button type="button" className="text-link" onClick={forget}>Forget</button>
      </div>}
      {mix.demo&&<div className="song-by"><span>Edited demo · </span><Credit song={mix.demoId}/></div>}
      {!single&&!playingRounds&&<div className="vocal-handoff-strip" aria-label="Continue with isolated vocals">
        <div>
          <h3>Continue with your isolated vocals</h3>
          <p>Send this dry vocal stem directly to pitch tuning or noise cleanup on your device — no re-upload.</p>
        </div>
        <div className="actions">
          <button type="button" className="flat" disabled={!!handoffBusy} onClick={()=>void handoffVocals("pitch")}>
            <Icon name="tune" size={17}/>{handoffBusy==="pitch"?"Opening…":"Tune vocals"}
          </button>
          <button type="button" className="flat" disabled={!!handoffBusy} onClick={()=>void handoffVocals("enhancer")}>
            <Icon name="sparkles" size={17}/>{handoffBusy==="enhancer"?"Opening…":"Enhance vocals"}
          </button>
        </div>
      </div>}
      {notice&&<p role="status" className="mix-notice">{notice}</p>}
      {player.error&&<p role="alert">{player.error}</p>}
    </div>
    {!single&&!playingRounds&&(round===3?<Finish again={startRounds} exit={returning}/>:<div className="pass-strip">
      <div><h3>Ready to take the lead?</h3>
        <p>Listen, sing along, then try just the backing. Three passes of {clock(roundSelection.start,true)} – {clock(roundSelection.end,true)}.</p></div>
      <div className="actions"><button type="button" className="cta" onClick={startRounds}><Icon name="play" size={18}/>Start 3 rounds</button>
      <PassCard/></div>
    </div>)}
  </section>;
}
