import { z } from "zod";
import { digest } from "./auth.ts";
import { Problem } from "./http.ts";
import { model, type Change, type Entities, type Entry, type Ledger } from "./model.ts";

type Source = "app" | "mcp" | "rollback";
type Row = { key: string; value: string; revision: number; updated_at: number; deleted_at: number | null };
type Summary = { count: number; entries: (Pick<Entry, "name" | "amount" | "kind" | "date"> & { periodId: string })[] };
type Result = { revision: number; conflicts: number; result?: unknown };
type Notice = { revision: number; action: string; createdAt: number; revertedAt: number | null; summary: Summary };
type NoticeRow = { revision: number; action: string; created_at: number; reverted_at: number | null; summary: string };
type RevisionRow = { revision: number };
type Write = { source: Source; action: string; id: string; target?: number; payloadHash?: string };

const opId = z.string().min(8).max(120).regex(/^[a-zA-Z0-9_-]+$/);
const entityKey = z.string().max(1000).refine((raw) => {
  try {
    const key = JSON.parse(raw);
    return Array.isArray(key) && key.length === 2 && JSON.stringify(key) === raw &&
      ["period", "entry", "rule", "setting"].includes(key[0]) && typeof key[1] === "string" && key[1].trim();
  } catch {
    return false;
  }
});
export const pushSchema = z.object({
  id: opId,
  baseRevision: z.number().int().nonnegative(),
  changes: z.array(z.object({
    key: entityKey,
    value: z.json(),
    deleted: z.boolean(),
    updatedAt: z.number().int().nonnegative(),
  })).min(1).max(20_000),
});
export const rollbackSchema = z.object({ revision: z.number().int().positive().optional(), id: opId.optional() });

function entitiesFrom(rows: Row[]): Entities {
  return model.apply({}, rows.filter((row) => row.deleted_at === null).map((row) => ({
    key: row.key, value: JSON.parse(row.value), deleted: false,
  })));
}

function summaryFor(changes: Change[], before: Entities): Summary {
  const entries = changes.filter((change) => JSON.parse(change.key)[0] === "entry").slice(0, 3).map((change) => {
    const { name, amount, kind, date, periodId } = (change.deleted ? before[change.key] : change.value) as Entry & { periodId: string };
    return { name, amount, kind, date, periodId };
  });
  return { count: changes.length, entries };
}

export class Store {
  constructor(private db: D1Database, private user: string) {}

  private async state() {
    const [ledger, entities] = await this.db.batch([
      this.db.prepare("SELECT revision FROM ledgers WHERE user_id = ?").bind(this.user),
      this.db.prepare("SELECT * FROM entities WHERE user_id = ? ORDER BY rowid").bind(this.user),
    ]);
    return { revision: (ledger.results[0] as RevisionRow).revision, rows: entities.results as Row[] };
  }

  async ledger() {
    const active = await this.db.prepare("SELECT * FROM entities WHERE user_id = ? AND deleted_at IS NULL ORDER BY rowid")
      .bind(this.user).all<Row>();
    return model.inflate(entitiesFrom(active.results));
  }

  async pull(since: number) {
    const [ledger, delta, history] = await this.db.batch([
      this.db.prepare("SELECT revision FROM ledgers WHERE user_id = ?").bind(this.user),
      this.db.prepare("SELECT * FROM entities WHERE user_id = ? AND revision > ? ORDER BY revision, rowid").bind(this.user, since),
      this.db.prepare(`SELECT revision, action, created_at, reverted_at, summary FROM op_logs
        WHERE user_id = ? AND source = 'mcp' ORDER BY revision DESC LIMIT 30`).bind(this.user),
    ]);
    const revision = (ledger.results[0] as RevisionRow).revision;
    if (since > revision) throw new Problem(409, "invalid_revision", "서버의 동기화 기록이 달라졌어요.");
    return {
      revision,
      changes: (delta.results as Row[]).map((row) => ({
        key: row.key, value: JSON.parse(row.value), deleted: row.deleted_at !== null,
        updatedAt: row.updated_at, deletedAt: row.deleted_at, revision: row.revision,
      })),
      history: (history.results as NoticeRow[]).map((row): Notice => ({
        revision: row.revision, action: row.action, createdAt: row.created_at,
        revertedAt: row.reverted_at, summary: JSON.parse(row.summary).summary,
      })),
    };
  }

