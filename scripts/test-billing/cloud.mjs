// Explicitly isolated from the site Wrangler project and .env files. No
// credentials, callback bodies, account, route or binding values on stdout.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { folder, privateTarget, ownedFile, requireOk, digest, saveDeployment, checkPackage } from "./local.mjs";
import { bundle, configuration, uuid } from "./receiver.mjs";
import { isolatedOrigin, testWorker, maxWindow } from "../../backend/billing/test-target.mjs";
import { hookPath, skus } from "../../backend/billing/pancake.mjs";

process.umask(0o077);
const [action,...extra]=process.argv.slice(2);
const cwd=mkdtempSync(join(tmpdir(),"tv-test-"));
const wrangler=resolve("node_modules/.bin/wrangler");
const conf=join(cwd,"wrangler.json");
const owned=existsSync(join(folder,"receiver.json"));
const print=message=>console.log("TrackVocal Test · "+message);
let step="validating local state";
let account;
function run(args, missing=false) {
  step=args.slice(0,2).join(" ");
  const keys=["HOME","PATH","TMPDIR","LANG","USER","HTTPS_PROXY","HTTP_PROXY","ALL_PROXY","NO_PROXY"];
  const env=Object.fromEntries(keys.filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
  const result=spawnSync(wrangler,args,{cwd,encoding:"utf8",timeout:60_000,maxBuffer:2_000_000,env:{
    ...env,CI:"1",NO_COLOR:"1",WRANGLER_SEND_METRICS:"false",WRANGLER_LOG:"log",
    WRANGLER_LOG_PATH:join(cwd,"cli.log"),WRANGLER_LOAD_DOT_ENV:"false",
    ...(account?{CLOUDFLARE_ACCOUNT_ID:account}:{}),
  }});
  const all=(result.stderr||"")+(result.stdout||"");
  if (missing && result.status===1 && /code:\s*10007\b/.test(all))return null;
  if(result.status!==0) {
    const code=all.match(/code:\s*(\d{4,7})\b/)?.[1];
    if(code)step+=" CF "+code;
    if(/config.*(error|invalid)|unexpected field|must be|unexpected argument/i.test(all))step+=" config";
    throw Error();
  }
  return args.includes("--json") ? JSON.parse(result.stdout) : result.stdout;
}

function list() {
  const rows=run(["d1","list","--json"]);
  const local=readFileSync("wrangler.toml","utf8");
  // Account metadata only. The deployed site DB is never opened.
  requireOk(Array.isArray(rows) && rows.length<100_000 && rows.some(row=>
    row.name==="shipsite-prj-7b4de2fe-73d-vocalremover-ac" && uuid(row.uuid) && local.includes(row.uuid)));
  return rows.filter(row=>row.name===testWorker);
}
function current() {
  const result=run(["deployments","list","--name",testWorker,"--json"],true);
  if(result===null)return null;
  requireOk(Array.isArray(result) && result.length);
  const last=result.sort((a,b)=>Date.parse(b.created_on)-Date.parse(a.created_on))[0];
  requireOk(last.versions?.length===1 && last.versions[0].percentage===100 && uuid(last.versions[0].version_id));
  return last.versions[0].version_id;
}
async function main() {
  const perPlan=["checkout","cancel","refund","portal"].includes(action);
  const operator=perPlan || ["register","catalog","status"].includes(action);
  requireOk((operator || ["dry","check","provision","verify","probe","open","close"].includes(action)) &&
    (perPlan ? extra.length===1 && skus.includes(extra[0]) : !extra.length));
  const target=privateTarget();
  const code=await bundle(target);
  const sql=readFileSync("migrations/0003_trackvocal_billing.sql","utf8");
  requireOk(!/\b(?:delete|alter|insert|drop|update|attach|pragma)\b/i.test(sql.replace(/^--.*$/gm,"")));
  const write=async(db,active=false,until=0)=>{
    const contents=JSON.stringify(await configuration(target,db,active,until));
    checkPackage(contents,target);
    writeFileSync(conf,contents);
    writeFileSync(join(cwd,"receiver.mjs"),code);
  };
  if(action==="dry"){
    await write("00000000-0000-0000-0000-000000000069");
    run(["deploy","--config",conf,"--no-autoconfig","--no-bundle","--dry-run","--outdir",join(cwd,"out")]);
    print("private dry-run passed, no routes or external resources touched");
    return;
  }
  const user=run(["whoami","--json"]);
  requireOk(user.loggedIn && user.accounts?.length===1 && /^[a-f0-9]{32}$/.test(user.accounts[0].id));
  account=user.accounts[0].id;
  const rows=list(), version=current();
  const pin=digest(account);
  const state=owned?JSON.parse(ownedFile("receiver.json")):null;
  requireOk(state ? state.account===pin && state.name===testWorker && uuid(state.db) &&
    rows.length===1 && rows[0].uuid===state.db && state.version===version :
    rows.length===0 && !version);
  print("single account matches project, dedicated resource ownership verified");
  if(action==="check")return;
  if(action==="provision"){
    requireOk(!version);
    let record=state;
    if(!record) {
      const created=run(["d1","create",testWorker,"--update-config=false"]);
      const next=list();
      requireOk(next.length===1 && uuid(next[0].uuid) && created.includes(next[0].uuid));
      record={account:pin,db:next[0].uuid,name:testWorker,version:null};
      saveDeployment(record);
      print("dedicated D1 created and pinned");
    }
    await write(record.db);
    // Keep a leading SQL "--" comment inside the option value for Wrangler.
    const execute=(query)=>run(["d1","execute","TEST_DB","--remote","--config",conf,"--yes","--json","--command="+query]);
    const tables=execute("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'")[0].results;
    requireOk(tables.every(t=>["_cf_KV","tv_orders","tv_events","tv_jobs"].includes(t.name)));
    const migration=execute(sql);
    requireOk(migration.length && migration.every(item=>item.success));
    const ready=execute("SELECT name FROM sqlite_schema WHERE type='table' AND name IN ('tv_orders','tv_events','tv_jobs')")[0];
    requireOk(ready.success && ready.results.length===3);
    print("isolated billing schema ready");
    requireOk(!current());
    const result=run(["deploy","--config",conf,"--no-autoconfig","--no-bundle","--message","TrackVocal Test signed receiver, closed"]);
    const deployed=current();
    requireOk(deployed && result.includes(deployed));
    saveDeployment({...record,version:deployed,code:digest(code)});
    print("private Worker deployed without a public trigger");
    return;
  }
  requireOk(state && version);
  await write(state.db);
  const trigger=async active=>{
    await write(state.db,active);
    const result=run(["triggers","deploy","--config",conf,"--name",testWorker]);
    if(active){
      step="checking test hostname in Wrangler output";
      requireOk(result.includes(new URL(isolatedOrigin).hostname));
    }
  };
  if(action==="close"){await trigger(false);print("dedicated route disabled");return;}
  requireOk(state.code===digest(code));
  const meta=run(["versions","view",version,"--name",testWorker,"--json"]);
  const entries=meta.resources?.bindings;
  requireOk(Array.isArray(entries) && entries.length===6 &&
    entries.every(b=>["TEST_DB","TEST_RATE","TV_TEST_RECEIVER","TV_TEST_SCOPE_HASH","TV_TEST_STORE_HASH","TV_TEST_UNTIL"].includes(b.name))
    && entries.some(b=>b.name==="TEST_DB"&&b.type==="d1"&&b.id===state.db));
  const exec=(sql)=>{
    const stage=step;
    const rows=run(["d1","execute","TEST_DB","--remote","--config",conf,"--yes","--json","--command="+sql]);
    requireOk(rows.length && rows.every(row=>row.success));
    step=stage;
    return rows.at(-1);
  };
  const counts=exec("SELECT (SELECT count(*) FROM tv_orders) AS orders, (SELECT count(*) FROM tv_events) AS events, (SELECT count(*) FROM tv_jobs) AS jobs").results[0];
  print("pinned worker and isolated database verified: "+JSON.stringify(counts));
  if(action==="open"){
    const until=Date.now()+maxWindow;
    await write(state.db,true,until);
    step="checking version before opening test receiver";
    requireOk(await current()===version);
    const result=run(["deploy","--config",conf,"--no-autoconfig","--no-bundle","--message","TrackVocal Test signed webhook, 30 minute window"]);
    const deployed=current();
    requireOk(deployed && result.includes(deployed));
    saveDeployment({...state,version:deployed,until});
    try {
      for(let i=0;i<4;i++){
        const response=await fetch(isolatedOrigin+hookPath,{method:"POST",headers:{"Content-Type":"application/json"},body:"{}",redirect:"manual",signal:AbortSignal.timeout(9500)}).catch(()=>null);
        if (response?.status===401 && response.headers.get("x-robots-tag")==="noindex, nofollow"){
          print("unsigned request rejected (401); timed Test receiver expires "+new Date(until).toISOString());
          return;
        }
        await delay(1400);
      }
      throw Error();
    } catch {await trigger(false);step="verifying timed receiver (route disabled)";throw Error();}
  }
  if(operator){
    if(!["status","catalog","portal"].includes(action)){
      step="verifying Test time window";
      const until=Number(entries.find(b=>b.name==="TV_TEST_UNTIL")?.text);
      requireOk(until===state.until && until>Date.now()+90000 && until<=Date.now()+maxWindow);
      step="checking receiver signature enforcement";
      const probe=await fetch(isolatedOrigin+hookPath,{method:"POST",headers:{"Content-Type":"application/json"},body:"{}",redirect:"manual",signal:AbortSignal.timeout(10000)});
      requireOk(probe.status===401 && probe.headers.get("x-robots-tag")==="noindex, nofollow");
    }
    step="test operator "+action;
    const {operate}=await import("./operator.mjs");
    return operate({action,sku:extra[0],exec,target,print});
  }
  if(action==="probe") {
    // Closed receiver even while testing the subdomain. HEAD only, no
    // callback POST. Never leave the public trigger enabled.
    for(const signal of ["SIGINT","SIGTERM","SIGHUP"])process.on(signal,()=>{process.exitCode=1;});
    try {
      await trigger(true);
      for(let attempt=0;attempt<3;attempt++){
        step="checking closed receiver over HTTPS";
        const res=await fetch(isolatedOrigin+"/",{method:"HEAD",redirect:"manual",signal:AbortSignal.timeout(9000)}).catch(()=>null);
        if(!res){await delay(1500);continue;}
        if(res.status===404 && res.headers.get("x-robots-tag")==="noindex, nofollow" &&
            res.headers.get("referrer-policy")==="no-referrer" && res.headers.get("cache-control")?.includes("no-store")){
          print("exact HTTPS hostname verified via HEAD at root on a closed receiver");
          return;
        }
        await delay(1500);
      }
      step="HTTPS propagation";
      throw Error();
    } finally {const lastStep=step;await trigger(false);print("workers.dev and preview URLs disabled");step=lastStep;}
  }
}
try {await main();}
catch {console.error("Stopped during "+step+". No remote response or private values printed.");process.exitCode=1;}
finally {rmSync(cwd,{recursive:true,force:true});}
