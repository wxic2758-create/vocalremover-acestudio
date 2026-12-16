// Explicit preflight of an unpublished checkout link. No payment method,
// address, customer email, or existing order. Never export the hosted link.
import {randomBytes,randomUUID} from "node:crypto";
import {liveKey,target,verifyCatalog} from "./merchant.mjs";
import {checkout,clientFor,skus,verifyTarget} from "../../backend/billing/pancake.mjs";
import {requireOk} from "../test-billing/local.mjs";
const [sku,...extra]=process.argv.slice(2);
let step="plan";
try{
  requireOk(skus.includes(sku)&&!extra.length);
  const cfg=target();
  step="verify";
  requireOk((await verifyCatalog("prod")).hook);
  const account="tv_"+randomBytes(32).toString("base64url"),ref=randomUUID();
  let own,issued=false,created=false;
  const client=clientFor(cfg.merchant,liveKey(),"prod",async(url,init)=>{
    const u=new URL(url);
    requireOk(u.origin==="https://api.waffo.ai"&&init.method==="POST"&&!u.search);
    const input=JSON.parse(init.body);
    if(u.pathname==="/v1/actions/auth/issue-session-token"){
      requireOk(!issued&&input.buyerIdentity===account&&input.productId===cfg.products[sku]);
      issued=true;
    }else if(u.pathname==="/v1/actions/checkout/create-session"){
      requireOk(!created&&input.productId===cfg.products[sku]&&input.orderMerchantExternalId===ref&&
        input.successUrl===cfg.origin+"/pricing/?checkout=return"&&!input.originOrderId&&!input.buyerEmail);
      created=true;
    }else if(u.pathname==="/v1/actions/checkout/session/expire"){
      requireOk(own&&own===input.checkoutSessionId);
    }else requireOk(u.pathname==="/v1/graphql");
    const result=await fetch(url,init);
    if(!result.ok)console.log("Gateway",u.pathname,result.status);
    return result;
  });
  await verifyTarget(client,cfg,true);
  step="create";
  // Legacy checkout cannot be expired manually. Request one minute for
  // preflight only. Pass exactly the site's other fields through the SDK.
  let version;
  const shortLived={checkout:{authenticated:{async create(input,options){
    const result=await client.checkout.authenticated.create({...input,expiresInSeconds:60},options);
    version=result.checkoutVersion;
    return result;
  }}}};
  const session=await checkout(shortLived,cfg,{sku,ref,account,created:Date.now(),product:cfg.products[sku]});
  own=session.id;
  requireOk(issued&&created);
  requireOk(session.expires<=Date.now()+90000);
  console.log(sku+" hosted checkout created; no payment submitted; expires "+new Date(session.expires).toISOString());
  if(version==="v2"){
    step="expire";
    const expired=await client.checkout.expireSession({checkoutSessionId:own});
    requireOk(expired.status==="expired"&&expired.checkoutSessionId===own);
    console.log(sku+" confirmed expired");
  }else console.log(sku+" "+(version==="v1"?"legacy":"unversioned")+" checkout URL discarded");
}catch{console.error("Stopped at "+step+". No session or private data printed.");process.exitCode=1;}
