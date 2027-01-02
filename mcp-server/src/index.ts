import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { deviceUser, discovery, mcpUser, oauth, originFor, pairDevice, scope } from "./auth.ts";
import { appExchange, appStart, googleCallback } from "./google.ts";
import { json, Problem, readJson, type Env } from "./http.ts";
import { pushSchema, rollbackSchema, Store } from "./store.ts";
import { apply, configuration, logConflict, policy, publicSettings, requireAccess, revokeDots, status, trackSync } from "./access.ts";
import { admin } from "./admin.ts";
import { analyze } from "./vision.ts";
import { createServer } from "./tools.ts";
import { ingestLogs, recordServerLog } from "./logs.ts";

export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url);
    let logUser: string | null = null;
    try {
      const origin = originFor(env, url);
      const path = url.pathname;
      if (request.method === "GET") {
        const metadata = discovery(origin, path);
        if (metadata) return metadata;
        if (path === "/health") return json({ ok: true });
      }
      if (request.method === "POST" && path === "/api/public") return json(publicSettings(await configuration(env.DB)));
      const isAdmin = path.startsWith("/api/admin/");
      if (path.startsWith("/oauth/") || path === "/auth/app/start" || path === "/api/auth/google/exchange" ||
          path === "/api/device/pair" || path === "/api/register" || isAdmin) {
        const ip = request.headers.get("CF-Connecting-IP") ?? "local";
        const { success } = await env.AUTH_LIMIT.limit({ key: `${isAdmin ? "admin" : path}:${ip}` });
        if (!success) throw new Problem(429, "rate_limited", "잠시 뒤에 연결을 다시 시도해 주세요.");
        if (path === "/oauth/google/callback" && request.method === "GET") return await googleCallback(request, env, url, origin);
        if (path.startsWith("/oauth/")) {
          const response = await oauth(request, env, url, origin);
          if (response.status >= 400) await recordServerLog(env.DB, { level: "WARN", component: "Mcp",
            event: "mcp.request", error_type: String(response.status), meta_json: { httpStatus: response.status } });
          return response;
        }
        if (path === "/auth/app/start" && ["GET", "POST"].includes(request.method)) return await appStart(request, env, url, origin);
        if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
        if (path === "/api/auth/google/exchange") return await appExchange(request, env);
        if (isAdmin) return await admin(request, env, path);
        if (path === "/api/register") return await apply(request, env.DB);
        return await pairDevice(request, env.DB);
      }
      if (path === "/mcp") {
        if (request.headers.has("Origin") && request.headers.get("Origin") !== origin) {
          throw new Problem(403, "invalid_origin", "허용되지 않은 MCP 요청 출처예요.");
        }
        const user = await mcpUser(request, env.DB, origin);
        if (!user) {
          await recordServerLog(env.DB, { level: "WARN", component: "Mcp", event: "mcp.request", error_type: "unauthorized" });
          return json({ error: "unauthorized" }, 401, {
            "WWW-Authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="${scope}"`,
          });
        }
        if (request.method !== "POST") {
          return json({ error: "method_not_allowed" }, 405, { Allow: "POST" });
        }
        logUser = user;
        requireAccess(await policy(env.DB, user), await configuration(env.DB), "dots");
        const message = await readJson(request, 384_000);
        const mcp = createServer(new Store(env.DB, user), async (error) => {
          const code = error instanceof Problem ? error.code : "server_error";
          await recordServerLog(env.DB, { level: error instanceof Problem ? "WARN" : "ERROR", component: "Mcp",
            event: "mcp.tool", error_type: ["period_not_found", "ledger_operation", "ledger_conflict", "server_error"].includes(code) ? code : "" }, user);
        });
        const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
        await mcp.connect(transport);
        try {
          const response = await transport.handleRequest(request, { parsedBody: message });
          if (response.status >= 400) await recordServerLog(env.DB, { level: "WARN", component: "Mcp",
            event: "mcp.request", error_type: String(response.status) }, user);
          const headers = new Headers(response.headers);
          headers.set("Cache-Control", "no-store");
          return new Response(response.body, { status: response.status, headers });
        } finally {
          await mcp.close();
        }
      }
      if (path.startsWith("/api/") && request.method === "POST") {
        const { user, hash } = await deviceUser(request, env.DB);
        logUser = user;
        if (path === "/api/logs/ingest") {
          const ip = request.headers.get("CF-Connecting-IP") ?? "local";
          const { success } = await env.AUTH_LIMIT.limit({ key: "logs:" + ip });
          if (!success) throw new Problem(429, "rate_limited", "잠시 후 다시 시도해 주세요.");
          const device = await env.DB.prepare(`SELECT d.app_channel FROM device_tokens d
            JOIN google_identities g ON g.google_sub=d.google_sub AND g.app_channel=d.app_channel AND g.user_id=d.user_id
            JOIN access_policy p ON p.user_id=d.user_id AND p.app_channel=d.app_channel
            WHERE d.hash=? AND p.blocked=0`).bind(hash).first<string>("app_channel");
          if (!device) throw new Problem(403, "blocked", "로그를 전송할 수 없는 계정이에요.");
          return await ingestLogs(request, env.DB, user, device, (await configuration(env.DB)).log_upload_level);
        }
        if (path === "/api/status") return json(await status(env.DB, user));
        if (path === "/api/apply") return await apply(request, env.DB, user);
        if (path === "/api/device/revoke-dots") {
          await env.DB.batch([
            env.DB.prepare("UPDATE access_policy SET version=? WHERE user_id=?").bind(crypto.randomUUID(), user),
            ...revokeDots(env.DB, user),
          ]);
          return json({ ok: true });
        }
        if (path === "/api/device/disconnect") {
          await env.DB.prepare("DELETE FROM device_tokens WHERE hash = ? AND user_id = ?").bind(hash, user).run();
          return json({ ok: true });
        }
        const [p, c] = await Promise.all([policy(env.DB, user), configuration(env.DB)]);
        if (path === "/api/vision/analyze") {
          const ip = request.headers.get("CF-Connecting-IP") ?? "local";
          const { success } = await env.AUTH_LIMIT.limit({ key: `vision:${user}:${ip}` });
          if (!success) throw new Problem(429, "rate_limited", "잠시 후 다시 시도해 주세요.");
          return await analyze(request, env, p, c);
        }
        requireAccess(p, c, "cloud");
        const store = new Store(env.DB, user);
        switch (path) {
          case "/api/sync/pull": {
            const body = await readJson(request) as { since?: number } | null;
            const since = body?.since;
            if (typeof since !== "number" || !Number.isSafeInteger(since) || since < 0) {
              throw new Problem(400, "invalid_revision", "동기화 번호를 확인해 주세요.");
            }
            const pulled = await store.pull(since);
            await trackSync(env.DB, user);
            return json(pulled);
          }
          case "/api/sync/push": {
            const parsed = pushSchema.safeParse(await readJson(request, 750_000));
            if (!parsed.success) throw new Problem(400, "invalid_changes", "동기화 변경 목록을 확인해 주세요.");
            try {
              const receipt = await store.push(parsed.data);
              await trackSync(env.DB, user, receipt.conflicts);
              if (receipt.conflicts) await recordServerLog(env.DB, { level: "WARN", component: "Sync",
                event: "sync.conflict", error_type: "ledger_conflict", meta_json: { conflicts: receipt.conflicts } }, user);
              return json(receipt);
            } catch (error) {
              if (error instanceof Problem && error.code === "ledger_conflict") await logConflict(env.DB, user);
              throw error;
            }
          }
          case "/api/sync/rollback": {
            const parsed = rollbackSchema.safeParse(await readJson(request));
            if (!parsed.success) throw new Problem(400, "invalid_request", "되돌릴 변경 번호를 확인해 주세요.");
            return json(await store.rollback(parsed.data.revision, parsed.data.id));
          }
        }
      }
      return json({ error: "not_found" }, 404);
    } catch (error) {
      if (url.pathname !== "/api/logs/ingest") {
        const path = url.pathname;
        const status = error instanceof Problem ? error.status : 500;
        const code = error instanceof Problem ? error.code : "server_error";
        const [component, event] = path.startsWith("/api/vision/") ? ["Vision", "vision.request"] as const
          : path.startsWith("/api/admin/") ? ["Admin", "admin.request"] as const
          : path === "/mcp" ? ["Mcp", "mcp.request"] as const
          : code === "invalid_device" ? ["Auth", "auth.device"] as const
          : path.startsWith("/auth/") || path.startsWith("/api/auth/") || path.startsWith("/oauth/")
            ? ["Auth", "auth.google"] as const
          : path === "/api/sync/rollback" ? ["Sync", "sync.rollback"] as const
          : code === "ledger_conflict" ? ["Sync", "sync.conflict"] as const
          : path.startsWith("/api/sync/") ? ["Sync", "sync.request"] as const
          : ["Server", "server.request"] as const;
        if (code !== "vision_failed") await recordServerLog(env.DB, { level: status >= 500 ? "ERROR" : "WARN",
          component, event, error_type: code,
          meta_json: { httpStatus: status } }, logUser);
      }
      if (error instanceof Problem) return json({ error: error.code, message: error.message }, error.status);
      return json({ error: "server_error", message: "가계부 요청을 처리하지 못했어요." }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
