import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {Miniflare,convertV4MiniflareOptions} from "miniflare";
import {rig,id,signed,localWebhookKey} from "./billing/rig.mjs";
import hook from "../backend/billing/test-hook.mjs";
import {hookPath} from "../backend/billing/pancake.mjs";
import {isolatedOrigin,isolatedProduct,testScope} from "../backend/billing/test-target.mjs";
import {state} from "../backend/billing/ledger.mjs";
import {bundle,configuration,rate,date,flags} from "../scripts/test-billing/receiver.mjs";

const url=isolatedOrigin+hookPath;
const configured=cfg=>configuration(cfg,crypto.randomUUID(),false,Date.now()+180_000);

test("receiver is closed outside the window and never touches D1 before authorization",async()=>{
  const r=rig(), conf=await configured(r.cfg);
  assert.equal(conf.workers_dev,false);
  assert.equal(conf.preview_urls,false);
  assert.equal(conf.observability.enabled,false);
  assert.equal(conf.d1_databases.length,1);
  assert.ok(!conf.routes && !conf.assets);
  const cloud=JSON.stringify(conf)+await bundle(r.cfg);
  for(const value of [r.cfg.store,r.cfg.merchant,...Object.values(r.cfg.products)])
    assert.ok(!cloud.includes(value));
  let reads=0, calls=0;
  const env={...conf.vars,TEST_DB:{prepare(){reads++;throw Error();}},
    TEST_RATE:{async limit(){calls++;return {success:false};}}};
  const send=(request,extra={})=>hook.fetch(request,{...env,...extra}).then(res=>res.status);
  const post=()=>new Request(url,signed({eventType:"order.completed"}));
  assert.equal(await send(post(),{TV_TEST_UNTIL:"0"}),404);
  assert.equal(await send(post(),{TV_TEST_UNTIL:String(Date.now()+86400000)}),404);
  assert.equal(await send(post(),{TEST_RATE:null}),404);
  assert.equal(await send(post(),{TEST_DB:null}),404);
  for (const path of [url+"?test=1",url.replace("https:","http:"),"https://trackvocal.com"+hookPath,
    ...["/","/lab/","/api/auth/google/start","/api/plans","/api/billing/checkout","/api/billing/portal"].map(p=>isolatedOrigin+p)])
    assert.equal(await send(new Request(path,{method:"POST"})),404);
  assert.equal(await send(new Request(url)),404);
  assert.equal(await send(new Request(url,{method:"POST",body:"{}"})),415);
  assert.equal(await send(new Request(url,{method:"POST",body:"{}",headers:{"Content-Type":"application/json"}})),401);
  assert.equal(calls,0);
  assert.equal(await send(post()),429);
  assert.equal(calls,1);assert.equal(reads,0);
});

test("actual isolated bundle ignores environment key substitution, memory-only Test fixture projects signed events and revocations",async t=>{
  const r=rig(), config=await configured(r.cfg);
  await r.buy("pass");
  const receipt=r.event("order.completed"), order=r.order();
  const code=await bundle(r.cfg);
  function start(script){
    const mf=new Miniflare(convertV4MiniflareOptions({
      modules:true,script,compatibilityDate:date,compatibilityFlags:flags,d1Databases:["TEST_DB"],
      ratelimits:{TEST_RATE:rate},bindings:{...config.vars,WAFFO_WEBHOOK_TEST_PUBLIC_KEY:localWebhookKey},
      outboundService:()=>{throw Error("Network forbidden");},
    }));
    t.after(()=>mf.dispose());
    return mf;
  }
  const shipped=start(code);
  assert.equal((await shipped.dispatchFetch(url,signed(receipt))).status,401);
  // Only this in-memory instance trusts the ephemeral fixture. Never upload it.
  const fixture=start(code.replace("process.env.WAFFO_WEBHOOK_TEST_PUBLIC_KEY",JSON.stringify(localWebhookKey)));
  const db=await fixture.getD1Database("TEST_DB");
  const schema=readFileSync("migrations/0003_trackvocal_billing.sql","utf8").replace(/^--.*$/gm,"");
  await db.batch(schema.split(";").filter(s=>s.trim()).map(s=>db.prepare(s)));
  const send=async(event,opts)=>(await fixture.dispatchFetch(url,signed(event,opts))).status;
  assert.equal(await send(receipt,{tamper:true}),401);
  assert.equal(await send({...receipt,mode:"prod"}),401);
  assert.equal(await send({...receipt,storeId:id("STO")}),400);
  assert.equal(await send(receipt),409);
  assert.equal((await db.prepare("SELECT COUNT(*) n FROM tv_orders").first()).n,0);
  order.scope=testScope(config.vars);
  order.product=await isolatedProduct(r.cfg.store,order.product);
  const keys=Object.keys(order);
  await db.prepare("INSERT INTO tv_orders ("+keys.join(",")+") VALUES ("+keys.map(()=>"?").join(",")+")")
    .bind(...Object.values(order)).run();
  const read=()=>state(db,order.scope,order.account,Date.now());
  const swapped=structuredClone(receipt);
  swapped.data.orderMetadata.tvProduct=r.cfg.products.yearly;
  assert.equal(await send(swapped),400);
  assert.deepEqual(await Promise.all([send(receipt),send(receipt)]),[200,200]);
  assert.equal((await read()).grant.remaining,30);
  const refund=r.event("refund.succeeded",receipt.data);
  assert.equal(await send(refund),200);
  assert.equal((await read()).grant,undefined);
  const rows=await db.prepare("SELECT * FROM tv_orders JOIN tv_events USING (scope,ref)").all();
  assert.equal(rows.results.length,2);
  for(const value of [r.cfg.store,r.cfg.merchant,...Object.values(r.cfg.products)])
    assert.ok(!JSON.stringify(rows.results).includes(value));
});
