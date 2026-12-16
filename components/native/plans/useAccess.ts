"use client";

import {useCallback,useEffect,useRef,useState} from "react";
import {snapshot,initial,type Access} from "../../../lib/plans/access";
import {onChange} from "../../../lib/plans/daily";
import {decodeSong} from "../../../lib/split-song";
import {minutesFor} from "../../../lib/plans/catalog.mjs";

export function useAccess(enabled=true) {
  const [view,setView]=useState<Access>({...initial,count:null});
  const [ready,setReady]=useState(false);
  const requests=useRef(0);
  const refresh=useCallback(async()=>{
    const seq=++requests.current;
    const fresh=await snapshot();
    if(seq===requests.current){setView(fresh);setReady(true);}
    return fresh;
  },[]);
  useEffect(()=>{
    if(!enabled)return;
    void refresh();
    const remove=onChange(refresh);
    return ()=>{requests.current++;remove();};
  },[enabled,refresh]);
  useEffect(()=>{
    if(!enabled || !ready)return;
    const boundary=Math.min(view.grant?.reset??Infinity,view.count?.reset??Infinity);
    const poll=view.status==="confirming" || view.status==="pending";
    const timeout=setTimeout(refresh,Math.max(250,Math.min(poll ? 4000 : 60_000,boundary-Date.now()+25)));
    return ()=>clearTimeout(timeout);
  },[enabled,view,ready,refresh]);
  return {view,ready,refresh};
}

// Quote the same decoded sample count the engine uses. Browser metadata alone
// can round a song over a minute boundary. Never keep a second full buffer.
export function useMinutes(file:File|null) {
  const [quote,setQuote]=useState<{file:File;minutes:number}|null>(null);
  useEffect(()=>{
    if(!file)return;
    const controller=new AbortController();
    decodeSong(file,controller.signal).then(audio=>{
      if(!controller.signal.aborted)setQuote({file,minutes:minutesFor(audio.duration)});
    }).catch(()=>{if(!controller.signal.aborted)setQuote({file,minutes:-1});});
    return ()=>controller.abort();
  },[file]);
  return file && quote?.file===file ? quote.minutes : 0;
}
