import { test } from "node:test";
import assert from "node:assert/strict";
import { rig, id, login } from "./billing/rig.mjs";
import { anniversary, meter, state } from "../backend/billing/ledger.mjs";
import { config, hookPath, liveOrigin, testOrigin, cents, events } from "../backend/billing/pancake.mjs";
import worker from "../worker.mjs";

const day = 86_400_000;
const ok = async (r, event) => assert.equal(await r.deliver(event), 200);
const reserve = (grant, cost, job = crypto.randomUUID()) => ({
  action:"reserve",cost,job,batch:false,sku:grant.sku,bucket:grant.bucket,
});
const readAt = (r, now) => state(r.env.DB,r.cfg.scope,r.order().account,now);
async function start(r, sku) {
  const result = await r.buy(sku);
  assert.equal(result.status,303);
  assert.match(result.headers.get("cache-control"),/no-store/);
  const url = new URL(result.headers.get("location"));
  assert.ok(url.origin === "https://pancake.waffo.ai" && !!url.hash);
  assert.equal(url.searchParams.get("test"),"true");
  return r.order();
}
async function paid(r, sku) {
  await start(r,sku);
  const charge = r.event(sku === "pass" ? "order.completed" : "subscription.payment_succeeded");
  await ok(r,charge);
  if (sku !== "pass") await ok(r,r.event("subscription.activated"));
  return charge;
}
async function spend(r,cost) {
  const input = reserve((await r.read()).grant,cost);
  assert.equal((await r.post(input)).status,200);
  const done = { action:"complete",job:input.job };
  assert.equal((await r.post(done)).status,200);
  assert.equal((await r.post(done)).status,200);
  return input.job;
}

test("default production Worker is closed, free and isolated from Test, even at an alternate origin",async()=>{
  const r=rig();
  const prod={...r.env,SHIPSITE_ENVIRONMENT:"production",NEXT_PUBLIC_SITE_URL:liveOrigin};
  assert.equal(config(prod),null);
  assert.equal((await worker.fetch(new Request(testOrigin+hookPath,{method:"POST"}),r.env)).status,404);
  const res=await worker.fetch(new Request(liveOrigin+"/api/plans"),prod);
  assert.deepEqual(await res.json(),{checkout:false,enforce:false,grant:null,meter:true});
  for(const path of ["/api/billing/checkout",hookPath,"/api/billing/portal"])
    assert.equal((await worker.fetch(new Request(liveOrigin+path,{method:"POST"}),prod)).status,404);
  prod.TV_WAFFO_MODE="prod";
  assert.equal(config(prod).checkout,false);
  assert.equal(config(prod).enforce,false);
  assert.equal((await worker.fetch(new Request(testOrigin+"/api/plans"),prod)).status,404);
  assert.equal((await r.read("")).checkout,false);
  assert.equal((await r.buy("pass",login(r.env,"other","another@example.invalid"))).status,401);
});

test("D1 session, exact form, origin, expiring login, correct identity and no client price override", async()=>{
  const r=rig();
  for(const data of [{sku:"pass",amount:1},{sku:"monthly",user:"other"},{sku:"trial"},{sku:"constructor"}])
    assert.equal((await r.form("checkout",data)).status,400);
  assert.equal((await r.form("checkout",{sku:"pass"},r.cookie,{Origin:"https://other.invalid"})).status,403);
  assert.equal((await r.form("checkout",{sku:"pass"},r.cookie,{Origin:"null"})).status,403);
  assert.equal((await r.buy("pass","tv_session_hint=1")).status,401);
  assert.equal((await r.form("portal",{action:"manage"})).status,403);
  assert.equal((await r.call("/api/plans?paid=1")).status,404);
  r.sql.exec("UPDATE auth_sessions SET expires_at=0");
  assert.equal((await r.buy("pass")).status,401);
  assert.equal(r.gateway.checks,0);
});

