import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { configuration, policy, revokeDots, stale, status, unavailable } from "./access.ts";
import { bearerHash, digest, randomToken } from "./auth.ts";
import { ownerEmail } from "./google.ts";
import { json, Problem, readJson, type Env } from "./http.ts";

import { clearAdminLogs, logSummary, queryAdminLogs, uploadLevel } from "./logs.ts";

const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const decode = (value: string) => Uint8Array.from(atob(value), c => c.charCodeAt(0));
const utf8 = new TextEncoder();

async function masterKey(env: Env) {
  if (!env.VISION_MASTER_KEY || env.VISION_MASTER_KEY === env.ADMIN_TOKEN) throw unavailable();
  const raw = decode(env.VISION_MASTER_KEY);
  if (raw.length !== 32) throw unavailable();
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function seal(env: Env, key: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await masterKey(env), utf8.encode(key));
  return encode(iv) + "." + encode(new Uint8Array(data));
}

export async function unseal(env: Env, encrypted: string) {
  const parts = encrypted.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) throw unavailable();
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: decode(parts[0]) }, await masterKey(env), decode(parts[1]));
    return new TextDecoder().decode(plain);
  } catch {
    throw unavailable();
  }
}

export function windows(now: number) {
  const offset = 9 * 3600_000;
  const local = new Date(now + offset);
  return { day: local.setUTCHours(0, 0, 0, 0) - offset, month: local.setUTCDate(1) - offset };
}

async function dashboard(db: D1Database) {
  const now = Date.now();
  const { day, month } = windows(now);
  const { encrypted_key, ...config } = await configuration(db);
  const logs = await logSummary(db, now);
  const [users, counts, recent, audit] = await db.batch([
    db.prepare(`SELECT p.*, g.email, g.display_name,
      COALESCE(s.snapshots, 0) AS snapshots,
      CASE WHEN o.user_id IS NOT NULL THEN 1 ELSE 0 END AS linked,
      COALESCE(v.today, 0) AS today,
      COALESCE(v.this_month, 0) AS this_month
      FROM access_policy p
      LEFT JOIN google_identities g ON g.user_id=p.user_id
      LEFT JOIN (SELECT user_id, COUNT(*) AS snapshots FROM snapshots GROUP BY user_id) s ON s.user_id=p.user_id
      LEFT JOIN (SELECT DISTINCT user_id FROM oauth_tokens WHERE consumed_by IS NULL AND expires_at>?) o ON o.user_id=p.user_id
      LEFT JOIN (
        SELECT user_id,
          COUNT(*) FILTER(WHERE created_at>=?) AS today,
          COUNT(*) AS this_month
        FROM operations WHERE kind='vision' AND created_at>=? GROUP BY user_id
      ) v ON v.user_id=p.user_id
      ORDER BY ('pending' IN (p.vision,p.cloud,p.dots)) DESC, requested_at DESC`).bind(now, day, month),
    db.prepare(`SELECT COUNT(*) AS this_month,COUNT(*) FILTER(WHERE created_at>=?) AS today
      FROM operations WHERE kind='vision' AND created_at>=?`).bind(day, month),
    db.prepare(`SELECT kind,result,COUNT(*) AS count,MAX(created_at) AS latest FROM operations
      WHERE kind IN ('vision','sync') AND created_at>=? GROUP BY kind,result ORDER BY latest DESC`).bind(now - 86400_000),
    db.prepare("SELECT user_id,created_at,result FROM operations WHERE kind='admin' ORDER BY created_at DESC LIMIT 20"),
  ]);
  return json({ config: { ...config, hasKey: !!encrypted_key }, users: users.results,
    errorLogs24h: logs?.error24h ?? 0, counts: counts.results[0], recent: recent.results, audit: audit.results });
}

