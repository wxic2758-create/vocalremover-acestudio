"use client";

import {consented} from '../../../lib/conversion';
import {useEffect,useState} from "react";
import {catalog as c, saving, usd} from "../../../lib/plans/catalog.mjs";
import type {Access} from "../../../lib/plans/access";
import {useAccess} from "./useAccess";
import {Icon} from "../Icons";

const time=(ms:number)=>new Date(ms).toLocaleString("en-US",{dateStyle:"medium",timeStyle:"short"});

function Action({state,sku,studio}:{state:Access;sku:"pass"|"monthly"|"yearly";studio:boolean}) {
  if(state.grant) {
    const current=sku===state.grant.sku;
    return <strong className="plan-later">{current?"Current plan":"Available after this plan ends"}</strong>;
  }
  if(!state.checkout)return <strong className="plan-later">Not on sale</strong>;
  if(!state.signedIn)return <a data-count-buy={sku} className="cta" href="/api/auth/google/start?returnTo=%2Fpricing%2F"
    target={studio?"_blank":undefined} rel="noopener nofollow">Sign in to buy</a>;
  if(state.blocked || state.pending && state.pending!==sku)
    return <span className="plan-later">Check your existing order first</span>;
  return <form onSubmit={e=>{
      const measurement=e.currentTarget.querySelector<HTMLInputElement>('[name="measure"]');
      if(measurement){ measurement.disabled=!consented(); measurement.value=navigator.webdriver?'probe':'allow-v1'; }
    }} action="/api/billing/checkout"  method="post" target={studio?"_blank":"_self"} rel="noopener">
    <input type="hidden" name="measure" disabled />
    <input type="hidden" name="sku"  value={sku}/>
    <button data-count-buy={sku} className="cta" type="submit">{state.pending?"Resume checkout":sku==="pass"?"Get the pass":"Subscribe "+sku}
      <Icon name="arrow" size={18}/></button>
  </form>;
}

function OrderStatus({state}:{state:Access}) {
  const [returning,setReturning]=useState("");
  useEffect(()=>{
    const url=new URL(window.location.href);
    const code=url.searchParams.get("checkout");
    if(!code)return;
    setReturning(code);
    url.searchParams.delete("checkout");
    history.replaceState(history.state,"",url.pathname+url.search+url.hash);
  },[]);
  const {grant,status}=state;
  const message=state.offline?"Plan check unavailable. Your existing downloads still work.":
    returning==="unavailable"?"Couldn’t open billing. Check your plan before retrying.":
    status==="past_due"?"Renewal payment failed. Check billing before paying again.":
    status==="adjusted"?"Access paused after a refund or payment dispute. Contact support with any questions.":
    status==="pending"||status==="confirming"?"Awaiting payment confirmation. Your plan will update here automatically.":
    status==="expired"?"Checkout expired. You can start again.":
    status==="ended"?"Your plan has ended. Existing downloads stay available.":
    !grant&&returning?"No active purchase confirmed. Sign in with the original account to check.":"";
  if(!message&&!grant&&!state.manage)return null;
  return <div className="billing-status">
    <div role="status">
      {message&&<p>{message}</p>}
      {grant&&<p><strong>{grant.sku==="pass"?"Rehearsal Pass":"Pro · "+grant.sku}</strong>
        {" · "+grant.remaining+" of "+grant.cap+" high-quality minutes left"}
        {grant.reset<grant.ends&&" · Minutes reset "+time(grant.reset)}
        {" · "+(grant.renews?"Renews ":"Ends ")+time(grant.ends)}</p>}
    </div>
    {state.manage&&<form action="/api/billing/portal" method="post" target="_blank" rel="noopener">
      <input type="hidden" name="action" value="manage"/><button className="flat" type="submit">Manage billing</button>
    </form>}
  </div>;
}

