import { catalog } from "../../lib/plans/catalog.mjs";
import { isCharge, isPeriod } from "./events.mjs";
import { ttl } from "./pancake.mjs";

// Always derive monthly anniversaries from the original UTC anchor.
export function anniversary(start, offset) {
  const d = new Date(start);
  const target = d.getUTCMonth() + offset;
  const last = new Date(Date.UTC(d.getUTCFullYear(), target + 1, 0)).getUTCDate();
  return d.setUTCMonth(target, Math.min(d.getUTCDate(), last));
}

function reversed(charge, facts) {
  const cases = new Map();
  let refunded = 0;
  for (const f of facts) {
    if (f.payment !== charge.payment) continue;
    if (f.event_type === "refund.succeeded") refunded += f.amount ?? charge.amount;
    if (f.case_id) cases.set(f.case_id, f.case_status);
  }
  return refunded >= charge.amount ||
    [...cases.values()].some(status => !["WON","WITHDRAWN","SETTLED"].includes(status));
}

function project(order, facts, now) {
  // Provider creation time is stable across retries. Use deterministic ties,
  // never arrival order, for simultaneous lifecycle and chargeback updates.
  facts.sort((a,b) => a.at_ms - b.at_ms || a.event_type.localeCompare(b.event_type) ||
    a.event_id.localeCompare(b.event_id));
  const has = type => facts.some(f => f.event_type === type);
  const charges = facts.filter(f => isCharge(f.event_type));
  const portal = charges.length > 0 || facts.some(f => isPeriod(f.event_type));
  if (has("subscription.canceled")) return { portal, status: "ended" };
  if (!facts.length) return order.pending && order.expires > now ?
    { pending: order, status: "pending" } : { status: "expired" };
  const pass = order.sku === "pass";
  const periods = facts.filter(f => isPeriod(f.event_type));
  const renewal = facts.filter(f => ["subscription.canceling","subscription.uncanceled"].includes(f.event_type)).at(-1);
  const cancel = renewal?.event_type === "subscription.canceling";
  const due = facts.filter(f => f.event_type === "subscription.past_due" || isPeriod(f.event_type))
    .at(-1)?.event_type === "subscription.past_due";
  // Subscription receipts have no dates. A period alone (including a
  // scheduled plan change) cannot fund access. A later refund takes effect
  // even if it arrived before the corresponding charge.
  const terms = [];
  for (const charge of charges) {
    const term = pass ? charge : periods.find(f => f.period_no === charge.period_no &&
      f.amount === charge.amount && charge.starts < f.ends);
    if (term) terms.push({ charge, term });
  }
  const current = terms.filter(({term}) => term.starts <= now)
    .sort((a,b) => b.term.starts - a.term.starts || b.term.period_no - a.term.period_no)[0];
  if (!current) {
    if (due) return { portal, status: "past_due", blocked: true };
    if (!charges.length && (has("chargeback.filed") || has("refund.succeeded")))
      return { portal, status: "adjusted", blocked: true };
    return { portal, status: "confirming", blocked: true };
  }
  const { charge, term } = current;
  const ends = cancel ? Math.min(renewal.ends, term.ends) : term.ends;
  if (ends <= now) {
    const settling = !pass && (charges.some(c => c.period_no > term.period_no) ||
      periods.some(p => p.starts <= now && p.ends > now && p.period_no > term.period_no));
    if (settling) return { portal, status: "confirming", blocked: true };
    return { portal, status: due ? "past_due" : "ended", blocked: due };
  }
  if (reversed(charge, facts)) return { portal, status: "adjusted", blocked: !pass && !cancel };
  let bucket = term.starts, reset = ends;
  if (order.sku === "yearly") {
    for (let n = 1; n < 12; n++) {
      const next = anniversary(term.starts, n);
      if (next > now) { reset = Math.min(next, ends); break; }
      bucket = next;
    }
  }
  return { portal, status: due ? "past_due" : cancel ? "canceling" : "active",
    grant: { sku: order.sku, bucket, reset, ends, cap: pass ? catalog.passMinutes : catalog.proMinutes,
      renews: !pass && !cancel && !due },
    ref: order.ref, family: pass ? order.ref : "pro" };
}

// Account-level Pro buckets survive a change of order, SKU or anchor. If
// two windows overlap, an earlier debit or in-flight hold follows the user.
const used = `SELECT COALESCE(SUM(cost),0) AS used FROM tv_jobs
  WHERE scope=? AND account=? AND family=? AND reset_at>? AND bucket<?
  AND (status='done' OR (status='held' AND hold_until>?))`;
const usageArgs = (s, now) => [s.scope,s.account,s.family,s.grant.bucket,s.grant.reset,now];

// Every valid webhook appends a row. Require the same watermark inside the
// write statement, so a refund between read and reserve invalidates the quote.
const unchanged = `NOT EXISTS (SELECT 1 FROM tv_events e JOIN tv_orders o
  ON e.scope=o.scope AND e.ref=o.ref WHERE o.scope=? AND o.account=? AND e.seq>?)`;
