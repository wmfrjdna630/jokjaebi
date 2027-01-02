import { recordServerLog } from "./logs.ts";
import { z } from "zod";
import { bearerHash, digest, randomToken } from "./auth.ts";
import { status } from "./access.ts";
import { json, Problem, readJson, type Env } from "./http.ts";

const minute = 60_000;
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const channel = z.enum(["prod", "dev", "admin"]);
const profileSchema = z.object({ sub: z.string().min(1).max(255), email: z.email().max(254),
  email_verified: z.literal(true), name: z.string().max(256).optional() });
type Profile = z.infer<typeof profileSchema>;
type App = { challenge: string; channel: z.infer<typeof channel>; returnState: string; legacyHash: string | null };
export type Dots = { clientId: string; redirect: string; challenge: string; state: string };
type Flow = "app_start" | "app" | "dots" | "consent";
type GoogleRequest<T> = { request: T; verifier: string };
const invalid = () => new Problem(400, "invalid_google_auth", "Google 로그인 요청이 만료됐어요. 처음부터 다시 시작해 주세요.");
const mismatch = () => new Problem(409, "google_account_conflict", "이 기기의 장부는 다른 계정에 연결되어 있어요. 기존 계정과 백업을 확인해 주세요.");
const ownerOnly = () => new Problem(403, "owner_required", "등록된 관리자 Google 계정으로 로그인해 주세요.");

function configured(env: Env) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    throw new Problem(503, "google_unavailable", "서버에 Google 로그인 설정이 준비되지 않았어요.");
  }
  return { client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET };
}

function cookieName(origin: string, state: string) {
  return `${origin.startsWith("https:") ? "__Host-" : ""}jokjebi-${state}`;
}

function browserCookie(origin: string, state: string, value: string, maxAge = 600) {
  return `${cookieName(origin, state)}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${origin.startsWith("https:") ? "; Secure" : ""}`;
}

export async function saveState(db: D1Database, flow: Flow, payload: unknown, browser?: string) {
  const state = randomToken();
  const now = Date.now();
  await db.batch([
    db.prepare("DELETE FROM google_auth_states WHERE expires_at<=?").bind(now),
    db.prepare("INSERT INTO google_auth_states VALUES (?,?,?,?,?)")
      .bind(await digest(state), flow, JSON.stringify(payload), browser ? await digest(browser) : null, now + 10 * minute),
  ]);
  return state;
}

async function takeState(db: D1Database, flow: Flow, state: string, browser: string | null) {
  return db.prepare(`DELETE FROM google_auth_states WHERE state=? AND flow=? AND browser_hash IS ? AND expires_at>?
    RETURNING payload,flow`).bind(await digest(state), flow, browser ? await digest(browser) : null, Date.now())
    .first<{ payload: string; flow: Flow }>();
}

function browserValue(request: Request, origin: string, state: string) {
  if (!token.safeParse(state).success) throw invalid();
  const prefix = `${cookieName(origin, state)}=`;
  const value = request.headers.get("Cookie")?.split(/;\s*/).find(entry => entry.startsWith(prefix))?.slice(prefix.length);
  if (!token.safeParse(value).success) throw invalid();
  return value!;
}

