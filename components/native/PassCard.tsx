"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icons";

const moods = [
  {key:"brave",name:"Bold",line:"Your turn.",color:"#dbff58",ink:"#181522",accent:"#5535f6",note:"I’m passing you the mic. Take the lead on the last round."},
  {key:"soft",name:"Warm",line:"Sing with me.",color:"#ffbca2",ink:"#311026",accent:"#b02453",note:"Let’s learn the same hook. You get a softer guide each round."},
  {key:"loud",name:"Electric",line:"Own the hook.",color:"#5636ed",ink:"#fffaf4",accent:"#d4ff55",note:"One hook, three rounds. Can you take the last one solo?"}
];
export const inviteMood=(hash:string)=>moods.find(m=>"#"+m.key===hash);

async function drawPoster(canvas: HTMLCanvasElement, index: number, url:string, earned:boolean) {
  const {encode}=await import("uqr");
  await document.fonts.ready;
  const g=canvas.getContext("2d");
  if(!g)throw Error("Canvas unavailable");
  const {ink,accent,color,line}=moods[index];
  const text=(str:string,x:number,y:number,size:number,weight:number,maxWidth=950)=>{
    g.font=weight+" "+size+"px 'DM Sans', sans-serif"; g.fillText(str,x,y,maxWidth);
  };
  g.fillStyle=color;
  g.fillRect(0,0,1080,1350);
  g.fillStyle=ink;
  text("TrackVocal",72,111,52,850);
  g.textAlign="right";text("PASS THE MIC   /   03",1006,100,26,750);g.textAlign="left";
  g.fillRect(72,157,936,3);
  g.save();
  g.translate(542,542);g.rotate(-.16);
  g.fillStyle=ink;
  g.beginPath();g.arc(0,0,345,0,2*Math.PI);g.fill();
  g.strokeStyle=color;g.lineWidth=2;
  for(let i=0;i<16;i++){g.beginPath();g.arc(0,0,156+10.5*i,0,Math.PI*2);g.stroke();}
  g.fillStyle=accent;
  g.beginPath();g.arc(0,0,142,0,2*Math.PI);g.fill();
  g.fillStyle=index===2?"#191724":"white";g.textAlign="center";
  text(earned?"3/3":"PLAY",0,22,69,950);
  g.restore();
  g.save();g.translate(207,300);g.rotate(-.28);g.fillStyle=accent;g.beginPath();
  for(let j=0;j<24;j++){const t=j*Math.PI/12;const r=j%2===0?128:53;g.lineTo(r*Math.cos(t),r*Math.sin(t))}g.closePath();g.fill();g.restore();
  g.fillStyle=ink;text(line,65,1030,162,930,947);
  text(earned?"Three rounds down. Pass it on.":"One hook. Three rounds.",72,1130,44,800,660);
  text("Listen   /   Sing along   /   Take the lead",72,1192,32,550,650);
  const host=new URL(url).host;
  text(host.length>28?"Scan to take the mic →":host+"/pass-the-mic/",72,1280,32,700,635);
  const qr=encode(url,{border:4,ecc:"M"}),unit=Math.floor(234/qr.size);
  const top=1290-unit*qr.size, left=1008-unit*qr.size;
  g.fillStyle="#fff";g.fillRect(left,top,qr.size*unit,qr.size*unit);
  g.fillStyle="#141217";
  qr.data.forEach((row,y)=>row.forEach((on,x)=>{if(on)g.fillRect(left+x*unit,top+y*unit,unit,unit)}));
}

