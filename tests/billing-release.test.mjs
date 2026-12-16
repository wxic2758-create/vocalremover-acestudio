// Exercises production flags with disposable local fixtures only.
import {test} from "node:test";
import assert from "node:assert/strict";
import {rig} from "./billing/rig.mjs";
import {billing} from "../backend/billing/index.mjs";
import {liveOrigin,skus,webhookFor} from "../backend/billing/pancake.mjs";
import {usd,catalog} from "../lib/plans/catalog.mjs";
for(const sku of skus)test("release flags, no daily cap, account checkout for "+sku, async()=>{
  const r=rig();
  const env={...r.env,SHIPSITE_ENVIRONMENT:"production",NEXT_PUBLIC_SITE_URL:liveOrigin,TV_WAFFO_MODE:"prod",
    TV_WAFFO_LIMITS:"disabled",TV_WAFFO_RELEASE:"approved-and-tested"};
  delete env.TV_TEST_EMAIL;
  r.gateway.mode="prod";
  r.gateway.store.prodEnabled=true;
  r.gateway.store.storeWebhooks=[webhookFor("prod")];
  const call=(path,form=false)=>billing(new Request(liveOrigin+path,{headers:{Cookie:r.cookie,Origin:liveOrigin},
    ...(form?{method:"POST",body:new URLSearchParams({sku})}:{})}),env,r.adapter);
  const plans=await (await call("/api/plans")).json();
  assert.ok(plans.checkout&&plans.signedIn&&!plans.enforce&&!plans.grant&&!plans.test);
  const response=await call("/api/billing/checkout",true);
  assert.equal(response.status,303);
  const url=new URL(response.headers.get("location"));
  assert.equal(url.origin,"https://pancake.waffo.ai");
  assert.equal(url.searchParams.has("test"),false);
  const order=r.requests.find(q=>q.metadata);
  assert.equal(order.priceSnapshot.amount,usd(catalog[sku]).slice(1));
  assert.equal(order.successUrl,liveOrigin+"/pricing/?checkout=return");
  assert.equal(order.productId,r.cfg.products[sku]);
  assert.equal(order.currency,"USD");
  const pending=await (await call("/api/plans")).json();
  assert.equal(pending.pending,sku);
  assert.ok(!pending.grant&&!pending.enforce);
});
