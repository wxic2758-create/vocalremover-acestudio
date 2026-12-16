import { WaffoPancake } from "@waffo/pancake-ts";
import { catalog } from "../../lib/plans/catalog.mjs";

export const skus = ["pass", "monthly", "yearly"];
export const names = {
  pass: "TrackVocal Rehearsal Pass",
  monthly: "TrackVocal Pro Monthly",
  yearly: "TrackVocal Pro Yearly",
};
export const events = [
  "order.completed",
  "subscription.payment_succeeded", "subscription.activated", "subscription.renewed",
  "subscription.canceling", "subscription.uncanceled", "subscription.canceled",
  "subscription.past_due", "subscription.recovered", "subscription.plan_changed",
  "subscription.plan_change_scheduled", "subscription.plan_change_failed",
  "refund.succeeded", "refund.failed", "chargeback.filed", "chargeback.updated",
];
// Reserved, unroutable origin used only by the local checkout harness.
export const testOrigin = "https://trackvocal-lab.invalid";
export const liveOrigin = "https://trackvocal.com";
export const hookPath = "/api/billing/waffo";
export const ttl = 1800;
export const idIs = (value, prefix) => typeof value === "string" &&
  value.startsWith(prefix + "_") && /^[A-Z]{2,5}_[A-Za-z0-9]{22}$/.test(value);
export function cents(value) {
  if (typeof value !== "string" || !/^\d{1,8}(\.\d{1,2}0*)?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  return Number(whole) * 100 + Number((fraction + "00").slice(0, 2));
}

export function config(env) {
  const mode = env.TV_WAFFO_MODE;
  const origin = mode === "prod" ? liveOrigin : testOrigin;
  const store = env.TV_WAFFO_STORE;
  const merchant = env.TV_WAFFO_MERCHANT;
  const products = { pass: env.TV_WAFFO_PASS, monthly: env.TV_WAFFO_MONTHLY, yearly: env.TV_WAFFO_YEARLY };
  if (!env.DB || !["prod", "test"].includes(mode) || env.NEXT_PUBLIC_SITE_URL !== origin ||
      (mode === "prod" ? env.SHIPSITE_ENVIRONMENT !== "production" :
        env.SHIPSITE_ENVIRONMENT !== "billing-test" || !env.TV_TEST_EMAIL) ||
      !idIs(store, "STO") || !idIs(merchant, "MER") ||
      !skus.every(sku => idIs(products[sku], "PROD")) || new Set(Object.values(products)).size !== 3) return null;
  const checkout = env.TV_WAFFO_CHECKOUT === "enabled" && !!env.TV_WAFFO_PRIVATE_KEY &&
    (mode === "test" || env.TV_WAFFO_RELEASE === "approved-and-tested");
  return {
    store, merchant, products, mode, origin, scope: `trackvocal/${mode}/${merchant}/${store}`,
    checkout, enforce: checkout && env.TV_WAFFO_LIMITS === "enabled",
  };
}

// API key environment comes from the gateway, not X-Environment. Do the same
// read-before-write identity check as the official CLI. Never follow redirects.
export function clientFor(merchantId, privateKey, mode, transport = fetch) {
  return new WaffoPancake({
    merchantId, privateKey,
    fetch: async (url, init) => {
      const response = await transport(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(8000) });
      if (!response.ok || response.headers.get("x-waffo-environment") !== mode)
        throw Error("Unverified gateway response");
      return response;
    },
  });
}

export async function query(client, query, variables = {}) {
  const result = await client.graphql.query({ query, variables });
  if (result.errors?.length || !result.data) throw Error("Verification unavailable");
  return result.data;
}

export function productDefinition(sku, storeId) {
  return {
    name: names[sku], storeId, metadata: { trackvocalSku: sku },
    prices: { USD: { amount: (catalog[sku] / 100).toFixed(2), taxCategory: "saas" } },
    ...(sku === "pass" ? {} : { billingPeriod: sku }),
  };
}