test("gateway environment, merchant, store domain/status, subscription period, product and hook are checked before checkout",async()=>{
  for(const mutate of [
    g=>g.mode="prod",g=>g.merchant=id("MER"),g=>g.store.id=id("STO"),g=>g.store.website="https://other.invalid",
    g=>g.store.status="inactive",g=>g.store.subscriptionProducts[0].billingPeriod="weekly",
    g=>g.store.onetimeProducts[0].prices[0].priceInfo.amount="1.00",
    g=>g.store.storeWebhooks[0].testMode=false,g=>g.store.storeWebhooks=[],
  ]){
    const r=rig();mutate(r.gateway);
    const res=await r.buy("monthly");
    assert.equal(res.headers.get("location"),"/pricing/?checkout=unavailable");
    assert.equal(r.sessions.size,0);
    assert.equal(r.order(),undefined);
    assert.equal((await r.read()).grant,null);
  }
  for(const value of ["4e2",4.99,"-1","4.999","USD 4.99"])assert.equal(cents(value),null);
  assert.equal(cents("99.9000"),9990);
});

test("16 Raw events, concurrent SDK sessions, expiry and retry without checkout notifications",async()=>{
  const r=rig();
  assert.equal(new Set(events).size,16);
  assert.ok(!events.some(type=>type.startsWith("checkout.")));
  await Promise.all([start(r,"pass"),start(r,"pass")]);
  assert.equal(r.sessions.size,1);
  const checkout=r.requests.find(req=>req.productId&&req.metadata);
  assert.equal(checkout.priceSnapshot.amount,"4.99");
  assert.equal(checkout.currency,"USD");
  assert.equal(checkout.allowPromotionCodes,false);
  assert.equal(checkout.successUrl,testOrigin+"/pricing/?checkout=return");
  assert(!JSON.stringify(r.requests).includes(r.env.TV_TEST_EMAIL));
  assert.equal((await r.buy("yearly")).headers.get("location"),"/pricing/?checkout=check");
  assert.equal(await r.deliver(r.event("checkout.expired")),400);
  assert.equal(await r.deliver(r.event("checkout.completed")),400);
  assert.equal((await r.read()).status,"pending");
  r.sql.prepare("UPDATE tv_orders SET expires=?").run(Date.now()-1);
  assert.equal(await r.deliver(r.event("order.completed")),400);
  assert.equal((await r.read()).status,"expired");
  assert.equal((await r.read()).grant,null);
  await start(r,"monthly");
  const charge=r.event("subscription.payment_succeeded");
  await ok(r,charge);
  assert.equal((await r.read()).grant,null);
  assert.equal((await r.read()).status,"confirming");
  await ok(r,r.event("subscription.activated"));
  assert.equal((await r.read()).grant.remaining,80);
  assert.equal(r.sessions.size,2);
});

test("Dashboard product without custom metadata still requires account-bound server metadata and exact tax arithmetic",async()=>{
  const r=rig();r.gateway.store.onetimeProducts[0].metadata={};
  await start(r,"pass");
  const e=r.event("order.completed");
  e.data.productMetadata={};
  const missing=structuredClone(e);
  delete missing.data.orderMetadata.tvProduct;
  assert.equal(await r.deliver(missing),400);
  e.data.listPrice.taxAmount="0.50";
  assert.equal(await r.deliver(e),400);
  e.data.listPrice.total=e.data.listPrice.listTotal=e.data.chargedAmount="5.49";
  await ok(r,e);
  assert.equal((await r.read()).grant.remaining,30);
});

test("raw body RSA, 45-minute replay window, headers, environment, user, product, price and order are all bound",async()=>{
  const r=rig();await start(r,"pass");
  const e=r.event("order.completed");
  for(const opts of [{wrongKey:true},{tamper:true},{stamp:Date.now()-46*60_000},{stamp:Date.now()+90_000}])
    assert.equal(await r.deliver(e,opts),401);
  assert.equal(await r.deliver(e,{extra:{"x-waffo-event":"refund.succeeded"}}),400);
  for(const change of [
    x=>x.mode="prod",x=>x.storeId=id("STO"),x=>x.data.merchantProvidedBuyerIdentity="untrusted",
    x=>x.data.orderMetadata.tvSku="monthly",x=>x.data.productMetadata.trackvocalSku="monthly",
    x=>x.data.currency="EUR",x=>x.data.chargedAmount="5.00",x=>x.data.listPrice.subtotal="5.99",
    x=>x.data.paymentStatus="failed",x=>x.data.productId=id("PROD"),x=>x.data.billingPeriod="monthly",
  ]){
    const bad=structuredClone(e);change(bad);assert.equal(await r.deliver(bad),400);
  }
  assert.equal((await r.read()).grant,null);
  assert.equal(await r.deliver(e,{stamp:Date.now()-35*60_000}),200);
  assert.equal(await r.deliver({...e,data:{...e.data,orderId:id("ORD")}}),400);
  const other=login(r.env);
  assert.equal((await r.read(other)).grant,null);
  assert.equal((await r.post(reserve((await r.read()).grant,5),other)).status,409);
  assert.equal((await r.form("portal",{action:"manage"},other)).status,403);
  assert.equal((await r.post({...reserve((await r.read()).grant,2),filename:"excluded"})).status,400);
});

