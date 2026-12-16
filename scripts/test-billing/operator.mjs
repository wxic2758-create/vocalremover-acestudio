// Run only from the Cloudflare operator after the pinned account, database
// and receiver checks. Keep Test credentials off the public receiver.
import { join } from "node:path";
import { writeFileSync, renameSync } from "node:fs";
import { createHash, createPrivateKey, randomUUID, sign } from "node:crypto";
import { catalog } from "../../lib/plans/catalog.mjs";
import { folder, ownedFile, requireOk } from "./local.mjs";
import { isolatedBindings, isolatedProduct, isolatedOrigin, project, testScope } from "../../backend/billing/test-target.mjs";
import { clientFor, hookPath, skus, inspect, matchesHook, webhookFor, validProduct, validStore,
  checkout, portal, idIs } from "../../backend/billing/pancake.mjs";
import { state, openOrder, attachSession } from "../../backend/billing/ledger.mjs";

export const receiverHook=()=>({...webhookFor("test"),url:isolatedOrigin+hookPath});
export function hasReceiver(hooks) {
  const expected=receiverHook();
  const entries=hooks.filter(h=>h.testMode && h.url===expected.url);
  return entries.length===1 && matchesHook(entries[0],expected) &&
    entries[0].events.length===expected.events.length;
}

export function refundRequest(sku,ledger,rows) {
  requireOk(skus.includes(sku) && ledger.grant?.sku===sku && ledger.grant.renews===false &&
    ledger.status===(sku==="pass"?"active":"canceling"));
  requireOk(rows.length===1 && idIs(rows[0].payment,"PAY") && rows[0].amount===catalog[sku]);
  return {paymentId:rows[0].payment,reason:"TrackVocal Test checkout and entitlement reversal verification",
    requestedAmount:{amount:(catalog[sku]/100).toFixed(2),currency:catalog.currency}};
}

