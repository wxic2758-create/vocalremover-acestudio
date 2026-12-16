// Run from TrackVocal's checked-out release. Explicit predecessor and candidate
// IDs keep a stale terminal from changing traffic after someone else's deploy.
import {spawnSync} from "node:child_process";
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from "node:fs";
import {join,resolve} from "node:path";
import {digest,ownedFile,requireOk} from "../test-billing/local.mjs";
import {liveDir,liveKey,target,verifyCatalog,connect} from "./merchant.mjs";
import {verifyTarget,config,liveOrigin} from "../../backend/billing/pancake.mjs";
process.umask(0o077);
const [action,prior,candidate,...rest]=process.argv.slice(2);
const baseline="b5c4ac66-b307-407c-8f4c-c6409b65ce21";
const uuid=id=>/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id);
const expectedDbName="shipsite-prj-7b4de2fe-73d-vocalremover-ac";
const manifest=readFileSync("wrangler.toml","utf8").split("[env.production]")[1];
const db=manifest?.match(/database_id\s*=\s*"([^"]+)"/)?.[1];
const secretNames=["MERCHANT","STORE","PASS","MONTHLY","YEARLY","PRIVATE_KEY"].map(k=>"TV_WAFFO_"+k);
const toggles=on=>({TV_WAFFO_MODE:"prod",TV_WAFFO_CHECKOUT:on?"enabled":"disabled",
  TV_WAFFO_RELEASE:on?"approved-and-tested":"closed",TV_WAFFO_LIMITS:"disabled"});
