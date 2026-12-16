"use client";

import { useEffect, useRef, useState } from "react";
import { practiceTime, rounds, tracks, type Levels, type Range, type Sources, type Track } from "../../lib/practice";

type Schedule = { range: Range; loop?: boolean; challenge?: boolean; initialLevels?: Levels };
type Voice = { source: AudioBufferSourceNode; gain: GainNode; key: Track };

// Audio runs on a single sample clock. requestAnimationFrame only paints
// the playhead. It never triggers a repeat or changes a round's guide level.
export function usePlayer(levels: Levels) {
  const audio = useRef<AudioContext | null>(null);
  const voices = useRef<Voice[]>([]);
  const serial = useRef(0);
  const frame = useRef(0);
  const live = useRef<Schedule|null>(null);
  const cursor = useRef(0);
  const [position,setPosition]=useState(0);
  const [playing,setPlaying]=useState(false);
  const [round,setRound]=useState(-1);
  const [error,setError]=useState("");
  const {original, instrumental, vocals}=levels;
  useEffect(()=>{
    if (live.current?.challenge) return;
    for(const {key,gain} of voices.current){
      gain.gain.setTargetAtTime(levels[key],gain.context.currentTime,.006);
    }
  },[original,instrumental,vocals]);

  function silence(){
    ++serial.current;
    cancelAnimationFrame(frame.current);
    live.current=null;
    for(const {source,gain} of voices.current){
      source.onended=null;
      source.stop();
      source.disconnect();
      gain.disconnect();
    }
    voices.current=[];
  }
  useEffect(()=>()=>{
    silence();
    void audio.current?.close();
    audio.current=null;
  },[]);
  function pause(){
    silence();
    setPlaying(false);
    setRound(-1);
  }
  function jump(value: number){
    cursor.current=value;
    setPosition(value);
  }
  function unlock(prepared?:AudioContext|null){
    const ctx=audio.current??=prepared??new AudioContext();
    return ctx.resume();
  }
  async function play(buffers:Partial<Sources>, opts:Schedule, start=cursor.current){
    silence();
    const id=serial.current;
    const {range,loop,challenge}=opts;
    const length=range.end-range.start;
    const from=challenge||start>=range.end||start<range.start?range.start:start;
    try{
      if(length<=0)throw new Error();
      await unlock();
      if(id!==serial.current)return;
      const ctx=audio.current!;
      const when=ctx.currentTime+.022;
      live.current=opts;
      const end=when+(challenge?length*rounds.length:range.end-from);
      const stopAfterPlayback=()=>{
        if(serial.current!==id)return;
        silence();
        setPlaying(false);
        jump(challenge?range.start:range.end);
        setRound(challenge?rounds.length:-1);
      };
      for(const key of tracks){
        if(!buffers[key] || (challenge&&key==="original")) continue;
        const source=ctx.createBufferSource();
        source.buffer=buffers[key]!;
        const gain=ctx.createGain();
        source.connect(gain).connect(ctx.destination);
        if(loop||challenge){
          source.loop=true;
          source.loopStart=range.start;
          source.loopEnd=range.end;
        }
        if(challenge&&key==="vocals"){
          for(const [i,r] of rounds.entries()){
            gain.gain.setValueAtTime(r.guide,when+length*i);
          }
        } else gain.gain.value=challenge?1:(opts.initialLevels??levels)[key];
        if(!voices.current.length && (!loop||challenge)) source.onended=stopAfterPlayback;
        voices.current.push({source,gain,key});
        source.start(when,from);
        if(challenge||!loop) source.stop(end);
      }
      setError("");
      setPlaying(true);
      setRound(challenge?0:-1);
      function paint(){
        if(id!==serial.current)return;
        const elapsed=Math.max(0,ctx.currentTime-when);
        if(challenge) setRound(Math.min(2,Math.floor(elapsed/length)));
        jump(practiceTime(elapsed,from,range,!!(loop||challenge)));
        frame.current=requestAnimationFrame(paint);
      }
      paint();
    }catch{
      if(serial.current!==id)return;
      pause();
      setError("Playback could not start. Try playing again.");
    }
  }
  return {play, unlock, playing, position, pause, jump, error, round};
}