const watermark = s => [s.scope,s.account,s.seq];

export async function state(db, scope, account, now) {
  const { results } = await db.prepare(`SELECT o.*, e.seq,e.event_type,e.event_id,e.at_ms,e.payment,
    e.period_no,e.starts,e.ends,e.amount,e.case_id,e.case_status FROM tv_orders o
    LEFT JOIN tv_events e ON o.scope=e.scope AND o.ref=e.ref
    WHERE o.scope=? AND o.account=? ORDER BY o.created DESC,o.ref`).bind(scope,account).all();
  const groups = new Map();
  let seq = 0;
  for (const row of results) {
    if (!groups.has(row.ref)) groups.set(row.ref, { order: row, facts: [] });
    if (row.seq) {
      groups.get(row.ref).facts.push(row);
      seq = Math.max(seq,row.seq);
    }
  }
  const orders = [...groups.values()].map(({order,facts}) => project(order,facts,now));
  const current = orders.find(o => o.grant) ?? orders.find(o => o.pending || o.blocked) ?? orders[0];
  const s = { scope, account, seq, status: "free", ...current, portal: orders.some(o => o.portal) };
  if (s.grant) {
    const row = await db.prepare(used).bind(...usageArgs(s, now)).first();
    s.grant.remaining = Math.max(0, s.grant.cap - row.used);
  }
  return s;
}

export async function openOrder(db, cfg, s, sku, now) {
  if (s.grant || s.blocked) return null;
  const { scope, account } = s;
  const ref = crypto.randomUUID();
  // Same account + concurrent double-clicks share one order and one gateway
  // idempotency key. A different plan waits for that checkout to expire.
  await db.batch([
    db.prepare("UPDATE tv_orders SET pending=0 WHERE scope=? AND account=? AND pending=1 AND expires<=?")
      .bind(scope,account,now),
    db.prepare(`INSERT INTO tv_orders(scope,ref,account,sku,product,cents,currency,created,expires)
      SELECT ?,?,?,?,?,?,?,?,? WHERE ${unchanged} ON CONFLICT DO NOTHING`)
      .bind(scope,ref,account,sku,cfg.products[sku],catalog[sku],catalog.currency,now,
        now + (ttl + 120) * 1000,...watermark(s)),
  ]);
  return db.prepare(`SELECT * FROM tv_orders WHERE scope=? AND account=? AND pending=1 AND sku=?
    AND product=? AND cents=? AND currency=? AND expires>? AND ${unchanged}`)
    .bind(scope,account,sku,cfg.products[sku],catalog[sku],catalog.currency,now,...watermark(s)).first();
}

export async function attachSession(db, order, session) {
  const result = await db.prepare(`UPDATE tv_orders SET session_id=?,expires=?
    WHERE scope=? AND ref=? AND pending=1 AND (session_id IS NULL OR session_id=?)`)
    .bind(session.id,session.expires,order.scope,order.ref,session.id);
  return (await result.run()).meta.changes === 1;
}

const hold = 10 * 60_000;
export async function meter(db, s, now, input) {
  const { action, job } = input;
  if (typeof job !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(job)) return false;
  const { scope, account, grant } = s;
  const key = [scope,account,job];
  if (action === "release") {
    await db.prepare(`UPDATE tv_jobs SET status='released' WHERE scope=? AND account=? AND job=? AND status='held'`)
      .bind(...key).run();
    return true;
  }
  if (action === "complete" && await db.prepare(
    "SELECT 1 FROM tv_jobs WHERE scope=? AND account=? AND job=? AND status='done'").bind(...key).first()) return true;
  if (!grant) return false;
  const until = Math.min(grant.reset, now + hold);
  if (action === "reserve") {
    const { sku, bucket, batch, cost } = input;
    if (sku !== grant.sku || bucket !== grant.bucket || typeof batch !== "boolean" ||
        !Number.isInteger(cost) || cost < 0 || cost > 5) return false;
    const result = await db.prepare(`INSERT INTO tv_jobs
      (scope,job,account,family,ref,bucket,reset_at,cost,batch,status,hold_until)
      SELECT ?,?,?,?,?,?,?,?,?,'held',? WHERE ${unchanged} AND (${used})+?<=?
      ON CONFLICT DO NOTHING`).bind(scope,job,account,s.family,s.ref,bucket,grant.reset,cost,+batch,until,
        ...watermark(s),...usageArgs(s,now),cost,grant.cap).run();
    return result.meta.changes === 1;
  }
  if (action !== "extend" && action !== "complete") return false;
  const result = await db.prepare(`UPDATE tv_jobs SET status=?,hold_until=?
    WHERE scope=? AND account=? AND job=? AND ref=? AND bucket=? AND status='held'
    AND hold_until>? AND ${unchanged}`)
    .bind(action === "complete" ? "done" : "held",until,...key,s.ref,grant.bucket,now,...watermark(s)).run();
  return result.meta.changes === 1;
}