  private async previous(id: string, payloadHash?: string) {
    const row = await this.db.prepare("SELECT summary FROM op_logs WHERE user_id = ? AND op_id = ?")
      .bind(this.user, id).first<{ summary: string }>();
    if (!row) return null;
    const parsed = JSON.parse(row.summary) as { receipt: Result; payloadHash?: string };
    if (payloadHash && parsed.payloadHash && parsed.payloadHash !== payloadHash) {
      throw new Problem(409, "idempotency_conflict", "같은 요청 ID에 다른 변경 내용이 전달됐어요.");
    }
    return parsed.receipt;
  }

  private async commit(
    write: Write, base: number, before: Entities, changes: Change[], receipt: Result, times = new Map<string, number>(),
  ) {
    const now = Date.now();
    const { revision } = receipt;
    const summary = JSON.stringify({ summary: summaryFor(changes, before), receipt, ...(write.payloadHash ? { payloadHash: write.payloadHash } : {}) });
    const guard = `EXISTS (SELECT 1 FROM ledgers l JOIN op_logs o ON o.user_id = l.user_id
      WHERE l.user_id = ? AND l.revision = ? AND o.revision = ? AND o.op_id = ?)`;
    const params = [this.user, base, revision, write.id] as const;
    const statements = [
      this.db.prepare(`INSERT INTO op_logs (user_id, revision, op_id, source, action, summary, created_at)
        SELECT ?, ?, ?, ?, ?, ?, ? FROM ledgers
        WHERE user_id = ? AND revision = ?
        ON CONFLICT DO NOTHING`).bind(this.user, revision, write.id, write.source, write.action, summary, now, this.user, base),
    ];
    if (changes.length) {
      const payload = JSON.stringify(changes.map((change) => ({
        key: change.key,
        value: JSON.stringify(change.value),
        updatedAt: times.get(change.key) ?? now,
        deletedAt: change.deleted ? now : null,
        previous: JSON.stringify(before[change.key] ?? null),
        previouslyDeleted: Object.hasOwn(before, change.key) ? 0 : 1,
      })));
      if (write.source === "mcp") {
        statements.push(this.db.prepare(`INSERT INTO snapshots SELECT ?, ?, json_extract(value, '$.key'),
          json_extract(value, '$.previous'), json_extract(value, '$.previouslyDeleted')
          FROM json_each(?) WHERE ${guard}`).bind(this.user, revision, payload, ...params));
      }
      statements.push(this.db.prepare(`INSERT INTO entities
        SELECT ?, json_extract(value, '$.key'), json_extract(value, '$.value'), ?,
          json_extract(value, '$.updatedAt'), json_extract(value, '$.deletedAt')
        FROM json_each(?) WHERE ${guard}
        ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, revision = excluded.revision,
          updated_at = excluded.updated_at, deleted_at = excluded.deleted_at`).bind(this.user, revision, payload, ...params));
    }
    if (write.source === "mcp") {
      statements.push(this.db.prepare(`DELETE FROM snapshots WHERE user_id = ? AND revision <
        (SELECT revision FROM op_logs WHERE user_id = ? AND source = 'mcp' ORDER BY revision DESC LIMIT 1 OFFSET 29)
        AND ${guard}`).bind(this.user, this.user, ...params));
    }
    if (write.target !== undefined) {
      statements.push(this.db.prepare(`UPDATE op_logs SET reverted_at = ? WHERE user_id = ?
        AND revision = ? AND ${guard}`).bind(now, this.user, write.target, ...params));
    }
    statements.push(this.db.prepare(`UPDATE ledgers SET revision = ? WHERE user_id = ? AND ${guard}`)
      .bind(revision, this.user, ...params));
    const results = await this.db.batch(statements);
    return results[0].meta.changes === 1;
  }

