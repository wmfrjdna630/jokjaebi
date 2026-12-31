import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { configuration, policy, revokeDots, stale, unavailable } from "./access.ts";
import { json, Problem, readJson, type Env } from "./http.ts";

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
  const [iv, data] = encrypted.split(".");
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: decode(iv) }, await masterKey(env), decode(data));
  return new TextDecoder().decode(plain);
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
  const [users, counts, recent, audit] = await db.batch([
    db.prepare(`SELECT p.*,
      (SELECT COUNT(*) FROM snapshots WHERE user_id=p.user_id) AS snapshots,
      EXISTS(SELECT 1 FROM oauth_tokens WHERE user_id=p.user_id AND consumed_by IS NULL AND expires_at>?) AS linked,
      (SELECT COUNT(*) FROM operations WHERE user_id=p.user_id AND kind='vision' AND created_at>=?) AS today,
      (SELECT COUNT(*) FROM operations WHERE user_id=p.user_id AND kind='vision' AND created_at>=?) AS this_month
      FROM access_policy p ORDER BY ('pending' IN (p.vision,p.cloud,p.dots)) DESC, requested_at DESC`).bind(now, day, month),
    db.prepare(`SELECT COUNT(*) AS this_month,COUNT(*) FILTER(WHERE created_at>=?) AS today
      FROM operations WHERE kind='vision' AND created_at>=?`).bind(day, month),
    db.prepare(`SELECT kind,result,COUNT(*) AS count,MAX(created_at) AS latest FROM operations
      WHERE kind IN ('vision','sync') AND created_at>=? GROUP BY kind,result ORDER BY latest DESC`).bind(now - 86400_000),
    db.prepare("SELECT user_id,created_at,result FROM operations WHERE kind='admin' ORDER BY created_at DESC LIMIT 20"),
  ]);
  return json({ config: { ...config, hasKey: !!encrypted_key }, users: users.results,
    counts: counts.results[0], recent: recent.results, audit: audit.results });
}

const limit = z.int().min(0).max(1000000);
const flag = z.union([z.literal(0), z.literal(1)]);
const settings = z.strictObject({
  version: z.string().max(40), key: z.string().regex(/^[A-Za-z0-9._~+/=-]{1,512}$/).optional(),
  clearKey: z.boolean().optional(), model: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/),
  enabled: flag, pilot: flag, daily: limit, monthly: limit, total_daily: limit, total_monthly: limit,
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
      daily=?, monthly=?, total_daily=?, total_monthly=?, notice=?, maintenance=?, min_version=? WHERE version=?`)
      .bind(next, secret, s.model, s.enabled, s.pilot, s.daily, s.monthly, s.total_daily, s.total_monthly,
        s.notice, s.maintenance, s.min_version, s.version),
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
  if (action === "block" || action === "unblock") {
    p.blocked = action === "block" ? 1 : 0;
    if (p.blocked) p.vision = p.cloud = p.dots = "none";
  } else if (action === "limits") {
    if (!tier || daily === undefined || monthly === undefined) throw invalid();
    Object.assign(p, { tier, daily, monthly });
  } else {
    if (!service || p.blocked || p[service] !== (action === "revoke" ? "approved" : "pending")) throw invalid();
    if (service === "dots" && action === "approve" && p.cloud !== "approved") throw invalid();
    p[service] = action === "approve" ? "approved" : action === "deny" ? "denied" : "none";
    if (service === "cloud" && p.cloud !== "approved") p.dots = "none";
  }
  const next = crypto.randomUUID();
  const [saved] = await db.batch([
    db.prepare(`UPDATE access_policy SET version=?,blocked=?,vision=?,cloud=?,dots=?,tier=?,daily=?,monthly=?
      WHERE user_id=? AND version=?`).bind(next, p.blocked, p.vision, p.cloud, p.dots, p.tier, p.daily, p.monthly, user, version),
    db.prepare(`INSERT INTO operations SELECT version,user_id,?,'admin',? FROM access_policy WHERE user_id=? AND version=?`)
      .bind(Date.now(), service ? action + "_" + service : action, user, next),
    ...(p.dots === "approved" ? [] : revokeDots(db, user, next)),
  ]);
  if (!saved.meta.changes) throw stale();
}

export async function admin(request: Request, env: Env, path: string) {
  const token = env.ADMIN_TOKEN;
  const actual = utf8.encode(request.headers.get("Authorization") ?? "");
  const expected = utf8.encode("Bearer " + token);
  if (!token || token.length < 32 || actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new Problem(401, "invalid_admin", "관리자 인증값을 확인해 주세요.");
  }
  if (path === "/api/admin/ai-config") await saveConfig(env, await readJson(request));
  else if (path === "/api/admin/users") await saveUser(env.DB, await readJson(request));
  else if (path !== "/api/admin/dashboard") throw invalid();
  return dashboard(env.DB);
}
