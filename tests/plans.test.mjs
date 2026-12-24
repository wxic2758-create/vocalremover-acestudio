import {test} from "node:test";
import assert from "node:assert/strict";
import {change,holdMs} from "../lib/plans/daily.ts";
import {catalog as c,minutesFor,usd,saving} from "../lib/plans/catalog.mjs";
import {
  buildGoogleCheckoutStartHref,
  canAutoCheckout,
  parseAutoCheckoutSku,
  stripAutoCheckoutParam,
  yearlyDiscountPercent,
  yearlyMonthlyCents,
} from "../lib/plans/autocheckout.ts";
import {Queue} from "../lib/plans/queue.ts";
import {planRequired} from "../lib/plans/quality.ts";
test("checkout gates full-song HQ independently of the Standard daily cap",()=>{
  assert.equal(planRequired({checkout:false,enforce:false}),false);
  assert.equal(planRequired({checkout:true,enforce:false}),true);
  assert.equal(planRequired({checkout:true,enforce:true}),true);
  assert.equal(planRequired({checkout:false,enforce:false,offline:true}),true);
});
test("catalog prices, annual saving and input rounding",()=>{
  assert.deepEqual([c.daily,c.batch,c.passDays,c.passMinutes,c.proMinutes],[3,3,7,30,80]);
  assert.deepEqual([c.pass,c.monthly,c.yearly,saving].map(usd),["$4.99","$9.99","$99.90","$19.98"]);
  assert.deepEqual([.01,60,60.001,190,300].map(minutesFor),[1,1,2,4,5]);
  for(const x of [0,-1,NaN,Infinity])assert.throws(()=>minutesFor(x));
});
test("free holds, duplicate completion, third and fourth in both states",()=>{
  let rows=[];
  const act=(a,j,strict=true)=>{
    const state=change(rows,a,j,strict,Date.now());rows=state.rows;return state.count;
  };
  for(const id of ["first","second","third"]){
    assert(act("reserve",id).allowed);
    if(id==="third")assert(!act("reserve","parallel").allowed);
    const after=act("complete",id);
    assert.deepEqual(act("complete",id),after);
    assert.deepEqual(act("release",id),after);
  }
  assert.equal(act("read").remaining,0);
  assert.equal(act("reserve","fourth").allowed,false);
  assert.equal(act("reserve","fourth",false).allowed,true);
  assert.equal(act("complete","fourth",false).remaining,0);
  assert.equal(rows.length,4);
});
test("cancel and crash release, crossing local midnight charges completion day only",()=>{
  const time=+new Date(2026,2,8,23,59,58);
  const held=change([],"reserve","cancel",true,time);
  assert.equal(change(held.rows,"release","cancel",true,time).count.remaining,3);
  assert.equal(change(held.rows,"read","",true,time+holdMs).count.remaining,3);
  const pending=change([],"reserve","a",true,time);
  const done=change(pending.rows,"complete","a",true,time+3000);
  assert.equal(done.count.remaining,2);
  assert.equal(done.count.reset,+new Date(2026,2,10));
  const tomorrow=change(done.rows,"complete","a",true,done.count.reset);
  assert.equal(tomorrow.count.remaining,3);
});
test("queue serializes, handles partial failure, skips canceled entries, bounds each run",async()=>{
  const q=new Queue(),log=[];
  let active=0;
  await q.run([0,1,2],async i=>{
    assert.equal(active++,0);await Promise.resolve();active--;
    if(i===1)throw Error();
  },(i,state)=>log.push(i+" "+state));
  assert.deepEqual(log,["0 running","0 ready","1 running","1 failed","2 running","2 ready"]);
  q.cancel(1);
  await q.run([0,1,2],async(i,signal)=>{
    assert.notEqual(i,1);if(!i){q.cancel(i);signal.throwIfAborted();}
  },(i,state)=>log.push(i+" "+state));
  assert.deepEqual(log.slice(-4),["0 running","0 cancelled","2 running","2 ready"]);
  await assert.rejects(()=>q.run([0,1,2,3],()=>{},()=>{}));
});
test("autocheckout SKU parsing, URL cleanup, Google start links and eligibility guards",()=>{
  assert.equal(parseAutoCheckoutSku("?autocheckout=pass"),"pass");
  assert.equal(parseAutoCheckoutSku("?foo=1&autocheckout=monthly"),"monthly");
  assert.equal(parseAutoCheckoutSku("?autocheckout=yearly"),"yearly");
  for(const bad of ["","?autocheckout=","?autocheckout=free","?autocheckout=YEARLY","?autocheckout=../pass"])
    assert.equal(parseAutoCheckoutSku(bad),null);

  assert.deepEqual(stripAutoCheckoutParam("https://trackvocal.com/pricing/?autocheckout=yearly#plans"),{
    nextUrl:"/pricing/#plans",changed:true,sku:"yearly",
  });
  assert.deepEqual(stripAutoCheckoutParam("https://trackvocal.com/pricing/?utm_source=google&autocheckout=pass"),{
    nextUrl:"/pricing/?utm_source=google",changed:true,sku:"pass",
  });
  assert.deepEqual(stripAutoCheckoutParam("https://trackvocal.com/pricing/?autocheckout=invalid"),{
    nextUrl:"/pricing/",changed:true,sku:null,
  });
  assert.deepEqual(stripAutoCheckoutParam("https://trackvocal.com/pricing/"),{
    nextUrl:"/pricing/",changed:false,sku:null,
  });

  assert.equal(buildGoogleCheckoutStartHref("yearly"),"/api/auth/google/start?returnTo=%2Fpricing%2F%3Fautocheckout%3Dyearly");
  assert.equal(buildGoogleCheckoutStartHref("pass"),"/api/auth/google/start?returnTo=%2Fpricing%2F%3Fautocheckout%3Dpass");
  assert.equal(buildGoogleCheckoutStartHref("monthly","https://evil.example/steal"),"/api/auth/google/start?returnTo=%2Fpricing%2F%3Fautocheckout%3Dmonthly");
  assert.equal(buildGoogleCheckoutStartHref("monthly","//evil.example/steal"),"/api/auth/google/start?returnTo=%2Fpricing%2F%3Fautocheckout%3Dmonthly");
  assert.equal(buildGoogleCheckoutStartHref("yearly","/pricing/?authError=cancelled&checkout=return"),"/api/auth/google/start?returnTo=%2Fpricing%2F%3Fautocheckout%3Dyearly");

  const base={signedIn:true,checkout:true,grant:null,blocked:false};
  assert.equal(canAutoCheckout(base,"yearly"),true);
  assert.equal(canAutoCheckout({...base,pending:"yearly"},"yearly"),true);
  assert.equal(canAutoCheckout({...base,pending:"pass"},"yearly"),false);
  assert.equal(canAutoCheckout({...base,signedIn:false},"yearly"),false);
  assert.equal(canAutoCheckout({...base,checkout:false},"yearly"),false);
  assert.equal(canAutoCheckout({...base,blocked:true},"yearly"),false);
  assert.equal(canAutoCheckout({...base,grant:{sku:"yearly",renews:true,ends:1,bucket:1,reset:1,remaining:80,cap:80}},"yearly"),false);
  assert.equal(canAutoCheckout(base,null),false);

  assert.equal(usd(yearlyMonthlyCents(c.yearly)),"$8.33");
  assert.equal(yearlyDiscountPercent(c.monthly,c.yearly),17);
});