const limit = z.int().min(0).max(1000000);
const flag = z.union([z.literal(0), z.literal(1)]);
const settings = z.strictObject({
  version: z.string().max(40), key: z.string().regex(/^[A-Za-z0-9._~+/=-]{1,512}$/).optional(),
  clearKey: z.boolean().optional(), model: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/),
  enabled: flag, pilot: flag, daily: limit, monthly: limit, total_daily: limit, total_monthly: limit,
  log_upload_level: uploadLevel.optional(),
  notice: z.string().trim().max(300), maintenance: flag, min_version: z.int().min(0).max(2147483647),
});
const update = z.strictObject({
  user: z.uuid(), version: z.string().max(40),
  action: z.enum(["approve", "deny", "revoke", "block", "unblock", "limits"]),
  service: z.enum(["vision", "cloud", "dots"]).optional(),
  tier: z.enum(["FREE", "VIP", "OWNER", "PRO"]).optional(),
  daily: limit.nullable().optional(), monthly: limit.nullable().optional(),
});
const invalid = () => new Problem(400, "invalid_settings", "설정값과 현재 승인 상태를 확인해 주세요.");

async function saveConfig(env: Env, body: unknown) {
  const parsed = settings.safeParse(body);
  if (!parsed.success) throw invalid();
  const s = parsed.data;
  const current = await configuration(env.DB);
  if (current.version !== s.version) throw stale();
  if (s.key && s.clearKey) throw invalid();
  const secret = s.key ? await seal(env, s.key) : s.clearKey ? null : current.encrypted_key;
  if (s.enabled && !secret) throw invalid();
  const next = crypto.randomUUID();
  const [saved] = await env.DB.batch([
    env.DB.prepare(`UPDATE service_config SET version=?, encrypted_key=?, model=?, enabled=?, pilot=?,
      daily=?, monthly=?, total_daily=?, total_monthly=?, notice=?, maintenance=?, min_version=?, log_upload_level=? WHERE version=?`)
      .bind(next, secret, s.model, s.enabled, s.pilot, s.daily, s.monthly, s.total_daily, s.total_monthly,
        s.notice, s.maintenance, s.min_version, s.log_upload_level ?? current.log_upload_level, s.version),
    env.DB.prepare(`INSERT INTO operations SELECT version,NULL,?,'admin',? FROM service_config WHERE version=?`)
      .bind(Date.now(), s.key ? "key_replace" : s.clearKey ? "key_clear" : "config", next),
  ]);
  if (!saved.meta.changes) throw stale();
}

async function saveUser(db: D1Database, body: unknown) {
  const parsed = update.safeParse(body);
  if (!parsed.success) throw invalid();
  const { user, version, action, service, tier, daily, monthly } = parsed.data;
  const p = await policy(db, user);
  if (version !== p.version) throw stale();
  const isAdminOwner = p.app_channel === "admin" && p.tier === "OWNER";
  if (action === "block" || action === "unblock") {
    if (action === "block" && isAdminOwner) throw invalid();
    p.blocked = action === "block" ? 1 : 0;
    if (p.blocked) p.vision = p.cloud = p.dots = "none";
  } else if (action === "limits") {
    if (!tier || daily === undefined || monthly === undefined) throw invalid();
    if (tier === "OWNER" && p.app_channel !== "admin") throw invalid();
    if (isAdminOwner && tier !== "OWNER") throw invalid();
    Object.assign(p, { tier, daily, monthly });
  } else {
    if (!service || p.blocked || p[service] !== (action === "revoke" ? "approved" : "pending")) throw invalid();
    const nextState = action === "approve" ? "approved" : action === "deny" ? "denied" : "none";
    p[service] = nextState;
    if (service === "dots" && (action !== "deny" || p.cloud === "pending")) p.cloud = nextState;
    if (service === "cloud" && p.cloud !== "approved") p.dots = "none";
  }
  const next = crypto.randomUUID();
  const [saved] = await db.batch([
    db.prepare(`UPDATE access_policy SET version=?,blocked=?,vision=?,cloud=?,dots=?,tier=?,daily=?,monthly=?
      WHERE user_id=? AND version=?`).bind(next, p.blocked, p.vision, p.cloud, p.dots, p.tier, p.daily, p.monthly, user, version),
    db.prepare(`INSERT INTO operations SELECT version,user_id,?,'admin',? FROM access_policy WHERE user_id=? AND version=?`)
      .bind(Date.now(), service ? action + "_" + service : action, user, next),
    ...(p.dots === "approved" ? [] : revokeDots(db, user, next)),
    ...(action === "block" ? [db.prepare("DELETE FROM device_tokens WHERE user_id=?").bind(user)] : []),
  ]);
  if (!saved.meta.changes) throw stale();
}

