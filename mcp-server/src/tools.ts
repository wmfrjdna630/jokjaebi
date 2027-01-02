import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { Problem } from "./http.ts";
import { L, type Entry, type Ledger, type Period, type Rule } from "./model.ts";
import { Store, rollbackSchema } from "./store.ts";

const id = z.string().min(1).max(300);
const name = z.string().trim().min(1).max(200);
const text = z.string().max(2000);
const money = z.number().int().min(1).max(L.MAX_AMOUNT);
const carry = z.number().int().min(-L.MAX_AMOUNT).max(L.MAX_AMOUNT);
const kind = z.enum(["EXPENSE", "INCOME"]);
const date = z.string().refine((value) => {
  try {
    L.parseDateParts(value);
    return value >= L.FIRST_DATE && value <= L.LAST_DATE;
  } catch {
    return false;
  }
}, "YYYY-MM-DD 날짜를 입력해 주세요.");
const month = z.string().refine((value) => {
  try {
    L.parseYearMonth(value);
    return true;
  } catch {
    return false;
  }
});
const requestId = z.string().min(8).max(120).regex(/^[A-Za-z0-9_-]+$/).optional()
  .describe("같은 쓰기 요청을 재시도할 때 처음과 동일한 고유 ID를 사용하세요.");
const periodQuery = { periodId: id.optional(), asOf: date.optional() };
const entryFields = z.object({
  date: date.optional().describe("지정하지 않으면 한국 시간 오늘이 적용돼요."),
  kind,
  name,
  amount: money.describe("원 단위의 양의 정수"),
  account: text.optional(),
  memo: text.optional(),
  unconfirmed: z.boolean().optional(),
});
const ruleFields = z.object({
  name, kind, day: z.number().int().min(1).max(31), amount: money,
  account: text.optional(), variable: z.boolean().optional(), holidayShift: z.enum(["NONE", "PREV", "NEXT"]).optional(),
  notify: z.boolean().optional(), allowance: z.boolean().optional(), applyToCurrent: z.boolean().optional(),
  periodId: id.optional(),
});

function periodOn(ledger: Ledger, date: string) {
  const period = ledger.periods.find((item) => item.start <= date && date <= item.end);
  if (!period) {
    throw new Problem(404, "period_not_found", `${date}에 해당하는 관리 월이 없어요. 새 관리 월을 먼저 만들지 사용자에게 물어봐 주세요.`);
  }
  return period;
}

function periodById(ledger: Ledger, id: string) {
  const period = ledger.periods.find((item) => item.id === id);
  if (!period) throw new Problem(404, "period_not_found", "관리 월을 찾지 못했어요.");
  return period;
}

function findEntry(ledger: Ledger, id: string) {
  for (const period of ledger.periods) {
    const entry = period.entries.find((item) => item.id === id);
    if (entry) return { period, entry };
  }
  throw new Problem(404, "entry_not_found", "거래를 찾지 못했어요. list_entries로 ID를 확인해 주세요.");
}

function periodInfo({ id, month, title, start, end, carry, extensionDays }: Period) {
  return { id, month, title, start, end, carry, extensionDays };
}

function listPage<T>(items: T[], offset = 0, limit = 50) {
  const results = items.slice(offset, offset + limit);
  const next = offset + results.length;
  return { items: results, totalCount: items.length, nextOffset: next < items.length ? next : null };
}

function addEntry(ledger: Ledger, args: z.infer<typeof entryFields>, today: string) {
  const entry: Entry = {
    id: L.newId(), date: args.date ?? today, name: args.name, kind: args.kind, amount: args.amount,
    account: args.account ?? "", memo: args.memo ?? args.name, unconfirmed: args.unconfirmed ?? false,
    ruleId: null, due: null,
  };
  const period = periodOn(ledger, entry.date);
  return { ledger: L.saveEntry(ledger, period, entry, today), result: { ...entry, periodId: period.id } };
}

function result(data: unknown, isError = false) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data) }], isError };
}

