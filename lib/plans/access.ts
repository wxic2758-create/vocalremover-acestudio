import {consented,conversion} from '../conversion';
import {daily, type Count} from "./daily";
import {planRequired} from "./quality";
import type {Quality} from "../split-song";

export type Grant = {
  sku:"pass"|"monthly"|"yearly"; renews:boolean; ends:number; bucket:number;
  reset:number; remaining:number; cap:number;
};
type Policy = {meter:boolean; enforce:boolean; checkout:boolean; grant:Grant|null; offline?:boolean;
  signedIn?:boolean; manage?:boolean; test?:boolean; pending?:Grant["sku"]; blocked?:boolean;
  status?:"free"|"pending"|"confirming"|"active"|"ended"|"expired"|"canceling"|"past_due"|"adjusted"};
export type Access = Policy & {count:Count|null};
export class AccessError extends Error {}

const enforceOnFailure = process.env.NEXT_PUBLIC_PLAN_ENFORCE === "1";
export const initial:Policy={meter:true,enforce:enforceOnFailure,checkout:false,grant:null};
const endpoint="/api/plans";
const options:RequestInit={credentials:"same-origin",cache:"no-store",referrerPolicy:"no-referrer"};

export async function policy():Promise<Policy> {
  // No URL, local storage or session hint can grant a paid plan.
  try {
    const response=await fetch(endpoint,{...options,signal:AbortSignal.timeout(4500)});
    const data=await response.json();
    if (!response.ok || typeof data.enforce!=="boolean" || typeof data.meter!=="boolean") throw Error();
    return data;
  } catch {
    return {...initial,offline:true};
  }
}

export async function snapshot():Promise<Access> {
  const rule=await policy();
  const count=rule.meter||rule.enforce ? await daily().catch(()=>null) : null;
  return {...rule,count};
}

export function usage(detail:"task_start"|"task_complete"|"export"|"plan_prompt"|"plan_interest") {
  if(detail==='task_start'||detail==='task_complete'||detail==='export') conversion(detail,{mode:'split'});
  window.dispatchEvent(new CustomEvent("trackvocal-usage" ,{detail}));
}

async function post(action:string, job:string, fields={}) {
  const response=await fetch(endpoint,{...options,method:"POST",headers:{"Content-Type":"application/json",...(action==="complete"&&consented()?{"X-Conversion-Consent":"allow-v1"}:{})},
    signal:AbortSignal.timeout(5000),keepalive:true,body:JSON.stringify({action,job,...fields})});
  if (!response.ok || (await response.json()).ok!==true) throw new AccessError("Couldn’t confirm this plan. Check your balance or use Standard.");
}

type Action = "extend"|"complete"|"release";
type Lease = {complete:()=>Promise<boolean>; release:()=>Promise<void>};
const unmetered:Lease = {complete:async()=>true,release:async()=>{}};

// One random ID per execution. Retries inside the engine share this lease.
// Neither elapsed processing time nor the number of passes enters the meter.
export async function admit(view:Access, quality:Quality, minutes:number, batch:boolean, signal:AbortSignal):Promise<Lease> {
  const active=await policy();
  signal.throwIfAborted();
  const grant=active.grant;
  const high=quality==="high";
  if (high && minutes<=0) throw new AccessError("Check the song length first.");
  if ((view.grant || grant) && (view.grant?.sku!==grant?.sku || view.grant?.bucket!==grant?.bucket))
    throw new AccessError("Your plan changed. Check the new balance and try again.");
  if (!grant && (batch || high && planRequired(active)))
    throw new AccessError("Choose Standard to separate one song at a time.");
  if (!grant && (high || !active.meter && !active.enforce)) return unmetered;
  const id=crypto.randomUUID();
  let update:(action:Action)=>Promise<void>;
  if (grant) {
    if (high && minutes>grant.remaining) throw new AccessError("Not enough minutes. Choose Standard instead.");
    update=action=>post(action,id);
    try {
      await post("reserve",id,{cost:high?minutes:0,batch,bucket:grant.bucket,sku:grant.sku});
    } catch {
      await update("release").catch(()=>{});
      throw new AccessError("Your plan or available minutes changed. Check the balance and retry.");
    }
  } else {
    const count=await daily("reserve",id,active.enforce).catch(()=>null);
    if (!count && !active.enforce) return unmetered;
    if (!count) throw new AccessError("Enable site storage to count daily splits. Your existing downloads still work.");
    if (!count.allowed) throw new AccessError("No standard splits left. Try again at local midnight.");
    update=async action=>{if (!(await daily(action,id)).allowed) throw Error("Hold expired");};
  }
  let settled=false;
  const beat=window.setInterval(()=>{void update("extend").catch(()=>{});},35_000);
  function stop() {
    settled=true;
    window.clearInterval(beat);
    window.removeEventListener("pagehide",leave);
    signal.removeEventListener("abort",leave);
  }
  async function release() {
    if (settled) return;
    stop();
    await update("release").catch(()=>{});
  }
  const leave=()=>{void release();};
  if(signal.aborted){await release();signal.throwIfAborted();}
  window.addEventListener("pagehide",leave,{once:true});
  signal.addEventListener("abort",leave,{once:true});
  return {release,async complete() {
    if (settled) return false;
    stop();
    // Retry an uncertain receipt with the same ID. Never take away a rendered WAV.
    try { await update("complete"); }
    catch {
      try { await update("complete"); } catch { return false; }
    }
    return true;
  }};
}