test("7 days from settlement, partial and failed refunds, duplicate full reversal, cross-account holds",async()=>{
  const r=rig(), e=await paid(r,"pass");
  const first=(await r.read()).grant;
  assert.equal(first.cap,30);
  assert.equal(first.renews,false);
  assert.equal(first.ends,Date.parse(e.data.paymentTimestamp)+7*day);
  assert.equal((await readAt(r,first.ends-1)).grant.remaining,30);
  assert.equal((await readAt(r,first.ends)).grant,undefined);
  await spend(r,4);
  await Promise.all([ok(r,e),ok(r,e)]);
  assert.equal((await r.read()).grant.remaining,26);
  const part=r.event("refund.succeeded",e.data);
  part.data.refundedAmount="1.00";
  await ok(r,part);await ok(r,part);await ok(r,r.event("refund.failed",e.data));
  assert.equal((await r.read()).grant.remaining,26);
  const rest=r.event("refund.succeeded",e.data);rest.data.refundedAmount="3.99";
  await ok(r,rest);await ok(r,e);
  assert.equal((await r.read()).grant,null);
  assert.equal(r.sql.prepare("SELECT count(*) n FROM tv_events").get().n,4);
});

test("full reversal before payment, late replay and chargeback without optional identity",async()=>{
  const r=rig();await start(r,"pass");
  const e=r.event("order.completed");
  await ok(r,r.event("refund.succeeded",e.data));await ok(r,e);
  assert.equal((await r.read()).grant,null);
  const active=await paid(r,"pass");
  await spend(r,2);
  const held=r.event("chargeback.filed",active.data);
  delete held.data.orderMerchantExternalId;delete held.data.merchantProvidedBuyerIdentity;
  await ok(r,held);await ok(r,active);
  assert.equal((await r.read()).grant,null);
  const won=r.event("chargeback.updated",{...active.data,caseId:held.data.chargeback.chargebackId,status:"WON",at:Date.now()+500});
  await ok(r,won);await ok(r,held);
  assert.equal((await r.read()).grant.remaining,28);
  await ok(r,r.event("chargeback.updated",{...active.data,caseId:held.data.chargeback.chargebackId,status:"LOST",at:Date.now()+1000}));
  assert.equal((await r.read()).grant,null);
});

test("last minute race, held minutes, stale checkout, duplicate completion, cancel and stale revision after refund",async()=>{
  const r=rig(), e=await paid(r,"pass");
  for(const n of [5,5,5,5,5,4])await spend(r,n);
  const grant=(await r.read()).grant;
  assert.equal(grant.remaining,1);
  const inputs=[reserve(grant,1),reserve(grant,1)];
  const results=await Promise.all(inputs.map(input=>r.post(input)));
  assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
  const job=inputs[results.findIndex(x=>x.ok)].job;
  assert.equal((await r.post({action:"complete",job},login(r.env))).status,409);
  assert.equal((await r.read()).grant.remaining,0);
  assert.equal((await r.post({action:"extend",job})).status,200);
  assert.equal((await r.post({action:"release",job})).status,200);
  assert.equal((await r.read()).grant.remaining,1);
  const before=await readAt(r,Date.now());
  await ok(r,r.event("refund.succeeded",e.data));
  assert.equal(await meter(r.env.DB,before,Date.now(),reserve(grant,1)),false);
});

