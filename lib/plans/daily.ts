import {catalog} from "./catalog.mjs";

// Keep only random job IDs and timestamps. One read/write transaction covers
// the check and mutation across every same-origin tab (no read/modify/write race).
type Record = {job:string; until:number; done?:number};
export type Action = "read"|"reserve"|"extend"|"release"|"complete";
export type Count = {remaining:number; pending:number; allowed:boolean; reset:number};
export const holdMs = 150_000;

export function change(rows:Record[], action:Action, job:string, enforce:boolean, now:number) {
  const local = new Date(now);
  const start = local.setHours(0,0,0,0);
  const reset = local.setDate(local.getDate()+1);
  // Carry active holds over midnight. Count successful work on its completion date.
  const valid = rows.filter(row=>row.until>now);
  let found = valid.find(row=>row.job===job);
  function count() {
    const done = valid.filter(row=>row.done !== undefined && row.done>=start && row.done<reset).length;
    const pending = valid.filter(row=>row.done===undefined && row.until>now).length;
    return {remaining:Math.max(0,catalog.daily-done-pending),pending,reset};
  }
  let allowed = true;
  if (action === "reserve") {
    if (found || enforce && !count().remaining) allowed = false;
    else valid.push({job,until:now+holdMs});
  } else if (action === "complete" && found && found.done===undefined) {
    found.done = now;
    found.until = reset+86_400_000;
  } else if (action === "release" && found && found.done===undefined) {
    found.until = 0;
  } else if (action === "extend" && found && found.done===undefined) {
    found.until = now+holdMs;
  } else if (!found && (action === "complete" || action === "extend")) allowed=false;
  return {rows:valid.filter(row=>row.until>now), count:{...count(),allowed}};
}

const name = "trackvocal-standard-v1";
export function daily(action:Action="read", job="", enforce=false):Promise<Count> {
  return new Promise((resolve,reject)=>{
    const open=indexedDB.open(name,1);
    open.onupgradeneeded=()=>open.result.createObjectStore("usage");
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const db=open.result;
      const tx=db.transaction("usage",action==="read"?"readonly":"readwrite");
      const store=tx.objectStore("usage");
      const read=store.get("tasks");
      let current:Count;
      read.onsuccess=()=>{
        const {rows,count}=change(read.result??[],action,job,enforce,Date.now());
        current=count;
        if(action!=="read")store.put(rows,"tasks");
      };
      tx.onabort=()=>{db.close();reject(tx.error);};
      tx.oncomplete=()=>{
        db.close();
        if(action!=="read"){
          window.dispatchEvent(new Event(name));
          try { const channel=new BroadcastChannel(name); channel.postMessage(true); channel.close(); }
          catch { /* Focus and time-based refresh are also available. */ }
        }
        resolve(current);
      };
    };
  });
}

export function onChange(refresh:()=>void) {
  let channel:BroadcastChannel|undefined;
  try { channel=new BroadcastChannel(name); channel.onmessage=refresh; } catch { /* optional */ }
  const events=[name,"pageshow","focus","trackvocal-account-changed"];
  events.forEach(event=>window.addEventListener(event,refresh));
  return ()=>{channel?.close();events.forEach(event=>window.removeEventListener(event,refresh));};
}
