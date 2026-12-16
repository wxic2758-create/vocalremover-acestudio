const FLOW_COOKIE = "__Host-tv_oauth";
const SESSION_COOKIE = "__Host-tv_session";
const HINT_COOKIE = "tv_session_hint";
const FLOW_SECONDS = 10 * 60;
const SESSION_SECONDS = 7 * 24 * 60 * 60;
const CALLBACK_PATH = "/api/auth/google/callback";
const encoder = new TextEncoder();

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function decodeBase64url(value) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("invalid_base64url");
  const raw = atob(value.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

function randomToken() {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

async function sha256(value) {
  return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))));
}

function cookieName(request, productionName) {
  return new URL(request.url).protocol === "https:" ? productionName : productionName.replace("__Host-", "");
}

function cookie(request, name) {
  const exact = `${name}=`;
  const pair = (request.headers.get("Cookie") || "").split(";").map((part) => part.trim()).find((part) => part.startsWith(exact));
  return pair?.slice(exact.length) || "";
}

function setCookie(headers, request, name, value, seconds, httpOnly = true) {
  const secure = new URL(request.url).protocol === "https:";
  headers.append("Set-Cookie", `${name}=${value}; Path=/; Max-Age=${seconds}; SameSite=Lax${secure ? "; Secure" : ""}${httpOnly ? "; HttpOnly" : ""}`);
}

function clearCookies(headers, request, names) {
  for (const name of names) setCookie(headers, request, name, "", 0, name !== HINT_COOKIE);
}

function json(status, data, extraHeaders) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store", ...extraHeaders } });
}

function redirect(location, headers = new Headers()) {
  headers.set("Location", location);
  headers.set("Cache-Control", "no-store");
  return new Response(null, { status: 302, headers });
}

function configured(env) {
  const allowed = env.SHIPSITE_ENVIRONMENT !== "billing-test" && env.TV_WAFFO_MODE !== "test" &&
    /^https:\/\/trackvocal\.com\/?$/.test(env.NEXT_PUBLIC_SITE_URL || "");
  return Boolean(allowed && env.DB && typeof env.GOOGLE_CLIENT_ID === "string" && env.GOOGLE_CLIENT_ID.trim()
    && typeof env.GOOGLE_CLIENT_SECRET === "string" && env.GOOGLE_CLIENT_SECRET.trim());
}

function siteOrigin(env) {
  return new URL(env.NEXT_PUBLIC_SITE_URL).origin;
}

function safeReturnTo(value) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(value) || value.length > 2048) return "/";
  try {
    const url = new URL(value, "https://trackvocal.com");
    if (url.origin !== "https://trackvocal.com") return "/";
    url.searchParams.delete("authError");
    return url.pathname + url.search;
  } catch { return "/"; }
}

function errorReturn(origin, returnTo, code, request) {
  const location = new URL(safeReturnTo(returnTo), origin);
  location.searchParams.set("authError", code);
  const headers = new Headers();
  clearCookies(headers, request, [cookieName(request, FLOW_COOKIE)]);
  return redirect(location.toString(), headers);
}

export function originAllowed(request) {
  const origin = request.headers.get("Origin");
  return origin === new URL(request.url).origin && request.headers.get("Sec-Fetch-Site") !== "cross-site";
}

