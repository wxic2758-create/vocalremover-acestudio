import {test} from "node:test";
import assert from "node:assert/strict";
import {receiverHook,hasReceiver,refundRequest} from "../scripts/test-billing/operator.mjs";
import {hookPath,webhookFor} from "../backend/billing/pancake.mjs";
import {isolatedOrigin} from "../backend/billing/test-target.mjs";

test("operator requires exactly one pinned HTTP Test receiver with all 16 available events",()=>{
  const hook=receiverHook();
  assert.equal(hook.url,isolatedOrigin+hookPath);
  assert.equal(hook.events.length,16);
  assert.equal(hook.events.some(type=>type.startsWith("checkout.")),false);
  assert.ok(hasReceiver([hook,webhookFor("prod")]));
  for(const rows of [[],[webhookFor("test")],[hook,hook],[{...hook,testMode:false}],
    [{...hook,channel:"mail"}],[{...hook,events:hook.events.slice(1)}],
    [{...hook,events:[...hook.events,"checkout.completed"]}]]){
    assert.equal(hasReceiver(rows),false);
  }
});

test("refund requests use the exact paid amount, currency and one verified Test payment",()=>{
  const payment="PAY_"+"a".repeat(22);
  for(const [sku,amount] of [["pass",499],["monthly",999],["yearly",9990]]){
    const order={grant:{sku,renews:false},status:sku==="pass"?"active":"canceling"};
    const row={payment,amount};
    const body=refundRequest(sku,order,[row]);
    assert.equal(body.paymentId,payment);
    assert.deepEqual(body.requestedAmount,{amount:(amount/100).toFixed(2),currency:"USD"});
    for(const rows of [[],[row,row],[{payment,amount:amount-1}],[{payment:"other",amount}]])
      assert.throws(()=>refundRequest(sku,order,rows));
    for(const bad of [{grant:null},{...order,status:"adjusted"},{...order,grant:{sku,renews:true}},
      {...order,grant:{sku:"other",renews:false}}])
      assert.throws(()=>refundRequest(sku,bad,[row]));
  }
});
