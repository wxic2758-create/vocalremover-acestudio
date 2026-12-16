// The operator holds separate, environment-bound RSA keys. No secrets or gateway
// payloads are printed. Publishing and registering require explicit subcommands.
import {join,dirname} from "node:path";
import {pathToFileURL} from "node:url";
import {createPrivateKey} from "node:crypto";
import {privateTarget,ownedFile,requireOk,folder} from "../test-billing/local.mjs";
import {hasReceiver} from "../test-billing/operator.mjs";
import {clientFor,inspect,validStore,validProduct,skus,matchesHook,webhookFor,
  names,verifyTarget,liveOrigin,hookPath} from "../../backend/billing/pancake.mjs";
export const liveDir=join(dirname(folder),"waffo-live");
export const liveKey=()=>ownedFile("api-live.key",liveDir).trim();
export const target=()=>({...privateTarget(),mode:"prod",origin:liveOrigin});
let step="configuration";
export function connect(mode,write="") {
  const cfg=target();
  requireOk(["prod","test"].includes(mode)&&cfg.store.endsWith("5kVjg"));
  const key=mode==="prod"?liveKey():ownedFile("api-test.key").trim();
  const rsa=createPrivateKey(key.includes("-----BEGIN")?key:{key:Buffer.from(key,"base64"),format:"der",type:"pkcs8"});
  requireOk(rsa.asymmetricKeyType==="rsa"&&rsa.asymmetricKeyDetails.modulusLength>=2048);
  let submitted=false;
  return clientFor(cfg.merchant,key,mode,async(url,init)=>{
    const u=new URL(url);
    requireOk(u.origin==="https://api.waffo.ai"&&!u.username&&!u.password&&!u.search&&init.method==="POST");
    if(u.pathname!=="/v1/graphql"){
      requireOk(write && !submitted && u.pathname===write);
      submitted=true;
    }
    const response=await fetch(url,init);
    if(!response.ok)console.log(mode+" gateway HTTP "+response.status);
    requireOk(response.headers.get("x-waffo-environment")===mode);
    return response;
  });
}
export async function verifyCatalog(mode,full=true){
  step=mode+" store lookup";
  const cfg=target(),{store,me}=await inspect(connect(mode),cfg.store);
  requireOk(me.id===cfg.merchant&&store.id===cfg.store&&validStore(store,"prod"));
  const list=[...store.onetimeProducts,...store.subscriptionProducts];
  const present=[];
  for (const sku of skus){
    const rows=list.filter(p=>p.id===cfg.products[sku]||p.name===names[sku]);
    if(!rows.length&&!full)continue;
    step=mode+" "+sku+" product verification";
    requireOk(rows.length===1&&rows[0].id===cfg.products[sku]&&validProduct(sku,rows[0])&&
      (sku==="pass"?store.onetimeProducts:store.subscriptionProducts).includes(rows[0]));
    present.push(sku);
  }
  requireOk(list.length===present.length);
  if(mode==="test")requireOk(hasReceiver(store.storeWebhooks));
  const expected=webhookFor("prod"),live=store.storeWebhooks.filter(h=>!h.testMode);
  const hook=live.length===1&&matchesHook(live[0],expected)&&live[0].events.length===expected.events.length;
  if(mode==="prod")requireOk(!live.length||hook);
  console.log(mode+" merchant, domain, approval and store verified. Products: "+(present.join(", ")||"none")+"; live webhook matches="+hook);
  return {present,hook};
}
async function run(action,sku,...more){
  requireOk(!more.length);
  if(action==="inspect"&&!sku){await verifyCatalog("test");await verifyCatalog("prod",false);return;}
  if(action==="verify"&&!sku){
    requireOk((await verifyCatalog("prod")).hook);
    await verifyTarget(connect("prod"),target(),true);
    console.log("Full production checkout preflight passed. No customer session created.");
    return;
  }
  if(action==="publish"&&skus.includes(sku)){
    await verifyCatalog("test");
    const {present}=await verifyCatalog("prod",false);
    if(present.includes(sku))return;
    requireOk(skus.find(k=>!present.includes(k))===sku);
    const type=sku==="pass"?"onetime":"subscription";
    const client=connect("prod","/v1/actions/"+type+"-product/publish-product");
    step="publish "+sku;
    try{await client[type+"Products"].publish({id:target().products[sku]});}
    catch {console.log("Checking catalog before any retry");}
    requireOk((await verifyCatalog("prod",false)).present.includes(sku));
    console.log("Published and verified "+sku);
    return;
  }
  if(action==="register"&&!sku){
    if((await verifyCatalog("prod")).hook)return;
    step="closed checkout and webhook readiness";
    const r=await fetch(liveOrigin+"/api/plans",{redirect:"error",cache:"no-store"});
    const s=await r.json();
    requireOk(r.status===200&&s.checkout===false&&s.enforce===false);
    const probe=await fetch(liveOrigin+hookPath,{method:"POST",body:"{}",headers:{"Content-Type":"application/json"},redirect:"error"});
    requireOk(probe.status===401);
    const client=connect("prod","/v1/actions/store/add-webhook");
    step="add production webhook";
    try {await client.webhooks.add({storeId:target().store,...webhookFor("prod")});}
    catch{console.log("Checking persisted webhook before retry");}
    requireOk((await verifyCatalog("prod")).hook);return;
  }
  throw Error();
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{await run(...process.argv.slice(2));}
  catch{console.error("Stopped at "+step+". No private values or gateway response printed.");process.exitCode=1;}
}
