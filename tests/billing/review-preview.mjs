// Loopback-only inspection of the two-page release worktree. No API writes.
import { createServer } from "node:http";
import { createReadStream, realpathSync, statSync } from "node:fs";
import { resolve, extname, sep } from "node:path";
import { execFileSync } from "node:child_process";

const folder = ".cache/review-site";
const sha = execFileSync("git",["-C",folder,"rev-parse","HEAD"],{encoding:"utf8"}).trim();
if (sha !== "a346f38539a5912e823b1bf895e7e5cf3ed82477") throw Error("Unexpected review revision");
const root = realpathSync(folder+"/dist");
const types = {".html":"text/html; charset=utf-8",".css":"text/css",".js":"text/javascript",".txt":"text/plain",
  ".json":"application/json",".mjs":"text/javascript",".svg":"image/svg+xml",".jpg":"image/jpeg",".png":"image/png",
  ".webp":"image/webp",".woff2":"font/woff2",".mp3":"audio/mpeg",".wasm":"application/wasm"};
const host = "127.0.0.1:46270";
createServer((req, res) => {
  res.setHeader("Cache-Control","no-store");
  res.setHeader("Referrer-Policy","no-referrer");
  res.setHeader("X-Robots-Tag","noindex");
  res.setHeader("Content-Security-Policy","default-src 'self' blob: data: 'unsafe-inline' 'wasm-unsafe-eval'; connect-src 'self' blob:; form-action 'none'; frame-src 'none'; frame-ancestors 'none'");
  try {
    if (req.headers.host !== host || !["GET","HEAD"].includes(req.method)) throw Error();
    const path = decodeURIComponent(new URL(req.url, "http://"+host).pathname);
    if (path === "/refund/") return res.writeHead(308,{Location:"/terms/#refund"}).end();
    if (path === "/api/auth/config") return res.writeHead(200,{"Content-Type":"application/json"}).end('{"sign_in_ready":false}');
    const file=realpathSync(resolve(root,"."+path+(path.endsWith("/")?"index.html":"")));
    if (!file.startsWith(root+sep)||!statSync(file).isFile()) throw Error();
    res.setHeader("Content-Type",types[extname(file)]||"application/octet-stream");
    if (req.method === "HEAD") return res.end();
    createReadStream(file).on("error",()=>res.destroy()).pipe(res);
  } catch { res.writeHead(404).end(); }
}).listen(46270,"127.0.0.1",()=>console.log("Review only · http://"+host+"/terms/#disclaimer"));
