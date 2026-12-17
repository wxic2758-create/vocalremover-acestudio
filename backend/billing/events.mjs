import { verifyWebhook } from "@waffo/pancake-ts";
import { catalog } from "../../lib/plans/catalog.mjs";
import { cents, events, idIs } from "./pancake.mjs";

export class Rejected extends Error {}
const check = condition => { if (!condition) throw new Rejected(); };
const isPeriod = type => ["subscription.activated", "subscription.renewed",
  "subscription.recovered", "subscription.plan_changed"].includes(type);
const isCharge = type => type === "order.completed" || type === "subscription.payment_succeeded";

function instant(value, dateOnly = false) {
  check(typeof value === "string");
  const day = dateOnly && /^\d{4}-\d\d-\d\d$/.test(value);
  check(day || /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(value));
  const time = Date.parse(value);
  check(Number.isSafeInteger(time) && new Date(time).toISOString().slice(0, 10) === value.slice(0, 10));
  return time;
}

// Product prices are USD before tax. Do not mistake a trial, a promotion,
// a card check, or an amount from another currency for a paid term.
function total(price, expected) {
  const tax = cents(price?.taxAmount);
  const amount = cents(price?.total);
  check(cents(price?.subtotal) === expected && tax !== null && amount === expected + tax);
  if (price.discountAmount != null) check(cents(price.discountAmount) === 0);
  if (price.listTotal != null) check(cents(price.listTotal) === amount);
  return amount;
}

function normalize(event, order) {
  const { data: d, eventType: type, eventId: id } = event;
  const at = instant(event.timestamp);
  check(at <= Date.now() + 60_000 && at >= order.created - 120_000);
  check(!order.provider_id || order.provider_id === d.orderId);
  check(idIs(d.orderId, "ORD"));
  const fact = { at, payment: null, period: null, starts: null, ends: null, amount: null, caseId: null, status: null };

  const { sku, ref, product, account } = order;
  check(d.currency === catalog.currency && order.currency === d.currency && order.cents === catalog[sku]);
  const meta = d.orderMetadata;
  // Chargeback notifications may carry only the order/payment IDs. They
  // can hold an already-bound charge, never initiate a grant.
  const adjustment = type.startsWith("refund.") || type.startsWith("chargeback.");
  if (adjustment && order.provider_id) {
    if (d.orderMerchantExternalId != null) check(d.orderMerchantExternalId === ref);
    if (meta?.tvRef != null) check(meta.tvRef === ref);
    if (d.merchantProvidedBuyerIdentity != null) check(d.merchantProvidedBuyerIdentity === account);
  } else if (adjustment) {
    check(meta?.tvRef === ref && meta.tvSku === sku && meta.tvProduct === product);
    if (d.orderMerchantExternalId != null) check(d.orderMerchantExternalId === ref);
    if (d.merchantProvidedBuyerIdentity != null) check(d.merchantProvidedBuyerIdentity === account);
  } else {
    check(d.orderMerchantExternalId === ref && d.merchantProvidedBuyerIdentity === account &&
      meta?.tvRef === ref && meta.tvSku === sku && meta.tvProduct === product);
  }
  // Dashboard product metadata is optional. Our signed-session order
  // metadata and pinned product ID remain mandatory for every grant.
  if (d.productMetadata?.trackvocalSku != null) check(d.productMetadata.trackvocalSku === sku);
  if (d.productId != null) check(d.productId === product);
  if (d.billingPeriod != null) check(d.billingPeriod === sku && sku !== "pass");

  if (adjustment || isCharge(type)) {
    check(idIs(d.paymentId, "PAY"));
    fact.payment = d.paymentId;
  }
  if (type.startsWith("chargeback.")) {
    check(idIs(d.chargeback?.chargebackId, "CHB") && /^[A-Za-z0-9_ -]{1,64}$/.test(d.chargeback.status));
    fact.caseId = d.chargeback.chargebackId;
    fact.status = d.chargeback.status.toUpperCase();
  } else if (type.startsWith("refund.")) {
    check(idIs(id, "REF") && type === "refund." + d.refundStatus);
    if (type === "refund.succeeded") {
      // Only a confirmed partial refund may leave access intact. Missing
      // amounts or inconsistent originals hold this payment for review.
      const refunded = cents(d.refundedAmount);
      const charged = cents(d.originalChargedAmount);
      const expected = d.originalPayment == null ? null : total(d.originalPayment, order.cents);
      if (refunded > 0 && (d.originalChargedAmount == null || charged > 0) &&
          (charged == null || expected == null || charged === expected) &&
          (charged == null || refunded <= charged) && (expected == null || refunded <= expected))
        fact.amount = refunded;
    }
  } else if (isCharge(type)) {
    check(id === fact.payment && d.paymentStatus === "succeeded");
    check((type === "order.completed") === (sku === "pass"));
    fact.amount = total(d.listPrice, order.cents);
    check(cents(d.chargedAmount) === fact.amount);
    fact.starts = instant(d.paymentTimestamp);
    check(fact.starts >= order.created - 120_000 && fact.starts <= at + 60_000);
    // Delivery may lag. Only the initial payment uses the checkout expiry.
    if (sku === "pass" || d.periodNumber === 1) check(fact.starts < order.expires);
    if (sku === "pass") {
      check(d.orderStatus === "completed" && d.periodNumber == null);
      fact.ends = fact.starts + catalog.passDays * 86_400_000;
    } else {
      fact.period = d.periodNumber;
      check(Number.isSafeInteger(fact.period) && fact.period > 0);
    }
  } else {
    check(sku !== "pass" && d.billingPeriod === sku);
    if (isPeriod(type)) {
      check(d.orderStatus === "active");
      fact.amount = total(d.planPrice, order.cents);
      fact.period = d.periodNumber;
      check(Number.isSafeInteger(fact.period) && fact.period > 0);
      fact.starts = instant(d.currentPeriodStart, true);
      fact.ends = instant(d.currentPeriodEnd, true);
      const days = (fact.ends - fact.starts) / 86_400_000;
      check(sku === "monthly" ? days >= 28 && days <= 31 : days >= 365 && days <= 366);
    } else if (type === "subscription.canceling") {
      check(d.orderStatus === "canceling");
      fact.ends = instant(d.currentPeriodEnd, true);
    } else if (type === "subscription.canceled") {
      check(d.orderStatus === "canceled");
    } else if (type === "subscription.past_due") {
      check(d.orderStatus === "past_due");
    } else if (type === "subscription.uncanceled") {
      check(d.orderStatus === "active");
    }
  }
  return fact;
}

