import assert from "node:assert/strict";
import { test } from "node:test";
import { auth, authInternals } from "../backend/auth.mjs";
import worker from "../worker.mjs";

const origin = "https://trackvocal.com";

class MemoryDb {
  flows = new Map();
  sessions = new Map();
  prepare(sql) {
    return {
      bind: (...values) => ({
        run: async () => {
          if (sql.startsWith("DELETE FROM auth_oauth_flows WHERE expires_at")) {
            for (const [key, value] of this.flows) if (value.expires_at <= values[0]) this.flows.delete(key);
          } else if (sql.startsWith("INSERT INTO auth_oauth_flows")) {
            this.flows.set(values[0], { nonce: values[1], code_verifier: values[2], return_to: values[3], expires_at: values[4] });
          } else if (sql.startsWith("DELETE FROM auth_sessions WHERE expires_at")) {
            for (const [key, value] of this.sessions) if (value.expires_at <= values[0]) this.sessions.delete(key);
          } else if (sql.startsWith("INSERT INTO auth_sessions")) {
            this.sessions.set(values[0], { google_sub: values[1], email: values[2], created_at: values[3], expires_at: values[4] });
          } else if (sql.startsWith("DELETE FROM auth_sessions WHERE token_hash")) {
            this.sessions.delete(values[0]);
          } else throw new Error(`Unimplemented test SQL: ${sql}`);
        },
        first: async () => {
          if (sql.startsWith("DELETE FROM auth_oauth_flows WHERE state_hash")) {
            const value = this.flows.get(values[0]);
            this.flows.delete(values[0]);
            return value?.expires_at > values[1] ? value : null;
          }
          if (sql.startsWith("SELECT email, google_sub FROM auth_sessions")) {
            const value = this.sessions.get(values[0]);
            return value?.expires_at > values[1] ? value : null;
          }
          throw new Error(`Unimplemented test SQL: ${sql}`);
        },
      }),
    };
  }
}

const b64 = (bytes) => Buffer.from(bytes).toString("base64url");
const request = (path, options) => new Request(`${origin}${path}`, options);
const env = () => ({ DB: new MemoryDb(), GOOGLE_CLIENT_ID: "test-client-id", GOOGLE_CLIENT_SECRET: "test-only-secret", NEXT_PUBLIC_SITE_URL: origin });
const setCookies = (response) => response.headers.getSetCookie();
const cookiePair = (line) => line.split(";")[0];

async function signedIdToken(nonce, overrides = {}) {
  const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const jwk = { ...await crypto.subtle.exportKey("jwk", pair.publicKey), kid: "test-key", use: "sig", alg: "RS256" };
  const now = Math.floor(Date.now() / 1000);
  const header = b64(JSON.stringify({ alg: "RS256", kid: "test-key" }));
  const claims = b64(JSON.stringify({ iss: "https://accounts.google.com", aud: "test-client-id", sub: "google-subject", email: "owner@example.com", email_verified: true, nonce, iat: now, exp: now + 600, ...overrides }));
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(`${header}.${claims}`));
  return { token: `${header}.${claims}.${b64(new Uint8Array(signature))}`, jwk };
}

test("no Google login, callback or account query on any billing test host", async()=>{
  for (const site of ["https://trackvocal-lab.invalid","https://trackvocal.com"]) {
    const config={...env(),SHIPSITE_ENVIRONMENT:"billing-test",TV_WAFFO_MODE:"test",NEXT_PUBLIC_SITE_URL:site};
    assert.equal((await (await auth(new Request(site+"/api/auth/config"),config)).json()).sign_in_ready,false);
    for (const path of ["google/start","google/callback","me"])
      assert.equal((await auth(new Request(site+"/api/auth/"+path),config)).status,404);
    assert.equal(config.DB.sessions.size,0);
  }
});