export default function PassCard({earned=false}:{earned?:boolean}){
  const [index,setIndex]=useState(0);
  const [notice,setNotice]=useState("");
  const [ready,setReady]=useState(false);
  const [native,setNative]=useState(false);
  const canvas=useRef<HTMLCanvasElement>(null);
  const dialog=useRef<HTMLDialogElement>(null);
  const link=useRef<HTMLInputElement>(null);
  const [origin,setOrigin]=useState("");
  const [open,setOpen]=useState(false);
  const url=origin+"/pass-the-mic/#"+moods[index].key;
  useEffect(()=>{
    if(!open) return;
    let active=true;
    setReady(false);setNotice("");
    // An offscreen canvas keeps an earlier theme from racing a newer selection.
    const next=document.createElement("canvas");next.width=1080;next.height=1350;
    void drawPoster(next,index,url,earned).then(()=>{
      if(!active)return;
      canvas.current?.getContext("2d")?.drawImage(next,0,0);
      setReady(true);
    }).catch(()=>{if(active)setNotice("The poster is unavailable. You can still copy the link.")});
    return ()=>{active=false;};
  },[index,url,earned,open]);
  async function nativeShare(){
    setNotice("");
    try{
      await navigator.share({title:"Pass the mic · TrackVocal",text:moods[index].note,url});
      setNotice("Your share sheet closed.");
    }catch(error){
      setNotice((error as Error).name==="AbortError"?"Sharing cancelled.":"Sharing is unavailable. Use Copy link instead.");
    }
  }
  function save(){
    try{canvas.current?.toBlob(blob=>{
      if(!blob){setNotice("Try copying the link instead.");return;}
      const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download="TrackVocal-pass-the-mic.png";a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),30000);
      setNotice("Poster ready. The QR opens the demo challenge.");
    },"image/png");}catch{setNotice("Try copying the link instead.");}
  }
  async function copy(){
    try{
      await navigator.clipboard.writeText(url);
      setNotice("Challenge link copied.");
    }catch{
      link.current?.focus(); link.current?.select();
      setNotice("Select and copy the highlighted link.");
    }
  }
  return <>
    <button type="button" className={earned?"cta":"flat"} onClick={()=>{
      const site = process.env.NEXT_PUBLIC_BUILD_ENV === "production" && process.env.NEXT_PUBLIC_SITE_URL;
      setOrigin(site ? new URL(site).origin : location.origin);
      setNative(typeof navigator.share==="function");setOpen(true);dialog.current?.showModal();
    }}><Icon name="share" size={17}/>{earned?"Pass the mic":"Invite a friend"}</button>
    <dialog className="invite" ref={dialog} aria-labelledby="invite-heading" onClose={()=>setOpen(false)}
      onClick={e=>{if(e.target===dialog.current)dialog.current.close();}}>
      <div className="invite-sheet">
        <button type="button" aria-label="Close invitation" onClick={()=>dialog.current?.close()} className="close"><Icon name="x"/></button>
        <div className="canvas-box"><canvas width={1080} height={1350} ref={canvas} role="img" aria-label={"TrackVocal challenge poster. "+moods[index].line+" Scan to open the demo."}/></div>
        <div className="invite-options">
          <h2 id="invite-heading">{earned?"Pass the mic":"Invite a friend"}</h2>
          <p>They get the 36-second demo challenge. Your music, file name and settings stay private.</p>
          <div className="themes" role="group" aria-label="Poster style">{moods.map((m,i)=>
            <button key={m.key} type="button" aria-pressed={index===i} onClick={()=>{if(i!==index){setReady(false);setIndex(i);}}}><i style={{background:m.color}}/>{m.name}</button>)}</div>
          <input ref={link} readOnly aria-label="Challenge link" onFocus={e=>e.target.select()} value={url}/>
          <div className="invite-buttons">
            {native&&<button type="button" onClick={nativeShare} className="cta"><Icon name="share" size={17}/>Share invite</button>}
            <button type="button" onClick={copy} className={native?"flat":"cta"}><Icon name="copy" size={17}/>Copy link</button>
            <button type="button" disabled={!ready} className="flat" onClick={save}><Icon name="download" size={17}/>Save poster</button>
          </div>
          <p className="small-notice" role="status">{notice}</p>
        </div>
      </div>
    </dialog>
  </>;
}
