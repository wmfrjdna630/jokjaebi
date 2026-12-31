import { randomBytes, randomUUID, createHash } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({
  options: { remote: { type: "boolean" }, user: { type: "string" } },
  allowPositionals: true,
});
const label = positionals[0];
if (positionals.length !== 1 || !/^[a-zA-Z0-9_-]{1,64}$/.test(label) ||
    (values.user && !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(values.user))) {
  throw new Error("사용법: npm run invite -- [--remote] [--user 사용자-UUID] 파일이름");
}

const user = values.user ?? randomUUID();
const code = randomBytes(32).toString("base64url");
const hash = createHash("sha256").update(code).digest("base64url");
const now = Date.now();
const expiresAt = now + 24 * 60 * 60 * 1000;
const sql = [
  ...(values.user ? [] : [
    `INSERT INTO users(id, created_at) VALUES ('${user}', ${now})`,
    `INSERT INTO ledgers(user_id) VALUES ('${user}')`,
  ]),
  `INSERT INTO pairing_codes(hash, user_id, purpose, expires_at)
    VALUES ('${hash}', '${user}', 'device', ${expiresAt})`,
].join("; ");

const workingDir = fileURLToPath(new URL("..", import.meta.url));
const output = resolve(workingDir, ".local", `${label}.txt`);
await mkdir(dirname(output), { recursive: true });
await writeFile(output, "", { flag: "wx", mode: 0o600 });
const cli = fileURLToPath(new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url));
const result = spawnSync(process.execPath, [cli, "d1", "execute", "DB", values.remote ? "--remote" : "--local",
  "--command", sql, "--json"], { cwd: workingDir, encoding: "utf8", env: { ...process.env, WRANGLER_HIDE_BANNER: "true" } });
if (result.status !== 0) {
  await unlink(output);
  throw new Error("D1에 연결 코드를 저장하지 못했어요. Wrangler 인증과 마이그레이션을 확인해 주세요.");
}
const origin = values.remote ? "https://jokjebi-mcp.ehgns630.workers.dev" : "http://localhost:8787";
await writeFile(output, `서버 주소: ${origin}\n앱 연결 코드: ${code}\n사용자 ID: ${user}\n만료: ${new Date(expiresAt).toISOString()}\n`);
process.stdout.write(`연결 코드 파일을 만들었습니다. .local/${label}.txt\n`);