// Only opaque test identifiers, integers and known catalog values can be
// interpolated into the internal ledger statements. No browser input.
function scalar(value) {
  if (Number.isSafeInteger(value)) return String(value);
  requireOk(typeof value==="string" && /^[a-zA-Z0-9_./:-]{1,170}$/.test(value));
  return "'"+value+"'";
}
function database(exec) {
  const statement=(sql,args=[])=>({
    bind(...values){return statement(sql,values);},
    sql(){
      let i=0;
      const bound=sql.replace(/\?/g,()=>scalar(args[i++]));
      requireOk(i===args.length);
      return bound;
    },
    first(){return exec(this.sql()).results[0]??null;},
    all(){return exec(this.sql());},
    run(){return exec(this.sql());},
  });
  return {prepare:statement,batch:rows=>exec(rows.map(s=>s.sql()).join(";\n"))};
}
function save(sku,session) {
  const url=new URL(session.url);
  requireOk(url.searchParams.get("test")==="true" && url.hash.startsWith("#token="));
  const dest=join(folder,"checkout-"+sku+".json");
  const tmp=join(folder,randomUUID());
  writeFileSync(tmp,JSON.stringify({url:session.url,expires:session.expires,at:Date.now()}),{mode:0o600,flag:"wx"});
  renameSync(tmp,dest);
}
export async function operate({action,sku,exec,target,print}) {
  requireOk(target.mode==="test"&&target.store.endsWith("5kVjg"));
  const bind=await isolatedBindings(target);
  const scope=testScope(bind),db=database(exec);
  const accountFor=async k=>"tv_"+(await project("operator",scope,k)).slice(0,43);
  if(action==="status"){
    const facts=exec("SELECT o.sku AS plan,e.event_type AS kind,COUNT(*) AS n FROM tv_events e JOIN tv_orders o ON o.ref=e.ref AND o.scope=e.scope WHERE o.scope="+scalar(scope)+" GROUP BY 1,2").results;
    print("event counts "+JSON.stringify(facts));
    for (const k of skus) {
      const s=await state(db,scope,await accountFor(k),Date.now());
      print(k+" "+s.status+" minutes="+(s.grant?.remaining??0)+" renews="+Boolean(s.grant?.renews));
    }
    return;
  }
  const transport=async (url,init)=>{
    const u=new URL(url);
    requireOk(u.origin==="https://api.waffo.ai" && init.method==="POST" && !u.search && !u.username && !u.password);
    const paths=["/v1/graphql"];
    if(action==="register")paths.push("/v1/actions/store/add-webhook");
    if(action==="checkout")paths.push("/v1/actions/auth/issue-session-token","/v1/actions/checkout/create-session");
    if(action==="portal")paths.push("/v1/actions/auth/issue-session-token");
    if(action==="cancel")paths.push("/v1/actions/subscription-order/cancel-order");
    if(action==="refund")paths.push("/v1/actions/refund-ticket/create-ticket");
    requireOk(paths.includes(u.pathname));
    const result=await fetch(url,init);
    if(!result.ok)print("gateway "+u.pathname+" HTTP "+result.status);
    requireOk(result.headers.get("x-waffo-environment")==="test");
    return result;
  };
  const credential=ownedFile("api-test.key").trim();
  const client=clientFor(target.merchant,credential,"test",transport);
  async function preflight(){
    const {store,me}=await inspect(client,target.store);
    requireOk(me?.id===target.merchant && store?.id===target.store && validStore(store,"test"));
    for (const k of skus){
      const items=k==="pass"?store.onetimeProducts:store.subscriptionProducts;
      requireOk(validProduct(k,items.find(p=>p.id===target.products[k])));
    }
    print("Test merchant, store, domain and all three product prices and terms verified");
    return store.storeWebhooks;
  }
  const expected=receiverHook();
  let hooks=await preflight();
  const valid=()=>hasReceiver(hooks);
  if(action==="register"&&!valid()){
    requireOk(!hooks.some(h=>h.url===expected.url || h.testMode));
    try{await client.webhooks.add({storeId:target.store,...expected});}catch{print("checking persisted configuration after gateway result");}
    hooks=await preflight();
  }
  print("Raw test event set matches="+valid()+", live channels="+hooks.filter(h=>!h.testMode).length);
  requireOk(valid());
  if(action==="register"||action==="catalog")return;
  const account=await accountFor(sku);
  const product=await isolatedProduct(target.store,target.products[sku]);
  const ledger=await state(db,scope,account,Date.now());
  if(action==="portal"){
    requireOk(ledger.portal);
    // Authenticate only the isolated buyer. No URL is returned or persisted.
    await portal(client,target,account);
    print(sku+" Test portal URL verified and discarded");
    return;
  }
  if(action==="refund"){
    // Merchant REST only. Never accept a user-provided ID or use an
    // unverified key. Refund our own isolated first Test period only.
    requireOk(ledger.grant?.sku===sku && !ledger.grant.renews &&
      ledger.status===(sku==="pass"?"active":"canceling"));
    const rows=db.prepare(`SELECT e.payment,e.amount FROM tv_orders o
      JOIN tv_events e ON o.scope=e.scope AND o.ref=e.ref
      WHERE o.scope=? AND o.account=? AND o.ref=? AND o.product=? AND o.sku=?
        AND o.cents=? AND e.event_type=? AND COALESCE(e.period_no,1)=1
        AND NOT EXISTS (SELECT 1 FROM tv_events r WHERE r.scope=o.scope
        AND r.ref=o.ref AND r.event_type LIKE 'refund.%')`).bind(scope,account,ledger.ref,product,
          sku,catalog[sku],sku==="pass"?"order.completed":"subscription.payment_succeeded").all().results;
    requireOk(rows.length===1 && idIs(rows[0].payment,"PAY") && rows[0].amount===catalog[sku]);
    const path="/v1/actions/refund-ticket/create-ticket", ts=String(Math.floor(Date.now()/1000));
    const body=JSON.stringify(refundRequest(sku,ledger,rows));
    const key=createPrivateKey({key:Buffer.from(credential,"base64"),format:"der",type:"pkcs8"});
    const canonical=["POST",path,ts,createHash("sha256").update(body).digest("base64")].join("\n");
    const res=await transport("https://api.waffo.ai"+path,{method:"POST",redirect:"manual",body,
      signal:AbortSignal.timeout(10000),headers:{"Content-Type":"application/json",
        "X-Merchant-Id":target.merchant,"X-Timestamp":ts,
        "X-Signature":sign("sha256",Buffer.from(canonical),key).toString("base64"),
        "X-Idempotency-Key":"tv-test-refund-"+ledger.ref}});
    const result=await res.json();
    if(!res.ok){
      const fields=JSON.stringify(result).match(/\b(?:requestedAmount|paymentId|reason|amount|currency|metadata|invalid|missing|required|forbidden|unsupported|insufficient|balance|limit|idempotency|duplicate|subscription|refund|ticket|already|existing|failed|format|number|object|string|value|eligible|unauthorized|merchant|test|pending)\b/gi);
      print("Test refund rejected. Field hints: "+[...new Set(fields??[])].join(","));
      throw Error();
    }
    const ticket=result.data?.ticket??result.data??result.ticket??result;
    requireOk(["pending","approved","succeeded","processing","completed"].includes(ticket?.status));
    print(sku+" Test refund HTTP "+res.status+" "+ticket.status+"; confirm refund.succeeded in status");
    return;
  }
  if(action==="cancel"){
    requireOk(sku!=="pass" && ledger.grant?.sku===sku && ledger.grant.renews);
    const id=db.prepare("SELECT provider_id FROM tv_orders WHERE scope=? AND account=? AND ref=? AND product=?").bind(scope,account,ledger.ref,product).first()?.provider_id;
    requireOk(idIs(id,"ORD"));
    const result=await client.orders.cancelSubscription({orderId:id});
    requireOk(result.orderId===id && ["canceled","canceling"].includes(result.status));
    print(sku+" "+result.status);
    return;
  }
  requireOk(action==="checkout" && !ledger.grant && !ledger.blocked);
  const order=await openOrder(db,{products:{[sku]:product}},ledger,sku,Date.now());
  requireOk(order && order.product===product && !order.session_id && order.account===account);
  // Only the hosted Test cashier gets a new session. No visitor login,
  // charge, payment instrument, or untrusted return redirect is submitted.
  const session=await checkout(client,{...target,origin:null},{...order,product:target.products[sku]});
  requireOk(await attachSession(db,order,session));
  save(sku,session);
  print("created isolated "+sku+" Test checkout; no payment requested");
}