export function redirectTo(url: string | URL, cookie?: string) {
  const headers = new Headers({ Location: String(url), "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
  if (cookie) headers.set("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers });
}

export async function startGoogle(env: Env, origin: string, flow: "app" | "dots", input: App | Dots) {
  const { client_id } = configured(env);
  const browser = randomToken();
  const verifier = randomToken();
  const state = await saveState(env.DB, flow, { request: input, verifier }, browser);
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({ client_id, redirect_uri: `${origin}/oauth/google/callback`,
    response_type: "code", scope: "openid email profile", state, prompt: "select_account",
    code_challenge: await digest(verifier), code_challenge_method: "S256" }).toString();
  return redirectTo(url, browserCookie(origin, state, browser));
}

export async function appStart(request: Request, env: Env, url: URL, origin: string) {
  configured(env);
  if (request.method === "POST") {
    const input = z.strictObject({ challenge: token, channel, returnState: token }).safeParse(await readJson(request));
    if (!input.success) throw invalid();
    const ticket = await saveState(env.DB, "app_start", { ...input.data, legacyHash: await bearerHash(request) });
    return json({ url: `${origin}/auth/app/start?ticket=${ticket}` });
  }
  const ticket = url.searchParams.get("ticket");
  if (!token.safeParse(ticket).success) throw invalid();
  const launch = await takeState(env.DB, "app_start", ticket!, null);
  if (!launch) throw invalid();
  return startGoogle(env, origin, "app", JSON.parse(launch.payload) as App);
}

async function getProfile(env: Env, origin: string, code: string, verifier: string) {
  const response = await fetch("https://oauth2.googleapis.com/token", { method: "POST", redirect: "manual",
    body: new URLSearchParams({ ...configured(env), code, code_verifier: verifier,
      redirect_uri: `${origin}/oauth/google/callback`, grant_type: "authorization_code" }) });
  if (!response.ok) throw invalid();
  const { access_token } = await response.json<{ access_token?: string }>();
  if (!access_token) throw invalid();
  const user = await fetch("https://openidconnect.googleapis.com/v1/userinfo", { redirect: "manual",
    headers: { Authorization: `Bearer ${access_token}` } });
  const parsed = profileSchema.safeParse(user.ok ? await user.json() : null);
  if (!parsed.success) throw invalid();
  return { ...parsed.data, email: parsed.data.email.toLowerCase() };
}

const escape = (value: string) => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;")
  .replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function page(body: string, status = 200, headers?: HeadersInit, policy = "form-action 'none'") {
  const result = new Headers(headers);
  result.set("Content-Type", "text/html; charset=utf-8");
  result.set("Cache-Control", "no-store");
  result.set("Referrer-Policy", "same-origin");
  result.set("X-Frame-Options", "DENY");
  result.set("Content-Security-Policy", `default-src 'none'; style-src 'unsafe-inline'; ${policy}; frame-ancestors 'none'; base-uri 'none'`);
  return new Response(`<!doctype html><html lang="ko"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1"><title>족제비 가계부</title>
    <style>body{background:#fbf6f7;color:#34252c;font:16px system-ui,sans-serif;padding:32px 20px}main{max-width:480px;margin:auto}
    button,a{display:inline-block;padding:10px 18px;border:1px solid #725664;border-radius:8px;background:white;color:inherit;font:inherit}
    a,button:first-of-type{background:#725664;color:white}</style><main>${body}</main></html>`, { status, headers: result });
}

function appReturn(app: App, params: Record<string, string>, cleared: string) {
  const link = `jokjebi-${app.channel}://auth?${new URLSearchParams({ ...params, state: app.returnState })}`;
  const nonce = randomToken();
  return page(`<h1>족제비 가계부로 돌아가기</h1><p><a id="app-link" href="${escape(link)}" rel="noreferrer">앱 열기</a></p>
    <script nonce="${nonce}">location.replace(document.getElementById('app-link').href)</script>`, 200,
    { "Set-Cookie": cleared }, `form-action 'none'; script-src 'nonce-${nonce}'`);
}

function dotsReturn(dots: Dots, origin: string, params: Record<string, string>, cookie: string) {
  const callback = new URL(dots.redirect);
  callback.search = new URLSearchParams({ ...params, state: dots.state, iss: origin }).toString();
  return redirectTo(callback, cookie);
}

const recordGoogleFailure = (db: D1Database, app: boolean, errorType: "google_failed" | "not_approved") => recordServerLog(db, app
  ? { level: "WARN", component: "Auth", event: "auth.google", error_type: errorType }
  : { level: "WARN", component: "Mcp", event: "mcp.request", error_type: errorType });

const dotsUnavailable = () => page("<h1>GPT 연결을 확인해 주세요</h1><p>실사용 족제비 가계부 앱에서 같은 Google 계정으로 로그인한 뒤 GPT 연동을 신청하고 승인을 받아 주세요.</p>", 403);

type Consent = { dots: Dots; user: string; version: string };

export async function googleCallback(request: Request, env: Env, url: URL, origin: string) {
  const state = url.searchParams.get("state") ?? "";
  const browser = browserValue(request, origin, state);
  const row = await takeState(env.DB, "app", state, browser) ?? await takeState(env.DB, "dots", state, browser);
  if (!row) throw invalid();
  const cleared = browserCookie(origin, state, "", 0);
  const code = url.searchParams.get("code");
  const payload = JSON.parse(row.payload) as GoogleRequest<App | Dots>;
  if (!code || url.searchParams.has("error")) {
    if (row.flow === "app") return appReturn(payload.request as App, { error: "cancelled" }, cleared);
    return dotsReturn(payload.request as Dots, origin, { error: "access_denied" }, cleared);
  }
  let profile: Profile;
  try {
    profile = await getProfile(env, origin, code, payload.verifier);
  } catch {
    await recordGoogleFailure(env.DB, row.flow === "app", "google_failed");
    if (row.flow === "app") return appReturn(payload.request as App, { error: "google_failed" }, cleared);
    return page("<h1>Google 로그인을 확인하지 못했어요</h1><p>ChatGPT에서 연결을 다시 시작해 주세요.</p>", 403, { "Set-Cookie": cleared });
  }
  if (row.flow === "app") {
    const app = payload.request as App;
    const exchange = randomToken();
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM app_auth_codes WHERE expires_at<=?").bind(now),
      env.DB.prepare("INSERT INTO app_auth_codes VALUES (?,?,?,?)")
        .bind(await digest(exchange), JSON.stringify({ app, profile }), app.challenge, now + 2 * minute),
    ]);
    return appReturn(app, { code: exchange }, cleared);
  }
  const dots = payload.request as Dots;
  const allowed = await env.DB.prepare(`SELECT p.user_id, p.version FROM google_identities g
    JOIN access_policy p ON p.user_id=g.user_id AND p.app_channel=g.app_channel CROSS JOIN service_config c
    WHERE g.google_sub=? AND g.app_channel='prod'
    AND p.dots='approved' AND p.cloud='approved' AND p.blocked=0 AND c.id=1 AND c.maintenance=0`)
    .bind(profile.sub).first<{ user_id: string; version: string }>();
  if (!allowed) {
    await recordGoogleFailure(env.DB, false, "not_approved");
    return dotsUnavailable();
  }
  const consentBrowser = randomToken();
  const consent = await saveState(env.DB, "consent", { dots, user: allowed.user_id, version: allowed.version }, consentBrowser);
  const response = page(`<h1>족제비 가계부 GPT 연결</h1><p>${escape(profile.email)}</p>
    <p>허용하면 ChatGPT가 가계부를 조회하고 기록을 등록·수정·삭제할 수 있어요.</p>
    <form method="post" action="/oauth/authorize"><input type="hidden" name="consent" value="${consent}">
    <button name="decision" value="approve">허용</button><button name="decision" value="deny">취소</button></form>`,
    200, { "Set-Cookie": browserCookie(origin, consent, consentBrowser) }, `form-action 'self' ${new URL(dots.redirect).origin}`);
  response.headers.append("Set-Cookie", cleared);
  return response;
}

export async function confirmDots(request: Request, env: Env, origin: string, input: URLSearchParams) {
  if (request.headers.get("Origin") !== origin) throw new Problem(403, "invalid_origin", "브라우저의 승인 요청을 확인할 수 없어요.");
  const state = input.get("consent") ?? "";
  const decision = input.get("decision");
  if (decision !== "approve" && decision !== "deny") throw invalid();
  const browser = browserValue(request, origin, state);
  const row = await takeState(env.DB, "consent", state, browser);
  if (!row) throw invalid();
  const { dots, user, version } = JSON.parse(row.payload) as Consent;
  const cleared = browserCookie(origin, state, "", 0);
  if (decision === "deny") return dotsReturn(dots, origin, { error: "access_denied" }, cleared);
  const code = randomToken();
  const inserted = await env.DB.prepare(`INSERT INTO oauth_codes(hash,user_id,client_id,resource,challenge,expires_at)
    SELECT ?,p.user_id,?,?,?,? FROM access_policy p JOIN google_identities g ON g.user_id=p.user_id AND g.app_channel=p.app_channel
    CROSS JOIN service_config c WHERE p.user_id=? AND p.version=? AND p.app_channel='prod'
    AND p.dots='approved' AND p.cloud='approved' AND p.blocked=0 AND c.id=1 AND c.maintenance=0`)
    .bind(await digest(code), dots.clientId, `${origin}/mcp`, dots.challenge, Date.now() + 3 * minute, user, version).run();
  if (!inserted.meta.changes) {
    await recordGoogleFailure(env.DB, false, "not_approved");
    return dotsUnavailable();
  }
  return dotsReturn(dots, origin, { code }, cleared);
}

export function ownerEmail(env: Env) {
  return env.OWNER_EMAIL?.trim().toLowerCase() ?? "";
}

async function linkDevice(env: Env, app: App, profile: Profile, tokenHash: string) {
  const db = env.DB;
  const owner = profile.email === ownerEmail(env);
  if (app.channel === "admin" && !owner) throw ownerOnly();
  const [linked, legacy, canonical] = await Promise.all([
    db.prepare(`SELECT g.user_id,p.tier,p.blocked FROM google_identities g JOIN access_policy p ON p.user_id=g.user_id
      WHERE g.google_sub=? AND g.app_channel=?`).bind(profile.sub, app.channel).first<{ user_id: string; tier: string; blocked: number }>(),
    app.legacyHash ? db.prepare(`SELECT d.user_id,p.tier,p.blocked,g.google_sub FROM device_tokens d JOIN access_policy p ON p.user_id=d.user_id
      LEFT JOIN google_identities g ON g.user_id=d.user_id AND g.app_channel=d.app_channel WHERE d.hash=? AND d.app_channel=?`)
      .bind(app.legacyHash, app.channel).first<{ user_id: string; tier: string; blocked: number; google_sub: string | null }>() : null,
    app.channel === "admin" ? db.prepare(`SELECT p.user_id FROM access_policy p
      WHERE p.app_channel='admin' AND p.tier='OWNER' AND NOT EXISTS (SELECT 1 FROM google_identities g WHERE g.user_id=p.user_id)
      ORDER BY COALESCE(p.requested_at,0),p.user_id LIMIT 1`).first<string>("user_id") : null,
  ]);
  if (linked?.blocked || legacy?.blocked) throw new Problem(403, "blocked", "차단된 계정이에요.");
  if (linked?.tier === "OWNER" && !owner) throw ownerOnly();
  if (legacy?.google_sub && legacy.google_sub !== profile.sub) throw mismatch();
  if (!owner && legacy?.tier === "OWNER") throw ownerOnly();
  if (linked && legacy && linked.user_id !== legacy.user_id) throw mismatch();

  const existing = linked?.user_id ?? canonical ?? legacy?.user_id;
  const user = existing ?? crypto.randomUUID();
  const now = Date.now();
  const name = profile.name?.trim() || profile.email;
  const statements: D1PreparedStatement[] = [];
  if (!existing) {
    statements.push(db.prepare("INSERT INTO users(id,created_at) VALUES (?,?)").bind(user, now),
      db.prepare("INSERT INTO ledgers(user_id) VALUES (?)").bind(user),
      db.prepare("INSERT INTO access_policy(user_id,nickname,app_channel) VALUES (?,?,?)").bind(user, name.slice(0, 25), app.channel));
  }
  if (!linked) {
    statements.push(db.prepare(`INSERT INTO google_identities(google_sub,app_channel,user_id,email,display_name,linked_at)
      VALUES (?,?,?,?,?,?)`).bind(profile.sub, app.channel, user, profile.email, name, now));
  } else {
    statements.push(db.prepare("UPDATE google_identities SET email=?,display_name=? WHERE google_sub=? AND app_channel=?")
      .bind(profile.email, name, profile.sub, app.channel));
  }
  const activateAdmin = app.channel === "admin" && linked?.tier !== "OWNER";
  const activateProd = app.channel === "prod" && owner && !linked;
  if (activateAdmin || activateProd) {
    statements.push(db.prepare(`UPDATE access_policy SET tier=?,vision='approved',cloud='approved',dots='approved',version=?
      WHERE user_id=? AND blocked=0`).bind(activateAdmin ? "OWNER" : "VIP", crypto.randomUUID(), user));
  }
  statements.push(db.prepare(`INSERT INTO device_tokens(hash,user_id,created_at,google_sub,app_channel) VALUES (?,?,?,?,?)`)
    .bind(tokenHash, user, now, profile.sub, app.channel));
  await db.batch(statements);
  return { user, sameAccount: legacy?.user_id === user };
}

export async function appExchange(request: Request, env: Env) {
  const input = z.strictObject({ code: token, verifier: token, channel }).safeParse(await readJson(request));
  if (!input.success) throw invalid();
  const { code, verifier } = input.data;
  const row = await env.DB.prepare(`DELETE FROM app_auth_codes WHERE code_hash=? AND challenge=? AND expires_at>?
    AND json_extract(payload,'$.app.channel')=? RETURNING payload`)
    .bind(await digest(code), await digest(verifier), Date.now(), input.data.channel).first<{ payload: string }>();
  if (!row) throw invalid();
  const { app, profile } = JSON.parse(row.payload) as { app: App; profile: Profile };
  const deviceToken = randomToken();
  const tokenHash = await digest(deviceToken);
  // Another device can link the same Google account while this device is exchanging its code.
  const result = await linkDevice(env, app, profile, tokenHash).catch(error => {
    if (!(error instanceof Error) || !error.message.includes("UNIQUE constraint failed: google_identities.")) throw error;
    return linkDevice(env, app, profile, tokenHash);
  });
  return json({ ...await status(env.DB, result.user), token: deviceToken, sameAccount: result.sameAccount });
}