const ownerDeviceSchema = z.strictObject({
  nickname: z.string().trim().min(1).max(25).optional(),
});

async function ownerDevice(db: D1Database, body: unknown) {
  const parsed = ownerDeviceSchema.safeParse(body ?? {});
  if (!parsed.success) throw invalid();
  const now = Date.now();
  const token = randomToken();
  const tokenHash = await digest(token);
  const existing = await db.prepare(
    `SELECT p.user_id,p.nickname FROM access_policy p LEFT JOIN google_identities g ON g.user_id=p.user_id
    WHERE p.app_channel='admin' AND p.tier='OWNER' ORDER BY (g.user_id IS NOT NULL) DESC,COALESCE(p.requested_at,0),p.user_id LIMIT 1`
  ).first<{ user_id: string; nickname: string }>();
  const user = existing?.user_id ?? crypto.randomUUID();
  const nickname = parsed.data.nickname || existing?.nickname || "관리자";
  const version = crypto.randomUUID();
  if (existing) {
    await db.batch([
      db.prepare(`UPDATE access_policy SET nickname=?,blocked=0,vision='approved',cloud='approved',dots='approved',version=?
        WHERE user_id=?`).bind(nickname, version, user),
      db.prepare("INSERT INTO device_tokens(hash,user_id,created_at,app_channel) VALUES (?,?,?,'admin')").bind(tokenHash, user, now),
      db.prepare("INSERT INTO operations(id,user_id,created_at,kind,result) VALUES (?,?,?,'admin','owner_device')")
        .bind(crypto.randomUUID(), user, now),
    ]);
  } else {
    await db.batch([
      db.prepare("INSERT INTO users(id,created_at) VALUES (?,?)").bind(user, now),
      db.prepare("INSERT INTO ledgers(user_id) VALUES (?)").bind(user),
      db.prepare(`INSERT INTO access_policy(user_id,nickname,memo,app_channel,requested_at,tier,blocked,vision,cloud,dots,version)
        VALUES (?,?,'','admin',?,'OWNER',0,'approved','approved','approved',?)`).bind(user, nickname, now, version),
      db.prepare("INSERT INTO device_tokens(hash,user_id,created_at,app_channel) VALUES (?,?,?,'admin')").bind(tokenHash, user, now),
      db.prepare("INSERT INTO operations(id,user_id,created_at,kind,result) VALUES (?,?,?,'admin','owner_device')")
        .bind(crypto.randomUUID(), user, now),
    ]);
  }
  return json({ ...await status(db, user), token });
}

export async function admin(request: Request, env: Env, path: string) {
  const token = env.ADMIN_TOKEN;
  const actual = utf8.encode(request.headers.get("Authorization") ?? "");
  const expected = utf8.encode("Bearer " + token);
  const emergency = !!token && token.length >= 32 && actual.length === expected.length && timingSafeEqual(actual, expected);
  const hash = !emergency && await bearerHash(request);
  const googleOwner = hash && path !== "/api/admin/owner-device" && ownerEmail(env) && await env.DB.prepare(`
    SELECT 1 FROM device_tokens d JOIN google_identities g
    ON g.google_sub=d.google_sub AND g.app_channel=d.app_channel AND g.user_id=d.user_id
    JOIN access_policy p ON p.user_id=d.user_id AND p.app_channel=d.app_channel WHERE d.hash=? AND d.app_channel='admin'
    AND p.tier='OWNER' AND p.blocked=0 AND g.email=?`).bind(hash, ownerEmail(env)).first();
  if (!emergency && !googleOwner) {
    throw new Problem(401, "invalid_admin", "관리자 인증값을 확인해 주세요.");
  }
  if (path === "/api/admin/logs") return queryAdminLogs(request, env.DB);
  if (path === "/api/admin/logs/clear") return clearAdminLogs(request, env.DB);
  if (path === "/api/admin/owner-device") return ownerDevice(env.DB, await readJson(request));
  if (path === "/api/admin/ai-config") await saveConfig(env, await readJson(request));
  else if (path === "/api/admin/users") await saveUser(env.DB, await readJson(request));
  else if (path !== "/api/admin/dashboard") throw invalid();
  return dashboard(env.DB);
}
