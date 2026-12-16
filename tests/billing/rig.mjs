// In-memory simulation. No .env, Cloudflare account, browser profile or
// real Waffo host is used. The SDK still signs every outbound request.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { createHash, generateKeyPairSync, randomBytes, sign, verify } from "node:crypto";
import { verifyWebhook } from "@waffo/pancake-ts";
import { billing } from "../../backend/billing/index.mjs";
import { anniversary } from "../../backend/billing/ledger.mjs";
import { testOrigin, webhookFor, productDefinition, config, skus, hookPath } from "../../backend/billing/pancake.mjs";

const keyPair = () => generateKeyPairSync("rsa", { modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const api = keyPair(), hook = keyPair();
export const localWebhookKey = hook.publicKey;
export function signed(evt, {stamp=Date.now(), tamper=false, wrongKey=false, extra={}}={}) {
  const raw = JSON.stringify(evt);
  const signature = sign("RSA-SHA256",Buffer.from(stamp+"."+raw),wrongKey ? api.privateKey : hook.privateKey);
  return { method:"POST", body:raw+(tamper?" ":""),headers:{"content-type":"application/json",
    "x-waffo-event":evt.eventType,"x-waffo-signature":"t="+stamp+",v1="+signature.toString("base64"),...extra} };
}
const hash = value => createHash("sha256").update(value);
export const id = prefix => prefix + "_" + randomBytes(16).toString("hex").slice(0,22);
const iso = n => new Date(n).toISOString();
const date = n => iso(n).slice(0,10);

export function database() {
  const sql = new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys=ON");
  for (const migration of ["0001_contact","0002_auth","0003_trackvocal_billing"])
    sql.exec(readFileSync(new URL("../../migrations/" + migration + ".sql", import.meta.url), "utf8"));
  return {
    sql,
    prepare(query) {
      const stmt = sql.prepare(query);
      return { bind: (...args) => ({
        first: () => stmt.get(...args) ?? null,
        all: () => ({ results: stmt.all(...args) }),
        run: () => ({ meta: stmt.run(...args) }),
      }) };
    },
    batch(statements) {
      sql.exec("BEGIN IMMEDIATE");
      try {
        const result = statements.map(s => s.run());
        sql.exec("COMMIT");
        return result;
      } catch (e) { sql.exec("ROLLBACK"); throw e; }
    },
  };
}

export function login(env, sub = crypto.randomUUID(), email = env.TV_TEST_EMAIL) {
  const token = randomBytes(32).toString("base64url");
  const now = Math.floor(Date.now()/1000);
  env.DB.sql.prepare("INSERT INTO auth_sessions VALUES (?,?,?,?,?)")
    .run(hash(token).digest("base64url"),sub,email,now,now+7200);
  return "__Host-tv_session=" + token;
}

export function rig() {
  const env = {
    DB: database(), TV_WAFFO_MODE: "test", SHIPSITE_ENVIRONMENT: "billing-test",
    NEXT_PUBLIC_SITE_URL: testOrigin, TV_TEST_EMAIL: "local-only@example.invalid",
    TV_WAFFO_MERCHANT: id("MER"), TV_WAFFO_PRIVATE_KEY: api.privateKey, TV_WAFFO_STORE: id("STO"),
    TV_WAFFO_PASS: id("PROD"), TV_WAFFO_MONTHLY: id("PROD"), TV_WAFFO_YEARLY: id("PROD"),
    TV_WAFFO_CHECKOUT: "enabled", TV_WAFFO_LIMITS: "enabled",
  };
  const cfg = config(env), sql = env.DB.sql, sessions = new Map(), requests = [];
  const product = sku => {
    const row = productDefinition(sku,cfg.store);
    return { ...row, id: cfg.products[sku], status: "active", prices: [{ currency: "USD", priceInfo: row.prices.USD }] };
  };
  const store = { id: cfg.store, name: "TrackVocal", website: "https://trackvocal.com/", status: "active",
    prodEnabled: false, storeWebhooks: [webhookFor("test")],
    onetimeProducts: [product("pass")], subscriptionProducts: skus.slice(1).map(product) };
  const gateway = { mode: "test", store, merchant: cfg.merchant, checks: 0, receipts: 0 };
  const adapter = {
    verify: (raw, header, options) => verifyWebhook(raw,header,{ ...options, publicKey: hook.publicKey }),
    async transport(url, init) {
      const { origin, pathname } = new URL(url);
      const h = new Headers(init.headers);
      const timestamp = h.get("x-timestamp");
      const canonical = ["POST",pathname,timestamp,hash(init.body).digest("base64")].join("\n");
      if (origin !== "https://api.waffo.ai" || init.method !== "POST" ||
          h.get("x-merchant-id") !== cfg.merchant || Math.abs(Date.now()/1000 - Number(timestamp)) > 60 ||
          !verify("RSA-SHA256",Buffer.from(canonical),api.publicKey,Buffer.from(h.get("x-signature"),"base64")))
        throw Error("Request signature rejected");
      gateway.checks++;
      const body = JSON.parse(init.body);
      const result = data => Response.json({ data }, { headers: { "x-waffo-environment": gateway.mode } });
      if (pathname === "/v1/graphql") return result({ me: { id: gateway.merchant }, store: gateway.store });
      if (pathname === "/v1/actions/auth/issue-session-token") {
        if (!body.buyerIdentity || (body.purpose === "portal" ? body.storeId !== cfg.store :
            !Object.values(cfg.products).includes(body.productId))) throw Error("Wrong buyer scope");
        requests.push(body);
        return result({ token: randomBytes(24).toString("base64url"), expiresAt: iso(Date.now()+60_000),
          ...(body.purpose === "portal" ? { portalUrl: "https://pancake.waffo.ai/consumer/portal" } : {}) });
      }
      if (pathname !== "/v1/actions/checkout/create-session") throw Error("Unexpected SDK operation");
      const key = h.get("x-idempotency-key");
      if (!key || key !== body.orderMerchantExternalId) throw Error("Missing idempotency");
      if (!sessions.has(key)) {
        const sessionId = "cs_" + crypto.randomUUID();
        sessions.set(key, { sessionId, expiresAt: iso(Date.now()+body.expiresInSeconds*1000),
          checkoutUrl: "https://pancake.waffo.ai/store/trackvocal/checkout/" + sessionId });
        requests.push(body);
      }
      return result(sessions.get(key));
    },
  };
  const cookie = login(env);
  const call = (path, body, auth = cookie, headers = {}) => billing(new Request(testOrigin + path, {
    method: body == null ? "GET" : "POST",
    headers: { Origin: testOrigin, Cookie: auth, ...headers }, body,
  }),env,adapter);
  const read = async auth => (await call("/api/plans",null,auth)).json();
  const post = (data, auth) => call("/api/plans",JSON.stringify(data),auth,{"content-type":"application/json"});
  const form = (action, data, auth, headers) => call("/api/billing/"+action,new URLSearchParams(data),auth,headers);
  const buy = (sku, auth) => form("checkout",{sku},auth);
  function order(ref) {
    return ref ? sql.prepare("SELECT * FROM tv_orders WHERE ref=?").get(ref) :
      sql.prepare("SELECT * FROM tv_orders ORDER BY rowid DESC LIMIT 1").get();
  }
  function event(type, opts = {}) {
    const row = opts.order ?? order();
    const orderId = opts.orderId ?? row.provider_id ?? id("ORD");
    const paymentId = opts.paymentId ?? id("PAY");
    const at = opts.at ?? Date.now();
    const amount = (row.cents/100).toFixed(2);
    const price = { subtotal: amount, taxAmount:"0.00", total:amount, listTotal:amount, discountAmount:"0.00" };
    const n = opts.period ?? 1;
    const body = {
      orderId, orderMerchantExternalId: row.ref, merchantProvidedBuyerIdentity: row.account,
      orderMetadata: { tvRef: row.ref, tvSku: row.sku, tvProduct: row.product },
      productMetadata: { trackvocalSku: row.sku }, currency: "USD",
    };
    let eventId = crypto.randomUUID();
    if (type.startsWith("checkout.")) {
      eventId = row.session_id;
      for (const key of Object.keys(body)) delete body[key];
      Object.assign(body,{ sessionId: eventId, status:type.split(".")[1], orderId: type.endsWith("expired") ? null : orderId });
    } else if (type.startsWith("refund.")) {
      eventId = id("REF");
      Object.assign(body,{ paymentId, refundStatus:type.split(".")[1], refundedAmount:amount,
        originalChargedAmount:amount, originalPayment:price });
    } else if (type.startsWith("chargeback.")) {
      const chargebackId = opts.caseId ?? id("CHB");
      eventId = chargebackId + (type.endsWith("updated") ? "-" + iso(at) : "");
      Object.assign(body,{ paymentId, chargeback: { chargebackId, status:opts.status ?? "ACTION_REQUIRED" } });
    } else if (type === "order.completed" || type === "subscription.payment_succeeded") {
      eventId = paymentId;
      Object.assign(body,{ paymentId, paymentStatus:"succeeded", chargedAmount:amount,
        paymentTimestamp:iso(opts.paidAt ?? at), listPrice:price },
        row.sku === "pass" ? { orderStatus:"completed" } : { periodNumber:n });
    } else {
      const kind = type.split(".")[1];
      const start = opts.start ?? Date.parse(date(at));
      const end = opts.end ?? anniversary(start,row.sku === "yearly" ? 12 : 1);
      eventId = ["activated","canceled","plan_changed","plan_change_scheduled","plan_change_failed"].includes(kind) ?
        orderId : orderId+"-"+iso(at);
      Object.assign(body,{ orderStatus:["past_due","canceling","canceled"].includes(kind)?kind:"active",
        billingPeriod:row.sku, periodNumber:n, planPrice:price, currentPeriodStart:date(start), currentPeriodEnd:date(end) });
    }
    return { eventType:type,eventId,id:eventId,timestamp:iso(at),mode:"test",storeId:cfg.store,data:body };
  }
  async function deliver(evt, opts) {
    const { body, headers } = signed(evt,opts);
    const res = await call(hookPath,body,"",headers);
    if (res.ok) gateway.receipts++;
    return res.status;
  }
  return { env, cfg, sql, sessions, gateway, adapter, requests, cookie, call, read, post, form, buy, order, event, deliver };
}
