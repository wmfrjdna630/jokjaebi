import { z } from "zod";
import { bodyText, json, Problem, readJson, type Env } from "./http.ts";

export const scope = "ledger";
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const verifierPattern = /^[A-Za-z0-9._~-]{43,128}$/;
const minute = 60_000;
const day = 24 * 60 * minute;
const accessLifetime = 60 * minute;

function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function randomToken() {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function digest(value: string) {
  return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));
}

export function originFor(env: Env, url: URL) {
  const isLoopback = url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname);
  if (isLoopback) return url.origin;
  if (url.origin !== env.PUBLIC_ORIGIN || url.protocol !== "https:") {
    throw new Problem(421, "invalid_origin", "올바른 HTTPS 서버 주소를 사용해 주세요.");
  }
  return env.PUBLIC_ORIGIN;
}

async function form(request: Request) {
  if (!request.headers.get("Content-Type")?.startsWith("application/x-www-form-urlencoded")) {
    throw new Problem(400, "invalid_request", "올바른 OAuth 양식이 필요해요.");
  }
  const params = new URLSearchParams(await bodyText(request, 8192));
  if (new Set(params.keys()).size !== Array.from(params.keys()).length) {
    throw new Problem(400, "invalid_request", "중복된 OAuth 매개변수가 있어요.");
  }
  return params;
}

function redirectAllowed(raw: string, origin: string) {
  try {
    const uri = new URL(raw);
    if (uri.username || uri.password || uri.search || uri.hash || uri.href !== raw) return false;
    if (uri.origin === "https://chatgpt.com") {
      return uri.pathname === "/connector_platform_oauth_redirect" ||
        /^\/connector\/oauth\/[A-Za-z0-9_-]{1,200}$/.test(uri.pathname);
    }
    return new URL(origin).protocol === "http:" && uri.protocol === "http:" &&
      ["localhost", "127.0.0.1"].includes(uri.hostname);
  } catch {
    return false;
  }
}

