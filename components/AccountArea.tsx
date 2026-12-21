"use client";

import { useEffect, useState } from "react";
import { preferredUiLocale, uiStringsFor, type UiStrings } from "../lib/ui-strings";

type User = { email: string; name: string | null };
type Account = { status: "loading" } | { status: "signed-out"; ready: boolean } | { status: "signed-in"; user: User };

function hasSessionHint() {
  return document.cookie.split(";").some((part) => part.trim() === "tv_session_hint=1");
}

function clearSessionHint() {
  document.cookie = "tv_session_hint=; Path=/; Max-Age=0; SameSite=Lax";
}

function returnTo() {
  const url = new URL(window.location.href);
  url.searchParams.delete("authError");
  return `${url.pathname}${url.search}`;
}

export function AccountArea({ t: initial }: { t: UiStrings }) {
  const [locale, setLocale] = useState("");
  const t = locale ? uiStringsFor(locale) : initial;
  const [account, setAccount] = useState<Account>({ status: "loading" });
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<"cancelled" | "failed" | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const url = new URL(window.location.href);
    setLocale(preferredUiLocale(navigator.languages));
    const code = url.searchParams.get("authError");
    if (code) {
      setError(code === "access_denied" ? "cancelled" : "failed");
      url.searchParams.delete("authError");
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    }
    let active = true;
    const refresh = async () => {
      const config = await fetch("/api/auth/config", { credentials: "same-origin", cache: "no-store" })
        .then((response) => response.ok ? response.json() : null).catch(() => null);
      const available = config?.sign_in_ready === true;
      if (active) setReady(available);
      if (hasSessionHint()) {
        const response = await fetch("/api/auth/me", { credentials: "same-origin", cache: "no-store" }).catch(() => null);
        if (!active) return;
        if (response?.ok) {
          const body = await response.json().catch(() => null);
          if (body?.signedIn === true && typeof body.user?.email === "string") {
            setAccount({ status: "signed-in", user: { email: body.user.email, name: typeof body.user.name === "string" ? body.user.name : null } });
            return;
          }
        }
        if (response?.status === 401) clearSessionHint();
        if (!response || response.status >= 500) setError("failed");
      }
      if (active) setAccount({ status: "signed-out", ready: available });
    };
    void refresh();
    const restored = (event: PageTransitionEvent) => { if (event.persisted) void refresh(); };
    window.addEventListener("pageshow", restored);
    return () => { active = false; window.removeEventListener("pageshow", restored); };
  }, []);

  const signOut = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const response = await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin", cache: "no-store" });
      if (!response.ok) throw new Error("logout_failed");
      clearSessionHint();
      window.dispatchEvent(new Event("trackvocal-account-changed"));
      setAccount({ status: "signed-out", ready });
      setError(null);
    } catch { setError("failed"); }
    finally { setBusy(false); }
  };

  const display = account.status === "signed-in" ? (account.user.name?.trim() || account.user.email).slice(0, 40) : "";
  return (
    <div lang={locale || undefined} dir={locale === "ar" || locale === "he" ? "rtl" : "ltr"} className="vocal-account" data-shipsite-account={account.status}>
      {account.status === "signed-in" ? (
        <details className="vocal-account-menu">
          <summary aria-label={t.authAccount} data-clarity-mask="true"><span className="vocal-account-avatar" aria-hidden="true">{display.charAt(0).toUpperCase()}</span><span className="vocal-account-name">{display}</span></summary>
          <div className="vocal-account-panel">
            <p data-clarity-mask="true">{account.user.email}</p>
            <button type="button" data-shipsite-sign-out="true" disabled={busy} onClick={() => void signOut()}>{t.authSignOut}</button>
          </div>
        </details>
      ) : account.status === "signed-out" && account.ready ? (
        <a className="vocal-account-sign-in" data-shipsite-google-login="true" rel="nofollow" href={`/api/auth/google/start?returnTo=${encodeURIComponent(returnTo())}`}>{t.authSignIn}</a>
      ) : (
        <button className="vocal-account-sign-in" type="button" disabled data-shipsite-google-login="true">{account.status === "loading" ? t.authSignIn : t.authUnavailable}</button>
      )}
      {error ? <p className="vocal-account-error" role="alert">{error === "cancelled" ? t.authCancelled : t.authError}</p> : null}
    </div>
  );
}