export function createServer(store: Store, logFailure: (error: unknown) => Promise<void>) {
  const server = new McpServer({ name: "jokjebi-ledger", version: "0.1.0" }, {
    instructions: "족제비 가계부의 금액은 원 단위입니다. 지출이나 수입을 말했다면 즉시 해당 등록 도구를 호출하세요. " +
      "관리 월이 없으면 사용자에게 먼저 물어보세요. 수정·삭제 시 조회로 거래 ID를 찾으세요. " +
      "확인이 필요한 작업에서 confirm은 사용자가 명시적으로 한 번 더 승인한 뒤에만 true로 설정하세요.",
  });

  const page = { offset: z.number().int().min(0).optional(), limit: z.number().int().min(1).max(100).optional() };
  function read<T extends z.ZodObject>(tool: string, description: string, inputSchema: T,
    run: (ledger: Ledger, args: z.output<T>, today: string) => unknown) {
    server.registerTool(tool, { description, inputSchema: inputSchema as z.ZodObject, annotations: { readOnlyHint: true, openWorldHint: false } },
      async (args) => {
        try {
          return result(run(await store.ledger(), args as z.output<T>, L.seoulToday()));
        } catch (error) {
          await logFailure(error);
          return toolError(error);
        }
      });
  }

  function write<T extends z.ZodObject>(tool: string, description: string, inputSchema: T, destructive: boolean,
    run: (ledger: Ledger, args: z.output<T>, today: string) => { ledger: Ledger; result: unknown }) {
    const schema = inputSchema.extend({ requestId });
    server.registerTool(tool, { description, inputSchema: schema as z.ZodObject, annotations: {
      readOnlyHint: false, destructiveHint: destructive, idempotentHint: false, openWorldHint: false,
    } }, async ({ requestId, ...args }) => {
      try {
        const today = L.seoulToday();
        return result(await store.mutate(tool, requestId as string | undefined, (ledger) => {
          try {
            return run(ledger, args as z.output<T>, today);
          } catch (error) {
            if (error instanceof Problem) throw error;
            throw new Problem(400, "ledger_operation", (error as Error).message);
          }
        }));
      } catch (error) {
        await logFailure(error);
        return toolError(error);
      }
    });
  }

  read("get_ledger_overview", "관리 월의 이월금, 수입·지출, 잔액, 남은 고정비, 실제 가용 잔액과 소비 가능 횟수를 조회해요.",
    z.object(periodQuery), (ledger, args, today) => {
      const asOf = args.asOf ?? today;
      const period = args.periodId ? periodById(ledger, args.periodId) : periodOn(ledger, asOf);
      const { pending, planned, ...totals } = L.totals(ledger, period, asOf);
      return { asOf, period: periodInfo(period), spendBudget: ledger.spendBudget, ...totals };
    });
  read("get_upcoming_obligations", "관리 월에서 기준일 이후의 고정비·예정 수입과 금액 미확정 내역을 조회해요.",
    z.object({ ...periodQuery, through: date.optional() }), (ledger, args, today) => {
      const asOf = args.asOf ?? today;
      if (args.through && args.through < asOf) throw new Problem(400, "invalid_range", "종료일을 확인해 주세요.");
      const period = args.periodId ? periodById(ledger, args.periodId) : periodOn(ledger, asOf);
      const through = args.through ?? period.end;
      const sorted = period.entries.filter((entry) => entry.date <= through)
        .sort((a, b) => a.date.localeCompare(b.date));
      const fixed = sorted.filter((entry) => entry.date >= asOf && entry.kind === "EXPENSE" && entry.ruleId !== null);
      const income = sorted.filter((entry) => entry.date >= asOf && entry.kind === "INCOME");
      const planned = sorted.filter((entry) => entry.date >= asOf && entry.kind === "EXPENSE" && entry.ruleId === null);
      const unconfirmed = sorted.filter((entry) => entry.unconfirmed);
      const sum = (entries: Entry[]) => entries.reduce((total, entry) => total + entry.amount, 0);
      return { asOf, through, period: periodInfo(period), fixed, income, planned, unconfirmed,
        fixedExpense: sum(fixed), expectedIncome: sum(income), plannedExpense: sum(planned), unconfirmedEstimate: sum(unconfirmed) };
    });
  read("list_entries", "날짜 범위, 관리 월, 유형, 이름·메모 키워드, 계좌, 고정비 여부로 거래를 검색해요.",
    z.object({ periodId: id.optional(), date: date.optional(), from: date.optional(), through: date.optional(),
      kind: kind.optional(), keyword: text.optional(), account: text.optional(), fixed: z.boolean().optional(), ...page }),
    (ledger, args) => {
      const periods = args.periodId ? [periodById(ledger, args.periodId)] : ledger.periods;
      const keyword = args.keyword?.trim().toLowerCase();
      const all = periods.flatMap((period) => period.entries.map((entry) => ({ ...entry, periodId: period.id })))
        .filter((entry) => (!args.date || entry.date === args.date) && (!args.from || entry.date >= args.from) &&
          (!args.through || entry.date <= args.through) && (!args.kind || entry.kind === args.kind) &&
          (args.account === undefined || entry.account === args.account) &&
          (args.fixed === undefined || (entry.ruleId !== null) === args.fixed) &&
          (!keyword || entry.name.toLowerCase().includes(keyword) || entry.memo.toLowerCase().includes(keyword)))
        .reverse().sort((a, b) => b.date.localeCompare(a.date));
      const amountFor = (kind: Entry["kind"]) => all.reduce((sum, entry) => entry.kind === kind ? sum + entry.amount : sum, 0);
      return { ...listPage(all, args.offset, args.limit), income: amountFor("INCOME"), expense: amountFor("EXPENSE") };
    });
  read("list_rules", "매월 반복되는 고정비와 고정수입 규칙을 조회해요.",
    z.object({ periodId: id.optional(), ...page }), (ledger, args) => {
      const source = args.periodId ? periodById(ledger, args.periodId) : ledger;
      return { ...listPage(source.rules, args.offset, args.limit), allowanceId: source.allowanceId };
    });
  read("list_periods", "관리 월의 이름, 시작·종료일과 이월금을 최근 순서로 조회해요.",
    z.object(page), (ledger, args) => listPage(ledger.periods.map(periodInfo).reverse(), args.offset, args.limit));

  write("add_entry", "지출 또는 수입 한 건을 날짜가 속한 관리 월에 즉시 등록해요.", entryFields, false, addEntry);
  write("add_entries_batch", "여러 지출·수입을 한 번에 등록해요. 모든 항목이 유효할 때만 저장해요.",
    z.object({ entries: z.array(entryFields).min(1).max(100) }), false, (ledger, args, today) => {
      const entries = [];
      for (const argsEntry of args.entries) {
        const added = addEntry(ledger, argsEntry, today);
        ledger = added.ledger;
        entries.push(added.result);
      }
      return { ledger, result: { entries } };
    });
  write("update_entry", "거래 ID의 이름·금액·날짜·계좌·메모·확정 여부를 수정해요.",
    entryFields.partial().extend({ id }), true, (ledger, { id, ...patch }, today) => {
      const { period, entry } = findEntry(ledger, id);
      const next = { ...entry, ...patch };
      const target = periodOn(ledger, next.date);
      if (target.id !== period.id) {
        if (entry.ruleId !== null) throw new Problem(400, "fixed_entry_move", "고정 거래는 다른 관리 월로 옮길 수 없어요.");
        ledger = L.deleteEntry(ledger, period.id, id);
      }
      return { ledger: L.saveEntry(ledger, target, next, today), result: { ...next, periodId: target.id } };
    });
  write("delete_entry", "거래 ID 한 건을 삭제해요.", z.object({ id }), true, (ledger, { id }) => {
    const { period, entry } = findEntry(ledger, id);
    return { ledger: L.deleteEntry(ledger, period.id, id), result: { deleted: entry } };
  });
  write("delete_entries_batch", "거래 여러 건을 삭제해요. 5건 이상이면 사용자에게 다시 확인한 뒤 confirm=true를 넘겨요.",
    z.object({ ids: z.array(id).min(1).max(100), confirm: z.boolean().optional() }), true, (ledger, args) => {
      const ids = [...new Set(args.ids)];
      requireConfirmation(ids.length, args.confirm);
      for (const id of ids) {
        const { period } = findEntry(ledger, id);
        ledger = L.deleteEntry(ledger, period.id, id);
      }
      return { ledger, result: { deletedIds: ids } };
    });
  write("confirm_unconfirmed_entry", "금액 미확정 고정비를 실제 금액으로 확정해요.",
    z.object({ id, amount: money, date: date.optional() }), true, (ledger, args, today) => {
      const { period, entry } = findEntry(ledger, args.id);
      if (!entry.unconfirmed) throw new Problem(400, "already_confirmed", "이미 금액이 확정된 거래예요.");
      const fixed = { ...entry, amount: args.amount, date: args.date ?? entry.date, unconfirmed: false };
      return { ledger: L.saveEntry(ledger, period, fixed, today), result: { ...fixed, periodId: period.id } };
    });

  write("add_rule", "월간 고정비 또는 고정수입 규칙을 추가하고 현재 관리 월에도 적용해요.",
    ruleFields, false, (ledger, { allowance, applyToCurrent, periodId, ...args }, today) => {
      if (periodId) periodById(ledger, periodId);
      const rule: Rule = { account: "", variable: false, holidayShift: "NONE", notify: args.kind === "EXPENSE", ...args, id: L.newId() };
      const next = L.saveRule(ledger, rule, allowance ?? false, today, applyToCurrent, periodId);
      return { ledger: next, result: next.rules.find((item) => item.id === rule.id) };
    });
  write("update_rule", "고정비 규칙을 수정해요. 적용 중인 관리 월까지 바꾸려면 applyToCurrent=true를 넘겨요.",
    ruleFields.partial().extend({ id, confirm: z.boolean().optional() }), true,
    (ledger, { id, allowance, applyToCurrent, periodId, confirm, ...args }, today) => {
      if (periodId) periodById(ledger, periodId);
      const rule = ledger.rules.find((item) => item.id === id);
      if (!rule) throw new Problem(404, "rule_not_found", "고정비 규칙을 찾지 못했어요.");
      const next = L.saveRule(ledger, { ...rule, ...args }, allowance ?? ledger.allowanceId === id, today, applyToCurrent, periodId);
      const kept = new Set(next.periods.flatMap((period) => period.entries.map((entry) => entry.id)));
      requireConfirmation(ledger.periods.flatMap((period) => period.entries).filter((entry) => !kept.has(entry.id)).length, confirm);
      return { ledger: next, result: next.rules.find((item) => item.id === id) };
    });
  write("delete_rule", "규칙을 삭제해요. 기존 거래도 삭제하려면 deleteEntries를 지정하고 5건 이상은 재확인해요.",
    z.object({ id, periodId: id.optional(), deleteEntries: z.boolean().optional(), confirm: z.boolean().optional() }),
    true, (ledger, args) => {
      const period = args.periodId ? periodById(ledger, args.periodId) : ledger.periods.at(-1);
      if (args.deleteEntries && period) requireConfirmation(period.entries.filter((entry) => entry.ruleId === args.id).length, args.confirm);
      return { ledger: L.deleteRule(ledger, args.id, args), result: { deletedRuleId: args.id } };
    });

  write("create_period", "새 관리 월을 만들어 고정비를 자동 반영해요. month는 YYYY-MM이며 생략하면 시작일의 연월이에요.",
    z.object({ start: date, end: date.optional(), month: month.optional(), title: name.optional(), carry: carry.optional(),
      confirm: z.boolean().optional() }), false, (ledger, args, today) => {
      const month = args.month ?? L.yearMonthFromDate(args.start);
      const title = args.title ?? `${L.monthLabel(month)} 달력 가계부`;
      const carry = args.carry ?? L.carryFor(ledger, args.start, today);
      const next = L.startPeriod(ledger, month, title, args.start, carry, today, args.end);
      const kept = new Set(next.periods.flatMap((period) => period.entries.map((entry) => entry.id)));
      requireConfirmation(ledger.periods.flatMap((period) => period.entries).filter((entry) => !kept.has(entry.id)).length, args.confirm);
      return { ledger: next, result: periodInfo(periodOn(next, args.start)) };
    });
  write("update_period", "관리 월의 기간, 이름, 이월금 또는 연장일을 바꿔요. 거래 5건 이상이 제외되면 재확인해요.",
    z.object({ id, start: date.optional(), end: date.optional(), month: month.optional(), title: name.optional(), carry: carry.optional(),
      extensionDays: z.number().int().min(0).max(366).optional(), syncNextCarry: z.boolean().optional(), confirm: z.boolean().optional() }),
    true, (ledger, args, today) => {
      const period = periodById(ledger, args.id);
      const start = args.start ?? period.start;
      const extensionDays = args.extensionDays ?? ((args.start || args.end) ? 0 : period.extensionDays);
      const end = args.end ?? L.addDays(period.end, extensionDays - period.extensionDays);
      const preview = L.previewPeriodChanges(ledger, period.id, start, end, today);
      requireConfirmation(preview.totalDropped, args.confirm);
      const next = L.updatePeriod(ledger, period.id, args.month ?? period.month, args.title ?? period.title,
        start, end, args.carry ?? period.carry, today, args.syncNextCarry);
      const updated = periodById(next, period.id);
      updated.extensionDays = extensionDays;
      return { ledger: next, result: periodInfo(updated) };
    });
  write("delete_period", "관리 월과 포함된 거래를 삭제해요. 사용자에게 다시 확인한 뒤에만 confirm=true를 넘겨요.",
    z.object({ id, confirm: z.boolean().optional() }), true, (ledger, args) => {
      const period = periodById(ledger, args.id);
      if (args.confirm !== true) throw new Problem(409, "confirmation_required", `${period.title}와 거래 ${period.entries.length}건을 삭제할지 확인해 주세요.`);
      return { ledger: L.deletePeriod(ledger, period.id), result: { deletedPeriod: periodInfo(period), count: period.entries.length } };
    });
  write("update_ledger_settings", "소비 1회 예산과 기본 고정비 알림 설정을 바꿔요.",
    z.object({ spendBudget: money.optional(), reminder: z.object({
      enabled: z.boolean().optional(), hour: z.number().int().min(0).max(23).optional(),
      minute: z.number().int().min(0).max(59).optional(), dayBefore: z.boolean().optional(), sameDay: z.boolean().optional(),
    }).optional() }), true, (ledger, args) => {
      const updated = { ...ledger, spendBudget: args.spendBudget ?? ledger.spendBudget };
      const next = args.reminder ? L.updateReminder(updated, { ...updated.reminder, ...args.reminder }) : updated;
      return { ledger: next, result: { spendBudget: next.spendBudget, reminder: next.reminder } };
    });
  server.registerTool("rollback_last_change", {
    description: "최근 GPT 변경을 되돌려요. 영향받은 항목에 더 최근 편집이 있으면 원본을 보존하고 안내해요.",
    inputSchema: rollbackSchema, annotations: { destructiveHint: true, openWorldHint: false },
  }, async (args) => {
    try {
      return result(await store.rollback(args.revision, args.id));
    } catch (error) {
      await logFailure(error);
      return toolError(error);
    }
  });
  return server;
}

function requireConfirmation(count: number, confirm?: boolean) {
  if (count >= 5 && confirm !== true) {
    throw new Problem(409, "confirmation_required", `거래 ${count}건을 삭제할지 사용자에게 다시 확인해 주세요.`);
  }
}

function toolError(error: unknown) {
  return result(error instanceof Problem ? { error: error.code, message: error.message } :
    { error: "ledger_error", message: "가계부 요청을 처리하지 못했어요." }, true);
}