export function Plans({back,access}:{back?:()=>void;access?:Access}) {
  const {view,ready}=useAccess(!access);
  const state=access??view;
  const loading=!access&&!ready;
  const [annual,setAnnual] = useState(false);
  useEffect(()=>{
    const selected=state.grant?.sku??state.pending;
    if(selected&&selected!=="pass")setAnnual(selected==="yearly");
  },[state.grant?.sku,state.pending]);
  const total = usd(annual ? c.yearly : c.monthly);
  const unit = annual ? "year" : "month";
  const paid = ["Standard splits without a daily cap", "Queue up to " + c.batch + " songs at a time"];
  const plans = [
    {name:"Free", icon:"music", price:"$0", period:"", intro:"Try a song or practice a verse.",
      features:[state.enforce?c.daily + " standard splits per local day":"Standard splits, one song at a time","Full vocal, backing and mix WAVs","Loops, practice and section edits"],
      detail:state.enforce?"No account or card. The count resets at midnight in this browser.":loading?"No account or card.":"No daily cap. No account or card."},
    {name:"Rehearsal Pass", icon:"mic", price:usd(c.pass), period:"once", intro:"For a show or a weekend of practice.",
      features:[c.passMinutes + " high-quality minutes in " + c.passDays + " days",...paid],
      detail:"One payment of " + usd(c.pass) + ". No renewal. Access and unused minutes expire after " + c.passDays + " days."},
    {name:"Pro", icon:"wave", price:total, period:"/ " + unit, intro:"For a regular rehearsal schedule.",
      features:[c.proMinutes + " high-quality minutes each month",...paid],
      detail:total + " upfront, then " + total + " every " + unit + " until canceled. Cancel before renewal to keep access through the paid term. Minutes reset monthly and never roll over."}
  ] as const;
  return <div className="tv-plans" id="plans">
    <OrderStatus state={state}/>
    <div className="plan-bar">
      <p><Icon name="lock" size={16}/> {loading?"Checking available plans…":state.offline?"Plan check unavailable. You can still use Standard.":state.checkout?
        (state.test?"Test checkout only. No real payments. ":"")+"Checkout and billing open with Waffo. Your audio stays on this device.":
        state.enforce?"Daily limits are active. Existing WAVs stay available in your session.":"Paid plans aren’t on sale. Daily limits are off and single-song high quality is still free."}</p>
      <div role="group" aria-label="Pro billing period" className="plan-toggle">
        <button type="button" aria-pressed={!annual} onClick={()=>setAnnual(false)}>Monthly</button>
        <button type="button" aria-pressed={annual} onClick={()=>setAnnual(true)}>Yearly <span>Save {usd(saving)}</span></button>
      </div>
    </div>
    <div className="plan-grid">
      {plans.map(({name,icon,price,period,intro,features,detail},i)=><article data-count-offer={i===1?"pass":i===2?(annual?"yearly":"monthly"):undefined} className="vocal-plan" key={name}>
        <h2><Icon name={icon} size={22}/>{name}</h2>
        <p>{intro}</p>
        <div className="plan-price" aria-live={i===2?"polite":undefined}><strong>{price}</strong> {period}</div>
        <ul>{features.map(feature=><li key={feature}><Icon name="check" size={17}/>{feature}</li>)}</ul>
        <p className="plan-detail">{detail}</p>
        {i===0?(back?<button className="cta" type="button" onClick={back}>Back to studio <Icon name="arrow" size={18}/></button>:
          <a className="cta" href="/#tool">Split a song free <Icon name="arrow" size={18}/></a>):
          loading?<span className="plan-later">Checking availability…</span>:<Action state={state} sku={i===1?"pass":annual?"yearly":"monthly"} studio={!!back}/>}
      </article>)}
    </div>
    {state.checkout&&<p className="plan-foot">Waffo shows applicable tax, currency conversion and the final amount before payment. To switch Pro billing periods, cancel renewal in Manage billing and choose the new period when your current plan ends. See our <a href="/terms/#refund">refund policy</a>.</p>}
    <p className="plan-foot">All prices in {c.currency}. Both processing passes and both WAVs count once. Each successful high-quality song uses its length rounded up to the next minute. A song lasting 3 minutes and 10 seconds uses 4 minutes. Listening, downloads and section edits use none.</p>
  </div>;
}
