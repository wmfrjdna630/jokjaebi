import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createContext, runInContext } from "node:vm";
import { setTimeout as delay } from "node:timers/promises";
import { build } from "esbuild";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { windows } from "../src/admin.ts";
import { digest, randomToken } from "../src/auth.ts";
import { L, model, type Entry } from "../src/model.ts";
import { pushSchema, Store } from "../src/store.ts";

let upstreamStatus = 200;
let calls = 0;
const owner = randomToken();
const master = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");
const origin = "http://localhost";
const resource = `${origin}/mcp`;
const redirect = "http://localhost:43210/callback";
const ownerEmail = "owner@gmail.com";
const shared = { id: crypto.randomUUID(), admin: randomToken(), prod: randomToken(), untagged: randomToken(),
  dots: randomToken(), code: randomToken() };
const googleCodes = new Map<string, { sub: string; challenge: string; verified: boolean }>();
let worker: Miniflare;
let db: Awaited<ReturnType<Miniflare["getD1Database"]>>;

before(async () => {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL("../src/index.ts", import.meta.url))],
    bundle: true, write: false, platform: "node", format: "esm", target: "es2022",
  });
  worker = new Miniflare(convertV4MiniflareOptions({
    modules: [{ type: "ESModule", path: "worker.mjs", contents: outputFiles[0].text }],
    compatibilityDate: "2026-07-01", compatibilityFlags: ["nodejs_compat"],
    outboundService: async request => {
      const host = new URL(request.url).hostname;
      if (host === "oauth2.googleapis.com") {
        const params = new URLSearchParams(await request.text());
        const code = params.get("code")!;
        const grant = googleCodes.get(code);
        assert.equal(params.get("client_id"), "mock-client");
        assert.equal(params.get("client_secret"), "mock-secret");
        assert.equal(params.get("redirect_uri"), `${origin}/oauth/google/callback`);
        assert.equal(grant?.challenge, await digest(params.get("code_verifier")!));
        return Response.json({ access_token: code });
      }
      if (host === "openidconnect.googleapis.com") {
        const code = request.headers.get("Authorization")!.slice(7);
        const { sub, verified } = googleCodes.get(code)!;
        googleCodes.delete(code);
        return Response.json({ sub, email: sub === "owner" ? ownerEmail : `${sub}@gmail.com`,
          email_verified: verified, name: `<Account ${sub}>` });
      }
      assert.equal(host, "generativelanguage.googleapis.com");
      assert.equal(request.headers.get("x-goog-api-key"), "AQ.secret-example");
      const body = JSON.parse(await request.text());
      const mode = body.generationConfig.responseJsonSchema.properties.mode.enum[0];
      assert.match(body.contents[0].parts[0].text, /이미지/);
      calls++;
      if (upstreamStatus === 204) return new Response("{}", { status: 200 });
      if (upstreamStatus !== 200) return new Response("AQ.secret-example", { status: upstreamStatus });
      const text = JSON.stringify({ mode, items: [], ignored: "private" });
      return Response.json({ candidates: [{ content: { parts: [{ text }] } }] });
    },
    bindings: { ADMIN_TOKEN: owner, VISION_MASTER_KEY: master,
      GOOGLE_CLIENT_ID: "mock-client", GOOGLE_CLIENT_SECRET: "mock-secret", OWNER_EMAIL: ownerEmail },
    d1Databases: ["DB"], ratelimits: { AUTH_LIMIT: { namespace_id: "1001", simple: { limit: 100, period: 60 } } },
  }));
  db = await worker.getD1Database("DB");
  for (const file of ["0001_ledger.sql", "0002_oauth.sql", "0003_operations.sql", "0004_google_auth.sql"]) {
    await migrate(file);
  }
  const now = Date.now();
  await db.batch([
    db.prepare("INSERT INTO users VALUES (?,?)").bind(shared.id, now),
    db.prepare("INSERT INTO ledgers(user_id) VALUES (?)").bind(shared.id),
    db.prepare(`INSERT INTO access_policy(user_id,app_channel,tier,vision,cloud,dots)
      VALUES (?,'admin','OWNER','approved','approved','approved')`).bind(shared.id),
    db.prepare("INSERT INTO google_identities VALUES ('owner',?,?,'Owner',?)").bind(shared.id, ownerEmail, now),
    db.prepare("INSERT INTO device_tokens VALUES (?,?,?,'owner','admin')").bind(await digest(shared.admin), shared.id, now),
    db.prepare("INSERT INTO device_tokens VALUES (?,?,?,'owner','prod')").bind(await digest(shared.prod), shared.id, now),
    db.prepare("INSERT INTO device_tokens(hash,user_id,created_at) VALUES (?,?,?)").bind(await digest(shared.untagged), shared.id, now),
    db.prepare("INSERT INTO oauth_clients VALUES ('old-client',?)").bind("http://localhost/old-callback"),
    db.prepare("INSERT INTO oauth_tokens VALUES (?,?, 'old-client',?, 'access','family',?,NULL)")
      .bind(await digest(shared.dots), shared.id, resource, now + 60_000),
    db.prepare("INSERT INTO oauth_codes VALUES (?,?, 'old-client',?, 'challenge',?,NULL)")
      .bind(await digest(shared.code), shared.id, resource, now + 60_000),
  ]);
  const blank = L.createEmptyLedger();
  const legacy = L.startPeriod(blank, "2027-01", "기존 관리자 관리 월", "2027-01-01", 0, "2027-01-01", "2027-01-30");
  await new Store(db, shared.id).push(pushSchema.parse({ id: crypto.randomUUID(), baseRevision: 0, changes: ledgerChanges(blank, legacy) }));
  await migrate("0005_channel_isolation.sql");
  await migrate("0006_app_logs.sql");
});

after(async () => worker?.dispose());

async function migrate(file: string) {
  const sql = await readFile(new URL(`../migrations/${file}`, import.meta.url), "utf8");
  await db.batch(sql.split(";").map(value => value.trim()).filter(Boolean).map(value => db.prepare(value)));
}

function ledgerChanges(before: ReturnType<typeof L.createEmptyLedger>, after: ReturnType<typeof L.createEmptyLedger>) {
  return model.diff(model.flatten(before), model.flatten(after)).map(change => ({ ...change, updatedAt: Date.now() }));
}

function send(path: string, options?: Parameters<Miniflare["dispatchFetch"]>[1]) {
  return worker.dispatchFetch(origin + path, options);
}

