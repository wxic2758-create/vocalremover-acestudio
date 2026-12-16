// Loopback QA only. Not imported by the Worker or included under dist/.
// Every new browser gets a separate in-memory D1 facsimile and session.
// No arbitrary event input, real identity, external network or credential.
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { createReadStream, statSync, realpathSync } from "node:fs";
import { extname, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import worker from "../../worker.mjs";
import { rig } from "./rig.mjs";
import { billing } from "../../backend/billing/index.mjs";
import { testOrigin, names } from "../../backend/billing/pancake.mjs";
import { usd } from "../../lib/plans/catalog.mjs";

const port=Number(process.argv[2]||46269);
const host="127.0.0.1:"+port, origin="http://"+host;
const contexts=new Map(), jar="tv_waffo_lab_"+port;
const root=realpathSync("dist");
const types={".html":"text/html; charset=utf-8",".js":"text/javascript",".mjs":"text/javascript",
  ".css":"text/css",".svg":"image/svg+xml",".png":"image/png",".jpg":"image/jpeg",
  ".webp":"image/webp",".ico":"image/x-icon",".woff2":"font/woff2",".mp3":"audio/mpeg",
  ".wav":"audio/wav",".txt":"text/plain",".json":"application/json",".wasm":"application/wasm"};
const ASSETS={fetch(request) {
  const path=decodeURIComponent(new URL(request.url).pathname);
  const miss=()=>new Response(null,{status:404});
  let file;
  try {file=realpathSync(resolve(root,"."+path+(path.endsWith("/")?"index.html":"")));}
  catch {return miss();}
  if(!file.startsWith(root+sep)||!statSync(file).isFile())return miss();
  return new Response(Readable.toWeb(createReadStream(file)),{headers:{
    "Content-Type":types[extname(file)]||"application/octet-stream",
    "Content-Length":String(statSync(file).size)}});
}};

function redirect(location, cookie) {
  return new Response(null,{status:303,headers:{Location:location,...(cookie?{"Set-Cookie":cookie}:{})}});
}
const action=(key,title)=>`<button name="step" value="${key}">${title}</button>`;
const page=(title,content)=>new Response(`<!doctype html><html lang="en"><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1"><title>TrackVocal · Local lab</title>
  <style>body{background:#f6f5f0;color:#201c2d;font:17px/1.5 system-ui;margin:0}main{max-width:600px;margin:7vh auto;padding:26px}
  strong{background:#d9fa83;padding:6px 12px;border-radius:24px;font-size:14px}h1{line-height:1.1;letter-spacing:-.055em}
  form{display:flex;flex-wrap:wrap;gap:10px;padding:20px 0}button{font:600 15px system-ui;padding:14px 16px;border-radius:30px;border:1px solid #dedade;background:white;cursor:pointer}
  button:first-child{background:#5638df;color:white}a{color:#4020cf;margin:0 16px 0 0}</style>
  <main><strong>TrackVocal · Local simulation</strong><h1>${title}</h1>
  <p>No real payments, accounts or Waffo traffic. Only synthetic orders on this computer.</p>
  <form method="post" action="/lab/action">${content}</form>
  <a href="/pricing/">Pricing</a><a href="/#tool">Studio</a><a href="/lab/">Lab</a></main></html>`,
  {headers:{"Content-Type":"text/html; charset=utf-8","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'"}});
const denied=()=>new Response(null,{status:403});

async function route(req) {
  if(req.headers.host!==host || !req.url.startsWith("/") || req.url.startsWith("//") ||
     req.headers.forwarded || req.headers["x-forwarded-for"] || !["GET","POST"].includes(req.method))return denied();
  const {pathname:path,search}=new URL(req.url,origin);
  if(path==="/refund/" && req.method==="GET")return redirect("/terms/#refund");
  const token=req.headers.cookie?.split("; ").find(x=>x.startsWith(jar+"="))?.split("=")[1];
  const r=contexts.get(token);
  const body=[];
  if(req.method==="POST") {
    if(req.headers.origin!==origin && !(req.headers.origin==="null" && req.headers["sec-fetch-site"]==="same-origin"))return denied();
    for await(const chunk of req){body.push(chunk);if(Buffer.concat(body).length>1024)return denied();}
  }
  const payload=body.length?Buffer.concat(body).toString():undefined;
  if(path==="/lab/" && req.method==="GET")
    return page("Try the checkout flow",action("new","Start a new local account")+
      (r?action("off","Use the free site"):""));
  if(path==="/lab/action" && req.method==="POST") {
    const choice=new URLSearchParams(payload).get("step");
    if(choice==="new"){
      const key=randomUUID();
      if(contexts.size>=50)contexts.delete(contexts.keys().next().value);
      contexts.set(key,rig());
      return redirect("/pricing/",jar+"="+key+"; HttpOnly; SameSite=Strict; Path=/; Max-Age=7200");
    }
    if(choice==="off" || !r){
      contexts.delete(token);
      return redirect("/pricing/",jar+"=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0");
    }
    const row=r.order();
    if(!row)return denied();
    const send=async e=>{if(await r.deliver(e)!==200)throw Error("Rejected local event");};
    if(choice==="pay" && row.pending){
      const receipt=r.event(row.sku==="pass"?"order.completed":"subscription.payment_succeeded");
      const activation=row.sku==="pass"?null:r.event("subscription.activated",receipt.data);
      // The success page arrives first. Only the verified, delayed callback
      // below can move the plan out of the confirmation state.
      r.lastReceipt=receipt;
      setTimeout(async()=>{
        if(activation)await send(activation);
        await send(receipt);
      },2100);
    }else if(choice==="expire" && row.pending)
      r.sql.prepare("UPDATE tv_orders SET expires=? WHERE ref=?").run(Date.now(),row.ref);
    else if(r.lastReceipt?.data.orderMerchantExternalId===row.ref){
      if(choice==="replay")await send(r.lastReceipt);
      else if(choice==="refund")await send(r.event("refund.succeeded",r.lastReceipt.data));
      else if(choice==="dispute")await send(r.event("chargeback.filed",r.lastReceipt.data));
      else if(choice==="cancel"&&row.sku!=="pass")await send(r.event("subscription.canceling"));
      else if(choice==="resume"&&row.sku!=="pass")await send(r.event("subscription.uncanceled"));
      else return denied();
    }else return denied();
    return redirect("/pricing/?checkout=return");
  }
  if(path==="/lab/checkout" && r?.order()?.pending) {
    const row=r.order();
    return page(names[row.sku]+" · "+usd(row.cents),action("pay","Simulate payment")+
      action("expire","Expire checkout"));
  }
  if(path==="/lab/manage" && r?.lastReceipt) {
    const {grant}=await r.read();
    const cancel=grant&&grant.sku!=="pass" ? (grant.renews?action("cancel","Cancel renewal"):action("resume","Resume renewal")):"";
    return page("Manage local order",cancel+action("replay","Redeliver payment")+action("refund","Simulate refund")+action("dispute","Simulate chargeback"));
  }
  if(path==="/api/auth/config")return Response.json({sign_in_ready:false});
  if(path==="/api/auth/me")return Response.json({signedIn:false},{status:401});
  if(path.startsWith("/api/") && !["/api/plans","/api/billing/checkout","/api/billing/portal"].includes(path))return denied();
  const headers=new Headers();
  if(r)headers.set("cookie",r.cookie);
  if(req.method==="POST"){
    headers.set("origin",testOrigin);headers.set("content-type",req.headers["content-type"]??"");
  }
  const request=new Request(testOrigin+path+search,{method:req.method,body:payload,headers});
  if(r&&path.startsWith("/api/")){
    const result=await billing(request,r.env,r.adapter);
    const next=result.headers.get("location");
    if(next?.startsWith("https://pancake.waffo.ai/"))
      return redirect(path.endsWith("checkout")?"/lab/checkout":"/lab/manage");
    if(next && !next.startsWith("/pricing/"))return denied();
    return result;
  }
  return worker.fetch(request,{ASSETS,SHIPSITE_ENVIRONMENT:"billing-test"});
}
createServer(async(req,res)=>{
  try{
    const response=await route(req);
    const headers=Object.fromEntries(response.headers);
    headers["cache-control"]="no-store";
    headers["x-robots-tag"]="noindex, nofollow";
    headers["referrer-policy"]="no-referrer";
    res.writeHead(response.status,headers);
    if(!response.body)return res.end();
    const stream=Readable.fromWeb(response.body);
    res.once("close",()=>stream.destroy());stream.on("error",()=>res.destroy()).pipe(res);
  }catch{if(!res.headersSent)res.writeHead(400);res.end();}
}).listen(port,"127.0.0.1",()=>console.log(origin+"/lab/"));
