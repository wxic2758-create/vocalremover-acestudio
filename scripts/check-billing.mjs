// Default operation is offline. --test is opt-in, read-only and restricted
// to this store. No .env reads, credential arguments or SDK error output.
import { readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { config, skus, productDefinition } from "../backend/billing/pancake.mjs";
import { receiverHook } from "./test-billing/operator.mjs";
import { catalog } from "../lib/plans/catalog.mjs";

function offline() {
  const files = readdirSync("dist",{recursive:true,withFileTypes:true}).filter(entry=>entry.isFile());
  const digest=createHash("sha256");
  let weights=0, wasm=0;
  for(const file of files.map(f=>f.parentPath+"/"+f.name).sort()) {
    if(/\/(?:\.env|\.dev\.vars|lab\/|tests\/)|\.(?:sql|pem|key)$/i.test(file))throw Error("Unexpected asset");
    const body=readFileSync(file);
    if(file.endsWith(".bin") && file.includes("weights-"))weights++;
    if(/\/audio-engine\/(?:compact|windows)-.*\.wasm$/.test(file))wasm++;
    if(/\.(?:html|js|mjs|txt|map|json)$/.test(file) &&
      /TV_WAFFO_PRIVATE_KEY|TV_TEST_EMAIL|\/lab\/action|Simulate payment|BEGIN (?:RSA )?PRIVATE KEY|local-only@example.invalid/.test(body.toString()))
      throw Error("Unexpected browser material");
    digest.update(file+"\n"+createHash("sha256").update(body).digest("hex")+"\n");
  }
  if(weights!==6||wasm!==2)throw Error("Incomplete studio");
  const pricing=readFileSync("dist/pricing/index.html","utf8");
  if(!pricing.includes("$4.99")||!pricing.includes("$8.33")||!pricing.includes("$99.90")||
    !pricing.includes("Get Pro")||!pricing.includes("Get 7-Day Pass")||
    pricing.includes("Checking available plans")||pricing.includes("Checking availability")||
    pricing.includes("Sign in to buy")||pricing.includes('action="/api/billing/checkout"'))throw Error("Unexpected static pricing");
  return {
    mode:"offline", assets:files.length, packageSha256:digest.digest("hex"), weights, wasm,
    closedByDefault:config({})===null, noLabOrKeysInAssets:true,
    products:skus.map(sku=>{
      const {storeId,...product}=productDefinition(sku,"");
      return {sku,...product,minutes:sku==="pass"?catalog.passMinutes:catalog.proMinutes};
    }),
    expectedTestWebhook:receiverHook(),
  };
}

try {
  if (process.argv.length===2) console.log(JSON.stringify(offline(),null,2));
  else if (process.argv.length===3 && process.argv[2]==="--test") {
    // Check the pinned receiver, not the fictional local browser origin.
    const tool=fileURLToPath(new URL("./test-billing/cloud.mjs",import.meta.url));
    execFileSync(process.execPath,[...process.execArgv.filter(a=>a==="--use-env-proxy"),tool,"catalog"],{stdio:"inherit"});
  } else throw Error("Unknown argument");
} catch (error) {
  const safe=["Test bindings incomplete","Unexpected asset","Unexpected browser material","Incomplete studio",
    "Unexpected static pricing","Unverified gateway response","Unexpected merchant or store","Unexpected product",
    "Verification unavailable","Incomplete webhook","Unknown argument"];
  console.error(safe.includes(error.message)?error.message:"Billing check failed. No credentials or response data printed.");
  process.exitCode=1;
}
