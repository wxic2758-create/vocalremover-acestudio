"use client";

import { consented } from "../../../lib/conversion";
import { useEffect, useRef, useState } from "react";
import { catalog as c, saving, usd } from "../../../lib/plans/catalog.mjs";
import type { Access } from "../../../lib/plans/access";
import {
  buildGoogleCheckoutStartHref,
  canAutoCheckout,
  hasSessionHintCookie,
  parseAutoCheckoutSku,
  stripAutoCheckoutParam,
  submitCheckoutForm,
  yearlyDiscountPercent,
  yearlyMonthlyCents,
  type PlanSku,
} from "../../../lib/plans/autocheckout";
import { useAccess } from "./useAccess";
import { Icon } from "../Icons";

const time = (ms: number) => new Date(ms).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });

function Action({
  state,
  sku,
  studio,
  loading,
  primary,
  redirecting,
}: {
  state: Access;
  sku: PlanSku;
  studio: boolean;
  loading: boolean;
  primary: boolean;
  redirecting: boolean;
}) {
  const label = sku === "pass" ? "Get 7-Day Pass" : "Get Pro";
  const ctaClass = primary ? "cta plan-cta-primary" : "cta plan-cta-secondary";

  if (state.grant) {
    const current = sku === state.grant.sku;
    return (
      <div className="plan-action-slot">
        <strong className={current ? "plan-later plan-current" : "plan-later"}>
          {current ? "Current plan" : "Available after this plan ends"}
        </strong>
      </div>
    );
  }

  if (redirecting) {
    return (
      <div className="plan-action-slot">
        <button className={ctaClass} type="button" disabled>
          Redirecting to secure checkout…
        </button>
        <p className="plan-trust">Opening Waffo hosted checkout · Audio stays on your device</p>
      </div>
    );
  }

  if (!loading && !state.checkout) {
    return (
      <div className="plan-action-slot">
        <strong className="plan-later">Not on sale</strong>
      </div>
    );
  }

  if (loading || !state.signedIn) {
    return (
      <div className="plan-action-slot">
        <a
          data-count-buy={sku}
          className={ctaClass}
          href={buildGoogleCheckoutStartHref(sku)}
          target={studio ? "_blank" : undefined}
          rel="noopener nofollow"
        >
          {label}
          <Icon name="arrow" size={18} />
        </a>
        <p className="plan-trust">Continue with Google · Audio stays on your device</p>
      </div>
    );
  }

  if (state.blocked || (state.pending && state.pending !== sku)) {
    return (
      <div className="plan-action-slot">
        <span className="plan-later">Check your existing order first</span>
      </div>
    );
  }

  return (
    <div className="plan-action-slot">
      <form
        onSubmit={(e) => {
          const measurement = e.currentTarget.querySelector<HTMLInputElement>('[name="measure"]');
          if (measurement) {
            measurement.disabled = !consented();
            measurement.value = navigator.webdriver ? "probe" : "allow-v1";
          }
        }}
        action="/api/billing/checkout"
        method="post"
        target={studio ? "_blank" : "_self"}
        rel="noopener"
      >
        <input type="hidden" name="measure" disabled />
        <input type="hidden" name="sku" value={sku} />
        <button data-count-buy={sku} className={ctaClass} type="submit">
          {state.pending === sku ? "Resume checkout" : label}
          <Icon name="arrow" size={18} />
        </button>
      </form>
      <p className="plan-trust">Checkout opens with Waffo · Audio stays on your device</p>
    </div>
  );
}

