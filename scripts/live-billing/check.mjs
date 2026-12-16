// Anonymous checks only. Never follow a sign-in redirect or submit a real purchase.
import {readFileSync} from "node:fs";
import {liveOrigin,hookPath} from "../../backend/billing/pancake.mjs";
const [stage,version]=process.argv.slice(2);
const open=stage==="open";
let step="inputs";
const check=ok=>{if(!ok)throw Error()};
async function request(path,status,options={}){
  step=path;
  const r=await fetch(liveOrigin+path,{cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(18000),...options});
  if(r.status!==status)console.log(path,"status",r.status);
  check(r.status===status);
  const matched=r.headers.get("x-shipsite-worker-version")===version;
  if(!matched)console.log(path,"different deployment");
  check(matched);
  return r;
}
try{
  check(["open","closed"].includes(stage)&&/^[a-f\d-]{36}$/.test(version));
  for(const path of ["/pricing/","/","/terms/","/privacy/","/contact/"]){
    const r=await request(path,200);
    check(r.headers.get("content-security-policy").includes("https://pancake.waffo.ai"));
    const bytes=Buffer.from(await r.arrayBuffer());
    const disk=readFileSync("dist"+path+"index.html");
    if(!disk.equals(bytes))console.log(path,"HTML differs from release");
    check(disk.equals(bytes));
  }
  const plans=await request("/api/plans",200);
  check(plans.headers.get("cache-control")?.includes("no-store"));
  const info=await plans.json();
  check(info.meter===true&&info.checkout===open&&info.enforce===false&&info.grant===null);
  console.log("5 live pages match build; checkout="+open+"; Standard cap disabled.");
  check((await (await request("/api/auth/config",200)).json()).sign_in_ready===true);
  check((await (await request("/api/auth/me",401)).json()).signedIn===false);
  for(const [path,body] of [["checkout","sku=pass"],["portal","action=manage"]]){
    const r=await request("/api/billing/"+path,401,{method:"POST",body,headers:{
      "Content-Type":"application/x-www-form-urlencoded",Origin:liveOrigin}});
    check(!r.headers.has("location"));
  }
  await request(hookPath,401,{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
  console.log("Google login ready. Anonymous checkout and portal requests rejected. Unsigned webhook rejected.");
} catch {console.error("Release check stopped at "+step);process.exitCode=1;}