  private async transact(
    write: Write,
    prepare: (before: Entities, rows: Row[], base: number) => Promise<{
      changes: Change[]; conflicts?: number; result?: unknown; times?: Map<string, number>;
    }> | { changes: Change[]; conflicts?: number; result?: unknown; times?: Map<string, number> },
  ): Promise<Result> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const previous = await this.previous(write.id, write.payloadHash);
      if (previous) return previous;
      const { revision, rows } = await this.state();
      const before = entitiesFrom(rows);
      const next = await prepare(before, rows, revision);
      const receipt = { revision: revision + 1, conflicts: next.conflicts ?? 0, result: next.result };
      if (await this.commit(write, revision, before, next.changes, receipt, next.times)) return receipt;
    }
    throw new Problem(409, "concurrent_update", "동시에 가계부가 변경됐어요. 잠시 후 다시 시도해 주세요.");
  }

  async push(input: z.infer<typeof pushSchema>) {
    const payloadHash = await digest(JSON.stringify({
      baseRevision: input.baseRevision,
      changes: [...input.changes]
        .sort((a, b) => a.key.localeCompare(b.key))
        .map(({ key, value, deleted }) => ({ key, value, deleted })),
    }));
    return this.transact({ source: "app", action: "sync", id: `app_${input.id}`, payloadHash }, (before, rows, base) => {
      if (input.baseRevision > base || new Set(input.changes.map((item) => item.key)).size !== input.changes.length) {
        throw new Problem(400, "invalid_changes", "동기화 변경 목록을 확인해 주세요.");
      }
      const versions = new Map(rows.map((row) => [row.key, row]));
      const now = Date.now();
      const times = new Map<string, number>();
      const accepted = input.changes.filter((change) => {
        const updatedAt = Math.min(change.updatedAt, now);
        const row = versions.get(change.key);
        if (row && row.revision > input.baseRevision && row.updated_at >= updatedAt) return false;
        times.set(change.key, updatedAt);
        return true;
      });
      try {
        const defaults = model.flatten(model.inflate({}));
        const current = { ...defaults, ...before };
        const candidate = model.inflate(model.reconcile(model.apply(current, accepted)));
        return { conflicts: input.changes.length - accepted.length, changes: model.diff(current, model.flatten(candidate)), times };
      } catch (error) {
        throw new Problem(409, "ledger_conflict", error instanceof Error ? error.message : "가계부 변경을 병합하지 못했어요.");
      }
    });
  }

  mutate(action: string, requestId: string | undefined, apply: (ledger: Ledger) => { ledger: Ledger; result: unknown }) {
    return this.transact({ source: "mcp", action, id: `mcp_${action}_${requestId ?? crypto.randomUUID()}` }, (before) => {
      const current = model.inflate(before);
      const next = apply(current);
      const after = model.flatten(next.ledger);
      model.inflate(after);
      const changes = model.diff(model.flatten(current), after);
      if (!changes.length) throw new Problem(400, "no_changes", "변경할 내용이 없어요.");
      return { changes, result: next.result };
    });
  }

  async rollback(target: number | undefined, requestId: string | undefined) {
    const write: Write = { source: "rollback", action: "rollback", id: `undo_${requestId ?? crypto.randomUUID()}` };
    return this.transact(write, async (before, rows, base) => {
      const latest = await this.db.prepare(`SELECT revision FROM op_logs
        WHERE user_id = ? AND source = 'mcp' AND reverted_at IS NULL AND revision <= ?
          AND (? IS NULL OR revision = ?) ORDER BY revision DESC LIMIT 1`)
        .bind(this.user, base, target ?? null, target ?? null).first<{ revision: number }>();
      if (!latest) throw new Problem(409, "no_snapshot", "되돌릴 수 있는 GPT 변경이 없어요.");
      const revision = latest.revision;
      const snapshot = await this.db.prepare(`SELECT key, previous_value, previous_deleted FROM snapshots
        WHERE user_id = ? AND revision = ?`).bind(this.user, revision)
        .all<{ key: string; previous_value: string; previous_deleted: number }>();
      const versions = new Map(rows.map((row) => [row.key, row.revision]));
      if (!snapshot.results.length) throw new Problem(409, "no_snapshot", "최근 30회까지만 되돌릴 수 있어요.");
      if (snapshot.results.some((row) => versions.get(row.key) !== revision)) {
        throw new Problem(409, "rollback_conflict", "이후 같은 항목이 다시 수정되어 자동으로 되돌릴 수 없어요.");
      }
      const changes = snapshot.results.map((row) => ({
        key: row.key, value: JSON.parse(row.previous_value), deleted: Boolean(row.previous_deleted),
      }));
      try {
        model.inflate(model.apply(before, changes));
      } catch {
        throw new Problem(409, "rollback_conflict", "다른 변경과 충돌하여 이 작업을 되돌릴 수 없어요.");
      }
      write.target = revision;
      return { changes, result: { revertedRevision: revision } };
    });
  }
}