function OrderStatus({
  state,
  loading,
  redirecting,
}: {
  state: Access;
  loading: boolean;
  redirecting: boolean;
}) {
  const [returning, setReturning] = useState("");
  useEffect(() => {
    const url = new URL(window.location.href);
    const code = url.searchParams.get("checkout");
    if (!code) return;
    setReturning(code);
    url.searchParams.delete("checkout");
    history.replaceState(history.state, "", url.pathname + url.search + url.hash);
  }, []);

  if (redirecting) {
    return (
      <div className="billing-status billing-status-redirect">
        <div role="status">
          <p>
            <strong>Redirecting to secure checkout…</strong> Opening Waffo hosted checkout for your selected plan.
          </p>
        </div>
      </div>
    );
  }

  const { grant, status } = state;
  const closedNote =
    !loading && !state.offline && !state.checkout
      ? state.enforce
        ? "Daily limits are active. Existing WAVs stay available in your session."
        : "Paid plans aren’t on sale. Daily limits are off and single-song high quality is still free."
      : "";
  const testNote = !loading && state.checkout && state.test ? "Test checkout only. No real payments." : "";

  const message = state.offline
    ? "Plan check unavailable. Your existing downloads still work."
    : returning === "unavailable"
      ? "Couldn’t open billing. Check your plan before retrying."
      : status === "past_due"
        ? "Renewal payment failed. Check billing before paying again."
        : status === "adjusted"
          ? "Access paused after a refund or payment dispute. Contact support with any questions."
          : status === "pending" || status === "confirming"
            ? "Awaiting payment confirmation. Your plan will update here automatically."
            : status === "expired"
              ? "Checkout expired. You can start again."
              : status === "ended"
                ? "Your plan has ended. Existing downloads stay available."
                : !grant && returning
                  ? "No active purchase confirmed. Sign in with the original account to check."
                  : closedNote || testNote;

  if (!message && !grant && !state.manage) return null;

  return (
    <div className="billing-status">
      <div role="status">
        {message && <p>{message}</p>}
        {grant && (
          <p>
            <strong>{grant.sku === "pass" ? "Rehearsal Pass" : "Pro · " + grant.sku}</strong>
            {" · " + grant.remaining + " of " + grant.cap + " high-quality minutes left"}
            {grant.reset < grant.ends && " · Minutes reset " + time(grant.reset)}
            {" · " + (grant.renews ? "Renews " : "Ends ") + time(grant.ends)}
          </p>
        )}
      </div>
      {state.manage && (
        <form action="/api/billing/portal" method="post" target="_blank" rel="noopener">
          <input type="hidden" name="action" value="manage" />
          <button className="flat" type="submit">
            Manage billing
          </button>
        </form>
      )}
    </div>
  );
}

