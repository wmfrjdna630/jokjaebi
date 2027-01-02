import { type UploadLevel } from "./logs.ts";
import { z } from "zod";
import { digest, randomToken } from "./auth.ts";
import { json, Problem, readJson } from "./http.ts";

type State = "none" | "pending" | "approved" | "denied";
export interface Policy {
  user_id: string;
  version: string;
  nickname: string;
  memo: string;
  app_channel: string;
  tier: string;
  blocked: number;
  vision: State;
  cloud: State;
  dots: State;
  daily: number | null;
  monthly: number | null;
}
export interface Config {
  version: string;
  encrypted_key: string | null;
  enabled: number;
  model: string;
  pilot: number;
  daily: number;
  monthly: number;
  total_daily: number;
  total_monthly: number;
  notice: string;
  maintenance: number;
  min_version: number;
  log_upload_level: UploadLevel;
}

export async function configuration(db: D1Database) {
  const config = await db.prepare("SELECT * FROM service_config WHERE id=1").first<Config>();
  if (!config) throw unavailable();
  return config;
}

export async function policy(db: D1Database, user: string) {
  const row = await db.prepare("SELECT * FROM access_policy WHERE user_id=?").bind(user).first<Policy>();
  if (!row) throw unavailable();
  return row;
}

export function unavailable() {
  return new Problem(503, "unavailable", "현재 서비스를 이용할 수 없어요. 잠시 후 다시 시도해 주세요.");
}

export function stale() {
  return new Problem(409, "stale", "상태가 바뀌었어요. 새로고침 후 다시 시도해 주세요.");
}

export function requireAccess(p: Policy, c: Config, service: "vision" | "cloud" | "dots") {
  if (p.blocked || p[service] !== "approved" || (service === "dots" && p.cloud !== "approved")) {
    const label = service === "vision" ? "사진 인식" : "GPT 연동";
    throw new Problem(403, "not_approved", `설정에서 ${label} 승인 상태를 확인해 주세요.`);
  }
  if (c.maintenance) throw new Problem(503, "maintenance", "서버 점검 중이에요. 기기에는 계속 기록할 수 있어요.");
  if (service === "vision" && !visionReady(c, p)) throw unavailable();
}

function visionReady(c: Config, p: Policy) {
  return Boolean(c.enabled && c.encrypted_key && (!c.pilot || ["VIP", "OWNER"].includes(p.tier)));
}

export function publicSettings(c: Config) {
  return { notice: c.notice, maintenance: !!c.maintenance, minVersion: c.min_version };
}

export async function status(db: D1Database, user: string) {
  const [p, c, identity] = await Promise.all([policy(db, user), configuration(db),
    db.prepare("SELECT email, display_name FROM google_identities WHERE user_id=?").bind(user)
      .first<{ email: string; display_name: string }>()]);
  return { ...publicSettings(c), uploadLevel: c.log_upload_level, id: user.slice(0, 8), nickname: p.nickname, tier: p.tier, appChannel: p.app_channel,
    email: identity?.email, name: identity?.display_name,
    blocked: !!p.blocked, cloud: p.cloud, dots: p.dots, vision: p.vision, visionReady: visionReady(c, p) };
}

const application = z.strictObject({
  nickname: z.string().trim().min(1).max(25), memo: z.string().trim().max(100),
  service: z.enum(["cloud", "dots", "vision"]),
  channel: z.enum(["prod", "dev"]).optional(),
});

export async function apply(request: Request, db: D1Database, existing?: string) {
  if ((await configuration(db)).maintenance) {
    throw new Problem(503, "maintenance", "서버 점검 중이에요. 기기에는 계속 기록할 수 있어요.");
  }
  const input = application.safeParse(await readJson(request));
  if (!input.success) throw new Problem(400, "invalid_application", "별명과 신청 내용을 확인해 주세요.");
  const { nickname, memo, service } = input.data;
  const now = Date.now();
  const user = existing ?? crypto.randomUUID();
  const version = crypto.randomUUID();
  let token: string | undefined;
  if (!existing) {
    const channel = input.data.channel ?? "prod";
    token = randomToken();
    await db.batch([
      db.prepare("INSERT INTO users(id,created_at) VALUES (?,?)").bind(user, now),
      db.prepare("INSERT INTO ledgers(user_id) VALUES (?)").bind(user),
      db.prepare(`INSERT INTO access_policy(user_id,nickname,memo,app_channel,requested_at,vision,cloud,dots,version)
        VALUES (?,?,?,?,?,?,?,?,?)`).bind(user, nickname, memo, channel, now, service === "vision" ? "pending" : "none",
          service !== "vision" ? "pending" : "none", service === "dots" ? "pending" : "none", version),
      db.prepare("INSERT INTO device_tokens(hash,user_id,created_at,app_channel) VALUES (?,?,?,?)")
        .bind(await digest(token), user, now, channel),
    ]);
  } else {
    const p = await policy(db, user);
    if (p.blocked) throw new Problem(403, "blocked", "이 계정은 신청할 수 없어요.");
    if (p.app_channel === "admin" || (input.data.channel && input.data.channel !== p.app_channel)) {
      throw new Problem(403, "invalid_app_channel", "현재 앱에서는 이 계정으로 서비스를 신청할 수 없어요.");
    }
    if (p[service] === "approved" || p[service] === "pending") throw stale();
    p[service] = "pending";
    if (service === "dots" && p.cloud !== "approved") p.cloud = "pending";
    const updated = await db.prepare(`UPDATE access_policy SET nickname=CASE WHEN EXISTS (
      SELECT 1 FROM google_identities WHERE user_id=access_policy.user_id) THEN nickname ELSE ? END,
      memo=?,requested_at=?,vision=?,cloud=?,dots=?,version=?
      WHERE user_id=? AND version=?`).bind(nickname, memo, now, p.vision, p.cloud, p.dots, version, user, p.version).run();
    if (!updated.meta.changes) throw stale();
  }
  return json({ ...await status(db, user), token });
}

export function revokeDots(db: D1Database, user: string, version?: string) {
  const guard = version ? " AND EXISTS (SELECT 1 FROM access_policy WHERE user_id=? AND version=?)" : "";
  const args = version ? [user, user, version] : [user];
  return ["oauth_tokens", "oauth_codes", "pairing_codes"].map(table =>
    db.prepare(`DELETE FROM ${table} WHERE user_id=?${table === "pairing_codes" ? " AND purpose='dots'" : ""}${guard}`).bind(...args));
}

export async function trackSync(db: D1Database, user: string, conflicts = 0) {
  const now = Date.now();
  await db.prepare(`UPDATE access_policy SET last_sync=? WHERE user_id=? AND (last_sync IS NULL OR last_sync<?)`)
    .bind(now, user, now - 60_000).run();
  if (conflicts) await logConflict(db, user);
}

export function logConflict(db: D1Database, user: string) {
  return db.prepare("INSERT INTO operations VALUES (?,?,?,'sync','conflict')").bind(crypto.randomUUID(), user, Date.now()).run();
}
