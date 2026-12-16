"use client";

import {useEffect,useRef} from "react";
import {clock,type Range} from "../../lib/practice";

function draw(canvas:HTMLCanvasElement,buffer:AudioBuffer) {
  const g=canvas.getContext("2d");if(!g)return;
  const channels=Array.from({length:buffer.numberOfChannels},(_,i)=>buffer.getChannelData(i));
  const bins=Math.max(30,Math.min(640,Math.floor(canvas.clientWidth/3.3)));
  const values=new Float32Array(bins);
  for(let i=0;i<bins;i++){
    const from=Math.floor(buffer.length*i/bins),to=Math.floor(buffer.length*(i+1)/bins);
    let peak=0;
    for(const channel of channels){
      for(let j=from;j<to;j++)peak=Math.max(peak,Math.abs(channel[j]));
    }
    values[i]=peak;
  }
  canvas.width=bins*7;canvas.height=156;
  const max=Math.max(...values)||1;
  g.fillStyle="#7352fd";
  values.forEach((v,i)=>{const height=Math.max(5,150*(v/max)**.88);g.fillRect(i*7,78-height/2,4.8,height)});
}
export function Timeline({buffer,position,range,seek,locked}:{buffer:AudioBuffer;position:number;range:Range|null;seek:(time:number)=>void;locked:boolean}){
  const canvas=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    if(!canvas.current)return;
    const el=canvas.current;
    let width=0;
    const resize=()=>{if(width!==el.clientWidth){width=el.clientWidth;draw(el,buffer);}};
    const obs=new ResizeObserver(resize);obs.observe(el);resize();
    return ()=>obs.disconnect();
  },[buffer]);
  const pct=(x:number)=>100*x/buffer.duration+"%";
  return <label className="timeline">
    <span className="sr-only">Playback position</span>
    <canvas ref={canvas} aria-hidden="true"/>
    {range&&<><span className="out-of-loop" style={{width:pct(range.start),left:0}}/>
      <span className="out-of-loop" style={{width:pct(buffer.duration-range.end),right:0}}/>
      <span className="in-loop" style={{left:pct(range.start),right:pct(buffer.duration-range.end)}}/></>}
    <i style={{left:pct(position)}}/>
    <input aria-label="Playback position" type="range" disabled={locked} min="0" max={buffer.duration} step=".01" value={position}
      aria-valuetext={clock(position,true)} onChange={e=>seek(Number(e.target.value))}/>
  </label>;
}
