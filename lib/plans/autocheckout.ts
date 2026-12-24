import type { Access } from "./access";

export const AUTOCHECKOUT_SKUS = ["pass", "monthly", "yearly"] as const;
export type PlanSku = (typeof AUTOCHECKOUT_SKUS)[number];

export function isPlanSku(value: unknown): value is PlanSku {
  return typeof value === "string" && (AUTOCHECKOUT_SKUS as readonly string[]).includes(value);
}

export function parseAutoCheckoutSku(search: string): PlanSku | null {
  try {
    const raw = new URLSearchParams(search).get("autocheckout");
    return isPlanSku(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function stripAutoCheckoutParam(href: string): { nextUrl: string; changed: boolean; sku: PlanSku | null } {
  const url = new URL(href, "https://trackvocal.com");
  const hadParam = url.searchParams.has("autocheckout");
  const sku = parseAutoCheckoutSku(url.search);
  if (hadParam) {
    url.searchParams.delete("autocheckout");
  }
  return {
    nextUrl: `${url.pathname}${url.search}${url.hash}`,
    changed: hadParam,
    sku,
  };
}

function safeRelativeReturnPath(value: string): string {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    /[\\\u0000-\u001f\u007f]/.test(value) ||
    value.length > 1024
  ) {
    return "/pricing/";
  }
  try {
    const url = new URL(value, "https://trackvocal.com");
    if (url.origin !== "https://trackvocal.com") return "/pricing/";
    url.searchParams.delete("authError");
    url.searchParams.delete("checkout");
    return `${url.pathname}${url.search}`;
  } catch {
    return "/pricing/";
  }
}

export function buildGoogleCheckoutStartHref(sku: PlanSku, returnPath = "/pricing/"): string {
  const safePath = safeRelativeReturnPath(returnPath);
  const target = new URL(safePath, "https://trackvocal.com");
  target.searchParams.set("autocheckout", sku);
  const returnTo = `${target.pathname}${target.search}`;
  return `/api/auth/google/start?returnTo=${encodeURIComponent(returnTo)}`;
}

export function canAutoCheckout(
  state: Pick<Access, "signedIn" | "checkout" | "grant" | "blocked" | "pending">,
  sku: PlanSku | null,
): sku is PlanSku {
  if (!sku) return false;
  if (!state.signedIn || !state.checkout) return false;
  if (state.grant || state.blocked) return false;
  if (state.pending && state.pending !== sku) return false;
  return true;
}

export function yearlyMonthlyCents(yearlyCents: number): number {
  return Math.round(yearlyCents / 12);
}

export function yearlyDiscountPercent(monthlyCents: number, yearlyCents: number): number {
  const baseline = monthlyCents * 12;
  if (baseline <= 0) return 0;
  return Math.max(0, Math.round(((baseline - yearlyCents) / baseline) * 100));
}

export function hasSessionHintCookie(): boolean {
  if (typeof document === "undefined") return false;
  return document.cookie.split(";").some((part) => part.trim() === "tv_session_hint=1");
}

export function submitCheckoutForm(sku: PlanSku, measureValue: string | null): void {
  if (typeof document === "undefined") return;
  const form = document.createElement("form");
  form.method = "post";
  form.action = "/api/billing/checkout";
  form.target = "_self";
  form.style.display = "none";

  if (measureValue === "probe" || measureValue === "allow-v1") {
    const measureInput = document.createElement("input");
    measureInput.type = "hidden";
    measureInput.name = "measure";
    measureInput.value = measureValue;
    form.appendChild(measureInput);
  }

  const skuInput = document.createElement("input");
  skuInput.type = "hidden";
  skuInput.name = "sku";
  skuInput.value = sku;
  form.appendChild(skuInput);

  document.body.appendChild(form);
  HTMLFormElement.prototype.submit.call(form);
  form.remove();
}
