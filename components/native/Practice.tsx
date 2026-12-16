"use client";

import {useEffect, useRef, useState} from "react";
import {demoSources, full, rounds, type Sources} from "../../lib/practice";
import {Icon} from "./Icons";
import {Credit} from "./DemoDeck";
import PassCard,{inviteMood} from "./PassCard";
import {usePlayer} from "./usePlayer";

export function RoundMeter({round,progress,stop}:{round:number;progress:number;stop:()=>void}){
  const stopButton=useRef<HTMLButtonElement>(null);
  useEffect(()=>{stopButton.current?.focus({preventScroll:true})},[]);
  return <div className="round-meter">
    <div className="round-steps">
      {rounds.map((r,i)=><div key={r.label} data-running={round===i} data-done={round>i}>
        <span>{round>i?<Icon name="check" size={16}/>:i+1}</span>{r.label}
        <small>{r.guide?"Guide "+Math.round(r.guide*100)+"%":"Backing only"}</small>
        <i style={{transform:"scaleX("+(round>i?1:round===i?Math.max(0,Math.min(1,progress)):0)+")"}}/>
      </div>)}
    </div>
    <div className="round-bottom">
      <p role="status">{rounds[round]?.hint}</p>
      <button ref={stopButton} className="flat" type="button" onClick={stop}><Icon name="stop" size={16}/>Stop</button>
    </div>
  </div>;
}
export function Finish({again,exit}:{again:()=>void;exit?:()=>void}){
  const panel=useRef<HTMLDivElement>(null);
  useEffect(()=>{if(document.activeElement===document.body)panel.current?.focus({preventScroll:true});},[]);
  return <div ref={panel} tabIndex={-1} className="finish-round">
    <div role="status"><span className="small-label">3 / 3 &nbsp; COMPLETE</span>
      <h3>That last one was all yours.</h3>
      <p>Three passes through the same hook, all the way down to just the backing.</p>
    </div>
    <div className="actions"><PassCard earned/><button type="button" className="flat" onClick={again}><Icon name="loop" size={17}/>Go again</button>
    {exit&&<button type="button" className="text-link" onClick={exit}>Back to mix</button>}</div>
  </div>;
}

export function Challenge({heading,description}:{heading:string;description:string}){
  const [invited,setInvited]=useState<ReturnType<typeof inviteMood>>();
  const [busy,setBusy]=useState(false);
  const [problem,setProblem]=useState(false);
  const samples=useRef<Sources|null>(null);
  const task=useRef<AbortController|null>(null);
  const player=usePlayer(full);
  useEffect(()=>{
    const read=()=>setInvited(inviteMood(location.hash));
    read();
    window.addEventListener("hashchange",read);
    return ()=>{task.current?.abort();window.removeEventListener("hashchange",read);};
  },[]);
  async function start(){
    if(task.current) return;
    const controller=task.current=new AbortController();
    setBusy(true);setProblem(false);
    try{
      await player.unlock();
      if(!samples.current)samples.current=await demoSources(controller.signal);
      if(!controller.signal.aborted) await player.play(samples.current,{range:{start:0,end:samples.current.original.duration},challenge:true});
    }catch{if(!controller.signal.aborted)setProblem(true);}
    finally{task.current=null;setBusy(false);}
  }
  return <section className={"challenge-stage mood-"+(invited?.key??"base")} aria-label="Pass the mic">
    <div className="jumbo-disc" data-playing={player.playing} aria-hidden="true">
      <div className="vinyl"><div className="vinyl-center"><Icon name="wave" size={66}/></div></div>
      <div className="disc-tag">{player.round===3?"3 / 3":player.round>=0?"0"+(player.round+1):"36s"}</div>
    </div>
    <div className="challenge-info">
      <p className="overline"><Icon name="mic" size={18}/>{invited?"A friend passed you the mic":"A 36-second singing challenge"}</p>
      <h1>{invited?.line||heading}</h1>
      {player.round===3?<Finish again={start}/>:player.playing?
        <RoundMeter round={player.round} progress={player.position/(samples.current?.original.duration||12)} stop={()=>{player.pause();player.jump(0);}}/>:
        <><p>{description}</p><div className="actions">
          <button type="button" className="cta" onClick={()=>busy?task.current?.abort():void start()}><Icon name={busy?"stop":"play"}/>{busy?"Cancel loading":problem?"Try again":"Start 3 rounds"}</button>
          <PassCard/>
        </div></>}
      {(problem||player.error)&&<p role="alert">{player.error||"The demo didn’t load. Check your connection and retry."}</p>}
      <div className="song-by"><strong>I Used To Think</strong> <Credit/></div>
      <p className="fine-print"><Icon name="lock" size={15}/> No microphone, recording or score.</p>
      <a className="text-link" href="/karaoke-maker/">Practice with your own song <Icon name="arrow" size={15}/></a>
    </div>
  </section>;
}
