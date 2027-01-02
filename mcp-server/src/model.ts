import "../../web/ledger.js";
import "../../web/files.js";
import "../../web/sync-model.js";

export type Kind = "EXPENSE" | "INCOME";
export type HolidayShift = "NONE" | "PREV" | "NEXT";
export interface Entry {
  id: string;
  name: string;
  kind: Kind;
  amount: number;
  date: string;
  account: string;
  memo: string;
  ruleId: string | null;
  due: string | null;
  unconfirmed: boolean;
}
export interface Rule {
  id: string;
  name: string;
  kind: Kind;
  day: number;
  amount: number;
  account: string;
  variable: boolean;
  holidayShift: HolidayShift;
  notify: boolean;
}
export interface Reminder {
  enabled: boolean;
  hour: number;
  minute: number;
  dayBefore: boolean;
  sameDay: boolean;
}
export interface Period {
  id: string;
  month: string;
  title: string;
  start: string;
  end: string;
  carry: number;
  entries: Entry[];
  rules: Rule[];
  allowanceId: string | null;
  extensionDays: number;
  skippedOccurrences: string[];
}
export interface Ledger {
  periods: Period[];
  rules: Rule[];
  spendBudget: number;
  allowanceId: string | null;
  reminder: Reminder;
}
interface Totals {
  income: number;
  expense: number;
  balance: number;
  fixedExpense: number;
  plannedExpense: number;
  unconfirmed: Entry[];
  pending: Entry[];
  planned: Entry[];
  available: number;
  spends: number;
  remainder: number;
}
export interface Change {
  key: string;
  value: unknown;
  deleted: boolean;
}
export type Entities = Record<string, unknown>;

const shared = globalThis as unknown as {
  JokjebiLedger: {
    FIRST_DATE: string;
    LAST_DATE: string;
    MAX_AMOUNT: number;
    seoulToday(): string;
    parseDateParts(date: string): unknown;
    parseYearMonth(month: string): unknown;
    addDays(date: string, count: number): string;
    daysBetween(start: string, end: string): number;
    yearMonthFromDate(date: string): string;
    monthLabel(month: string): string;
    newId(): string;
    createEmptyLedger(): Ledger;
    effectiveDueDate(rule: Rule, month: string): { due: string; date: string };
    totals(ledger: Ledger, period: Period, today: string): Totals;
    startPeriod(ledger: Ledger, month: string, title: string, start: string, carry: number, today: string, requestedEnd?: string): Ledger;
    updatePeriod(ledger: Ledger, id: string, month: string, title: string, start: string, end: string, carry: number, today: string, syncNextCarry?: boolean): Ledger;
    previewPeriodChanges(ledger: Ledger, id: string, start: string, end: string, today: string): { totalDropped: number };
    deletePeriod(ledger: Ledger, id: string): Ledger;
    carryFor(ledger: Ledger, start: string, today: string): number;
    saveRule(ledger: Ledger, rule: Rule, allowance: boolean, today: string, apply?: boolean, periodId?: string): Ledger;
    deleteRule(ledger: Ledger, id: string, options?: { periodId?: string; deleteEntries?: boolean }): Ledger;
    saveEntry(ledger: Ledger, period: Period, entry: Entry, today: string): Ledger;
    deleteEntry(ledger: Ledger, periodId: string, entryId: string): Ledger;
    updateReminder(ledger: Ledger, reminder: Reminder): Ledger;
  };
  JokjebiSyncModel: {
    flatten(ledger: Ledger): Entities;
    inflate(entities: Entities): Ledger;
    diff(before: Entities, after: Entities): Change[];
    apply(entities: Entities, changes: Change[]): Entities;
    reconcile(entities: Entities): Entities;
  };
};

export const L = shared.JokjebiLedger;
export const model = shared.JokjebiSyncModel;