async function verifyIdToken(token, env, nonce, fetcher) {
  if (typeof token !== "string" || token.length > 10000) throw new Error("invalid_id_token");
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("invalid_id_token");
  const header = JSON.parse(new TextDecoder().decode(decodeBase64url(parts[0])));
  const claims = JSON.parse(new TextDecoder().decode(decodeBase64url(parts[1])));
  if (header?.alg !== "RS256" || typeof header.kid !== "string" || !header.kid) throw new Error("invalid_id_token");
  const keyResponse = await fetcher("https://www.googleapis.com/oauth2/v3/certs");
  if (!keyResponse.ok) throw new Error("keys_unavailable");
  const keys = await keyResponse.json();
  const jwk = keys?.keys?.find((item) => item.kid === header.kid && item.kty === "RSA" && item.use === "sig" && item.alg === "RS256");
  if (!jwk) throw new Error("unknown_key");
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, decodeBase64url(parts[2]), encoder.encode(`${parts[0]}.${parts[1]}`));
  const now = Math.floor(Date.now() / 1000);
  if (!valid || !["https://accounts.google.com", "accounts.google.com"].includes(claims?.iss)
    || claims.aud !== env.GOOGLE_CLIENT_ID || (claims.azp && claims.azp !== env.GOOGLE_CLIENT_ID)
    || !Number.isFinite(claims.exp) || claims.exp <= now || !Number.isFinite(claims.iat) || claims.iat > now + 60
    || claims.nonce !== nonce || typeof claims.sub !== "string" || !claims.sub
    || claims.email_verified !== true || typeof claims.email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(claims.email)) {
    throw new Error("invalid_identity");
  }
  return {
    sub: claims.sub.slice(0, 255),
    email: claims.email.slice(0, 254),
  };
}

async function start(request, env) {
  const origin = siteOrigin(env);
  const returnTo = safeReturnTo(new URL(request.url).searchParams.get("returnTo") || "/");
  const state = randomToken();
  const nonce = randomToken();
  const verifier = randomToken();
  const challenge = await sha256(verifier);
  const now = Math.floor(Date.now() / 1000);
  try {
    await env.DB.prepare("DELETE FROM auth_oauth_flows WHERE expires_at <= ?").bind(now).run();
    await env.DB.prepare("INSERT INTO auth_oauth_flows (state_hash, nonce, code_verifier, return_to, expires_at) VALUES (?, ?, ?, ?, ?)")
      .bind(await sha256(state), nonce, verifier, returnTo, now + FLOW_SECONDS).run();
  } catch { return errorReturn(origin, returnTo, "unavailable", request); }
  const google = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  for (const [key, value] of Object.entries({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: `${origin}${CALLBACK_PATH}`,
    response_type: "code",
    scope: "openid email",
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
  })) google.searchParams.set(key, value);
  const headers = new Headers();
  setCookie(headers, request, cookieName(request, FLOW_COOKIE), state, FLOW_SECONDS);
  return redirect(google.toString(), headers);
}