test("paired Pro events, cancel/uncancel order, portal SSO, cancellation finality and no resets on replay",async()=>{
  const r=rig();
  await start(r,"monthly");
  const activation=r.event("subscription.activated");
  const wrong=structuredClone(activation);wrong.data.billingPeriod="yearly";
  assert.equal(await r.deliver(wrong),400);
  await ok(r,activation);
  assert.equal((await r.read()).grant,null);
  const charge=r.event("subscription.payment_succeeded");
  await ok(r,charge);
  assert.equal((await r.read()).grant.remaining,80);
  await spend(r,5);await ok(r,charge);await ok(r,activation);
  const now=Date.now();
  const cancel=r.event("subscription.canceling",{at:now+1000});
  await ok(r,cancel);
  assert.equal((await r.read()).grant.renews,false);
  assert.equal((await r.read()).grant.remaining,75);
  const response=await r.form("portal",{action:"manage"});
  assert.equal(response.status,303);
  assert.equal(r.requests.at(-1).buyerIdentity,r.order().account);
  assert.equal(r.requests.at(-1).storeId,r.cfg.store);
  await ok(r,r.event("subscription.uncanceled",{at:now+2000}));
  await ok(r,cancel);
  assert.equal((await r.read()).grant.renews,true);
  await ok(r,r.event("subscription.canceled",{at:now+3000}));
  await ok(r,activation);await ok(r,charge);
  assert.equal((await r.read()).grant,null);
  await paid(r,"yearly");
  assert.equal((await r.read()).grant.remaining,75);
  assert.equal((await r.read()).grant.sku,"yearly");
});

test("monthly retry pairs by period number, never extends on a failure, excludes previous refund", async t=>{
  const startAt=Date.UTC(2027,0,31), feb=anniversary(startAt,1);
  t.mock.timers.enable({apis:["Date"],now:startAt+5000});
  const r=rig(), first=await paid(r,"monthly");
  await spend(r,5);
  t.mock.timers.setTime(feb+10_000);
  assert.equal((await r.read()).signedIn,undefined);
  const session=login(r.env,r.sql.prepare("SELECT google_sub FROM auth_sessions LIMIT 1").get().google_sub);
  r.read=async()=> (await r.call("/api/plans",null,session)).json();
  r.post=async input=>r.call("/api/plans",JSON.stringify(input),session,{"content-type":"application/json"});
  assert.equal((await r.read()).grant,null);
  await ok(r,r.event("subscription.past_due",{period:2}));
  assert.equal((await r.read()).grant,null);
  t.mock.timers.setTime(feb+20_000);
  const paidAgain=r.event("subscription.payment_succeeded",{period:3});
  await ok(r,paidAgain);
  assert.equal((await r.read()).status,"confirming");
  await ok(r,r.event("subscription.renewed",{period:2}));
  assert.equal((await r.read()).grant,null);
  const retry=r.event("subscription.recovered",{period:3});
  await ok(r,retry);
  assert.equal((await r.read()).grant.remaining,80);
  await spend(r,3);
  await ok(r,retry);await ok(r,paidAgain);
  await ok(r,r.event("refund.succeeded",first.data));
  assert.equal((await r.read()).grant.remaining,77);
  await ok(r,r.event("refund.succeeded",paidAgain.data));
  assert.equal((await r.read()).grant,null);
});

test("yearly UTC month-end anniversaries, twelve non-rolling buckets, no self-renew or grant on plan-change events",async t=>{
  const jan=Date.UTC(2027,0,31);
  t.mock.timers.enable({apis:["Date"],now:jan+1000});
  const r=rig();await paid(r,"yearly");
  const req=r.requests.find(x=>x.metadata);
  assert.equal(req.priceSnapshot.amount,"99.90");
  await spend(r,5);
  assert.equal((await readAt(r,Date.UTC(2027,1,28)-1)).grant.remaining,75);
  for(let m=1;m<12;m++){
    const s=await readAt(r,anniversary(jan,m));
    assert.equal(s.grant.remaining,80);
    assert.equal(s.grant.reset,anniversary(jan,m+1));
  }
  assert.equal(anniversary(jan,2),Date.UTC(2027,2,31));
  await ok(r,r.event("subscription.plan_change_scheduled"));
  await ok(r,r.event("subscription.plan_change_failed"));
  assert.equal((await r.read()).grant.remaining,75);
  assert.equal((await readAt(r,anniversary(jan,12))).grant,undefined);
});
