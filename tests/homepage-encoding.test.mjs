import test from "node:test";
import assert from "node:assert/strict";
import {gunzipSync} from "node:zlib";
import worker from "../worker.mjs";

const html = "<!doctype html><title>音轨 🎶</title><script src='/analytics.js'></script>";
function read(path, accepted, {status=200, method="GET", extra={}, client}={}) {
  const request = new Request("https://trackvocal.com"+path, {method, headers:{"Accept-Encoding":accepted}});
  if (client!==undefined) request.cf={clientAcceptEncoding:client};
  const ASSETS = {fetch:async()=>new Response(status===304||method==="HEAD"?null:html,{
    status, headers:{"Content-Type":"text/html", "Content-Length":String(Buffer.byteLength(html)),
      "ETag":'"home-v1"', "Vary":"Origin", "Cache-Control":"public, max-age=0, must-revalidate", ...extra}
  })};
  return worker.fetch(request,{ASSETS,SHIPSITE_ENVIRONMENT:"production"});
}
test("home compresses losslessly and leaves the script policy and consent boundary intact", async()=>{
  const response=await read("/","br, gzip, deflate");
  const plain=await read("/","identity");
  assert.equal(response.headers.get("content-encoding"),"gzip");
  assert.equal(response.headers.get("content-length"),null);
  assert.equal(response.headers.get("etag"),'W/"home-v1"');
  assert.equal(response.headers.get("vary"),"Origin, Accept-Encoding");
  assert.match(response.headers.get("cache-control"),/no-transform/);
  assert.equal(response.headers.get("content-security-policy"),plain.headers.get("content-security-policy"));
  assert.equal(gunzipSync(await response.arrayBuffer()).toString(),await plain.text());
});
test("honor original browser encoding, existing encodings, GET/HEAD and conditional responses",async()=>{
  for (const headers of ["","xgzip","gzip;q=0, br","br","identity"]) {
    const r=await read("/","gzip",{client:headers});
    assert.equal(r.headers.has("content-encoding"),false);
    assert.equal(await r.text(),html);
  }
  const other=await read("/pricing/","gzip");
  assert.equal(other.headers.has("content-encoding"),false);
  assert.equal(other.headers.get("etag"),'"home-v1"');
  const existing=await read("/","gzip",{extra:{"Content-Encoding":"br"}});
  assert.equal(existing.headers.get("Content-Encoding"),"br");
  for(const status of [206,304,404]){
    const response=await read("/","gzip",{status});
    assert.equal(response.headers.has("Content-Encoding"),false);
    assert.equal(response.status,status);
    if(status===304)assert.equal(response.headers.get("ETag"),'W/"home-v1"');
  }
  const head=await read("/","gzip",{method:"HEAD"});
  assert.equal(head.body,null);
  assert.equal(head.headers.get("content-encoding"),"gzip");
});