export function Plans({
  back,
  access,
  modal = false,
}: {
  back?: () => void;
  access?: Access;
  modal?: boolean;
}) {
  const { view, ready } = useAccess(!access);
  const state = access ?? view;
  const loading = !access && !ready;
  const [annual, setAnnual] = useState(true);
  const [redirecting, setRedirecting] = useState(false);
  const autoHandled = useRef(false);

  useEffect(() => {
    const selected = state.grant?.sku ?? state.pending;
    if (selected && selected !== "pass") setAnnual(selected === "yearly");
  }, [state.grant?.sku, state.pending]);

  useEffect(() => {
    if (modal) return;
    const sku = parseAutoCheckoutSku(window.location.search);
    if (sku === "monthly") setAnnual(false);
    else if (sku === "yearly") setAnnual(true);
    if (sku && hasSessionHintCookie()) {
      setRedirecting(true);
    }
    const onPageShow = () => setRedirecting(false);
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, [modal]);

  useEffect(() => {
    if (modal || loading || autoHandled.current) return;
    const { nextUrl, changed, sku } = stripAutoCheckoutParam(window.location.href);
    if (!changed) return;
    autoHandled.current = true;
    window.history.replaceState(window.history.state, "", nextUrl);
    if (canAutoCheckout(state, sku)) {
      setRedirecting(true);
      const measure = consented() ? (navigator.webdriver ? "probe" : "allow-v1") : null;
      submitCheckoutForm(sku, measure);
    } else {
      setRedirecting(false);
    }
  }, [modal, loading, state]);

  const yearlyTotal = usd(c.yearly);
  const monthlyPrice = usd(c.monthly);
  const yearlyMonthly = usd(yearlyMonthlyCents(c.yearly));
  const discountPct = yearlyDiscountPercent(c.monthly, c.yearly);
  const proSku: PlanSku = annual ? "yearly" : "monthly";

  const freeCard = (
    <article className="vocal-plan vocal-plan-free" key="Free">
      <div className="plan-card-top">
        <span className="plan-kicker">Always free</span>
      </div>
      <h2>
        <Icon name="music" size={20} />
        Free
      </h2>
      <p className="plan-intro">Try any song or practice a verse.</p>
      <div className="plan-price">
        <strong>$0</strong>
        <span className="plan-unit">forever</span>
      </div>
      <p className="plan-billing-note">
        {state.enforce
          ? "No account or card. Resets at midnight in this browser."
          : "No daily cap · No account or card required."}
      </p>
      <ul>
        <li>
          <Icon name="check" size={16} />
          {state.enforce ? c.daily + " standard splits per local day" : "Unlimited standard splits on your device"}
        </li>
        <li>
          <Icon name="check" size={16} />
          Full vocal, backing &amp; mix WAVs
        </li>
        <li>
          <Icon name="check" size={16} />
          Loops, pitch &amp; vocal enhancer included
        </li>
      </ul>
      <div className="plan-action-slot">
        {back ? (
          <button className="flat plan-free-cta" type="button" onClick={back}>
            Back to studio <Icon name="arrow" size={18} />
          </button>
        ) : (
          <a className="flat plan-free-cta" href="/#tool">
            Split a song free <Icon name="arrow" size={18} />
          </a>
        )}
        <p className="plan-trust">No account required · Runs locally in your browser</p>
      </div>
    </article>
  );

  const passCard = (
    <article data-count-offer="pass" className="vocal-plan vocal-plan-pass" key="Rehearsal Pass">
      <div className="plan-card-top">
        <span className="plan-kicker">One-time · 7 days</span>
      </div>
      <h2>
        <Icon name="mic" size={20} />
        Rehearsal Pass
      </h2>
      <p className="plan-intro">For a show or weekend of rehearsal.</p>
      <div className="plan-price">
        <strong>{usd(c.pass)}</strong>
        <span className="plan-unit">once</span>
      </div>
      <p className="plan-billing-note">
        One payment · No renewal · Expires after {c.passDays} days.
      </p>
      <ul>
        <li>
          <Icon name="check" size={16} />
          {c.passMinutes} high-quality minutes over {c.passDays} days
        </li>
        <li>
          <Icon name="check" size={16} />
          Standard splits without a daily cap
        </li>
        <li>
          <Icon name="check" size={16} />
          Queue up to {c.batch} songs at a time
        </li>
        <li>
          <Icon name="check" size={16} />
          Full studio WAVs · No subscription
        </li>
      </ul>
      <Action
        state={state}
        sku="pass"
        studio={!!back}
        loading={loading}
        primary={false}
        redirecting={redirecting}
      />
    </article>
  );

  const proCard = (
    <article data-count-offer={proSku} className="vocal-plan vocal-plan-pro" key="Pro">
      <div className="plan-card-top plan-card-top-pro">
        <span className="plan-badge">Most Popular</span>
        <div role="group" aria-label="Pro billing period" className="plan-toggle">
          <button type="button" aria-pressed={!annual} onClick={() => setAnnual(false)}>
            Monthly
          </button>
          <button type="button" aria-pressed={annual} onClick={() => setAnnual(true)}>
            Yearly <span>-{discountPct}%</span>
          </button>
        </div>
      </div>
      <h2>
        <Icon name="wave" size={20} />
        Pro
      </h2>
      <p className="plan-intro">For a regular rehearsal &amp; studio schedule.</p>
      <div className="plan-price" aria-live="polite">
        <strong>{annual ? yearlyMonthly : monthlyPrice}</strong>
        <span className="plan-unit">/ mo</span>
      </div>
      <p className="plan-billing-note" aria-live="polite">
        {annual
          ? `${yearlyTotal} billed yearly · Save ${usd(saving)} · Cancel anytime`
          : "Billed monthly · Cancel anytime"}
      </p>
      <ul>
        <li>
          <Icon name="check" size={16} />
          {c.proMinutes} high-quality minutes every month
        </li>
        <li>
          <Icon name="check" size={16} />
          Standard splits without a daily cap
        </li>
        <li>
          <Icon name="check" size={16} />
          Queue up to {c.batch} songs at a time
        </li>
        <li>
          <Icon name="check" size={16} />
          Minutes reset monthly · Cancel anytime
        </li>
      </ul>
      <Action
        state={state}
        sku={proSku}
        studio={!!back}
        loading={loading}
        primary={true}
        redirecting={redirecting}
      />
    </article>
  );

  return (
    <div className={modal ? "tv-plans tv-plans-modal" : "tv-plans"} id={modal ? undefined : "plans"}>
      <OrderStatus state={state} loading={loading} redirecting={redirecting} />
      <div className={modal ? "plan-grid plan-grid-modal" : "plan-grid"}>
        {modal ? (
          <>
            {proCard}
            {passCard}
          </>
        ) : (
          <>
            {freeCard}
            {passCard}
            {proCard}
          </>
        )}
      </div>
      {modal ? (
        <p className="plan-modal-foot">
          <Icon name="lock" size={15} />
          Checkout opens in a new tab with Waffo. Your current studio session stays open.
        </p>
      ) : (
        <details className="plan-notes">
          <summary>
            <span>Billing details, minute rounding &amp; refund policy</span>
            <Icon name="down" size={17} />
          </summary>
          <div className="plan-notes-body">
            <p>
              All prices are in {c.currency}. Checkout and billing open with Waffo, which shows applicable tax, currency
              conversion and the final total before payment. Your audio always stays on your device.
            </p>
            <p>
              Pro renews at {yearlyTotal} per year or {monthlyPrice} per month until canceled. Cancel before renewal in
              Manage billing to keep access through the paid term. To switch Pro billing periods, cancel renewal and
              choose the new period when your current plan ends. Unused minutes expire at reset or when access ends. See
              our <a href="/terms/#refund">refund policy</a>.
            </p>
            <p>
              Both processing passes and both WAVs count once. Each successful high-quality song uses its length rounded
              up to the next minute (a 3-minute 10-second song uses 4 minutes). Listening, downloads and section edits
              use none.
            </p>
          </div>
        </details>
      )}
    </div>
  );
}