function post(path: string, body: unknown, token?: string) {
  return send(path, {
    method: "POST", body: JSON.stringify(body),
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream",
      ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
}

test("diagnostic logs validate payloads, isolate channels, filter and page results, and expire old rows", async () => {
  const signedIn = (await appGoogle("log-device", "dev"))!;
  assert.equal(signedIn.status, 200);
  const { token } = await signedIn.json() as { token: string };
  const now = Date.now();
  const warning = { id: crypto.randomUUID(), created_at: now, app_channel: "prod", source: "android",
    level: "WARN", component: "Ledger", event: "ledger.load", error_type: "IOException",
    callsite: "LedgerFiles.kt:22", version_code: 10, meta_json: {} };
  const error = { ...warning, id: crypto.randomUUID(), created_at: now - 1, level: "ERROR" };
  const info = { ...warning, id: crypto.randomUUID(), level: "INFO" };
  const ingest = (logs: unknown[], bearer = token) => post("/api/logs/ingest", { logs }, bearer);
  const query = (filters: unknown, bearer = owner) => post("/api/admin/logs", filters, bearer);
  assert.equal((await ingest([warning], randomToken())).status, 401);
  assert.equal((await ingest([warning], await device())).status, 403);
  assert.equal((await query({}, token)).status, 401);
  assert.equal((await post("/api/admin/logs/clear", { scope: "dev" }, token)).status, 401);
  for (const item of [
    { ...warning, event: "ledger.secret_note" },
    { ...warning, error_type: "A_REAL_SECRET" },
    { ...warning, callsite: "C:/private/LedgerFiles.kt:22" },
    { ...warning, meta_json: { amount: 50000 } },
    { ...warning, meta_json: { durationMs: "개인 메모" } },
    { ...warning, message: "가맹점 이름" },
    { ...warning, source: "server" },
  ]) assert.equal((await ingest([item])).status, 400);
  assert.deepEqual(await (await ingest([warning, error, info])).json(), { accepted: 2, uploadLevel: "WARN" });
  assert.deepEqual(await (await ingest([warning, error])).json(), { accepted: 0, uploadLevel: "WARN" });
  const read = { channel: "dev", component: "Ledger", q: "ledger.load", range: "24h", limit: 1 };
  const first = await (await query(read)).json() as {
    items: Array<{ id: string; app_channel: string; user_id: string }>;
    nextCursor: object;
    summary: { error24h: number; warn24h: number };
    users: Array<{ user_id: string; nickname: string; app_channel: string; display_name: string | null }>;
  };
  assert.equal(first.items[0].app_channel, "dev");
  assert.equal(first.items[0].id, warning.id);
  const devUser = first.users.find(u => u.user_id === first.items[0].user_id);
  assert.equal(devUser?.app_channel, "dev");
  assert.equal(devUser?.display_name, "<Account log-device>");
  assert.ok(first.summary.error24h >= 1 && first.summary.warn24h >= 1);
  assert.ok(first.nextCursor);
  const second = await (await query({ ...read, cursor: first.nextCursor, userId: first.items[0].user_id })).json() as typeof first;
  assert.equal(second.items[0].id, error.id);
  assert.equal(second.nextCursor, null);
  assert.equal((await (await query({ ...read, view: "errors" })).json() as typeof first).items[0].id, error.id);
  assert.deepEqual((await (await query({ ...read, channel: "prod" })).json() as typeof first).items, []);
  await db.prepare("UPDATE service_config SET log_upload_level='DEBUG' WHERE id=1").run();
  assert.deepEqual(await (await ingest([info])).json(), { accepted: 1, uploadLevel: "DEBUG" });
  assert.equal((await (await query({ ...read, limit: 5, view: "all" })).json() as typeof first).items.length, 3);
  await db.prepare("UPDATE access_policy SET blocked=1 WHERE user_id=?").bind(first.items[0].user_id).run();
  assert.equal((await ingest([warning])).status, 403);
  await db.prepare("UPDATE service_config SET log_upload_level='WARN' WHERE id=1").run();

  await db.batch([
    db.prepare("UPDATE app_logs SET created_at=?, received_at=? WHERE id=?").bind(now - 8 * 86_400_000, now - 8 * 86_400_000, info.id),
    db.prepare("UPDATE app_logs SET created_at=?, received_at=? WHERE id=?").bind(now - 31 * 86_400_000, now - 31 * 86_400_000, error.id),
    db.prepare("UPDATE app_log_cleanup SET last_run=0 WHERE id=1"),
  ]);
  assert.equal((await query({ view: "all", range: "30d" })).status, 200);
  assert.deepEqual((await db.prepare("SELECT id FROM app_logs WHERE id IN (?, ?, ?)").bind(warning.id, error.id, info.id).all()).results,
    [{ id: warning.id }]);
  assert.deepEqual(await (await post("/api/admin/logs/clear", { scope: "dev" }, owner)).json(), { deleted: 1 });

  const failedDots = await startDots("unverified-dots", false);
  assert.equal(failedDots.consent.status, 403);
  const mcpLogs = await (await query({ channel: "server", component: "Mcp", q: "google_failed", range: "24h" })).json() as {
    items: Array<{ component: string; event: string; error_type: string }>;
  };
  assert.equal(mcpLogs.items[0]?.event, "mcp.request");
  assert.equal(mcpLogs.items[0]?.error_type, "google_failed");
});

async function device() {
  const id = crypto.randomUUID();
  const code = randomToken();
  await db.batch([
    db.prepare("INSERT INTO users VALUES (?, ?)").bind(id, Date.now()),
    db.prepare("INSERT INTO ledgers(user_id) VALUES (?)").bind(id),
    db.prepare("INSERT INTO pairing_codes(hash, user_id, purpose, expires_at) VALUES (?, ?, 'device', ?)")
      .bind(await digest(code), id, Date.now() + 60_000),
  ]);
  const response = await post("/api/device/pair", { code });
  assert.equal(response.status, 200);
  const { token } = await response.json() as { token: string };
  assert.equal((await post("/api/device/pair", { code })).status, 400);
  return token;
}

function redeem(params: Record<string, string>) {
  return send("/oauth/token", { method: "POST", body: new URLSearchParams(params).toString(),
    headers: { "Content-Type": "application/x-www-form-urlencoded" } });
}

type WorkerResponse = Awaited<ReturnType<Miniflare["dispatchFetch"]>>;

function cookie(response: WorkerResponse) {
  return response.headers.get("Set-Cookie")!.split(";")[0];
}

async function googleCallback(start: WorkerResponse, sub: string, verified = true, checkBrowser = false) {
  assert.equal(start.status, 303);
  const url = new URL(start.headers.get("Location")!);
  assert.equal(url.origin, "https://accounts.google.com");
  assert.equal(url.searchParams.get("scope"), "openid email profile");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  const code = randomToken();
  googleCodes.set(code, { sub, challenge: url.searchParams.get("code_challenge")!, verified });
  const callback = `/oauth/google/callback?state=${url.searchParams.get("state")}&code=${code}`;
  if (checkBrowser) assert.equal((await send(callback)).status, 400);
  const options = { redirect: "manual" as const, headers: { Cookie: cookie(start) } };
  const response = await send(callback, options);
  assert.equal((await send(callback, options)).status, 400);
  return response;
}

async function appGoogle(sub: string, channel = "prod", legacy?: string, checkProof = false, verified = true) {
  const verifier = randomToken();
  const returnState = randomToken();
  const launch = await post("/auth/app/start", { channel, returnState, challenge: await digest(verifier) }, legacy);
  assert.equal(launch.status, 200);
  const { url } = await launch.json() as { url: string };
  const parsed = new URL(url);
  const start = await send(parsed.pathname + parsed.search, { redirect: "manual" });
  const callback = await googleCallback(start, sub, verified, checkProof);
  assert.equal(callback.status, 200);
  const html = await callback.text();
  const link = new URL(html.match(/href="(jokjebi-[^"]+)"/)![1].replaceAll("&amp;", "&"));
  assert.equal(link.protocol, `jokjebi-${channel}:`);
  assert.equal(link.searchParams.get("state"), returnState);
  if (!verified) {
    assert.equal(link.searchParams.get("error"), "google_failed");
    assert.equal(link.searchParams.get("code"), null);
    return null;
  }
  assert.ok(link.searchParams.get("code"), html);
  const exchange = { code: link.searchParams.get("code"), channel, verifier };
  if (checkProof) {
    assert.equal((await post("/api/auth/google/exchange", { ...exchange, verifier: randomToken() })).status, 400);
    assert.equal((await post("/api/auth/google/exchange", { ...exchange, channel: channel === "dev" ? "prod" : "dev" })).status, 400);
  }
  const result = await post("/api/auth/google/exchange", exchange);
  if (checkProof) assert.equal((await post("/api/auth/google/exchange", exchange)).status, 400);
  return result;
}

async function startDots(sub: string, verified = true) {
  const register = await post("/oauth/register", { redirect_uris: [redirect], token_endpoint_auth_method: "none" });
  assert.equal(register.status, 201);
  const { client_id } = await register.json() as { client_id: string };
  const verifier = randomToken();
  const params = new URLSearchParams({
    client_id, redirect_uri: redirect, state: "test-state", code_challenge: await digest(verifier),
    code_challenge_method: "S256", response_type: "code", scope: "ledger", resource,
  });
  const path = `/oauth/authorize?${params}`;
  const consent = await googleCallback(await send(path, { redirect: "manual" }), sub, verified);
  return { consent, client_id, verifier };
}

async function authorize(deviceToken: string) {
  const sub = `user-${crypto.randomUUID()}`;
  const linked = (await appGoogle(sub, "prod", deviceToken))!;
  assert.equal(linked.status, 200);
  return authorizeGoogle(sub);
}

async function authorizeGoogle(sub: string) {
  const { consent, client_id, verifier } = await startDots(sub);
  assert.equal(consent.status, 200);
  assert.equal(consent.headers.get("Referrer-Policy"), "same-origin");
  assert.ok(consent.headers.get("Content-Security-Policy")?.split("; ")
    .includes(`form-action 'self' ${new URL(redirect).origin}`));
  const html = await consent.text();
  assert.match(html, /ChatGPT/);
  const approval = (requestOrigin = origin) => send("/oauth/authorize", { method: "POST", redirect: "manual",
    headers: { Origin: requestOrigin, Cookie: cookie(consent), "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ consent: html.match(/name="consent" value="([^"]+)"/)![1], decision: "approve" }).toString() });
  for (const requestOrigin of ["null", "https://other.example"]) {
    const rejected = await approval(requestOrigin);
    assert.equal(rejected.status, 403);
    assert.match(await rejected.text(), /invalid_origin/);
  }
  const approvalResponse = await approval();
  assert.equal(approvalResponse.status, 303);
  const callback = new URL(approvalResponse.headers.get("Location")!);
  assert.equal(callback.searchParams.get("state"), "test-state");
  assert.equal(callback.searchParams.get("iss"), origin);
  assert.equal((await approval()).status, 400);
  const exchange = { grant_type: "authorization_code", client_id, resource, redirect_uri: redirect,
    code: callback.searchParams.get("code")!, code_verifier: verifier };
  assert.equal((await redeem({ ...exchange, code_verifier: randomToken() })).status, 400);
  assert.equal((await redeem({ ...exchange, resource: "https://other.example/mcp" })).status, 400);
  const granted = await redeem(exchange);
  assert.equal(granted.status, 200);
  assert.equal((await redeem(exchange)).status, 400);
  return { client_id, ...await granted.json() as { access_token: string; refresh_token: string } };
}

async function rpc<T>(token: string, method: string, params: unknown): Promise<T> {
  const response = await post("/mcp", { jsonrpc: "2.0", id: 1, method, params }, token);
  assert.equal(response.status, 200);
  const payload = await response.json() as { result: T; error?: unknown };
  assert.equal(payload.error, undefined, JSON.stringify(payload.error));
  return payload.result;
}

interface ToolValue {
  error?: string;
  result?: Entry & { id: string };
  balance?: number;
  available?: number;
  fixedExpense?: number;
  items?: Entry[];
  fixed?: Entry[];
}
async function tool(token: string, name: string, args: unknown) {
  const result = await rpc<{ content: { text: string }[]; isError: boolean }>(token, "tools/call", { name, arguments: args });
  return JSON.parse(result.content[0].text) as ToolValue;
}

async function pull(token: string, since: number) {
  const response = await post("/api/sync/pull", { since }, token);
  assert.equal(response.status, 200);
  return await response.json() as { revision: number; changes: Parameters<typeof model.apply>[1]; history: { revision: number; revertedAt: number | null }[] };
}

test("channel migration keeps the old admin ledger and expires its shared credentials", async () => {
  const { changes, revision } = await pull(shared.admin, 0);
  assert.equal(revision, 1);
  assert.match(JSON.stringify(changes), /기존 관리자 관리 월/);
  assert.equal((await post("/api/admin/dashboard", {}, shared.admin)).status, 200);
  assert.equal((await post("/api/status", {}, shared.prod)).status, 401);
  assert.equal((await post("/api/status", {}, shared.untagged)).status, 401);
  assert.equal((await post("/mcp", {}, shared.dots)).status, 401);
  assert.equal(await db.prepare("SELECT COUNT(*) AS count FROM oauth_tokens WHERE user_id=?").bind(shared.id).first("count"), 0);
  assert.equal(await db.prepare("SELECT COUNT(*) AS count FROM oauth_codes WHERE user_id=?").bind(shared.id).first("count"), 0);
  assert.equal((await startDots("owner")).consent.status, 403);
});

test("OAuth discovery, rotation, device/MCP boundaries, separate accounts", async () => {
  const denied = await post("/mcp", {});
  assert.equal(denied.status, 401);
  assert.match(denied.headers.get("WWW-Authenticate")!, /oauth-protected-resource\/mcp/);
  const metadata = await send("/.well-known/oauth-protected-resource/mcp");
  assert.deepEqual((await metadata.json() as { authorization_servers: string[] }).authorization_servers, [origin]);
  assert.equal((await post("/oauth/register", { redirect_uris: ["https://other.example/callback"] })).status, 400);

  const owner = await device();
  const other = await device();
  const tokens = await authorize(owner);
  const token = tokens.access_token;
  assert.equal((await post("/mcp", {}, owner)).status, 401);
  assert.equal((await post("/api/sync/pull", { since: 0 }, token)).status, 401);
  const tools = await rpc<{ tools: { name: string }[] }>(token, "tools/list", {});
  assert.equal(tools.tools.length, 19);
  const init = await rpc<{ protocolVersion: string }>(token, "initialize", {
    protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "integration", version: "1" },
  });
  assert.equal(init.protocolVersion, "2025-11-25");
  const period = await tool(token, "create_period", { start: "2027-01-01", end: "2027-01-31" });
  assert.ok(period.result?.id);
  assert.equal((await pull(other, 0)).revision, 0);

  const refresh = { grant_type: "refresh_token", client_id: tokens.client_id, refresh_token: tokens.refresh_token, resource };
  const renewed = await redeem(refresh);
  assert.equal(renewed.status, 200);
  const { access_token } = await renewed.json() as { access_token: string };
  assert.ok((await tool(access_token, "list_periods", {})).items?.length);
  assert.equal((await redeem(refresh)).status, 400);
  assert.equal((await post("/mcp", {}, access_token)).status, 401);
  assert.equal((await post("/api/device/revoke-dots", {}, owner)).status, 200);
});

test("app and Dots merge distinct entries, keep newest edits and tombstones, and undo without losing unrelated work", async () => {
  const appToken = await device();
  const { access_token } = await authorize(appToken);
  const missing = await tool(access_token, "add_entry", { date: "2027-01-12", name: "라면", kind: "EXPENSE", amount: 2000 });
  assert.equal(missing.error, "period_not_found");
  const rule = await tool(access_token, "add_rule", { day: 9, name: "통신비", kind: "EXPENSE", amount: 3000, holidayShift: "NEXT" });
  assert.ok(rule.result?.id);
  const period = await tool(access_token, "create_period", { start: "2027-02-01", end: "2027-02-28", carry: 10000 });
  const periodId = period.result!.id;
  const first = await pull(appToken, 0);
  const cached = model.inflate(model.apply(model.flatten(L.createEmptyLedger()), first.changes));
  const offline = L.saveEntry(cached, cached.periods[0], {
    id: "offline-entry", date: "2027-02-05", kind: "EXPENSE", name: "커피", amount: 1500,
    account: "", memo: "", ruleId: null, due: null, unconfirmed: false,
  }, "2027-02-05");
  const earlier = Date.now() - 1000;
  const args = { date: "2027-02-05", name: "라면", kind: "EXPENSE", amount: 2000, requestId: "ramen-integration" };
  const ramen = await tool(access_token, "add_entry", args);
  assert.deepEqual(await tool(access_token, "add_entry", args), ramen);
  assert.equal(ramen.result?.memo, "라면");
  const push = { id: "offline-sync-001", baseRevision: first.revision,
    changes: model.diff(model.flatten(cached), model.flatten(offline)).map((change) => ({ ...change, updatedAt: earlier })) };
  const sent = await post("/api/sync/push", push, appToken);
  assert.equal(sent.status, 200, await sent.clone().text());
  assert.deepEqual(await (await post("/api/sync/push", push, appToken)).json(), await sent.json());
  const summary = await tool(access_token, "get_ledger_overview", { asOf: "2027-02-05" });
  assert.equal(summary.balance, 6500);
  assert.equal(summary.fixedExpense, 3000);
  assert.equal(summary.available, 3500);
  const upcoming = await tool(access_token, "get_upcoming_obligations", { asOf: "2027-02-05" });
  assert.equal(upcoming.fixed?.[0].date, "2027-02-10");
  const merged = await pull(appToken, first.revision);
  assert.equal(merged.changes.length, 2);

  const deleted = await tool(access_token, "delete_entry", { id: ramen.result!.id });
  assert.ok(deleted.result);
  const change = { key: JSON.stringify(["entry", ramen.result!.id]), deleted: false,
    value: { ...ramen.result, periodId, amount: 2200 }, updatedAt: earlier };
  const stale = await post("/api/sync/push", { id: "stale-resurrection", baseRevision: merged.revision, changes: [change] }, appToken);
  assert.equal(stale.status, 200);
  assert.equal((await stale.json() as { conflicts: number }).conflicts, 1);
  assert.equal((await tool(access_token, "get_ledger_overview", { asOf: "2027-02-05" })).balance, 8500);
  const rollback = await post("/api/sync/rollback", { id: "rollback-delete-1" }, appToken);
  assert.equal(rollback.status, 200, await rollback.clone().text());
  assert.equal((await tool(access_token, "get_ledger_overview", { asOf: "2027-02-05" })).balance, 6500);
  assert.equal((await tool(access_token, "delete_period", { id: periodId })).error, "confirmation_required");
  assert.equal((await tool(access_token, "add_entries_batch", { entries: [
    { ...args, name: "한 건", date: "2027-02-06" }, { ...args, date: "2027-03-06" },
  ] })).error, "period_not_found");
  assert.equal((await tool(access_token, "list_entries", { keyword: "한 건" })).items?.length, 0);
  const history = (await pull(appToken, merged.revision)).history;
  assert.ok(history.some((item) => item.revertedAt !== null));
});

test("the Android web sync queue retries a lost push receipt and imports newer server data", async () => {
  const token = await device();
  const { access_token } = await authorize(token);
  const today = "2027-02-10";
  let ledger = L.startPeriod(L.createEmptyLedger(), "2027-02", "테스트", "2027-02-01", 10000, today, "2027-02-28");
  let stored = "";
  let loseReceipt = true;
  const context = createContext({
    crypto, setTimeout, clearTimeout, document: { hidden: false },
  });
  for (const file of ["ledger.js", "files.js", "sync-model.js", "cloud-sync.js"]) {
    runInContext(await readFile(new URL(`../../web/${file}`, import.meta.url), "utf8"), context);
  }
  const bridge = {
    cloudSettings: () => JSON.stringify({ connected: true, url: origin }),
    cloudLoadState: () => stored,
    cloudSaveState: (value: string) => { stored = value; return true; },
    cloudRequest: (id: number, action: string, body: string) => {
      void (async () => {
        const response = await post(`/api/sync/${action}`, JSON.parse(body), token);
        let raw = await response.text();
        if (action === "push" && loseReceipt) {
          assert.equal(response.status, 200, raw);
          loseReceipt = false;
          raw = JSON.stringify({ error: "network", message: "오프라인" });
        }
        context.jokjebiCloudResponse(id, raw);
      })();
    },
  };
  const callbacks = {
    ledger: () => ledger,
    applyLedger: (next: typeof ledger) => { ledger = next; },
    canSync: () => true,
    changed: () => {},
    notice: () => {},
  };
  const create = () => context.JokjebiCloudSync.create(bridge, callbacks);
  let cloud = create();
  cloud.init();
  cloud.schedule(0);
  await until(() => cloud.snapshot().status === "오프라인");
  assert.ok(JSON.parse(stored).pending);

  cloud = create();
  cloud.init();
  cloud.schedule(0);
  await until(() => !!cloud.snapshot().lastSync && !cloud.snapshot().busy);
  assert.equal((await pull(token, 0)).revision, 1);
  await tool(access_token, "add_entry", { name: "라면", kind: "EXPENSE", amount: 2000, date: today });
  cloud.schedule(0);
  await until(() => ledger.periods[0].entries.length === 1 && !cloud.snapshot().busy);
  assert.equal(ledger.periods[0].entries[0].amount, 2000);
  assert.equal(cloud.snapshot().history[0].action, "add_entry");

  const backup = JSON.parse(JSON.stringify(ledger)) as typeof ledger;
  const added = backup.periods[0].entries[0];
  const removed = await tool(access_token, "delete_entry", { id: added.id });
  assert.ok(removed.result);
  ledger = backup;
  stored = "";
  cloud = create();
  cloud.init();
  cloud.schedule(0);
  await until(() => !!cloud.snapshot().lastSync && !cloud.snapshot().busy);
  assert.equal(ledger.periods[0].entries.length, 0);
  assert.equal((await tool(access_token, "list_entries", {})).items?.length, 0);
});

async function until(check: () => boolean) {
  for (let count = 0; count < 200; count++) {
    if (check()) return;
    await delay(15);
  }
  assert.fail("The Android web sync state did not reach the expected result.");
}


test("managed accounts require consent, revoke OAuth, and enforce admin and vision limits", async () => {
  const apply = { service: "vision", nickname: "신청자", memo: "테스트" };
  const registered = await post("/api/register", apply);
  const { token, id } = await registered.json() as { token: string; id: string };
  assert.ok(token && id);
  const dashboard = "/api/admin/dashboard";
  const users = "/api/admin/users";
  const config = "/api/admin/ai-config";
  const vision = "/api/vision/analyze";
  const image = { mode: "RULES", images: ["/9j/2Q=="] };
  const sync = () => post("/api/sync/pull", { since: 0 }, token);
  const current = async () => {
    const response = await post(dashboard, {}, owner);
    assert.equal(response.status, 200);
    const data = await response.json() as { users: {user_id: string; version: string}[] };
    const user = data.users.find(u => u.user_id.startsWith(id))!;
    return { user: user.user_id, version: user.version };
  };
  const change = async (action: string, service?: string) => post(users, { ...await current(), action, service }, owner);
  assert.equal((await post(dashboard, {}, token)).status, 401);
  assert.equal((await post(config, {}, randomToken())).status, 401);
  assert.equal((await sync()).status, 403);
  assert.equal((await post(vision, image, token)).status, 403);
  const before = await current();
  assert.equal((await change("approve", "vision")).status, 200);
  assert.equal((await post(users, { ...before, action: "block" }, owner)).status, 409);
  assert.equal((await change("approve", "cloud")).status, 400);
  assert.equal((await post(vision, image, token)).status, 503);
  const settings = { model: "gemini-test", daily: 1, monthly: 3, total_daily: 2, total_monthly: 10,
    enabled: 1, pilot: 0, notice: "공지", min_version: 8, maintenance: 0 };
  const saved = await post(config, { ...settings, version: "initial", key: "AQ.secret-example" }, owner);
  assert.equal(saved.status, 200);
  const raw = await saved.text();
  assert.doesNotMatch(raw, /secret-example|encrypted_key|라면/);
  const { version, hasKey } = JSON.parse(raw).config;
  assert.equal(hasKey, true);
  assert.equal((await post(config, { ...settings, version: "initial" }, owner)).status, 409);
  const stored = await db.prepare("SELECT encrypted_key FROM service_config").first<string>("encrypted_key");
  assert.ok(stored && !stored.includes("secret-example"));
  assert.equal((await post(vision, { ...image, prompt: "ignored" }, token)).status, 400);
  const both = await Promise.all([post(vision, image, token), post(vision, image, token)]);
  assert.deepEqual(both.map(r => r.status).sort(), [200, 429]);
  assert.deepEqual(await both.find(r => r.ok)!.json(), { mode: "RULES", items: [] });
  assert.equal(calls, 1);
  assert.equal((await sync()).status, 403);
  assert.equal((await post(users, { ...await current(), action: "limits", tier: "OWNER", daily: 5, monthly: null }, owner)).status, 400);
  assert.equal((await post(users, { ...await current(), action: "limits", tier: "VIP", daily: 5, monthly: null }, owner)).status, 200);
  assert.equal((await post(dashboard, {}, token)).status, 401);
  upstreamStatus = 402;
  const failed = await post(vision, image, token);
  assert.equal(failed.status, 502);
  assert.doesNotMatch(await failed.text(), /secret-example|402/);
  assert.equal((await post(vision, image, token)).status, 429);
  const failedDash = await (await post(dashboard, {}, owner)).text();
  assert.match(failedDash, /"result":"402(:[A-Z]{3})?"/);
  assert.doesNotMatch(failedDash, /secret-example/);
  const details = await post(config, { ...settings, version, total_daily: 10, total_monthly: 4 }, owner);
  const revised = (await details.json() as { config: { version: string } }).config.version;
  upstreamStatus = 204;
  assert.equal((await post(vision, image, token)).status, 502);
  assert.match(await (await post(dashboard, {}, owner)).text(), /"result":"parse"/);
  assert.equal((await post(vision, image, token)).status, 429); // user monthly
  await post(users, { ...await current(), action: "limits", tier: "FREE", daily: 5, monthly: 5 }, owner);
  upstreamStatus = 429;
  assert.equal((await post(vision, image, token)).status, 502);
  assert.equal((await post(vision, image, token)).status, 429); // global monthly
  assert.equal(calls, 4);
  const pilot = await post(config, { ...settings, version: revised, pilot: 1 }, owner);
  const pilotVersion = (await pilot.json() as { config: { version: string } }).config.version;
  assert.equal((await post(vision, image, token)).status, 503);
  const requestGpt = () => post("/api/apply", { ...apply, service: "dots" }, token);
  const serviceStates = async () => {
    const { cloud, dots } = await (await post("/api/status", {}, token)).json() as { cloud: string; dots: string };
    return [cloud, dots];
  };
  assert.equal((await requestGpt()).status, 200);
  assert.deepEqual(await serviceStates(), ["pending", "pending"]);
  const unapproved = (await startDots("unapproved")).consent;
  assert.equal(unapproved.status, 403);
  assert.match(await unapproved.text(), /GPT 연결을 확인해 주세요/);
  assert.equal((await change("deny", "dots")).status, 200);
  assert.deepEqual(await serviceStates(), ["denied", "denied"]);
  assert.equal((await requestGpt()).status, 200);
  assert.equal((await change("approve", "dots")).status, 200);
  assert.deepEqual(await serviceStates(), ["approved", "approved"]);
  assert.equal((await sync()).status, 200);
  const gptAccount = `user-${crypto.randomUUID()}`;
  assert.equal((await appGoogle(gptAccount, "prod", token))!.status, 200);
  const tokens = await authorizeGoogle(gptAccount);
  assert.equal((await change("revoke", "dots")).status, 200);
  assert.deepEqual(await serviceStates(), ["none", "none"]);
  assert.equal((await post("/mcp", {}, tokens.access_token)).status, 401);
  assert.equal((await sync()).status, 403);
  assert.equal((await requestGpt()).status, 200);
  assert.equal((await change("approve", "dots")).status, 200);
  const legacyTokens = await authorizeGoogle(gptAccount);
  assert.equal((await change("revoke", "cloud")).status, 200);
  assert.equal((await post("/mcp", {}, legacyTokens.access_token)).status, 401);
  assert.equal((await sync()).status, 403);
  assert.equal((await change("block")).status, 200);
  assert.equal((await post("/api/apply", apply, token)).status, 401);
  assert.equal((await appGoogle(gptAccount, "prod"))!.status, 403);
  assert.equal((await change("unblock")).status, 200);
  const unblockedLogin = await (await appGoogle(gptAccount, "prod"))!.json() as { token: string };
  assert.equal((await post("/api/apply", apply, unblockedLogin.token)).status, 200);
  assert.equal((await change("deny", "vision")).status, 200);
  assert.equal((await post(vision, image, unblockedLogin.token)).status, 403);
  const legacy = await device();
  assert.equal((await post(config, { ...settings, version: pilotVersion, maintenance: 1, clearKey: true, enabled: 0 }, owner)).status, 200);
  assert.equal((await post("/api/sync/pull", { since: 0 }, legacy)).status, 503);
  assert.equal((await post("/api/register", apply)).status, 503);
  assert.deepEqual(await (await post("/api/public", {})).json(), { notice: "공지", maintenance: true, minVersion: 8 });
});

test("managed sync starts on approval and stops during maintenance or after revocation", async () => {
  const context = createContext({ crypto, setTimeout, clearTimeout, document: { hidden: false } });
  for (const file of ["ledger.js", "files.js", "sync-model.js", "cloud-sync.js"]) {
    runInContext(await readFile(new URL(`../../web/${file}`, import.meta.url), "utf8"), context);
  }
  const events: string[] = [];
  const access = { vision: "approved", cloud: "none", maintenance: false };
  const bridge = {
    cloudSettings: () => JSON.stringify({ connected: true, managed: true }),
    cloudLoadState: () => "",
    cloudSaveState: () => true,
    cloudRequest: (id: number, action: string) => {
      events.push(action);
      context.jokjebiCloudResponse(id, JSON.stringify(action === "status" ? access : { revision: 0, changes: [], history: [] }));
    },
  };
  const ledger = L.createEmptyLedger();
  const sync = context.JokjebiCloudSync.create(bridge, {
    canSync: () => true, ledger: () => ledger, changed() {}, notice() {},
  });
  sync.init();
  await until(() => sync.snapshot().remote.vision === "approved");
  sync.schedule(0);
  await delay(30);
  assert.deepEqual(events, ["status"]);
  access.cloud = "approved";
  await sync.refresh();
  await until(() => !!sync.snapshot().lastSync);
  assert.deepEqual(events, ["status", "status", "pull"]);
  access.maintenance = true;
  await sync.refresh();
  sync.schedule(0);
  await delay(30);
  assert.equal(sync.snapshot().syncEnabled, false);
  access.cloud = "none";
  access.maintenance = false;
  await sync.refresh();
  sync.schedule(0);
  await delay(30);
  assert.deepEqual(events.slice(3), ["status", "status"]);
});

test("Korean day and month roll over at Seoul midnight", () => {
  const midnight = Date.parse("2027-02-01T00:00:00+09:00");
  assert.deepEqual(windows(midnight), { month: midnight, day: midnight });
  assert.deepEqual(windows(midnight - 1), {
    month: Date.parse("2027-01-01T00:00:00+09:00"), day: midnight - 86400_000,
  });
});

test("dev channel applications are tagged and admin owner-device activates immediately without applying", async () => {
  const beforeDash = await (await post("/api/admin/dashboard", {}, owner)).json() as { config: { version: string } };
  await post("/api/admin/ai-config", {
    version: beforeDash.config.version, model: "gemini-3.5-flash-lite",
    enabled: 0, pilot: 0, daily: 3, monthly: 20, total_daily: 50, total_monthly: 500,
    notice: "", maintenance: 0, min_version: 0,
  }, owner);

  const devReg = await post("/api/register", { service: "vision", nickname: "테스터", memo: "테스트 앱", channel: "dev" });
  assert.equal(devReg.status, 200);
  const devData = await devReg.json() as { id: string; appChannel: string; vision: string };
  assert.equal(devData.appChannel, "dev");
  assert.equal(devData.vision, "pending");

  assert.equal((await post("/api/admin/owner-device", {}, randomToken())).status, 401);

  const first = await post("/api/admin/owner-device", {}, owner);
  assert.equal(first.status, 200);
  const ownerSession = await first.json() as { id: string; token: string; tier: string; vision: string; cloud: string; dots: string };
  assert.ok(ownerSession.token);
  assert.equal(ownerSession.tier, "OWNER");
  assert.equal(ownerSession.vision, "approved");
  assert.equal(ownerSession.cloud, "approved");
  assert.equal(ownerSession.dots, "approved");
  assert.equal((await post("/api/sync/pull", { since: 0 }, ownerSession.token)).status, 200);
  assert.equal((await post("/api/admin/dashboard", {}, ownerSession.token)).status, 401);

  const second = await post("/api/admin/owner-device", {}, owner);
  assert.equal(second.status, 200);
  const ownerAgain = await second.json() as { id: string; token: string };
  assert.equal(ownerAgain.id, ownerSession.id);
  assert.notEqual(ownerAgain.token, ownerSession.token);

  const dash = await (await post("/api/admin/dashboard", {}, owner)).json() as { users: { user_id: string; app_channel: string }[] };
  assert.equal(dash.users.find(u => u.user_id.startsWith(devData.id))?.app_channel, "dev");
  assert.equal(dash.users.find(u => u.user_id.startsWith(ownerSession.id))?.app_channel, "admin");
});

test("Google app login keeps the old ledger, restores it on another device, and refuses a different Google account", async () => {
  const legacy = await device();
  const before = await (await post("/api/status", {}, legacy)).json() as { id: string };
  const blank = L.createEmptyLedger();
  const ledger = L.startPeriod(blank, "2027-04", "Google", "2027-04-01", 10000, "2027-04-01", "2027-04-30");
  const pushed = await post("/api/sync/push", { id: crypto.randomUUID(), baseRevision: 0,
    changes: model.diff(model.flatten(blank), model.flatten(ledger)).map(change => ({ ...change, updatedAt: Date.now() })) }, legacy);
  assert.equal(pushed.status, 200);
  await appGoogle("unverified", "prod", legacy, false, false);
  const linked = (await appGoogle("legacy", "prod", legacy, true))!;
  assert.equal(linked.status, 200);
  const first = await linked.json() as { id: string; email: string; sameAccount: boolean; token: string };
  assert.equal(first.id, before.id);
  assert.equal(first.email, "legacy@gmail.com");
  assert.equal(first.sameAccount, true);
  const restored = await (await appGoogle("legacy"))!.json() as typeof first;
  assert.equal(restored.id, first.id);
  assert.equal(restored.sameAccount, false);
  assert.notEqual(restored.token, first.token);
  assert.deepEqual(await pull(restored.token, 0), await pull(legacy, 0));
  assert.equal((await appGoogle("other-account", "prod", first.token))!.status, 409);
});

test("one Google account keeps three separate ledgers and ChatGPT can read only prod", async () => {
  type Login = { id: string; appChannel: string; tier: string; vision: string; cloud: string; dots: string;
    sameAccount: boolean; token: string };
  const dashboard = "/api/admin/dashboard";
  assert.equal((await appGoogle("ordinary", "admin"))!.status, 403);
  const admin = await (await appGoogle("owner", "admin", shared.admin))!.json() as Login;
  const dev = await (await appGoogle("owner", "dev", admin.token))!.json() as Login;
  assert.equal(admin.sameAccount, true);
  assert.equal(dev.sameAccount, false);
  assert.equal(admin.tier, "OWNER");
  assert.equal(dev.tier, "FREE");
  assert.equal((await post("/api/sync/pull", { since: 0 }, dev.token)).status, 403);
  const apply = { nickname: "테스터", memo: "채널 확인", service: "dots" };
  assert.equal((await post("/api/apply", { ...apply, channel: "prod" }, dev.token)).status, 403);
  const app = await (await post("/api/apply", { ...apply, channel: "dev" }, dev.token)).json() as { appChannel: string; dots: string };
  assert.equal(app.appChannel, "dev");
  assert.equal(app.dots, "pending");
  const { users } = await (await post(dashboard, {}, admin.token)).json() as {
    users: { user_id: string; app_channel: string; version: string }[];
  };
  const devPolicy = users.find(user => user.user_id.startsWith(dev.id))!;
  assert.equal(devPolicy.app_channel, "dev");
  assert.equal((await post("/api/admin/users", { user: devPolicy.user_id, version: devPolicy.version,
    action: "approve", service: "dots" }, admin.token)).status, 200);
  assert.equal((await startDots("owner")).consent.status, 403);

  const prod = await (await appGoogle("owner", "prod", shared.prod))!.json() as Login;
  assert.deepEqual([prod.appChannel, dev.appChannel, admin.appChannel], ["prod", "dev", "admin"]);
  assert.equal(new Set([prod.id, dev.id, admin.id]).size, 3);
  assert.equal(admin.id, shared.id.slice(0, 8));
  assert.equal(prod.sameAccount, false);
  assert.equal(prod.cloud, "approved");
  assert.equal(prod.vision, "approved");
  assert.equal(prod.dots, "approved");
  assert.equal((await pull(prod.token, 0)).revision, 0);
  assert.equal((await pull(dev.token, 0)).revision, 0);
  assert.equal((await pull(admin.token, 0)).revision, 1);
  assert.equal((await (await appGoogle("owner", "prod", admin.token))!.json() as Login).id, prod.id);
  assert.equal((await post(dashboard, {}, prod.token)).status, 401);
  assert.equal((await post(dashboard, {}, dev.token)).status, 401);
  assert.equal((await post("/api/admin/owner-device", {}, admin.token)).status, 401);
  const emergency = await (await post("/api/admin/owner-device", {}, owner)).json() as Login;
  assert.equal(emergency.id, admin.id);
  assert.equal((await post(dashboard, {}, emergency.token)).status, 401);

  const blank = L.createEmptyLedger();
  const prodLedger = L.startPeriod(blank, "2027-01", "실사용 관리 월", "2026-12-24", 10000, "2026-12-24", "2027-01-22");
  const devLedger = L.startPeriod(blank, "2027-01", "테스트 관리 월", "2027-01-01", 0, "2027-01-01", "2027-01-31");
  async function push(token: string, baseRevision: number, changes: ReturnType<typeof ledgerChanges>) {
    const response = await post("/api/sync/push", { id: crypto.randomUUID(), baseRevision, changes }, token);
    assert.equal(response.status, 200, await response.text());
  }
  await push(prod.token, 0, ledgerChanges(blank, prodLedger));
  await push(dev.token, 0, ledgerChanges(blank, devLedger));
  const prodBefore = await pull(prod.token, 0);
  const { access_token } = await authorizeGoogle("owner");
  const dotsBefore = await tool(access_token, "list_periods", {});
  assert.equal(dotsBefore.items?.length, 1);
  assert.match(JSON.stringify(dotsBefore.items), /실사용 관리 월/);
  const adminBefore = await pull(admin.token, 0);
  const adminLedger = model.inflate(model.apply({}, adminBefore.changes));
  await push(admin.token, adminBefore.revision, ledgerChanges(adminLedger, blank));
  await push(dev.token, 1, ledgerChanges(devLedger, blank));
  assert.deepEqual(await pull(prod.token, 0), prodBefore);
  assert.deepEqual(await tool(access_token, "list_periods", {}), dotsBefore);

  await assert.rejects(db.prepare(`INSERT INTO device_tokens(hash,user_id,created_at,google_sub,app_channel)
    VALUES (?,?,?,'owner','dev')`).bind(randomToken(), shared.id, Date.now()).run(), /FOREIGN KEY/);
  assert.equal((await post("/api/device/disconnect", {}, admin.token)).status, 200);
  assert.equal((await post(dashboard, {}, admin.token)).status, 401);
});

test("audit regressions: admin self-block guard, log-clear audit, idempotency hash, vision quota/unseal, and sync reconcile", async () => {
  const dashRes = await (await post("/api/admin/dashboard", {}, owner)).json() as {
    config: { version: string; model: string };
    users: { user_id: string; app_channel: string; tier: string; version: string }[];
  };
  // Admin OWNER cannot be blocked or demoted
  const adminOwner = dashRes.users.find(u => u.app_channel === "admin" && u.tier === "OWNER")!;
  assert.equal((await post("/api/admin/users", { user: adminOwner.user_id, version: adminOwner.version, action: "block" }, owner)).status, 400);
  assert.equal((await post("/api/admin/users", { user: adminOwner.user_id, version: adminOwner.version, action: "limits", tier: "FREE", daily: null, monthly: null }, owner)).status, 400);

  // clearAdminLogs records an admin audit entry
  const beforeAudit = await db.prepare("SELECT COUNT(*) AS c FROM operations WHERE kind='admin'").first<number>("c");
  assert.equal((await post("/api/admin/logs/clear", { scope: "dev" }, owner)).status, 200);
  const afterAudit = await db.prepare("SELECT COUNT(*) AS c FROM operations WHERE kind='admin'").first<number>("c");
  assert.equal(afterAudit, (beforeAudit ?? 0) + 1);

  // Ensure maintenance=0 and test idempotency payload conflict + sync reconcile
  await post("/api/admin/ai-config", {
    version: dashRes.config.version, model: dashRes.config.model, enabled: 0, pilot: 0,
    daily: 0, monthly: 0, total_daily: 0, total_monthly: 0, notice: "", maintenance: 0, min_version: 0,
  }, owner);
  const userTok = await device();
  const sameId = "op-idempotency-check-1";
  assert.equal((await post("/api/sync/push", {
    id: sameId, baseRevision: 0,
    changes: [{ key: JSON.stringify(["setting", "spendBudget"]), value: 60000, deleted: false, updatedAt: Date.now() }],
  }, userTok)).status, 200);
  assert.equal((await post("/api/sync/push", {
    id: sameId, baseRevision: 0,
    changes: [{ key: JSON.stringify(["setting", "spendBudget"]), value: 99000, deleted: false, updatedAt: Date.now() }],
  }, userTok)).status, 409);

  // Concurrent duplicate month & deleted period + orphan entry reconcile cleanly without crashing
  const base = L.createEmptyLedger();
  const d1 = L.startPeriod(base, "2027-06", "6월A", "2027-06-01", 0, "2027-06-01", "2027-06-30");
  const d2 = L.startPeriod(base, "2027-06", "6월B", "2027-06-01", 0, "2027-06-01", "2027-06-30");
  const mergedDup = model.inflate(model.reconcile({ ...model.flatten(d1), ...model.flatten(d2) }));
  assert.equal(mergedDup.periods.length, 1);

  const orphanEntities = model.flatten(d1);
  const pId = d1.periods[0].id;
  delete orphanEntities[JSON.stringify(["period", pId])];
  orphanEntities[JSON.stringify(["entry", "e-orphan"])] = {
    id: "e-orphan", periodId: pId, name: "고아", kind: "EXPENSE", amount: 1000,
    date: "2027-06-05", account: "", memo: "", ruleId: null, due: null, unconfirmed: false,
  };
  assert.equal(model.inflate(model.reconcile(orphanEntities)).periods.length, 0);

  // Vision checkQuota rejects with 429 BEFORE unseal() even when encrypted_key is corrupted,
  // and corrupted key with positive quota returns clean 503 unavailable instead of 500
  const dash2 = await (await post("/api/admin/dashboard", {}, owner)).json() as { config: { version: string; model: string } };
  await post("/api/admin/ai-config", {
    version: dash2.config.version, key: "AQ.secret-example", model: dash2.config.model, enabled: 1, pilot: 0,
    daily: 0, monthly: 0, total_daily: 0, total_monthly: 0, notice: "", maintenance: 0, min_version: 0,
  }, owner);
  await db.prepare("UPDATE access_policy SET vision='approved' WHERE user_id=(SELECT user_id FROM device_tokens WHERE hash=?)")
    .bind(await digest(userTok)).run();
  await db.prepare("UPDATE service_config SET encrypted_key='bad.key' WHERE id=1").run();
  assert.equal((await post("/api/vision/analyze", { mode: "ENTRIES", images: ["/9j/AA=="] }, userTok)).status, 429);

  await db.prepare("UPDATE service_config SET daily=5, monthly=5, total_daily=5, total_monthly=5 WHERE id=1").run();
  assert.equal((await post("/api/vision/analyze", { mode: "ENTRIES", images: ["/9j/AA=="] }, userTok)).status, 503);
});
