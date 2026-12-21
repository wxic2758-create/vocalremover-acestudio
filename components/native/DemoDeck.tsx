"use client";

import {useEffect,useRef,useState,type RefObject} from "react";
import {clock,demoSources,demoTrack,featured,tracks,type Sources,type Track} from "../../lib/practice";
import {usePlayer} from "./usePlayer";
import {Icon} from "./Icons";
import envelopes from "../../lib/demo-peaks.json";

import {demoSongs,practiceSong,type DemoId} from "../../lib/demoSongs";
import peaks from "../../lib/playlist-peaks.json";

export function Credit({song="think"}:{song?:DemoId}) {
  const credit=song==="kings"?"Stefan Kartenberg":song==="harmony"?"Radioontheshelf":"Ivan Chew ft. Kara Square";
  return <a className="credit" title={credit+" · CC BY 3.0"} href="/about/#recording" target="_blank" rel="noopener noreferrer">{credit}<span className="demo-license"> · CC BY 3.0</span><Icon name="diagonal" size={12}/></a>;
}

export function DemoDeck({songIndex,selectSong,open,first="original",single=false,firstContext}:{songIndex:number;selectSong?:(index:number)=>void;open:()=>void; first?:Track;single?:boolean;firstContext:RefObject<AudioContext|null>}){
  const [track,setTrack]=useState<Track>(first);
  const {pause, playing, position, play, unlock, error, jump}=usePlayer(featured[track]);
  const [loading,setLoading]=useState(false);
  const [problem,setProblem]=useState(false);
  const audio=useRef<Partial<Sources>>({});
  const request=useRef<AbortController|null>(null);
  const song=selectSong?demoSongs[songIndex]:practiceSong;
  const duration=audio.current[track]?.duration??song.seconds;
  const waveform=song.id==="think"?envelopes:peaks[song.id];
  function skip(direction:number){
    if(!selectSong)return;
    const index=(songIndex+direction+demoSongs.length)%demoSongs.length;
    const resume=playing||loading;
    request.current?.abort();
    request.current=null;
    pause();jump(0);
    audio.current={};
    setProblem(false);
    selectSong(index);
    if(resume)void start(track,demoSongs[index].id);
  }
  function skipButton(direction:number){
    return <button type="button" className="skip-song" data-start="skip" aria-label={direction<0?"Previous song":"Next song"} onClick={()=>skip(direction)}>
      <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
        <path transform={direction<0?"translate(24 0) scale(-1 1)":undefined} d="M5 5.7Q5 4 6.5 5L16 11.2Q17 12 16 12.8L6.5 19Q5 20 5 18.3ZM17.5 5H20V19H17.5Z"/>
      </svg>
    </button>;
  }
  useEffect(()=>()=>{request.current?.abort();},[]);
  async function start(selected?:Track,id:DemoId=song.id){
    if(playing&&!selected){pause();return;}
    const next=selected??track;
    if(playing&&audio.current[next]){setTrack(next);return;}
    if(request.current)return;
    const controller=new AbortController();
    request.current=controller;
    setProblem(false);
    setLoading(true);
    try{
      const prepared=firstContext.current;
      firstContext.current=null;
      // Start the three aligned stems on one audio clock. A/B switching
      // subsequently changes gains only, without restarting playback.
      const [,buffers]=await Promise.all([unlock(prepared),selectSong
        ? demoSources(controller.signal,id)
        : demoTrack(next,controller.signal,id).then(buffer=>({[next]:buffer}))]);
      if(controller.signal.aborted)return;
      Object.assign(audio.current,buffers);
      const buffer=audio.current[next]!;
      setTrack(next);
      await play(audio.current,{range:{start:0,end:buffer.duration},initialLevels:featured[next]});
    }catch{ if(!controller.signal.aborted)setProblem(true); }
    finally{if(request.current===controller){request.current=null;setLoading(false);}}
  }
  function rewind(){
    const from=Math.max(0,position-5);
    jump(from);
    if(playing)void play(audio.current,{range:{start:0,end:duration}},from);
    else void start(track);
  }
  const percent=position/duration*100;
  return <div className="poster">
    <div className="cover" aria-hidden="true">
      <div className="pressing"/>
      <div className="rings"/>
      {/* Mobile: 90vw shell × 79% cover × 85% portrait, capped by the 400px poster. */}
      <img className="artist" src="/studio/artist-1080.webp" alt="" srcSet="/studio/artist-500.webp 500w, /studio/artist-1080.webp 1080w" sizes="(max-width: 760px) min(60.5vw, 269px), (max-width: 1240px) 43vw, 540px" fetchPriority="high" width="1080" height="1080"/>
      <svg className="sound-marks" viewBox="0 0 82 96" fill="currentColor">
        <path d="M64 34 25 10c-8-5-14 9-5 12zm-8 9-45-6C0 36-1 51 10 50zm3 12L19 70c-10 4-2 19 7 13z"/>
      </svg>
      <svg className="spark" viewBox="0 0 105 98" fill="currentColor"><path d="M58 1C53 34 70 46 104 50 66 54 53 62 45 97 47 60 35 52 1 45 38 44 50 34 58 1Z"/></svg>
      <svg className="spark small" viewBox="0 0 100 100" fill="currentColor"><path d="M50 0C55 36 63 44 100 50 63 56 55 64 50 100 45 64 37 56 0 50 37 44 45 36 50 0Z"/></svg>
    </div>
    <section className="demo-deck" aria-label="Listen to a real separation">
      <div className={selectSong?"deck-head playlist-head":"deck-head"}>
        <button data-start="play" aria-label={loading?"Cancel demo":playing?"Pause demo":"Play demo"} onClick={()=>loading?request.current?.abort():void start()} className="round-play" type="button">
          {loading?<span className="wait-dot"/>:<Icon name={playing?"pause":"play"} size={22}/>}
        </button>
        <div className="deck-info" aria-live="polite" aria-atomic="true">
          <div><strong>{song.title}</strong><span>{selectSong?(songIndex+1)+" / "+demoSongs.length:"Demo"}</span></div>
          <Credit song={song.id}/>
        </div>
        {selectSong?<div className="song-nav">{skipButton(-1)}{skipButton(1)}</div>:<output aria-live="off">{clock(position)} <span>/ {clock(duration)}</span></output>}
      </div>
      <div className={selectSong?"song-time":undefined}>
      <label className="mini-wave">
        <svg viewBox="0 0 360 44" preserveAspectRatio="none" aria-hidden="true">
          {waveform[track].map((h,i)=><rect key={i} x={i*3.6} y={(44-h)/2} width="2.45" rx="1.2" height={h} fill={i<percent?"var(--accent)":"#b9b3d4"}/>)}
        </svg>
        <input aria-label="Demo position" aria-valuetext={clock(position,true)} type="range" step=".01" min={0} max={duration} value={position} onChange={e=>{
          const t=Number(e.target.value);
          jump(t); if(playing&&audio.current)void play(audio.current,{range:{start:0,end:duration}},t);
        }}/>
      </label>
      {selectSong&&<output aria-live="off">{clock(position)} / {clock(duration)}</output>}
      </div>
      <div className="deck-switch">
        {([tracks[0],tracks[2],tracks[1]] as const).map(t=><button key={t} data-start="play" type="button" disabled={loading} aria-pressed={track===t} onClick={()=>void start(t)}><Icon name={t==="vocals"?"mic":t==="instrumental"?"music":"wave"} size={16}/>{t==="original"?"Original":t==="instrumental"?"Backing":"Vocals"}</button>)}
      </div>
      {selectSong&&<div className="compare-note">
        <span>Switch tracks at the same point</span>
        <button type="button" onClick={rewind} disabled={loading||position<=0} aria-label="Replay the last 5 seconds">
          <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round"><path d="M3 4v6h6M3.5 10a9 9 0 1 1 .5 6"/></svg>5s
        </button>
      </div>}
      {(problem||error)&&<p role="alert">{error||"The demo could not load. Press play to retry."}</p>}
    </section>
    <button type="button" className="demo-link" data-start="mixer" onClick={open}>Open demo in the {single?"looper":"mixer"} <Icon name="arrow" size={16}/></button>
  </div>
}
