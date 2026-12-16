import { verifyWebhook } from "@waffo/pancake-ts";
import { read } from "./body.mjs";
import { receive, Rejected } from "./events.mjs";
import { hookPath, idIs } from "./pancake.mjs";
import { isolatedOrigin, isolatedProduct, testScope, project, maxWindow } from "./test-target.mjs";

const headers = {
  "Cache-Control":"private, no-store", "X-Robots-Tag":"noindex, nofollow",
  "Referrer-Policy":"no-referrer", "X-Content-Type-Options":"nosniff",
};
const reply = status => new Response(null,{status,headers});
const pin = /^[0-9a-f]{64}$/;
const limit = 64 * 1024;

async function authenticate(raw, signature, options) {
  const event = verifyWebhook(raw, signature, options);
  const {storeId, data} = event;
  if (event.mode !== "test" || !idIs(storeId,"STO") || !data) throw Error();
  event.storeId = await project("store",storeId);
  for(const [obj,key] of [[data,"productId"],[data.orderMetadata,"tvProduct"]]) {
    if (obj?.[key] != null) {
      if(!idIs(obj[key],"PROD")) throw Error();
      obj[key] = await isolatedProduct(storeId,obj[key]);
    }
  }
  return event;
}

export default {
  async fetch(request,env) {
    try {
      if (request.url !== isolatedOrigin + hookPath || request.method !== "POST" ||
          env.TV_TEST_RECEIVER !== "raw-v1" || !env.TEST_DB || !env.TEST_RATE ||
          !pin.test(env.TV_TEST_SCOPE_HASH) || !pin.test(env.TV_TEST_STORE_HASH)) return reply(404);
      const left = Number(env.TV_TEST_UNTIL) - Date.now();
      if (!(left > 0 && left <= maxWindow)) return reply(404);
      if (!/^application\/json(?:;|$)/i.test(request.headers.get("content-type")??"")) return reply(415);
      if (Number(request.headers.get("content-length")) > limit) return reply(413);
      if (!/^t=\d{13},\s*v1=[A-Za-z0-9+/]{250,700}={0,2}$/.test(request.headers.get("x-waffo-signature")))
        return reply(401);
      // Shared per-location ceiling, independent of untrusted IP headers.
      if (!(await env.TEST_RATE.limit({key:"trackvocal-test-receiver"})).success) return reply(429);
      const config = {mode:"test",store:env.TV_TEST_STORE_HASH,scope:testScope(env)};
      return reply(await receive(env.TEST_DB,config,await read(request,limit),request.headers,authenticate));
    } catch(error) {
      return reply(error instanceof Rejected ? 400 : 503);
    }
  },
};