export function validProduct(sku, product) {
  const price = product?.prices?.[0];
  return product?.name === names[sku] && product.status === "active" &&
    (product.metadata?.trackvocalSku == null || product.metadata.trackvocalSku === sku) && !product.metadata?.trialDays &&
    product.prices.length === 1 && price?.currency === catalog.currency &&
    cents(price.priceInfo?.amount) === catalog[sku] && price.priceInfo.taxCategory === "saas" &&
    (sku === "pass" ? !product.billingPeriod : product.billingPeriod === sku);
}

export function validStore(store, mode) {
  return store?.name === "TrackVocal" && store.status === "active" &&
    /^https:\/\/trackvocal\.com\/?$/.test(store.website) && (mode === "test" || store.prodEnabled === true);
}

export async function inspect(client, storeId, full = true) {
  return query(client, `query TrackVocal($store: String!) {
    me { id }
    store(id: $store) {
      id name website status prodEnabled
      ${full ? `onetimeProducts { id name status metadata prices { currency priceInfo { amount taxCategory } } }
      subscriptionProducts { id name status metadata billingPeriod prices { currency priceInfo { amount taxCategory } } }
      storeWebhooks { channel url events testMode }` : ""}
    }
  }`, { store: storeId });
}

export function webhookFor(mode) {
  return { channel: "http", testMode: mode === "test", url: (mode === "test" ? testOrigin : liveOrigin) + hookPath, events };
}
export function matchesHook(hook, expected) {
  return hook.channel === expected.channel && hook.testMode === expected.testMode && hook.url === expected.url &&
    Array.isArray(hook.events) && expected.events.every(type => hook.events.includes(type));
}

export async function verifyTarget(client, cfg, full) {
  const { me, store } = await inspect(client, cfg.store, full);
  if (me?.id !== cfg.merchant || store?.id !== cfg.store || !validStore(store, cfg.mode))
    throw Error("Unexpected merchant or store");
  if (!full) return;
  const hook = webhookFor(cfg.mode);
  if (!store.storeWebhooks.some(h => matchesHook(h, hook))) throw Error("Incomplete webhook");
  for (const sku of skus) {
    const items = sku === "pass" ? store.onetimeProducts : store.subscriptionProducts;
    if (!validProduct(sku, items.find(item => item.id === cfg.products[sku]))) throw Error("Unexpected product");
  }
}

function destination(value) {
  const url = new URL(value);
  if (!["https://pancake.waffo.ai", "https://checkout.waffo.ai"].includes(url.origin) ||
      url.username || url.password || !/^#token=[^&\s]+$/.test(url.hash)) throw Error("Invalid destination");
  return url;
}

export async function checkout(client, cfg, order) {
  const { sku, product, ref, account } = order;
  if (product !== cfg.products[sku]) throw Error("Catalog changed");
  const options = {
    productId: product, currency: catalog.currency, buyerIdentity: account,
    orderMerchantExternalId: ref, metadata: { tvRef: ref, tvProduct: product, tvSku: sku },
    expiresInSeconds: ttl,
    ...(cfg.mode==="test" && cfg.origin===null ? {} : {successUrl: cfg.origin + "/pricing/?checkout=return"}),
    allowPromotionCodes: false, ...(sku === "pass" ? {} : { withTrial: false }),
    priceSnapshot: { ...productDefinition(sku, cfg.store).prices.USD, taxIncluded: false },
  };
  const session = await client.checkout.authenticated.create(options, { idempotencyKey: ref });
  const url = destination(session.checkoutUrl);
  const expires = Date.parse(session.expiresAt);
  if (!session.token || !/^cs_[0-9a-f-]{36}$/i.test(session.sessionId) ||
      !url.pathname.endsWith("/" + session.sessionId) || !Number.isFinite(expires) ||
      expires <= Date.now() || expires > order.created + (ttl + 120) * 1000) throw Error("Invalid session");
  if (cfg.mode === "test") url.searchParams.set("test", "true");
  else if (url.searchParams.has("test")) throw Error("Unexpected environment");
  return { id: session.sessionId, expires, url: url.href };
}

export async function portal(client, cfg, account) {
  await verifyTarget(client, cfg, false);
  const result = await client.auth.createCustomerPortalLink({ storeId: cfg.store, buyerIdentity: account });
  return destination(result.portalUrl).href;
}