test("OAuth uses a one-time state cookie, PKCE, verified ID token and revocable session", async () => {
  const bindings = env();
  const start = await auth(request("/api/auth/google/start?returnTo=%2Fpricing%2F%3Fautocheckout%3Dyearly"), bindings);
  assert.equal(start.status, 302);
  const google = new URL(start.headers.get("Location"));
  assert.equal(google.origin, "https://accounts.google.com");
  assert.equal(google.searchParams.get("scope"), "openid email");
  assert.equal(google.searchParams.get("redirect_uri"), `${origin}/api/auth/google/callback`);
  assert.equal(google.searchParams.get("code_challenge_method"), "S256");
  assert.equal(google.searchParams.get("code_challenge")?.length, 43);
  assert.ok(google.searchParams.get("nonce"));
  const flowCookie = cookiePair(setCookies(start)[0]);
  assert.match(setCookies(start)[0], /Secure; HttpOnly/);
  const flow = [...bindings.DB.flows.values()][0];
  const { token, jwk } = await signedIdToken(flow.nonce);
  let tokenRequests = 0;
  const fetcher = async (url, options) => {
    if (url === "https://oauth2.googleapis.com/token") {
      tokenRequests++;
      assert.equal(options.body.get("code_verifier"), flow.code_verifier);
      assert.equal(options.body.get("client_secret"), "test-only-secret");
      return Response.json({ id_token: token });
    }
    assert.equal(url, "https://www.googleapis.com/oauth2/v3/certs");
    return Response.json({ keys: [jwk] });
  };
  const callbackPath = `/api/auth/google/callback?code=one-time-code&state=${google.searchParams.get("state")}`;
  const wrong = await auth(request(callbackPath, { headers: { Cookie: "__Host-tv_oauth=wrong" } }), bindings, fetcher);
  assert.match(wrong.headers.get("Location"), /authError=invalid_response/);
  assert.equal(tokenRequests, 0);
  const callback = await auth(request(callbackPath, { headers: { Cookie: flowCookie } }), bindings, fetcher);
  assert.equal(callback.headers.get("Location"), `${origin}/pricing/?autocheckout=yearly`);
  assert.equal(tokenRequests, 1);
  const sessionCookie = cookiePair(setCookies(callback).find((line) => line.startsWith("__Host-tv_session=")));
  assert.match(sessionCookie, /^__Host-tv_session=/);
  const me = await auth(request("/api/auth/me", { headers: { Cookie: sessionCookie } }), bindings);
  assert.deepEqual(await me.json(), { signedIn: true, user: { email: "owner@example.com" } });
  const replay = await auth(request(callbackPath, { headers: { Cookie: flowCookie } }), bindings, fetcher);
  assert.match(replay.headers.get("Location"), /authError=invalid_response/);
  assert.equal(tokenRequests, 1);
  const crossSiteLogout = await auth(request("/api/auth/logout", { method: "POST", headers: { Cookie: sessionCookie, Origin: "https://attacker.example" } }), bindings);
  assert.equal(crossSiteLogout.status, 403);
  const logout = await auth(request("/api/auth/logout", { method: "POST", headers: { Cookie: sessionCookie, Origin: origin } }), bindings);
  assert.equal(logout.status, 200);
  assert.equal((await auth(request("/api/auth/me", { headers: { Cookie: sessionCookie } }), bindings)).status, 401);
});

test("rejection, invalid identity and unsafe return paths never create sessions", async () => {
  const bindings = env();
  assert.equal(authInternals.safeReturnTo("//attacker.example"), "/");
  assert.equal(authInternals.safeReturnTo("https://attacker.example"), "/");
  const start = await auth(request("/api/auth/google/start?returnTo=%2F%2Fattacker.example"), bindings);
  const google = new URL(start.headers.get("Location"));
  const cookie = cookiePair(setCookies(start)[0]);
  const denied = await auth(request(`/api/auth/google/callback?error=access_denied&state=${google.searchParams.get("state")}`, { headers: { Cookie: cookie } }), bindings);
  assert.equal(new URL(denied.headers.get("Location")).origin, origin);
  assert.equal(new URL(denied.headers.get("Location")).searchParams.get("authError"), "access_denied");
  assert.equal(bindings.DB.sessions.size, 0);

  const second = await auth(request("/api/auth/google/start"), bindings);
  const state = new URL(second.headers.get("Location")).searchParams.get("state");
  const flow = [...bindings.DB.flows.values()][0];
  const { token, jwk } = await signedIdToken("wrong-nonce");
  const fetcher = async (url) => url.includes("/token") ? Response.json({ id_token: token }) : Response.json({ keys: [jwk] });
  const invalid = await auth(request(`/api/auth/google/callback?code=code&state=${state}`, { headers: { Cookie: cookiePair(setCookies(second)[0]) } }), bindings, fetcher);
  assert.equal(new URL(invalid.headers.get("Location")).searchParams.get("authError"), "invalid_response");
  assert.equal(bindings.DB.sessions.size, 0);
  assert.equal(flow.return_to, "/");
});

test("Worker preserves both logout cookies and response security headers", async () => {
  const result = await worker.fetch(request("/api/auth/logout", { method: "POST", headers: { Origin: origin } }), env());
  assert.equal(result.status, 200);
  assert.equal(setCookies(result).length, 2);
  assert.ok(setCookies(result).some((line) => line.startsWith("__Host-tv_session=;")));
  assert.ok(setCookies(result).some((line) => line.startsWith("tv_session_hint=;")));
  assert.equal(result.headers.get("Cache-Control"), "no-store");
  assert.match(result.headers.get("Content-Security-Policy"), /frame-ancestors 'none'/);
});

test("missing credentials disable sign-in and return a readable error", async () => {
  const bindings = env();
  delete bindings.GOOGLE_CLIENT_SECRET;
  assert.deepEqual(await (await auth(request("/api/auth/config"), bindings)).json(), { sign_in_ready: false });
  const start = await auth(request("/api/auth/google/start?returnTo=%2Fpricing%2F"), bindings);
  assert.equal(new URL(start.headers.get("Location")).pathname, "/pricing/");
  assert.equal(new URL(start.headers.get("Location")).searchParams.get("authError"), "unavailable");
});