export function discovery(origin: string, path: string) {
  if (path === "/.well-known/oauth-protected-resource/mcp" || path === "/.well-known/oauth-protected-resource") {
    return json({ resource: `${origin}/mcp`, authorization_servers: [origin], scopes_supported: [scope],
      bearer_methods_supported: ["header"], resource_name: "족제비 가계부" });
  }
  if (path === "/.well-known/oauth-authorization-server") {
    return json({
      issuer: origin,
      authorization_endpoint: `${origin}/oauth/authorize`,
      token_endpoint: `${origin}/oauth/token`,
      registration_endpoint: `${origin}/oauth/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      token_endpoint_auth_methods_supported: ["none"],
      code_challenge_methods_supported: ["S256"],
      authorization_response_iss_parameter_supported: true,
      scopes_supported: [scope],
    });
  }
  return null;
}

const registration = z.object({
  redirect_uris: z.array(z.string().max(2048)).length(1),
  token_endpoint_auth_method: z.literal("none").optional(),
});

async function register(request: Request, db: D1Database, origin: string) {
  const parsed = registration.safeParse(await readJson(request));
  const redirect = parsed.data?.redirect_uris[0];
  if (!parsed.success || !redirect || !redirectAllowed(redirect, origin)) {
    throw new Problem(400, "invalid_client_metadata", "지원하는 ChatGPT OAuth 콜백 주소가 필요해요.");
  }
  const clientId = randomToken();
  const row = await db.prepare(`INSERT INTO oauth_clients(id, redirect_uri) VALUES (?, ?)
    ON CONFLICT(redirect_uri) DO UPDATE SET redirect_uri = excluded.redirect_uri RETURNING id`)
    .bind(clientId, redirect).first<{ id: string }>();
  return json({ client_id: row!.id, redirect_uris: [redirect], token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], scope }, 201);
}

const escape = (value: string) => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;")
  .replaceAll("<", "&lt;").replaceAll(">", "&gt;");

async function authorize(request: Request, db: D1Database, url: URL, origin: string) {
  const params = url.searchParams;
  const clientId = params.get("client_id");
  const redirect = params.get("redirect_uri");
  const challenge = params.get("code_challenge");
  const state = params.get("state");
  const resource = `${origin}/mcp`;
  const client = await db.prepare("SELECT redirect_uri FROM oauth_clients WHERE id = ?").bind(clientId)
    .first<{ redirect_uri: string }>();
  if (!client || client.redirect_uri !== redirect || !challenge || !tokenPattern.test(challenge) ||
      params.get("code_challenge_method") !== "S256" || params.get("response_type") !== "code" ||
      !state || state.length > 1024 || url.search.length > 4096 ||
      (params.has("scope") && params.get("scope") !== scope) ||
      (params.has("resource") && params.get("resource") !== resource) ||
      new Set(params.keys()).size !== Array.from(params.keys()).length) {
    throw new Problem(400, "invalid_request", "ChatGPT 연동 요청을 확인할 수 없어요.");
  }
  const callback = new URL(client.redirect_uri);
  if (request.method === "POST") {
    if (request.headers.get("Origin") !== origin) {
      return consentPage(url, callback, 403, "브라우저의 승인 요청을 확인할 수 없었어요. 코드를 다시 입력해 주세요.");
    }
    const approval = await form(request);
    callback.searchParams.set("state", state);
    callback.searchParams.set("iss", origin);
    if (approval.get("decision") === "deny") {
      callback.searchParams.set("error", "access_denied");
      return Response.redirect(callback, 303);
    }
    const pairing = approval.get("pairing")?.trim();
    if (approval.get("decision") === "approve" && pairing && tokenPattern.test(pairing)) {
      const code = randomToken();
      const codeHash = await digest(code);
      const pairingHash = await digest(pairing);
      const now = Date.now();
      const [claimed] = await db.batch([
        db.prepare(`UPDATE pairing_codes SET consumed_by = ? WHERE hash = ? AND purpose = 'dots'
          AND expires_at > ? AND consumed_by IS NULL`).bind(codeHash, pairingHash, now),
        db.prepare(`INSERT INTO oauth_codes (hash, user_id, client_id, resource, challenge, expires_at)
          SELECT ?, user_id, ?, ?, ?, ? FROM pairing_codes WHERE hash = ? AND consumed_by = ?`)
          .bind(codeHash, clientId, resource, challenge, now + 3 * minute, pairingHash, codeHash),
      ]);
      if (claimed.meta.changes === 1) {
        callback.searchParams.set("code", code);
        return Response.redirect(callback, 303);
      }
    }
    return consentPage(url, callback, 400, "코드가 만료되었거나 이미 사용됐어요. 앱에서 새 코드를 발급해 주세요.");
  }
  return consentPage(url, callback);
}

function consentPage(url: URL, callback: URL, status = 200, message = "") {
  return new Response(`<!doctype html><html lang="ko"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1"><title>족제비 가계부 연결</title>
    <style>body{background:#fbf6f7;color:#34252c;font:16px system-ui,sans-serif;padding:32px 20px}main{max-width:480px;margin:auto}
    label,input{display:block}input{box-sizing:border-box;width:100%;padding:12px;margin:8px 0 16px;font:inherit}
    button{padding:10px 18px;border:1px solid #725664;border-radius:8px;background:white;color:inherit;font:inherit}
    button:first-of-type{background:#725664;color:white}</style></head>
    <body><main><h1>족제비 가계부 연결</h1><p>승인하면 ChatGPT가 이 계정의 가계부를 조회하고 기록을 등록·수정·삭제할 수 있어요.</p>
    ${message ? `<p role="alert">${escape(message)}</p>` : ""}
    <form method="post" action="${escape(url.pathname + url.search)}">
    <p id="pairing-help">휴대폰 앱의 <strong>설정 → 클라우드 동기화 / 닷츠 연동 → 닷츠 연결 코드 발급</strong>에서 받은 코드를 붙여넣으세요.</p>
    <label for="pairing">닷츠 연결 코드</label>
    <input id="pairing" name="pairing" type="password" autocomplete="off" autocapitalize="none" spellcheck="false"
      aria-describedby="pairing-help" maxlength="64" autofocus required>
    <button name="decision" value="approve">연결 승인</button>
    <button name="decision" value="deny" formnovalidate>취소</button></form></main></body></html>`, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      // Keep Origin on same-origin form POSTs. Chromium also checks form-action on the callback redirect.
      "Referrer-Policy": "same-origin",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' ${callback.origin}; frame-ancestors 'none'; base-uri 'none'`,
    },
  });
}

async function exchange(request: Request, db: D1Database, resource: string) {
  const params = await form(request);
  const grant = params.get("grant_type");
  const clientId = params.get("client_id");
  if (!clientId || !tokenPattern.test(clientId) || request.headers.has("Authorization") || params.has("client_secret")) {
    throw new Problem(400, "invalid_client", "공개 OAuth 클라이언트를 확인할 수 없어요.");
  }
  if ((params.has("resource") && params.get("resource") !== resource) ||
      (params.has("scope") && params.get("scope") !== scope)) {
    throw new Problem(400, "invalid_target", "요청한 OAuth 리소스가 올바르지 않아요.");
  }
  const access = randomToken();
  const refresh = randomToken();
  const [accessHash, refreshHash] = await Promise.all([digest(access), digest(refresh)]);
  const now = Date.now();
  let claim: D1PreparedStatement;
  let issue: D1PreparedStatement;
  const invalidGrant = () => new Problem(400, "invalid_grant", "만료되었거나 사용할 수 없는 OAuth 승인 정보예요.");
  if (grant === "authorization_code") {
    const code = params.get("code");
    const verifier = params.get("code_verifier");
    const redirect = params.get("redirect_uri");
    if (!code || !tokenPattern.test(code) || !verifier || !verifierPattern.test(verifier) || !redirect) throw invalidGrant();
    const [hash, challenge] = await Promise.all([digest(code), digest(verifier)]);
    claim = db.prepare(`UPDATE oauth_codes SET consumed_by = ? WHERE hash = ? AND client_id = ?
      AND resource = ? AND challenge = ? AND expires_at > ? AND consumed_by IS NULL
      AND EXISTS (SELECT 1 FROM oauth_clients WHERE id = ? AND redirect_uri = ?)`)
      .bind(accessHash, hash, clientId, resource, challenge, now, clientId, redirect);
    issue = db.prepare(`INSERT INTO oauth_tokens (hash, user_id, client_id, resource, kind, family, expires_at)
      SELECT ?, user_id, client_id, resource, 'access', ?, ? FROM oauth_codes WHERE hash = ? AND consumed_by = ?
      UNION ALL
      SELECT ?, user_id, client_id, resource, 'refresh', ?, ? FROM oauth_codes WHERE hash = ? AND consumed_by = ?`)
      .bind(accessHash, accessHash, now + accessLifetime, hash, accessHash, refreshHash, accessHash, now + 90 * day, hash, accessHash);
  } else if (grant === "refresh_token") {
    const old = params.get("refresh_token");
    if (!old || !tokenPattern.test(old)) throw invalidGrant();
    const hash = await digest(old);
    claim = db.prepare(`UPDATE oauth_tokens SET consumed_by = ? WHERE hash = ? AND client_id = ?
      AND resource = ? AND kind = 'refresh' AND expires_at > ? AND consumed_by IS NULL`)
      .bind(accessHash, hash, clientId, resource, now);
    issue = db.prepare(`INSERT INTO oauth_tokens (hash, user_id, client_id, resource, kind, family, expires_at)
      SELECT ?, user_id, client_id, resource, 'access', family, ? FROM oauth_tokens WHERE hash = ? AND consumed_by = ?
      UNION ALL
      SELECT ?, user_id, client_id, resource, 'refresh', family, ? FROM oauth_tokens WHERE hash = ? AND consumed_by = ?`)
      .bind(accessHash, now + accessLifetime, hash, accessHash, refreshHash, now + 90 * day, hash, accessHash);
  } else {
    throw new Problem(400, "unsupported_grant_type", "지원하지 않는 OAuth 요청이에요.");
  }
  const [claimed] = await db.batch([claim, issue]);
  if (claimed.meta.changes !== 1) {
    if (grant === "refresh_token") {
      const hash = await digest(params.get("refresh_token")!);
      await db.prepare(`DELETE FROM oauth_tokens WHERE (user_id, family) IN (
        SELECT user_id, family FROM oauth_tokens WHERE hash = ? AND client_id = ?
        AND resource = ? AND kind = 'refresh' AND consumed_by IS NOT NULL AND expires_at > ?)`)
        .bind(hash, clientId, resource, now).run();
    }
    throw invalidGrant();
  }
  return json({ access_token: access, token_type: "Bearer", expires_in: accessLifetime / 1000, refresh_token: refresh, scope },
    200, { Pragma: "no-cache" });
}

export async function oauth(request: Request, env: Env, url: URL, origin: string) {
  if (url.pathname === "/oauth/authorize" && ["GET", "POST"].includes(request.method)) {
    return authorize(request, env.DB, url, origin);
  }
  if (request.method === "POST" && url.pathname === "/oauth/register") return register(request, env.DB, origin);
  if (request.method === "POST" && url.pathname === "/oauth/token") return exchange(request, env.DB, `${origin}/mcp`);
  throw new Problem(405, "method_not_allowed", "지원하지 않는 OAuth 요청이에요.");
}

async function bearerHash(request: Request) {
  const value = request.headers.get("Authorization");
  const match = value?.match(/^Bearer ([A-Za-z0-9_-]{43})$/i);
  return match ? digest(match[1]) : null;
}

export async function mcpUser(request: Request, db: D1Database, origin: string) {
  const hash = await bearerHash(request);
  if (!hash) return null;
  return db.prepare(`SELECT user_id FROM oauth_tokens WHERE hash = ? AND kind = 'access'
    AND resource = ? AND expires_at > ?`).bind(hash, `${origin}/mcp`, Date.now()).first<string>("user_id");
}

export async function deviceUser(request: Request, db: D1Database) {
  const hash = await bearerHash(request);
  const user = hash && await db.prepare("SELECT user_id FROM device_tokens WHERE hash = ?").bind(hash).first<string>("user_id");
  if (!user) throw new Problem(401, "invalid_device", "클라우드 연결 권한이 만료됐어요.");
  return { user, hash };
}

export async function pairDevice(request: Request, db: D1Database) {
  const input = z.object({ code: z.string().trim().regex(tokenPattern) }).safeParse(await readJson(request));
  if (!input.success) throw new Problem(400, "invalid_pairing", "앱 연결 코드를 확인해 주세요.");
  const token = randomToken();
  const [hash, pairingHash] = await Promise.all([digest(token), digest(input.data.code)]);
  const now = Date.now();
  const [claimed] = await db.batch([
    db.prepare(`UPDATE pairing_codes SET consumed_by = ? WHERE hash = ? AND purpose = 'device'
      AND expires_at > ? AND consumed_by IS NULL`).bind(hash, pairingHash, now),
    db.prepare(`INSERT INTO device_tokens (hash, user_id, created_at)
      SELECT ?, user_id, ? FROM pairing_codes WHERE hash = ? AND consumed_by = ?`).bind(hash, now, pairingHash, hash),
    db.prepare(`INSERT OR IGNORE INTO access_policy(user_id, cloud, dots)
      SELECT user_id, 'approved', 'approved' FROM device_tokens WHERE hash=?`).bind(hash),
  ]);
  if (claimed.meta.changes !== 1) throw new Problem(400, "invalid_pairing", "코드가 만료되었거나 이미 사용됐어요.");
  return json({ token });
}

export async function newDotsCode(db: D1Database, user: string) {
  const code = randomToken();
  const hash = await digest(code);
  const expiresAt = Date.now() + 10 * minute;
  await db.batch([
    db.prepare("DELETE FROM pairing_codes WHERE user_id = ? AND purpose = 'dots'").bind(user),
    db.prepare("INSERT INTO pairing_codes (hash, user_id, purpose, expires_at) VALUES (?, ?, 'dots', ?)")
      .bind(hash, user, expiresAt),
  ]);
  return json({ code, expiresAt });
}
