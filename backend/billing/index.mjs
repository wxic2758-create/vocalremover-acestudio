import {started,used,confirmed} from '../conversion.mjs';
import { read } from "./body.mjs";
import { accountSession, originAllowed } from "../auth.mjs";
import { config, clientFor, checkout, portal, hookPath, skus, verifyTarget } from "./pancake.mjs";
import { receive, Rejected } from "./events.mjs";
import { state, openOrder, attachSession, meter } from "./ledger.mjs";

const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow" };
const json = (status, value = { ok: false }) => Response.json(value, { status, headers });
const redirect = location => new Response(null, { status: 303, headers: { ...headers, Location: location } });
const free = { meter: true, enforce: false, checkout: false, grant: null };
const checkoutPath = "/api/billing/checkout", portalPath = "/api/billing/portal";

async function identity(scope, subject) {
  const input = new TextEncoder().encode(scope + "\n" + subject);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", input));
  return "tv_" + btoa(String.fromCharCode(...digest)).replaceAll("+","-").replaceAll("/","_").slice(0,43);
}

function allowedFields(input) {
  if (!input || typeof input !== "object") return false;
  const allowed = input.action === "reserve" ? ["action","job","sku","cost","bucket","batch"] : ["action","job"];
  return Object.keys(input).every(k => allowed.includes(k)) && Object.keys(input).length === allowed.length;
}

export async function billing(request, env, adapter = {}) {
  const { pathname, origin, search } = new URL(request.url);
  const plans = pathname === "/api/plans";
  const readOnly = plans && request.method === "GET";
  const handoff = pathname === checkoutPath || pathname === portalPath;
  const cfg = config(env);
  if (search || (!plans && !handoff && pathname !== hookPath)) return json(404);
  if (!cfg) return readOnly ? json(200,free) : json(404);
  if (origin !== cfg.origin) return json(404);
  if (!readOnly && request.method !== "POST") return json(405);
  const media = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  try {
    if (pathname === hookPath) {
      if (media !== "application/json") return json(415);
      const status = await receive(env.DB,cfg,await read(request,64 * 1024),request.headers,adapter.verify,confirmed);
      return json(status, { ok: status === 200 });
    }
    // no-referrer can strip Origin on a native form navigation. Only accept
    // that browser case with same-origin Fetch Metadata, never cross-site.
    const sameSiteForm = handoff && request.headers.get("origin") === "null" &&
      request.headers.get("sec-fetch-site") === "same-origin" && request.headers.get("sec-fetch-mode") === "navigate";
    if (!readOnly && !originAllowed(request) && !sameSiteForm) return json(403);
    const user = await accountSession(request,env);
    if (!user?.google_sub || (cfg.mode === "test" && user.email.toLowerCase() !== env.TV_TEST_EMAIL.toLowerCase())) {
      if (!readOnly) return json(401);
      return json(200, cfg.mode === "test" ? free : { ...free, checkout: cfg.checkout, enforce: cfg.enforce });
    }
    const now = Date.now();
    const account = await identity(cfg.scope,user.google_sub);
    const s = await state(env.DB,cfg.scope,account,now);
    if (readOnly) return json(200, {
      meter: true, grant: s.grant ?? null, checkout: cfg.checkout, enforce: cfg.enforce,
      signedIn: true, manage: s.portal, status: s.status, pending: s.pending?.sku,
      blocked: !!s.blocked, test: cfg.mode === "test",
    });
    if (plans) {
      if (media !== "application/json") return json(415);
      const raw = await read(request,512);
      let input;
      try { input = JSON.parse(raw); } catch { return json(400); }
      if (!allowedFields(input)) return json(400);
      const ok = await meter(env.DB,s,now,input);
      if(ok && input.action==='complete' && cfg.mode==='prod' && s.grant) await used(request,env.DB,s.ref,s.grant.sku);
      return json(ok ? 200 : 409, { ok });
    }
    if (media !== "application/x-www-form-urlencoded") return json(415);
    const params = new URLSearchParams(await read(request,96));
    if (pathname === portalPath) {
      if (params.size !== 1 || params.get("action") !== "manage" || !s.portal) return json(403);
      const client = clientFor(cfg.merchant,env.TV_WAFFO_PRIVATE_KEY,cfg.mode,adapter.transport);
      return redirect(await portal(client,cfg,account));
    }
    const measure=params.getAll('measure').length===1?params.get('measure'):null;
    if(measure==='probe'||measure==='allow-v1') params.delete('measure');
    const sku = params.get("sku");
    if (!cfg.checkout || params.size !== 1 || !skus.includes(sku)) return json(400);
    const client = clientFor(cfg.merchant,env.TV_WAFFO_PRIVATE_KEY,cfg.mode,adapter.transport);
    if (s.grant || s.blocked || s.pending && s.pending.sku !== sku) return redirect("/pricing/?checkout=check");
    await verifyTarget(client,cfg,true);
    const order = await openOrder(env.DB,cfg,s,sku,Date.now());
    if (!order) return redirect("/pricing/?checkout=check");
    const session = await checkout(client,cfg,order);
    if (!await attachSession(env.DB,order,session)) return redirect("/pricing/?checkout=check");
    if(measure==='probe'||measure==='allow-v1') await started(request,env.DB,cfg,order,measure==='probe');
    return redirect(session.url);
  } catch (error) {
    if (error instanceof Rejected) return json(400);
    // No SDK errors or request bodies in logs, response bodies or redirect URLs.
    if (handoff) return redirect("/pricing/?checkout=unavailable");
    return json(503);
  }
}