// The SDK uses the registered platform key for ONE configured environment.
// The isolated receiver also pseudonymizes identifiers after verification.
// Neither the verifier nor its key can be provided by an HTTP caller.
export async function receive(db, cfg, raw, headers, verify = verifyWebhook, confirmed) {
  let event;
  const signature = headers.get("x-waffo-signature");
  try {
    if (!/^t=\d{13},\s*v1=[A-Za-z0-9+/]+=*$/.test(signature)) return 401;
    event = await verify(raw, signature, { environment: cfg.mode, toleranceMs: 45 * 60_000, futureToleranceMs: 60_000 });
  } catch { return 401; }
  const { mode, storeId, data, eventType: type, eventId: id } = event ?? {};
  const headerType = headers.get("x-waffo-event");
  const headerMode = headers.get("x-environment");
  check(mode === cfg.mode && storeId === cfg.store && (!headerType || headerType === type) &&
    (!headerMode || headerMode === mode) && events.includes(type) && data && typeof id === "string" &&
    /^[\w.:-]{1,180}$/.test(id));
  const ref = data.orderMerchantExternalId ?? data.orderMetadata?.tvRef;
  const column = ref ? "ref" : "provider_id";
  const key = ref ?? data.orderId;
  check(typeof key === "string");
  const order = await db.prepare(`SELECT * FROM tv_orders WHERE scope=? AND ${column}=?`)
    .bind(cfg.scope, key).first();
  if (!order?.session_id) return 409; // e.g. callback beat the checkout response
  const f = normalize(event, order);
  // Conditional insert and binding commit together. Even opposite-order
  // concurrent deliveries cannot bind the same order to two subscriptions.
  const [insert] = await db.batch([
    db.prepare(`INSERT INTO tv_events(scope,ref,event_type,event_id,at_ms,payment,period_no,starts,ends,amount,case_id,case_status)
      SELECT scope,ref,?,?,?,?,?,?,?,?,?,? FROM tv_orders
      WHERE scope=? AND ref=? AND (provider_id IS NULL OR provider_id=?)
      ON CONFLICT(scope,event_type,event_id) DO NOTHING`)
      .bind(type,id,f.at,f.payment,f.period,f.starts,f.ends,f.amount,f.caseId,f.status,
        cfg.scope,order.ref,data.orderId),
    db.prepare(`UPDATE tv_orders SET provider_id=COALESCE(provider_id,?),pending=0
      WHERE scope=? AND ref=? AND (provider_id IS NULL OR provider_id=?)
        AND EXISTS (SELECT 1 FROM tv_events e WHERE e.scope=tv_orders.scope
          AND e.ref=tv_orders.ref AND e.event_type=? AND e.event_id=?)`)
      .bind(data.orderId,cfg.scope,order.ref,data.orderId,type,id),
  ]);
  if (!insert.meta.changes) {
    const prior = await db.prepare("SELECT ref FROM tv_events WHERE scope=? AND event_type=? AND event_id=?")
      .bind(cfg.scope,type,id).first();
    check(prior?.ref === order.ref);
  }
  if (confirmed) await confirmed(db,cfg,order,type,f.period);
  return 200;
}

export { isCharge, isPeriod };
