import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { rig, signed, localWebhookKey } from "./billing/rig.mjs";
import { testOrigin, hookPath } from "../backend/billing/pancake.mjs";

test("workerd with local D1, SDK RSA, additive migration twice, racing identical hooks and minute holds",async t=>{
  const r=rig();
  const { DB, ...env }=r.env;
  const {outputFiles}=await build({stdin:{contents:'import { billing } from "./backend/billing/index.mjs"; export default { fetch: (req,env)=>billing(req,env) }',resolveDir:process.cwd()},bundle:true,write:false,
    platform:"node",target:"es2022",format:"esm",external:["crypto"]});
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules:true,script:outputFiles[0].text,compatibilityDate:"2026-07-01",compatibilityFlags:["nodejs_compat"],
    d1Databases:["DB"],bindings:{...env,WAFFO_WEBHOOK_TEST_PUBLIC_KEY:localWebhookKey},
    outboundService: async req=>{
      const result=await r.adapter.transport(req.url,{ method:req.method,body:await req.text(),headers:req.headers });
      return new Response(await result.text(),{headers:Object.fromEntries(result.headers)});
    },
  }));
  t.after(()=>mf.dispose());
  const db=await mf.getD1Database("DB");
  for (const file of ["0001_contact","0002_auth","0003_trackvocal_billing","0003_trackvocal_billing"]) {
    const sql=readFileSync("migrations/"+file+".sql","utf8").replace(/^--.*$/gm,"");
    await db.batch(sql.split(";").filter(s=>s.trim()).map(s=>db.prepare(s)));
    if (file==="0002_auth") {
      const session=DB.sql.prepare("SELECT * FROM auth_sessions").get();
      await db.prepare("INSERT INTO auth_sessions VALUES (?,?,?,?,?)").bind(...Object.values(session)).run();
    }
  }
  const call = (path,init={})=>mf.dispatchFetch(testOrigin+path,{...init,redirect:"manual",
    headers:{Cookie:r.cookie,Origin:testOrigin,...init.headers}});
  const read = async()=> (await call("/api/plans")).json();
  assert.equal((await read()).signedIn,true);
  const checkout = ()=>call("/api/billing/checkout",{method:"POST",body:"sku=pass",
    headers:{"Content-Type":"application/x-www-form-urlencoded"}});
  const opens = await Promise.all([checkout(),checkout(),checkout()]);
  assert.ok(opens.some(res=>res.headers.get("location")?.startsWith("https://pancake.waffo.ai/")));
  assert.equal(r.sessions.size,1);
  const order=await db.prepare("SELECT * FROM tv_orders").first();
  const paid=r.event("order.completed",{order});
  const notify=(e,opts)=>call(hookPath,signed(e,opts));
  assert.equal((await notify(paid,{tamper:true})).status,401);
  const results=await Promise.all([notify(paid),notify(paid),notify(paid)]);
  assert.deepEqual(results.map(x=>x.status),[200,200,200]);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM tv_events").first()).n,1);
  const {bucket}= (await read()).grant;
  const post = body => call("/api/plans",{method:"POST",body:JSON.stringify(body),
    headers:{"Content-Type":"application/json"}});
  const holds=await Promise.all(Array.from({length:8},()=>post({job:crypto.randomUUID(),action:"reserve",cost:5,sku:"pass",bucket,batch:true})));
  assert.equal(holds.filter(x=>x.ok).length,6);
  assert.equal((await read()).grant.remaining,0);
  const refund=r.event("refund.succeeded",{...paid.data,order});
  assert.equal((await notify(refund)).status,200);
  assert.equal((await read()).grant,null);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM auth_sessions").first()).n,1);
});
