import { recordServerLog } from "./logs.ts";
import { z } from "zod";
import { requireAccess, type Config, type Policy } from "./access.ts";
import { unseal, windows } from "./admin.ts";
import { bodyText, json, Problem, readJson, type Env } from "./http.ts";
import { L } from "./model.ts";
import "../../web/batch-import.js";

type Mode = "ENTRIES" | "RULES";
const batch = (globalThis as unknown as { JokjebiBatchImport: {
  prompt(mode: Mode, today: string): string;
  schema(mode: Mode): object;
} }).JokjebiBatchImport;
const input = z.strictObject({
  mode: z.enum(["ENTRIES", "RULES"]),
  images: z.array(z.string().max(5_000_000).startsWith("/9j/").base64()).min(1).max(5),
});
const field = z.string().max(500);
const common = z.object({
  name: field, account: field, amount: z.int().nullable(),
  confidence: z.enum(["HIGH", "LOW"]), kind: z.enum(["", "EXPENSE", "INCOME"]),
});
const entries = common.extend({ date: field, note: field });
const rules = common.extend({ day: z.int().nullable(), variable: z.boolean() });

async function checkQuota(db: D1Database, p: Policy, c: Config) {
  const userDaily = p.daily ?? c.daily;
  const userMonthly = p.monthly ?? c.monthly;
  if (c.total_daily <= 0 || c.total_monthly <= 0 || userDaily <= 0 || userMonthly <= 0) {
    throw new Problem(429, "quota", "사진 인식 한도에 도달했거나 설정이 변경됐어요.");
  }
  const { day, month } = windows(Date.now());
  const row = await db.prepare(`SELECT
    COUNT(*) FILTER(WHERE created_at>=?) AS total_day,
    COUNT(*) FILTER(WHERE created_at>=?) AS total_month,
    COUNT(*) FILTER(WHERE user_id=? AND created_at>=?) AS user_day,
    COUNT(*) FILTER(WHERE user_id=? AND created_at>=?) AS user_month
    FROM operations WHERE kind='vision' AND created_at>=?`)
    .bind(day, month, p.user_id, day, p.user_id, month, month)
    .first<{ total_day: number; total_month: number; user_day: number; user_month: number }>();
  if (row && (row.total_day >= c.total_daily || row.total_month >= c.total_monthly ||
      row.user_day >= userDaily || row.user_month >= userMonthly)) {
    throw new Problem(429, "quota", "사진 인식 한도에 도달했거나 설정이 변경됐어요.");
  }
}

async function reserve(db: D1Database, p: Policy, c: Config) {
  const now = Date.now();
  const { day, month } = windows(now);
  const id = crypto.randomUUID();
  // The version checks and all four limits must hold in the same write.
  const receipt = await db.prepare(`INSERT INTO operations
    SELECT ?,?,?,'vision','pending'
    WHERE EXISTS(SELECT 1 FROM access_policy WHERE user_id=? AND version=?)
    AND EXISTS(SELECT 1 FROM service_config WHERE version=?)
    AND (SELECT count(*) FROM operations WHERE kind='vision' AND created_at>=?) < ?
    AND (SELECT count(*) FROM operations WHERE kind='vision' AND created_at>=?) < ?
    AND (SELECT count(*) FROM operations WHERE kind='vision' AND user_id=? AND created_at>=?) < ?
    AND (SELECT count(*) FROM operations WHERE kind='vision' AND user_id=? AND created_at>=?) < ?`)
    .bind(id, p.user_id, now, p.user_id, p.version, c.version, day, c.total_daily, month, c.total_monthly,
      p.user_id, day, p.daily ?? c.daily, p.user_id, month, p.monthly ?? c.monthly).run();
  if (!receipt.meta.changes) throw new Problem(429, "quota", "사진 인식 한도에 도달했거나 설정이 변경됐어요.");
  return id;
}

