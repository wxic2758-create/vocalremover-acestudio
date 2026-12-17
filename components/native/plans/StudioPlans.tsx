"use client";

import {useEffect,useRef,useState} from "react";
import {catalog as c,usd} from "../../../lib/plans/catalog.mjs";
import {usage,type Access} from "../../../lib/plans/access";
import {planRequired} from "../../../lib/plans/quality";
import {Plans} from "./Plans";
import {Icon} from "../Icons";

const localTime=(ms:number)=>new Date(ms).toLocaleString("en-US",{dateStyle:"medium",timeStyle:"short"});

export function StudioPlans({active,view}:{active:boolean;view:Access}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const [visible,setVisible]=useState(false);
  useEffect(()=>{
    if(!active)return;
    const show=(e:MouseEvent)=>{
      if(e.defaultPrevented||e.button||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||
        !(e.target instanceof Element)||!e.target.closest('a[href="/pricing/"]'))return;
      e.preventDefault();
      if(!dialog.current?.open) {
        setVisible(true);
        dialog.current?.showModal();
        history.pushState({studioPrices:true},"");
      }
    };
    const back=()=>dialog.current?.close();
    document.addEventListener("click",show);
    window.addEventListener("popstate",back);
    return ()=>{document.removeEventListener("click",show);window.removeEventListener("popstate",back);};
  },[active]);
  const close=()=>dialog.current?.close();
  return <dialog ref={dialog} className="studio-prices" aria-labelledby="prices-title"
    onClose={()=>{setVisible(false);if(history.state?.studioPrices)history.back();}}>
    <div className="plan-back">
      <h2 id="prices-title">Pricing</h2>
      <button type="button" className="flat" onClick={close}><Icon name="back" size={17}/>Back to studio</button>
    </div>
    {visible&&<Plans back={close} access={view}/>}
  </dialog>;
}

export function Balance({view,ready}:{view:Access;ready:boolean}) {
  const {grant,count,enforce}=view;
  if(!ready)return null;
  return <div className="usage-line">
    <span role="status">{grant?<><strong>{grant.sku==="pass"?"Rehearsal Pass":"Pro"} · {grant.remaining} of {grant.cap} high-quality min left</strong>
      {" · Standard without a daily cap · "}{grant.reset<grant.ends||grant.renews?"Resets ":"Expires "}{localTime(grant.reset)}
      {grant.reset<grant.ends && " · "+(grant.renews?"Renews ":"Ends ")+localTime(grant.ends)}</>:
      view.checkout&&!enforce?<strong>Free Standard splits · No daily cap</strong>:
      count?<><strong>{count.remaining} of {c.daily} standard splits left</strong>
        {count.pending>0 && " · "+count.pending+" in progress"} · Resets at local midnight in this browser
        {!enforce && " · Limit not enforced yet"}</>:
        view.meter?"Daily count unavailable in this browser.":"Standard splits are free."}
      {view.offline&&" Plan check unavailable. Only free access is confirmed."}</span>
    <a className="text-link" href="/pricing/">Pricing</a>
  </div>;
}

type Reason="daily"|"high"|"batch"|"minutes";
export function Suggestion({reason,view}:{reason:Reason;view:Access}) {
  const pro=reason==="minutes" && view.grant?.sku==="pass";
  const canUpgrade=!view.grant||pro;
  useEffect(()=>{if(canUpgrade)usage("plan_prompt");},[reason,canUpgrade]);
  return <div className="suggestion">
    {reason==="batch"?"Queue songs with a pass, or separate them one at a time here.":
      reason==="daily"?(view.enforce?"Today’s standard splits are used or in progress. Your existing WAVs are still available. New splits reset at local midnight.":"You’ve reached today’s count. You can keep splitting for free."):
      reason==="minutes"?"Not enough minutes. Use Standard and refine a section for free.":
      planRequired(view)?"Full-song high quality needs a plan. Standard includes both WAVs and section edits.":"Full-song high quality is free until plans open."}
    {canUpgrade&&<> <a data-count-offer="pro" data-count-moment="limit" data-count-buy="pro" href="/pricing/" onClick={()=>usage("plan_interest")}>
      {pro?"See Pro · "+usd(c.monthly)+"/month":"See the "+c.passDays+"-day pass · "+usd(c.pass)}</a></>}
    {!view.checkout&&canUpgrade&&<small> · Not on sale</small>}
  </div>;
}

export function Estimate({minutes,view}:{minutes:number;view:Access}) {
  return <p className="usage-estimate" role="status">{minutes>0?
    <>Estimated usage <strong>{minutes} min</strong> · {view.grant?
      view.grant.remaining+" of "+view.grant.cap+" min available":planRequired(view)?"Requires a pass or Pro":"Free until plans open"} · Rounded up per song, only on success. Both tracks and both passes count once.</>:
    minutes<0?"Couldn’t read the length. Try Standard or a supported recording up to 5 minutes.":"Checking song length…"}</p>;
}