async function callback(request, env, fetcher) {
  const origin = siteOrigin(env);
  const params = new URL(request.url).searchParams;
  const state = params.get("state") || "";
  const fromCookie = cookie(request, cookieName(request, FLOW_COOKIE));
  if (!/^[A-Za-z0-9_-]{43}$/.test(state) || state !== fromCookie) return errorReturn(origin, "/", "invalid_response", request);
  let flow;
  try {
    flow = await env.DB.prepare("DELETE FROM auth_oauth_flows WHERE state_hash = ? AND expires_at > ? RETURNING nonce, code_verifier, return_to")
      .bind(await sha256(state), Math.floor(Date.now() / 1000)).first();
  } catch { return errorReturn(origin, "/", "unavailable", request); }
  if (!flow) return errorReturn(origin, "/", "invalid_response", request);
  if (params.get("error")) return errorReturn(origin, flow.return_to, params.get("error") === "access_denied" ? "access_denied" : "invalid_response", request);
  const code = params.get("code");
  if (!code || code.length > 4096) return errorReturn(origin, flow.return_to, "invalid_response", request);
  let identity;
  try {
    const body = new URLSearchParams({
      code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${origin}${CALLBACK_PATH}`, grant_type: "authorization_code", code_verifier: flow.code_verifier,
    });
    const response = await fetcher("https://oauth2.googleapis.com/token", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body,
    });
    if (!response.ok) return errorReturn(origin, flow.return_to, "invalid_response", request);
    const tokens = await response.json();
    identity = await verifyIdToken(tokens?.id_token, env, flow.nonce, fetcher);
  } catch { return errorReturn(origin, flow.return_to, "invalid_response", request); }
  const session = randomToken();
  const now = Math.floor(Date.now() / 1000);
  try {
    await env.DB.prepare("DELETE FROM auth_sessions WHERE expires_at <= ?").bind(now).run();
    await env.DB.prepare("INSERT INTO auth_sessions (token_hash, google_sub, email, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
      .bind(await sha256(session), identity.sub, identity.email, now, now + SESSION_SECONDS).run();
  } catch { return errorReturn(origin, flow.return_to, "unavailable", request); }
  const headers = new Headers();
  clearCookies(headers, request, [cookieName(request, FLOW_COOKIE)]);
  setCookie(headers, request, cookieName(request, SESSION_COOKIE), session, SESSION_SECONDS);
  setCookie(headers, request, HINT_COOKIE, "1", SESSION_SECONDS, false);
  return redirect(new URL(flow.return_to, origin).toString(), headers);
}

// Only server code may use the verified Google subject. /me never serializes it.
export async function accountSession(request, env) {
  const token = cookie(request, cookieName(request, SESSION_COOKIE));
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  return env.DB.prepare("SELECT email, google_sub FROM auth_sessions WHERE token_hash = ? AND expires_at > ?")
    .bind(await sha256(token), Math.floor(Date.now() / 1000)).first();
}

async function me(request, env) {
  let session;
  try {
    session = await accountSession(request, env);
  } catch { return json(503, { error: "unavailable" }); }
  if (!session) return json(401, { signedIn: false });
  return json(200, { signedIn: true, user: { email: session.email } });
}

async function logout(request, env) {
  if (!originAllowed(request)) return json(403, { error: "bad_origin" });
  const token = cookie(request, cookieName(request, SESSION_COOKIE));
  if (/^[A-Za-z0-9_-]{43}$/.test(token)) {
    try { await env.DB.prepare("DELETE FROM auth_sessions WHERE token_hash = ?").bind(await sha256(token)).run(); }
    catch { return json(503, { error: "unavailable" }); }
  }
  const headers = new Headers({ "Cache-Control": "no-store" });
  clearCookies(headers, request, [cookieName(request, SESSION_COOKIE), HINT_COOKIE]);
  return Response.json({ signedIn: false }, { headers });
}

export async function auth(request, env, fetcher = fetch) {
  const path = new URL(request.url).pathname;
  const expectedMethod = path === "/api/auth/logout" ? "POST" : "GET";
  if (request.method !== expectedMethod) return json(405, { error: "method_not_allowed" }, { Allow: expectedMethod });
  const ready = configured(env);
  if (path === "/api/auth/config") return json(200, { sign_in_ready: ready });
  if (env.SHIPSITE_ENVIRONMENT === "billing-test" || env.TV_WAFFO_MODE === "test")
    return json(404, { error: "not_found" });
  if (ready && new URL(request.url).origin !== siteOrigin(env)) return json(404, { error: "not_found" });
  if (path === "/api/auth/me") return env.DB ? me(request, env) : json(503, { error: "unavailable" });
  if (path === "/api/auth/logout") return env.DB ? logout(request, env) : json(503, { error: "unavailable" });
  if (!ready) {
    if (path !== "/api/auth/google/start" && path !== CALLBACK_PATH) return json(404, { error: "not_found" });
    const returnTo = path === "/api/auth/google/start" ? safeReturnTo(new URL(request.url).searchParams.get("returnTo") || "/") : "/";
    return errorReturn("https://trackvocal.com", returnTo, "unavailable", request);
  }
  if (path === "/api/auth/google/start") return start(request, env);
  if (path === CALLBACK_PATH) return callback(request, env, fetcher);
  return json(404, { error: "not_found" });
}

export const authInternals = { safeReturnTo, verifyIdToken };