async function upstreamErrorCode(request: Request, response: Response) {
  const rawColo = (request as Request & { cf?: { colo?: unknown } }).cf?.colo;
  const colo = typeof rawColo === "string" && /^[A-Z]{3}$/.test(rawColo) ? rawColo : "";
  const tags: string[] = [];
  try {
    const parsed = JSON.parse(await bodyText(response, 32_000)) as {
      error?: { status?: unknown; message?: unknown; details?: Array<{ reason?: unknown }> };
    };
    const err = parsed?.error;
    const reasons: Record<string, string> = { API_KEY_INVALID: "API_KEY", MODEL_NOT_FOUND: "MODEL",
      LOCATION_UNSUPPORTED: "LOCATION_UNSUPPORTED", RESOURCE_EXHAUSTED: "QUOTA" };
    for (const value of [err?.status, ...(Array.isArray(err?.details) ? err.details.map(detail => detail?.reason) : [])]) {
      if (typeof value === "string" && Object.hasOwn(reasons, value)) tags.push(reasons[value]);
    }
    if (typeof err?.message === "string") {
      if (/location is not supported/i.test(err.message)) tags.push("LOCATION_UNSUPPORTED");
      else if (/api key/i.test(err.message)) tags.push("API_KEY");
      else if (/model/i.test(err.message)) tags.push("MODEL");
      else if (/image|mime|base64|unable to process/i.test(err.message)) tags.push("IMAGE");
      else if (/schema|json/i.test(err.message)) tags.push("SCHEMA");
      else if (/quota|billing|limit/i.test(err.message)) tags.push("QUOTA");
    }
  } catch {
    // Ignore non-JSON or oversized error bodies; never persist raw upstream text.
  }
  return [String(response.status), colo, tags.includes("LOCATION_UNSUPPORTED") ? "LOCATION_UNSUPPORTED" : tags.at(-1)].filter(Boolean).join(":");
}

export async function analyze(request: Request, env: Env, p: Policy, c: Config) {
  requireAccess(p, c, "vision");
  await checkQuota(env.DB, p, c);
  const parsed = input.safeParse(await readJson(request, 12_000_000));
  if (!parsed.success) throw new Problem(400, "invalid_images", "사진을 다시 선택해 주세요.");
  const { mode, images } = parsed.data;
  const key = await unseal(env, c.encrypted_key!);
  const id = await reserve(env.DB, p, c);
  const started = Date.now();
  let result = "network";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 80000);
  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${c.model}:generateContent`, {
      method: "POST", signal: controller.signal, redirect: "manual",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: batch.prompt(mode, L.seoulToday()) },
          ...images.map(data => ({ inlineData: { mimeType: "image/jpeg", data } }))] }],
        generationConfig: { responseMimeType: "application/json", responseJsonSchema: batch.schema(mode), maxOutputTokens: 16384 },
      }),
    });
    if (!response.ok) {
      result = await upstreamErrorCode(request, response);
      throw new Error();
    }
    result = "parse";
    const candidate = JSON.parse(await bodyText(response, 2_000_000)).candidates[0];
    if (candidate.finishReason === "MAX_TOKENS") throw new Error();
    const text = candidate.content.parts.map((part: { thought?: boolean; text?: string }) => part.thought ? "" : part.text).join("");
    const payload = z.object({ mode: z.literal(mode), items: z.array(mode === "RULES" ? rules : entries).max(300) })
      .parse(JSON.parse(text));
    result = "ok";
    return json(payload);
  } catch {
    if (controller.signal.aborted) result = "timeout";
    await recordServerLog(env.DB, { level: "ERROR", component: "Vision", event: "vision.upstream_error",
      error_type: result, meta_json: { images: images.length, durationMs: Date.now() - started } }, p.user_id);
    throw new Problem(502, "vision_failed", "사진 인식이 원활하지 않아요. 잠시 후 다시 시도하거나 직접 입력해 주세요.");
  } finally {
    clearTimeout(timer);
    await env.DB.prepare("UPDATE operations SET result=? WHERE id=?").bind(result, id).run();
  }
}
