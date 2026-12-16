"use client";

import {useEffect,useRef,useState,type RefObject} from "react";
import {clock,demoTrack,featured,tracks,type Sources,type Track} from "../../lib/practice";
import {usePlayer} from "./usePlayer";
import {Icon} from "./Icons";
import envelopes from "../../lib/demo-peaks.json";

export function Credit() {
  return <a className="credit" href="/about/#recording" target="_blank" rel="noopener noreferrer">Ivan Chew ft. Kara Square · CC BY 3.0<Icon name="diagonal" size={12}/></a>;
}

export function DemoDeck({open,first="original",single=false,firstContext}:{open:()=>void; first?:Track;single?:boolean;firstContext:RefObject<AudioContext|null>}){
  const [track,setTrack]=useState<Track>(first);
  const {pause, playing, position, play, unlock, error, jump}=usePlayer(featured[track]);
  const [loading,setLoading]=useState(false);
  const [problem,setProblem]=useState(false);
  const audio=useRef<Partial<Sources>>({});
  const request=useRef<AbortController|null>(null);
  const duration=audio.current[track]?.duration??12;
  useEffect(()=>()=>{request.current?.abort();},[]);
  async function start(selected?:Track){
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
      const [,buffer]=await Promise.all([unlock(prepared),demoTrack(next,controller.signal)]);
      if(controller.signal.aborted)return;
      audio.current[next]=buffer;
      setTrack(next);
      await play(audio.current,{range:{start:0,end:buffer.duration},initialLevels:featured[next]});
    }catch{ if(!controller.signal.aborted)setProblem(true); }
    finally{request.current=null;setLoading(false);}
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
      <div className="deck-head">
        <button data-start="play" aria-label={loading?"Cancel demo":playing?"Pause demo":"Play demo"} onClick={()=>loading?request.current?.abort():void start()} className="round-play" type="button">
          {loading?<span className="wait-dot"/>:<Icon name={playing?"pause":"play"} size={22}/>}
        </button>
        <div className="deck-info">
          <div><strong>I Used To Think</strong><span>Demo</span></div>
          <Credit/>
        </div>
        <output aria-live="off">{clock(position)} <span>/ {clock(duration)}</span></output>
      </div>
      <label className="mini-wave">
        <svg viewBox="0 0 360 44" preserveAspectRatio="none" aria-hidden="true">
          {envelopes[track].map((h,i)=><rect key={i} x={i*3.6} y={(44-h)/2} width="2.45" rx="1.2" height={h} fill={i<percent?"var(--accent)":"#b9b3d4"}/>)}
        </svg>
        <input aria-label="Demo position" aria-valuetext={clock(position,true)} type="range" step=".01" min={0} max={duration} value={position} onChange={e=>{
          const t=Number(e.target.value);
          jump(t); if(playing&&audio.current)void play(audio.current,{range:{start:0,end:duration}},t);
        }}/>
      </label>
      <div className="deck-switch">
        {([tracks[0],tracks[2],tracks[1]] as const).map(t=><button key={t} data-start="play" type="button" disabled={loading} aria-pressed={track===t} onClick={()=>void start(t)}><Icon name={t==="vocals"?"mic":t==="instrumental"?"music":"wave"} size={16}/>{t==="original"?"Original":t==="instrumental"?"Backing":"Vocals"}</button>)}
      </div>
      {(problem||error)&&<p role="alert">{error||"The demo could not load. Press play to retry."}</p>}
    </section>
    <button type="button" className="demo-link" data-start="mixer" onClick={open}>Open demo in the {single?"looper":"mixer"} <Icon name="arrow" size={16}/></button>
  </div>
}
