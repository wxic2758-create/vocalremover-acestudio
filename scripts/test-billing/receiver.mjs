import { build } from "esbuild";
import { isolatedBindings, testWorker } from "../../backend/billing/test-target.mjs";
import { checkPackage, requireOk } from "./local.mjs";

export const flags=["nodejs_compat","nodejs_compat_do_not_populate_process_env"];
export const rate={namespace_id:"697427186",simple:{limit:30,period:60}};
export const date="2026-07-01";
export const uuid = id=>typeof id==="string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);

export async function bundle(target) {
  const {outputFiles,metafile}=await build({entryPoints:["backend/billing/test-hook.mjs"],
    bundle:true,write:false,metafile:true,platform:"node",target:"es2022",format:"esm",logLevel:"silent"});
  const code=outputFiles[0].text;
  checkPackage(code,target);
  requireOk(outputFiles.length===1 && Object.keys(metafile.inputs).every(name=>
    ["backend/billing/test-hook.mjs","backend/billing/test-target.mjs","backend/billing/body.mjs",
     "backend/billing/events.mjs","backend/billing/pancake.mjs","lib/plans/catalog.mjs",
     "node_modules/@waffo/pancake-ts/dist/index.js"].includes(name)));
  requireOk(!/\/v1\/actions|google|\/lab\/|TV_WAFFO_PRIVATE_KEY|local-only@|\/api\/plans|console\.|\/v1\/graphql/i.test(code));
  return code;
}

export async function configuration(target,db,workersDev=false,until=0) {
  requireOk(uuid(db));
  return {
    name:testWorker,main:"receiver.mjs",workers_dev:workersDev,preview_urls:false,
    compatibility_date:date,compatibility_flags:flags,send_metrics:false,
    observability:{enabled:false,logs:{enabled:false,invocation_logs:false},traces:{enabled:false}},
    logpush:false,limits:{cpu_ms:15,subrequests:6},
    ratelimits:[{name:"TEST_RATE",...rate}],
    d1_databases:[{binding:"TEST_DB",database_name:testWorker,database_id:db}],
    vars:{TV_TEST_RECEIVER:"raw-v1",TV_TEST_UNTIL:String(until),...await isolatedBindings(target)},
  };
}