let step="local production configuration",dir,account;
function cli(args){
  step=args.slice(0,2).join(" ");
  const env={CI:"1",NO_COLOR:"1",WRANGLER_SEND_METRICS:"false",WRANGLER_LOG:"log",WRANGLER_LOAD_DOT_ENV:"false",WRANGLER_LOG_PATH:join(dir,"cli.log")};
  if(account)env.CLOUDFLARE_ACCOUNT_ID=account;
  for(const k of ["HOME","PATH","USER","LANG","HTTPS_PROXY","HTTP_PROXY","ALL_PROXY","NO_PROXY"])
    if(process.env[k])env[k]=process.env[k];
  env.TMPDIR=dir;
  const r=spawnSync(resolve("node_modules/.bin/wrangler"),args,{env,encoding:"utf8",timeout:240000,maxBuffer:12000000});
  if(r.status!==0){
    const text=(r.stderr??"")+(r.stdout??"");
    const code=text.match(/code:\s*(\d{4,8})\b/)?.[1];if(code)step+=" CF "+code;
    const hints=text.match(/\b(?:timeout|unexpected|required|unknown|argument|invalid|conflict|missing|stale|duplicate|retry|deployable|deployment|versions|secrets-file|failed|assets|too large|binding|upload|permission|unauthorized|limit|rate|syntax|network|wrangler\.toml|proxy|modified|fetch)\b/gi);
    if(hints)console.log("CLI hints: "+[...new Set(hints)].slice(0,11).join(", "));
    throw Error();
  }
  return args.includes("--json")?JSON.parse(r.stdout):r.stdout;
}
const w=(...a)=>cli([...a,"--env","production","--json"]);
function current(expected){
  const d=w("deployments","status");
  step="matching last production deployment";requireOk(d.versions.length===1&&d.versions[0].version_id===expected&&d.versions[0].percentage===100);
}
function checkVersion(id,mode){
  const v=w("versions","view",id);
  const b=v.resources.bindings,find=n=>b.find(t=>t.name===n);
  step="production binding validation";
  requireOk(v.id===id && find("DB")?.id===db && find("ASSETS")?.type==="assets" &&
    find("CF_VERSION_METADATA")?.type==="version_metadata" &&
    ["GOOGLE_CLIENT_ID","GOOGLE_CLIENT_SECRET"].every(n=>find(n)?.type==="secret_text") &&
    find("NEXT_PUBLIC_SITE_URL")?.text===liveOrigin && find("SHIPSITE_ENVIRONMENT")?.text==="production");
  if(mode==="baseline"){requireOk(b.length===7&&id===baseline);return;}
  const flags=toggles(mode==="open");
  const safe=b.filter(t=>t.name.startsWith("TV_WAFFO_"));
  console.log("verified original bindings, billing secret count="+safe.filter(t=>t.type==="secret_text").length+
    ", mode flags matched="+Object.keys(flags).filter(n=>find(n)?.text===flags[n]).length);
  requireOk(b.length===17&&secretNames.every(n=>find(n)?.type==="secret_text")&&
    Object.entries(flags).every(([n,value])=>find(n)?.type==="plain_text"&&find(n).text===value));
}
function query(sql){
  const rows=w("d1","execute","DB","--remote","--yes","--command="+sql);
  requireOk(rows.length>0&&rows.every(row=>row.success));return rows.at(-1).results;
}
const normal=s=>s.toLowerCase().replace(/if not exists|[\s;]+/g,"");
function database(create){
  const sql=readFileSync("migrations/0003_trackvocal_billing.sql","utf8").replace(/^--.*$/gm,"").trim();
  const schema=sql.split(";").map(t=>t.trim()).filter(Boolean);
  requireOk(schema.length===8&&schema.every(s=>/^CREATE (?:UNIQUE )?(?:INDEX|TABLE) IF NOT EXISTS tv_/.test(s)));
  const check="SELECT name, sql FROM sqlite_schema WHERE (name GLOB 'tv_*' OR name IN ('auth_sessions','auth_oauth_flows')) AND type IN ('table','index')";
  const before=query(check);
  step="verified auth and additive billing schema";
  requireOk(before.some(t=>t.name==="auth_sessions"&&t.sql.includes("google_sub"))&&before.some(t=>t.name==="auth_oauth_flows"));
  if(before.length===2&&create){current(baseline);query(sql);}
  const tables=(before.length===2&&create?query(check):before).filter(r=>r.name.startsWith("tv_"));
  requireOk(tables.length===8&&schema.every(s=>tables.some(t=>normal(t.sql)===normal(s))));
  console.log("Verified both auth tables, three billing tables and five indexes.");
}
async function main(){
  requireOk(!rest.length&&uuid(prior)&&manifest.includes('name = "shipsite-site-prj-7b4de2fe-73d-vocalremover-ac"')&&
    manifest.includes('database_name = "'+expectedDbName+'"')&&uuid(db)&&manifest.includes('enabled = false'));
  const saved=JSON.parse(ownedFile("receiver.json"));
  requireOk(db!==saved.db&&target().store.endsWith("5kVjg"));
  ownedFile("api-live.key",liveDir);
  dir=mkdtempSync(join(liveDir,"stage-"));
  const user=cli(["whoami","--json"]);
  requireOk(user.loggedIn&&user.accounts?.length===1&&digest(user.accounts[0].id)===saved.account);
  account=user.accounts[0].id;
  current(prior);
  checkVersion(prior,prior===baseline?"baseline":"closed");
  const on=action==="upload-open"||action==="deploy-open";
  if(action==="migrate"&&prior===baseline&&!candidate){
    await verifyCatalog("prod");database(true);return;
  }
  requireOk((on?prior!==baseline:prior===baseline));
  database(false);
  const {hook}=await verifyCatalog("prod");
  if(on){requireOk(hook);await verifyTarget(connect("prod"),target(),true);}
  if(["upload-open","upload-closed"].includes(action)&&!candidate){
    step="package integrity";
    const ref=JSON.parse(readFileSync(".cache/live-offline.json","utf8"));
    const local=JSON.parse(spawnSync(process.execPath,["scripts/check-billing.mjs"],{encoding:"utf8"}).stdout);
    requireOk(ref.packageSha256===local.packageSha256&&local.noLabOrKeysInAssets&&local.closedByDefault);
    const flags=toggles(on),t=target(),secrets={TV_WAFFO_MERCHANT:t.merchant,TV_WAFFO_STORE:t.store,TV_WAFFO_PRIVATE_KEY:liveKey()};
    for(const [sku,id] of Object.entries(t.products))secrets["TV_WAFFO_"+sku.toUpperCase()]=id;
    const cfg=config({...secrets,...flags,DB:true,NEXT_PUBLIC_SITE_URL:liveOrigin,SHIPSITE_ENVIRONMENT:"production"});
    requireOk(cfg?.checkout===on&&cfg?.enforce===false);
    const file=join(dir,"bindings.json");
    writeFileSync(file,JSON.stringify(secrets),{mode:0o600,flag:"wx"});
    current(prior);
    const output=cli(["versions","upload","--env","production","--keep-vars","--secrets-file",file,
      ...Object.entries(flags).flatMap(([k,v])=>["--var",k+":"+v]),"--message","TrackVocal 69 "+(on?"live checkout":"billing standby")+"; no Standard cap"]);
    const id=output.match(/(?:Worker Version ID|Version ID):\s*([0-9a-f-]{36})/i)?.[1];
    step="new version identifier";
    requireOk(uuid(id)&&id!==prior);console.log("Candidate",id);
    checkVersion(id,on?"open":"closed");
    current(prior);console.log("Candidate verified. Traffic unchanged.");return;
  }
  if(["deploy-open","deploy-closed"].includes(action)&&uuid(candidate)&&candidate!==prior){
    checkVersion(candidate,on?"open":"closed");
    current(prior);
    cli(["versions","deploy",candidate+"@100%","--env","production","--yes","--message",
      "TrackVocal 69 "+(on?"enable checkout after preflight":"activate signed webhook")+"; no Standard cap"]);
    current(candidate);console.log("100% deployment verified",candidate);return;
  }
  throw Error();
}
try {await main();}catch{console.error("Stopped during "+step+". Verify state before retrying.");process.exitCode=1;}
finally {if(dir)rmSync(dir,{recursive:true,force:true});}
