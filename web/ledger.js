(function (global) {
  'use strict';

  const VISIBLE_DAYS = 11;
  const MAX_AMOUNT = 999999999999;
  const FIRST_DATE = '1900-01-01';
  const LAST_DATE = '9999-12-31';
  const REMINDER_TIME_VERSION = 2;

  const Kind = {
    EXPENSE: 'EXPENSE',
    INCOME: 'INCOME',
    label(kind) {
      return kind === 'INCOME' ? '수입' : '지출';
    },
  };

  const HolidayShift = {
    NONE: 'NONE',
    PREV: 'PREV',
    NEXT: 'NEXT',
    label(mode) {
      if (mode === 'PREV') return '직전 영업일로 이동';
      if (mode === 'NEXT') return '다음 영업일로 이동';
      return '이동 안 함';
    },
  };

  function normalizeHolidayShift(ruleOrMode) {
    if (typeof ruleOrMode === 'string') {
      if (ruleOrMode === HolidayShift.PREV || ruleOrMode === HolidayShift.NEXT) return ruleOrMode;
      return HolidayShift.NONE;
    }
    if (!ruleOrMode || typeof ruleOrMode !== 'object') return HolidayShift.NONE;
    if (ruleOrMode.holidayShift === HolidayShift.PREV || ruleOrMode.holidayShift === HolidayShift.NEXT) {
      return ruleOrMode.holidayShift;
    }
    if (ruleOrMode.holidayShift === HolidayShift.NONE) return HolidayShift.NONE;
    return ruleOrMode.shiftHoliday ? HolidayShift.NEXT : HolidayShift.NONE;
  }

  function defaultReminder() {
    return {
      enabled: true,
      hour: 9,
      minute: 0,
      dayBefore: true,
      sameDay: true,
      defaultHourVersion: REMINDER_TIME_VERSION,
    };
  }

  const WEEKDAYS_KO = ['일', '월', '화', '수', '목', '금', '토'];
  // Official South Korean public holidays (2018-2027)
  // Source: 우주항공청·한국천문연구원(KASI) 월력요항 / holidays-kr (https://holidays.hyunbin.page/basic.json, MIT License)
  // BEGIN OFFICIAL_KR_HOLIDAYS
  const KR_OFFICIAL_HOLIDAY_MIN_YEAR = 2018;
  const KR_OFFICIAL_HOLIDAY_MAX_YEAR = 2027;
  const KR_OFFICIAL_HOLIDAYS = new Set([
    // 2018
    '2018-01-01', '2018-02-15', '2018-02-16', '2018-02-17', '2018-03-01', '2018-05-05', '2018-05-07', '2018-05-22', '2018-06-06', '2018-06-13', '2018-08-15', '2018-09-23', '2018-09-24', '2018-09-25', '2018-09-26', '2018-10-03', '2018-10-09', '2018-12-25',
    // 2019
    '2019-01-01', '2019-02-04', '2019-02-05', '2019-02-06', '2019-03-01', '2019-05-05', '2019-05-06', '2019-05-12', '2019-06-06', '2019-08-15', '2019-09-12', '2019-09-13', '2019-09-14', '2019-10-03', '2019-10-09', '2019-12-25',
    // 2020
    '2020-01-01', '2020-01-24', '2020-01-25', '2020-01-26', '2020-01-27', '2020-03-01', '2020-04-15', '2020-04-30', '2020-05-05', '2020-06-06', '2020-08-15', '2020-08-17', '2020-09-30', '2020-10-01', '2020-10-02', '2020-10-03', '2020-10-09', '2020-12-25',
    // 2021
    '2021-01-01', '2021-02-11', '2021-02-12', '2021-02-13', '2021-03-01', '2021-05-05', '2021-05-19', '2021-06-06', '2021-08-15', '2021-08-16', '2021-09-20', '2021-09-21', '2021-09-22', '2021-10-03', '2021-10-04', '2021-10-09', '2021-10-11', '2021-12-25',
    // 2022
    '2022-01-01', '2022-01-31', '2022-02-01', '2022-02-02', '2022-03-01', '2022-03-09', '2022-05-05', '2022-05-08', '2022-06-01', '2022-06-06', '2022-08-15', '2022-09-09', '2022-09-10', '2022-09-11', '2022-09-12', '2022-10-03', '2022-10-09', '2022-10-10', '2022-12-25',
    // 2023
    '2023-01-01', '2023-01-21', '2023-01-22', '2023-01-23', '2023-01-24', '2023-03-01', '2023-05-05', '2023-05-27', '2023-05-29', '2023-06-06', '2023-08-15', '2023-09-28', '2023-09-29', '2023-09-30', '2023-10-02', '2023-10-03', '2023-10-09', '2023-12-25',
    // 2024
    '2024-01-01', '2024-02-09', '2024-02-10', '2024-02-11', '2024-02-12', '2024-03-01', '2024-04-10', '2024-05-05', '2024-05-06', '2024-05-15', '2024-06-06', '2024-08-15', '2024-09-16', '2024-09-17', '2024-09-18', '2024-10-01', '2024-10-03', '2024-10-09', '2024-12-25',
    // 2025
    '2025-01-01', '2025-01-27', '2025-01-28', '2025-01-29', '2025-01-30', '2025-03-01', '2025-03-03', '2025-05-05', '2025-05-06', '2025-06-03', '2025-06-06', '2025-08-15', '2025-10-03', '2025-10-05', '2025-10-06', '2025-10-07', '2025-10-08', '2025-10-09', '2025-12-25',
    // 2026
    '2026-01-01', '2026-02-16', '2026-02-17', '2026-02-18', '2026-03-01', '2026-03-02', '2026-05-01', '2026-05-05', '2026-05-24', '2026-05-25', '2026-06-03', '2026-06-06', '2026-07-17', '2026-08-15', '2026-08-17', '2026-09-24', '2026-09-25', '2026-09-26', '2026-10-03', '2026-10-05', '2026-10-09', '2026-12-25',
    // 2027
    '2027-01-01', '2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09', '2027-03-01', '2027-05-01', '2027-05-03', '2027-05-05', '2027-05-13', '2027-06-06', '2027-07-17', '2027-07-19', '2027-08-15', '2027-08-16', '2027-09-14', '2027-09-15', '2027-09-16', '2027-10-03', '2027-10-04', '2027-10-09', '2027-10-11', '2027-12-25', '2027-12-27',
  ]);
  // END OFFICIAL_KR_HOLIDAYS
  const KR_FIXED_HOLIDAYS = new Set([
    '01-01',
    '03-01',
    '05-05',
    '06-06',
    '08-15',
    '10-03',
    '10-09',
    '12-25',
  ]);
  const KR_FIXED_HOLIDAYS_SINCE_2026 = new Set(['05-01', '07-17']);
  const KR_SUBSTITUTE_SOLAR = new Set(['03-01', '05-01', '05-05', '07-17', '08-15', '10-03', '10-09', '12-25']);
  // Projected lunar holidays & substitute holidays for years beyond the official published range (2028-2030)
  const KR_FUTURE_EXTRA_HOLIDAYS = new Set([
    // 2028
    '2028-01-26', '2028-01-27', '2028-01-28',
    '2028-04-12', '2028-05-02',
    '2028-10-02', '2028-10-03', '2028-10-04', '2028-10-05',
    // 2029
    '2029-02-12', '2029-02-13', '2029-02-14',
    '2029-05-07', '2029-05-20', '2029-05-21',
    '2029-09-21', '2029-09-22', '2029-09-23', '2029-09-24',
    // 2030
    '2030-02-02', '2030-02-03', '2030-02-04', '2030-02-05',
    '2030-05-06', '2030-05-09', '2030-06-05',
    '2030-09-11', '2030-09-12', '2030-09-13',
  ]);

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function pad4(n) {
    return String(n).padStart(4, '0');
  }

  function parseDateParts(iso) {
    if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
      throw new Error('올바른 날짜 형식이 아니에요.');
    }
    const y = Number(iso.slice(0, 4));
    const m = Number(iso.slice(5, 7));
    const d = Number(iso.slice(8, 10));
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) {
      throw new Error('올바른 날짜가 아니에요.');
    }
    return { y, m, d };
  }

  function formatDate(y, m, d) {
    return `${pad4(y)}-${pad2(m)}-${pad2(d)}`;
  }

  function dateToEpochDay(iso) {
    const { y, m, d } = parseDateParts(iso);
    return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
  }

  function epochDayToDate(epochDay) {
    const dt = new Date(epochDay * 86400000);
    return formatDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  }

  function addDays(iso, delta) {
    return epochDayToDate(dateToEpochDay(iso) + delta);
  }

  function daysBetween(startIso, endIso) {
    return dateToEpochDay(endIso) - dateToEpochDay(startIso);
  }

  function parseYearMonth(ym) {
    if (typeof ym !== 'string' || !/^\d{4}-\d{2}$/.test(ym)) {
      throw new Error('올바른 관리 연월 형식이 아니에요.');
    }
    const y = Number(ym.slice(0, 4));
    const m = Number(ym.slice(5, 7));
    if (y < 1900 || y > 9999 || m < 1 || m > 12) {
      throw new Error('올바른 관리 연월이 아니에요.');
    }
    return { y, m };
  }

  function formatYearMonth(y, m) {
    return `${pad4(y)}-${pad2(m)}`;
  }

  function yearMonthFromDate(iso) {
    parseDateParts(iso);
    return iso.slice(0, 7);
  }

  function nextYearMonth(ym) {
    const { y, m } = parseYearMonth(ym);
    if (y === 9999 && m === 12) return ym;
    return m === 12 ? formatYearMonth(y + 1, 1) : formatYearMonth(y, m + 1);
  }

  function prevYearMonth(ym) {
    const { y, m } = parseYearMonth(ym);
    if (y === 1900 && m === 1) return ym;
    return m === 1 ? formatYearMonth(y - 1, 12) : formatYearMonth(y, m - 1);
  }

  function dayOfWeek(iso) {
    const { y, m, d } = parseDateParts(iso);
    return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  }

  function weekdayShort(iso) {
    return WEEKDAYS_KO[dayOfWeek(iso)];
  }

  function isHoliday(iso) {
    const dow = dayOfWeek(iso);
    if (dow === 0 || dow === 6) return true;
    const year = Number(iso.slice(0, 4));
    if (year >= KR_OFFICIAL_HOLIDAY_MIN_YEAR && year <= KR_OFFICIAL_HOLIDAY_MAX_YEAR) {
      return KR_OFFICIAL_HOLIDAYS.has(iso);
    }
    const mmdd = iso.slice(5);
    if (KR_FIXED_HOLIDAYS.has(mmdd)) return true;
    if (year >= 2026 && KR_FIXED_HOLIDAYS_SINCE_2026.has(mmdd)) return true;
    if (KR_FUTURE_EXTRA_HOLIDAYS.has(iso)) return true;
    if (year > KR_OFFICIAL_HOLIDAY_MAX_YEAR && dow === 1) {
      const sunMmdd = addDays(iso, -1).slice(5);
      const satMmdd = addDays(iso, -2).slice(5);
      if (KR_SUBSTITUTE_SOLAR.has(sunMmdd) || KR_SUBSTITUTE_SOLAR.has(satMmdd)) return true;
    }
    return false;
  }

  function nextBusinessDay(iso) {
    let cur = iso;
    for (let guard = 0; guard < 31 && isHoliday(cur); guard++) {
      if (cur >= LAST_DATE) break;
      cur = addDays(cur, 1);
    }
    return cur;
  }

  function prevBusinessDay(iso) {
    let cur = iso;
    for (let guard = 0; guard < 31 && isHoliday(cur); guard++) {
      if (cur <= FIRST_DATE) break;
      cur = addDays(cur, -1);
    }
    return cur;
  }

  function effectiveDueDate(rule, ym) {
    const due = `${ym}-${pad2(Math.min(rule.day, daysInMonth(ym)))}`;
    const mode = normalizeHolidayShift(rule);
    let date = due;
    if (mode === HolidayShift.NEXT) date = nextBusinessDay(due);
    else if (mode === HolidayShift.PREV) date = prevBusinessDay(due);
    return {
      due,
      date,
      shifted: date !== due,
      direction: date > due ? HolidayShift.NEXT : date < due ? HolidayShift.PREV : HolidayShift.NONE,
    };
  }

  function daysInMonth(ym) {
    const { y, m } = parseYearMonth(ym);
    return new Date(Date.UTC(y, m, 0)).getUTCDate();
  }

  function defaultPeriodEnd(start) {
    const { d: day } = parseDateParts(start);
    const month = start.slice(0, 7);
    if (day === 1) return `${month}-${daysInMonth(month)}`;
    const next = nextYearMonth(month);
    if (next === month) return LAST_DATE;
    return `${next}-${pad2(Math.min(day - 1, daysInMonth(next)))}`;
  }

  function addMonthsToDate(iso, months) {
    const { y, m, d } = parseDateParts(iso);
    const total = y * 12 + (m - 1) + months;
    const ny = Math.floor(total / 12);
    const nm = (total % 12) + 1;
    const maxDay = daysInMonth(formatYearMonth(ny, nm));
    return formatDate(ny, nm, Math.min(d, maxDay));
  }

  function compareStr(a, b) {
    return a < b ? -1 : a > b ? 1 : 0;
  }

  function minDate(a, b) {
    return a <= b ? a : b;
  }

  function maxDate(a, b) {
    return a >= b ? a : b;
  }

  function clampDate(value, min, max) {
    if (value < min) return min;
    if (value > max) return max;
    return value;
  }

  function seoulToday() {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Seoul',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(new Date());
      const y = parts.find((p) => p.type === 'year').value;
      const m = parts.find((p) => p.type === 'month').value;
      const d = parts.find((p) => p.type === 'day').value;
      return `${y}-${m}-${d}`;
    } catch (_) {
      const now = new Date(Date.now() + 9 * 3600000);
      return formatDate(now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate());
    }
  }

  function newId() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      return global.crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function money(value) {
    const num = Number(value) || 0;
    return num.toLocaleString('ko-KR') + '원';
  }

  function formatKoreanAmount(value) {
    const amount = Number(value);
    if (!Number.isSafeInteger(amount) || amount === 0) return '';
    const units = ['', '만', '억', '조'];
    const chunks = [];
    let remaining = Math.abs(amount);
    for (let unit = 0; remaining > 0 && unit < units.length; unit++) {
      const chunk = remaining % 10000;
      remaining = Math.floor(remaining / 10000);
      if (chunk) chunks.unshift(`${chunk}${units[unit]}`);
    }
    return `${amount < 0 ? '-' : ''}${chunks.join('')}원`;
  }

  function shortDate(iso) {
    const { m, d } = parseDateParts(iso);
    return `${m}/${d}`;
  }

  function monthLabel(ym) {
    const { y, m } = parseYearMonth(ym);
    return `${y}년 ${m}월`;
  }

  function monthNumber(ym) {
    return parseYearMonth(ym).m;
  }

  function isIntInRange(value, min, max) {
    return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
  }

  function createEmptyLedger() {
    return {
      periods: [],
      rules: [],
      allowanceId: null,
      spendBudget: 50000,
      reminder: defaultReminder(),
    };
  }

  function latestPeriod(ledger) {
    return ledger.periods.length > 0 ? ledger.periods[ledger.periods.length - 1] : null;
  }

  function occurrenceKey(entry) {
    if (!entry.due) return null;
    if (!entry.ruleId) throw new Error('고정 거래 규칙 ID가 없어요.');
    return `${entry.ruleId}|${yearMonthFromDate(entry.due)}`;
  }

  function totalKind(entries, kind) {
    let sum = 0;
    for (const e of entries) {
      if (e.kind === kind) sum += e.amount;
    }
    return sum;
  }

  function seed(period, from, through, history) {
    if (through < from) return period;
    const booked = new Set(period.skippedOccurrences || []);
    for (const p of history) {
      for (const e of p.entries) {
        const key = occurrenceKey(e);
        if (key) booked.add(key);
      }
    }
    for (const e of period.entries) {
      const key = occurrenceKey(e);
      if (key) booked.add(key);
    }

    const finalMonth = nextYearMonth(yearMonthFromDate(through));
    const additions = [];
    let ym = prevYearMonth(yearMonthFromDate(from));
    while (true) {
      for (const rule of period.rules) {
        if (rule.id === period.allowanceId) continue;
        const { due, date } = effectiveDueDate(rule, ym);
        const key = `${rule.id}|${ym}`;
        if (date >= from && date <= through && !booked.has(key)) {
          booked.add(key);
          additions.push({
            id: newId(),
            name: rule.name,
            kind: rule.kind,
            amount: rule.amount,
            date,
            account: rule.account || '',
            ruleId: rule.id,
            due,
            memo: '',
            unconfirmed: Boolean(rule.variable),
          });
        }
      }
      if (ym === finalMonth) break;
      ym = nextYearMonth(ym);
    }
    return { ...period, entries: period.entries.concat(additions) };
  }

  function closePeriod(previous, start, history) {
    const through = addDays(start, -1);
    if (previous.end <= through) return previous;
    return {
      ...previous,
      end: through,
      entries: previous.entries.filter((e) => e.date <= through),
      extensionDays: 0,
    };
  }

  function replacePeriod(ledger, period) {
    return {
      ...ledger,
      periods: ledger.periods.map((p) => (p.id === period.id ? period : p)),
    };
  }

  function totals(ledger, period, today) {
    const actual = [];
    const future = [];
    for (const e of period.entries) {
      if (e.date <= today) actual.push(e);
      else future.push(e);
    }
    const income = totalKind(actual, Kind.INCOME);
    const expense = totalKind(actual, Kind.EXPENSE);
    const balance = period.carry + income - expense;

    const pending = future
      .filter((e) => e.kind === Kind.EXPENSE && e.ruleId != null)
      .sort((a, b) => compareStr(a.date, b.date));
    const fixedExpense = pending.reduce((acc, e) => acc + e.amount, 0);

    const planned = future
      .filter((e) => e.kind === Kind.EXPENSE && e.ruleId == null)
      .sort((a, b) => compareStr(a.date, b.date));
    const plannedExpense = planned.reduce((acc, e) => acc + e.amount, 0);

    const unconfirmed = actual
      .filter((e) => Boolean(e.unconfirmed))
      .sort((a, b) => compareStr(a.date, b.date));

    const available = balance - fixedExpense - plannedExpense;
    const spendable = Math.max(0, available);
    const spends = Math.floor(spendable / ledger.spendBudget);
    const remainder = spendable % ledger.spendBudget;
    return {
      income,
      expense,
      balance,
      pending,
      fixedExpense,
      planned,
      plannedExpense,
      unconfirmed,
      available,
      spends,
      remainder,
    };
  }

  function days(period, today) {
    const byDate = new Map();
    for (const e of period.entries) {
      const list = byDate.get(e.date);
      if (list) list.push(e);
      else byDate.set(e.date, [e]);
    }
    let balance = period.carry;
    const result = [];
    const startEpoch = dateToEpochDay(period.start);
    const endEpoch = dateToEpochDay(period.end);
    for (let ep = startEpoch; ep <= endEpoch; ep++) {
      const date = epochDayToDate(ep);
      const entries = byDate.get(date) || [];
      const expense = totalKind(entries, Kind.EXPENSE);
      const income = totalKind(entries, Kind.INCOME);
      if (date > today) {
        const pendingFixedExpense = entries
          .filter((e) => e.kind === Kind.EXPENSE && e.ruleId != null)
          .reduce((acc, e) => acc + e.amount, 0);
        const pendingPlannedExpense = entries
          .filter((e) => e.kind === Kind.EXPENSE && e.ruleId == null)
          .reduce((acc, e) => acc + e.amount, 0);
        result.push({
          date,
          expense: 0,
          income: 0,
          balance,
          entries,
          pendingExpense: expense,
          pendingFixedExpense,
          pendingPlannedExpense,
          pendingIncome: income,
          hasUnconfirmed: false,
        });
      } else {
        balance += income - expense;
        result.push({
          date,
          expense,
          income,
          balance,
          entries,
          pendingExpense: 0,
          pendingFixedExpense: 0,
          pendingPlannedExpense: 0,
          pendingIncome: 0,
          hasUnconfirmed: entries.some((e) => Boolean(e.unconfirmed)),
        });
      }
    }
    return result;
  }

  function carryFor(ledger, start, today, excludingPeriodId) {
    const candidate = excludingPeriodId
      ? ledger.periods.filter((p) => p.id !== excludingPeriodId)
      : ledger.periods;
    let prevIndex = -1;
    for (let i = candidate.length - 1; i >= 0; i--) {
      if (candidate[i].start < start) {
        prevIndex = i;
        break;
      }
    }
    if (prevIndex < 0) return 0;
    return totals(ledger, closePeriod(candidate[prevIndex], start, candidate.slice(0, prevIndex)), today).balance;
  }

  function startPeriod(ledger, month, title, start, carry, today, requestedEnd) {
    if (start < FIRST_DATE || start > LAST_DATE) throw new Error('올바른 시작일을 선택해 주세요.');
    if (ledger.periods.some((p) => p.start === start)) throw new Error('이미 같은 시작일의 관리 월이 있어요.');
    if (ledger.periods.some((p) => p.month === month)) throw new Error('이미 저장된 관리 연월이에요.');
    const trimmedTitle = String(title || '').trim();
    if (!trimmedTitle) throw new Error('제목을 입력해 주세요.');
    if (!isIntInRange(carry, -MAX_AMOUNT, MAX_AMOUNT)) throw new Error('올바른 전월 이월금을 입력해 주세요.');

    let prevIndex = -1;
    for (let i = ledger.periods.length - 1; i >= 0; i--) {
      if (ledger.periods[i].start < start) {
        prevIndex = i;
        break;
      }
    }
    const previous = prevIndex >= 0 ? ledger.periods[prevIndex] : null;
    const nextExisting = prevIndex + 1 < ledger.periods.length ? ledger.periods[prevIndex + 1] : null;
    const defaultEnd = defaultPeriodEnd(start);
    if (requestedEnd && (requestedEnd < start || requestedEnd > LAST_DATE ||
        (nextExisting && requestedEnd >= nextExisting.start))) {
      throw new Error('새 관리 월의 종료일을 확인해 주세요.');
    }
    const end = requestedEnd || (nextExisting ? minDate(defaultEnd, addDays(nextExisting.start, -1)) : defaultEnd);
    if (end < start) throw new Error('다음 관리 월과 날짜가 겹쳐요.');

    const before = prevIndex > 0 ? ledger.periods.slice(0, prevIndex) : [];
    const after = nextExisting ? ledger.periods.slice(prevIndex + 1) : [];
    const closed = previous ? closePeriod(previous, start, before) : null;
    const history = closed ? before.concat([closed]) : before;

    const displaced = previous
      ? previous.entries.filter((e) => e.date >= start && (e.ruleId == null || e.date <= today))
      : [];
    if (displaced.some((e) => e.date > end)) {
      throw new Error('새 기간 뒤에 옮길 거래가 있어요. 기존 거래 날짜를 먼저 확인해 주세요.');
    }

    const allowance = ledger.rules.find((r) => r.id === ledger.allowanceId && r.kind === Kind.INCOME) || null;
    const onStart = allowance
      ? displaced.find((e) => e.ruleId === allowance.id && e.date === start) || null
      : null;
    const moved = onStart ? displaced.filter((e) => e.id !== onStart.id) : displaced;
    const allowanceEntry = allowance
      ? onStart
        ? { ...onStart, due: null }
        : {
            id: newId(),
            name: allowance.name,
            kind: allowance.kind,
            amount: allowance.amount,
            date: start,
            account: allowance.account || '',
            ruleId: allowance.id,
            due: null,
            memo: '',
            unconfirmed: Boolean(allowance.variable),
          }
      : null;

    const next = {
      id: newId(),
      month,
      title: trimmedTitle,
      start,
      end,
      carry,
      entries: allowanceEntry ? moved.concat([allowanceEntry]) : moved,
      rules: ledger.rules.map((r) => ({ ...r })),
      allowanceId: allowance ? allowance.id : null,
      extensionDays: 0,
      skippedOccurrences: [],
    };

    const seededNext = seed(next, start, end, history.concat(after));
    return {
      ...ledger,
      periods: history.concat([seededNext], after),
    };
  }

  function updateCarry(ledger, periodId, carry) {
    if (!isIntInRange(carry, -MAX_AMOUNT, MAX_AMOUNT)) throw new Error('올바른 전월 이월금을 입력해 주세요.');
    const current = ledger.periods.find((p) => p.id === periodId);
    if (!current) throw new Error('관리 월을 찾지 못했어요.');
    return replacePeriod(ledger, { ...current, carry });
  }

  function previewPeriodChanges(ledger, periodId, start, end, today) {
    const old = ledger.periods.find((p) => p.id === periodId);
    if (!old) throw new Error('관리 월을 찾지 못했어요.');
    const oldAllowance = old.allowanceId
      ? old.entries.find((e) => e.ruleId === old.allowanceId && e.date === old.start && e.due == null) || null
      : null;
    const dropped = old.entries.filter((e) => {
      if (oldAllowance && e.id === oldAllowance.id) return false;
      return e.date < start || e.date > end;
    });
    const droppedFixed = dropped.filter((e) => e.kind === Kind.EXPENSE && e.ruleId != null && e.date > today);
    const droppedOther = dropped.filter((e) => !(e.kind === Kind.EXPENSE && e.ruleId != null && e.date > today));
    return {
      droppedFixed,
      droppedFixedSum: droppedFixed.reduce((acc, e) => acc + e.amount, 0),
      droppedOther,
      totalDropped: dropped.length,
    };
  }

  function updatePeriod(ledger, periodId, month, title, start, end, carry, today, syncNextCarry) {
    const index = ledger.periods.findIndex((p) => p.id === periodId);
    if (index < 0) throw new Error('관리 월을 찾지 못했어요.');
    const old = ledger.periods[index];
    const trimmedTitle = String(title || '').trim();
    if (!trimmedTitle) throw new Error('제목을 입력해 주세요.');
    if (!isIntInRange(carry, -MAX_AMOUNT, MAX_AMOUNT)) throw new Error('올바른 전월 이월금을 입력해 주세요.');
    if (ledger.periods.some((p) => p.id !== periodId && p.month === month)) {
      throw new Error('이미 저장된 관리 연월이에요.');
    }
    if (start < FIRST_DATE || end > LAST_DATE || end < start) {
      throw new Error('종료일은 시작일보다 같거나 뒤여야 해요.');
    }
    const previous = index > 0 ? ledger.periods[index - 1] : null;
    const nextPeriod = index + 1 < ledger.periods.length ? ledger.periods[index + 1] : null;
    if (previous && start <= previous.end) {
      throw new Error('시작일은 직전 관리 월의 종료일보다 뒤여야 해요.');
    }
    if (nextPeriod && end >= nextPeriod.start) {
      throw new Error('종료일은 다음 관리 월의 시작일보다 앞이어야 해요.');
    }

    const before = index > 0 ? ledger.periods.slice(0, index) : [];
    const after = index + 1 < ledger.periods.length ? ledger.periods.slice(index + 1) : [];

    const oldAllowance = old.allowanceId
      ? old.entries.find((e) => e.ruleId === old.allowanceId && e.date === old.start && e.due == null) || null
      : null;
    const otherOldEntries = oldAllowance ? old.entries.filter((e) => e.id !== oldAllowance.id) : old.entries;
    const movedAllowance = oldAllowance ? [{ ...oldAllowance, date: start }] : [];
    const kept = movedAllowance.concat(otherOldEntries.filter((e) => e.date >= start && e.date <= end));

    let updatedPeriod = {
      ...old,
      month,
      title: trimmedTitle,
      start,
      end,
      carry,
      entries: kept,
      extensionDays: 0,
    };

    const otherPeriods = before.concat(after);
    if (start < old.start) {
      updatedPeriod = seed(updatedPeriod, start, minDate(end, addDays(old.start, -1)), otherPeriods);
    }
    if (end > old.end) {
      updatedPeriod = seed(updatedPeriod, maxDate(start, addDays(old.end, 1)), end, otherPeriods);
    }

    let updatedAfter = after;
    if (syncNextCarry && nextPeriod) {
      const newBalance = totals(ledger, updatedPeriod, today).balance;
      updatedAfter = [{ ...nextPeriod, carry: newBalance }].concat(after.slice(1));
    }

    return {
      ...ledger,
      periods: before.concat([updatedPeriod], updatedAfter),
    };
  }

  function deletePeriod(ledger, periodId) {
    const index = ledger.periods.findIndex((p) => p.id === periodId);
    if (index < 0) throw new Error('관리 월을 찾지 못했어요.');
    return {
      ...ledger,
      periods: ledger.periods.filter((p) => p.id !== periodId),
    };
  }

  function ruleSyncPeriods(ledger, targetPeriodId) {
    const target = ledger.periods.find((p) => p.id === targetPeriodId) || latestPeriod(ledger);
    return target ? ledger.periods.filter((p) => p.id === target.id || p.start > target.end) : [];
  }

  function saveRule(ledger, rule, makesAllowance, today, applyToCurrent, targetPeriodId) {
    const exists = ledger.rules.some((r) => r.id === rule.id);
    const shouldApply = applyToCurrent === undefined || applyToCurrent === null ? !exists : Boolean(applyToCurrent);
    const isExpense = rule.kind === Kind.EXPENSE;
    const isAllowanceRule = Boolean(makesAllowance && rule.kind === Kind.INCOME);
    const holidayShift = isAllowanceRule ? HolidayShift.NONE : normalizeHolidayShift(rule);
    const normalized = {
      ...rule,
      variable: Boolean(rule.variable),
      holidayShift,
      shiftHoliday: holidayShift === HolidayShift.NEXT,
      notify: isExpense ? (rule.notify === undefined ? true : Boolean(rule.notify)) : false,
    };
    const updated = exists
      ? ledger.rules.map((r) => (r.id === normalized.id ? normalized : r))
      : ledger.rules.concat([normalized]);
    let picked = ledger.allowanceId;
    if (isAllowanceRule) picked = normalized.id;
    else if (ledger.allowanceId === normalized.id) picked = null;

    const result = { ...ledger, rules: updated, allowanceId: picked };
    if (!shouldApply) return result;
    const targets = ruleSyncPeriods(ledger, targetPeriodId);
    const targetIds = new Set(targets.map((p) => p.id));
    const oldGlobalRule = ledger.rules.find((r) => r.id === normalized.id);
    const moved = new Map();
    const details = {
      name: normalized.name,
      kind: normalized.kind,
      amount: normalized.amount,
      account: normalized.account || '',
      unconfirmed: normalized.variable,
    };
    const periods = result.periods.map((period) => {
      if (!targetIds.has(period.id)) return period;
      const oldRule = period.rules.find((r) => r.id === normalized.id);
      const previousRule = oldRule || oldGlobalRule;
      const scheduleChanged = !previousRule || previousRule.day !== normalized.day ||
        normalizeHolidayShift(previousRule) !== holidayShift;
      const wasAllowance = period.allowanceId === normalized.id;
      const updatedEntries = [];
      for (const entry of period.entries) {
        if (entry.ruleId !== normalized.id) {
          updatedEntries.push(entry);
          continue;
        }
        const isStartAllowance = entry.due == null && entry.date === period.start;
        if (isStartAllowance && (wasAllowance || isAllowanceRule)) {
          if (isAllowanceRule) updatedEntries.push({ ...entry, ...details });
          continue;
        }
        const scheduledDate = previousRule && entry.due != null
          ? effectiveDueDate(previousRule, yearMonthFromDate(entry.due)).date
          : entry.due;
        const isSameDayPrepay = entry.date === today && scheduledDate != null && entry.date < scheduledDate;
        if ((entry.date < today || isSameDayPrepay) && !entry.unconfirmed) {
          updatedEntries.push(entry);
          continue;
        }
        if (entry.due == null || (!isAllowanceRule && !scheduleChanged)) {
          updatedEntries.push({ ...entry, ...details });
          continue;
        }
        if (isAllowanceRule) continue;

        const { due, date } = effectiveDueDate(normalized, yearMonthFromDate(entry.due));
        const destination = targets.find((p) => date >= p.start && date <= p.end);
        if (!destination) continue;
        const retimed = { ...entry, ...details, due, date };
        if (destination.id === period.id) {
          updatedEntries.push(retimed);
        } else {
          if (!moved.has(destination.id)) moved.set(destination.id, []);
          moved.get(destination.id).push(retimed);
        }
      }
      if (isAllowanceRule && !updatedEntries.some((e) => e.ruleId === normalized.id)) {
        updatedEntries.push({ ...details, id: newId(), ruleId: normalized.id, date: period.start, due: null, memo: '' });
      }
      return {
        ...period,
        entries: updatedEntries,
        rules: oldRule ? period.rules.map((r) => (r.id === normalized.id ? normalized : r)) : period.rules.concat(normalized),
        allowanceId: isAllowanceRule ? normalized.id : wasAllowance ? null : period.allowanceId,
        skippedOccurrences: (period.skippedOccurrences || []).filter((key) => !key.startsWith(`${normalized.id}|`)),
      };
    }).map((period) => moved.has(period.id) ? { ...period, entries: period.entries.concat(moved.get(period.id)) } : period);

    // Use the final positions of existing occurrences before filling any newly eligible dates.
    for (let i = 0; i < periods.length; i++) {
      const period = periods[i];
      if (!targetIds.has(period.id) || isAllowanceRule) continue;
      const others = periods.filter((p) => p.id !== period.id);
      const seeded = seed({ ...period, rules: [normalized] }, period.start, period.end, others);
      periods[i] = { ...period, entries: seeded.entries };
    }
    return { ...result, periods };
  }

  function deleteRule(ledger, ruleId, opts) {
    if (!ledger.rules.some((r) => r.id === ruleId)) throw new Error('고정비 일정을 찾지 못했어요.');
    const { periodId = null, deleteEntries = false } = opts || {};
    let result = {
      ...ledger,
      rules: ledger.rules.filter((r) => r.id !== ruleId),
      allowanceId: ledger.allowanceId === ruleId ? null : ledger.allowanceId,
    };
    const targets = ruleSyncPeriods(result, periodId);
    const targetIds = new Set(targets.map((p) => p.id));
    if (targetIds.size) {
      result = {
        ...result,
        periods: result.periods.map((period) => {
          if (!targetIds.has(period.id)) return period;
          return {
            ...period,
            rules: period.rules.filter((r) => r.id !== ruleId),
            allowanceId: period.allowanceId === ruleId ? null : period.allowanceId,
            entries: deleteEntries ? period.entries.filter((e) => e.ruleId !== ruleId) : period.entries,
            skippedOccurrences: deleteEntries
              ? (period.skippedOccurrences || []).filter((k) => !k.startsWith(`${ruleId}|`))
              : period.skippedOccurrences || [],
          };
        }),
      };
    }
    return result;
  }

  function saveEntry(ledger, period, entry, today, prepay) {
    const current = ledger.periods.find((p) => p.id === period.id);
    if (!current) throw new Error('관리 월을 찾지 못했어요.');
    const old = current.entries.find((e) => e.id === entry.id) || null;
    if (entry.date < current.start || entry.date > current.end) {
      throw new Error('관리 기간에 속한 날짜를 선택해 주세요.');
    }
    if (!isIntInRange(entry.amount, 1, MAX_AMOUNT)) {
      throw new Error('올바른 금액을 입력해 주세요.');
    }
    if (prepay) {
      if (!old || old.kind !== Kind.EXPENSE || old.due == null || old.date <= today) {
        throw new Error('선결제할 수 있는 고정비를 선택해 주세요.');
      }
      if (entry.date > today || entry.date >= old.date) {
        throw new Error('실제로 미리 결제한 날짜를 선택해 주세요.');
      }
    }
    const normalized = { ...entry, unconfirmed: Boolean(entry.unconfirmed) };
    const entries = old
      ? current.entries.map((e) => (e.id === normalized.id ? normalized : e))
      : current.entries.concat([normalized]);
    return replacePeriod(ledger, { ...current, entries });
  }

  function deleteEntry(ledger, periodId, entryId) {
    const current = ledger.periods.find((p) => p.id === periodId);
    if (!current) throw new Error('관리 월을 찾지 못했어요.');
    const target = current.entries.find((e) => e.id === entryId);
    if (!target) throw new Error('거래를 찾지 못했어요.');
    const key = occurrenceKey(target);
    const skipped = new Set(current.skippedOccurrences || []);
    if (key) skipped.add(key);
    return replacePeriod(ledger, {
      ...current,
      entries: current.entries.filter((e) => e.id !== entryId),
      skippedOccurrences: Array.from(skipped),
    });
  }

  function updateReminder(ledger, reminder) {
    if (!isIntInRange(reminder.hour, 0, 23) || !isIntInRange(reminder.minute, 0, 59)) {
      throw new Error('올바른 알림 시간을 선택해 주세요.');
    }
    return {
      ...ledger,
      reminder: {
        enabled: Boolean(reminder.enabled),
        hour: reminder.hour,
        minute: reminder.minute,
        dayBefore: Boolean(reminder.dayBefore),
        sameDay: Boolean(reminder.sameDay),
        defaultHourVersion: REMINDER_TIME_VERSION,
      },
    };
  }

  function findRuleForEntry(ledger, period, ruleId) {
    if (!ruleId) return null;
    return (
      ledger.rules.find((r) => r.id === ruleId) ||
      (period && period.rules ? period.rules.find((r) => r.id === ruleId) : null) ||
      null
    );
  }

  function holidayShiftDirection(ledger, period, entry) {
    if (!entry || !entry.ruleId || !entry.due || !isHoliday(entry.due)) return HolidayShift.NONE;
    const rule = findRuleForEntry(ledger, period, entry.ruleId);
    const mode = rule ? normalizeHolidayShift(rule) : null;
    if (entry.date > entry.due && entry.date === nextBusinessDay(entry.due)) {
      if (mode === null || mode === HolidayShift.NEXT) return HolidayShift.NEXT;
    }
    if (entry.date < entry.due && entry.date === prevBusinessDay(entry.due)) {
      if (mode === null || mode === HolidayShift.PREV) return HolidayShift.PREV;
    }
    return HolidayShift.NONE;
  }

  function isHolidayShiftedEntry(ledger, period, entry) {
    return holidayShiftDirection(ledger, period, entry) !== HolidayShift.NONE;
  }

  function bizDayLabel(iso) {
    const { m, d } = parseDateParts(iso);
    return `${m}/${d}(${weekdayShort(iso)})`;
  }

  function collectNotifications(ledger, targetDate) {
    const rem = ledger.reminder || defaultReminder();
    if (!rem.enabled) return [];

    const bookedOccurrences = new Set();
    for (const p of ledger.periods) {
      for (const sk of p.skippedOccurrences || []) bookedOccurrences.add(sk);
      for (const e of p.entries) {
        const key = occurrenceKey(e);
        if (key) bookedOccurrences.add(key);
      }
    }

    const items = [];
    const tomorrow = addDays(targetDate, 1);

    for (const period of ledger.periods) {
      for (const entry of period.entries) {
        if (entry.kind !== Kind.EXPENSE || entry.ruleId == null) continue;
        const rule = findRuleForEntry(ledger, period, entry.ruleId);
        if (rule && rule.notify === false) continue;

        const shiftDir = holidayShiftDirection(ledger, period, entry);
        if (shiftDir === HolidayShift.NEXT) {
          const due = entry.due;
          const dueDay = parseDateParts(due).d;
          const bizDate = entry.date;
          const bizLabel = bizDayLabel(bizDate);
          const focusDate = due >= period.start && due <= period.end ? due : bizDate;

          if (rem.dayBefore && targetDate === addDays(due, -1)) {
            const amtText = entry.unconfirmed ? `예상 ${money(entry.amount)}` : money(entry.amount);
            items.push({
              key: `shift-before-${entry.id}`,
              periodId: period.id,
              date: bizDate,
              focusDate,
              kind: 'SHIFT_BEFORE',
              unconfirmed: false,
              text: `내일은 ${dueDay}일 ${entry.name}(${amtText}) 예정일이지만, 휴일이라 다음 영업일(${bizLabel})에 출금될 예정이에요.`,
            });
          }
          if (rem.sameDay && targetDate === due) {
            const text = entry.unconfirmed
              ? `오늘은 ${dueDay}일(휴일) ${entry.name} 예정일이지만, 휴일이라 다음 영업일(${bizLabel})에 출금될 예정이에요.`
              : `오늘은 ${dueDay}일(휴일) ${entry.name} 예정일이지만, 휴일이라 다음 영업일(${bizLabel})에 ${money(entry.amount)}이 출금될 예정이에요.`;
            items.push({
              key: `shift-due-${entry.id}`,
              periodId: period.id,
              date: bizDate,
              focusDate,
              kind: 'SHIFT_DUE',
              unconfirmed: false,
              text,
            });
          }
          if (rem.sameDay && targetDate === bizDate) {
            const text = entry.unconfirmed
              ? `오늘(영업일) 이연된 ${entry.name} 결제일이에요. 실제 지출 금액을 입력해 주세요.`
              : `오늘(영업일) 이연된 ${entry.name}으로 ${money(entry.amount)} 지출이 있을 예정이에요.`;
            items.push({
              key: `shift-biz-${entry.id}`,
              periodId: period.id,
              date: bizDate,
              focusDate: bizDate,
              kind: 'SHIFT_BIZ',
              unconfirmed: Boolean(entry.unconfirmed),
              text,
            });
          }
        } else if (shiftDir === HolidayShift.PREV) {
          const due = entry.due;
          const dueDay = parseDateParts(due).d;
          const bizDate = entry.date;
          const bizLabel = bizDayLabel(bizDate);

          if (rem.dayBefore && targetDate === addDays(bizDate, -1)) {
            const amtText = entry.unconfirmed ? `예상 ${money(entry.amount)}` : money(entry.amount);
            items.push({
              key: `shift-prev-before-${entry.id}`,
              periodId: period.id,
              date: bizDate,
              focusDate: bizDate,
              kind: 'SHIFT_PREV_BEFORE',
              unconfirmed: false,
              text: `${dueDay}일 ${entry.name}(${amtText}) 예정일이 휴일이라 내일 직전 영업일(${bizLabel})에 출금될 예정이에요.`,
            });
          }
          if (rem.sameDay && targetDate === bizDate) {
            const text = entry.unconfirmed
              ? `오늘(직전 영업일) 당겨진 ${entry.name} 결제일이에요. 실제 지출 금액을 입력해 주세요.`
              : `오늘(직전 영업일) 당겨진 ${entry.name}으로 ${money(entry.amount)} 지출이 있을 예정이에요.`;
            items.push({
              key: `shift-prev-biz-${entry.id}`,
              periodId: period.id,
              date: bizDate,
              focusDate: bizDate,
              kind: 'SHIFT_PREV_BIZ',
              unconfirmed: Boolean(entry.unconfirmed),
              text,
            });
          }
        } else {
          if (rem.sameDay && entry.date === targetDate) {
            const d = parseDateParts(entry.date).d;
            const text = entry.unconfirmed
              ? `오늘은 ${d}일 ${entry.name} 결제일이에요. 실제 지출 금액을 입력해 주세요.`
              : `오늘은 ${d}일 ${entry.name}으로 ${money(entry.amount)} 지출이 있을 예정이에요.`;
            items.push({
              key: `fixed-today-${entry.id}`,
              periodId: period.id,
              date: entry.date,
              focusDate: entry.date,
              kind: 'SAME_DAY',
              unconfirmed: Boolean(entry.unconfirmed),
              text,
            });
          } else if (rem.dayBefore && entry.date === tomorrow) {
            const d = parseDateParts(entry.date).d;
            items.push({
              key: `fixed-tomorrow-${entry.id}`,
              periodId: period.id,
              date: entry.date,
              focusDate: entry.date,
              kind: 'DAY_BEFORE',
              unconfirmed: false,
              text: `내일은 ${d}일 ${entry.name}으로 ${money(entry.amount)} 지출이 있을 예정이에요.`,
            });
          }
        }
      }
    }

    // Overflow holiday-shifted rules whose next business day goes beyond latest period's end
    const latest = latestPeriod(ledger);
    if (latest) {
      const finalMonth = yearMonthFromDate(latest.end);
      let ym = yearMonthFromDate(latest.start);
      while (true) {
        for (const rule of latest.rules) {
          if (rule.id === latest.allowanceId || rule.kind !== Kind.EXPENSE) continue;
          const liveRule = ledger.rules.find((r) => r.id === rule.id) || rule;
          if (liveRule.kind !== Kind.EXPENSE || normalizeHolidayShift(liveRule) !== HolidayShift.NEXT || liveRule.notify === false) continue;
          const due = `${ym}-${pad2(Math.min(liveRule.day, daysInMonth(ym)))}`;
          if (due < latest.start || due > latest.end || !isHoliday(due)) continue;
          const bizDate = nextBusinessDay(due);
          if (bizDate <= latest.end) continue;
          const occKey = `${rule.id}|${ym}`;
          if (bookedOccurrences.has(occKey)) continue;

          const dueDay = parseDateParts(due).d;
          const bizLabel = bizDayLabel(bizDate);
          if (rem.dayBefore && targetDate === addDays(due, -1)) {
            items.push({
              key: `overflow-before-${occKey}`,
              periodId: latest.id,
              date: due,
              focusDate: due,
              action: 'EXTEND_PERIOD',
              kind: 'OVERFLOW_BEFORE',
              unconfirmed: false,
              text: `내일은 ${dueDay}일 ${liveRule.name}(${money(liveRule.amount)}) 예정일이지만, 휴일이라 다음 영업일(${bizLabel})에 출금될 예정이에요. 기간 수정으로 날짜를 추가하거나 새 관리 월을 만들어 주세요.`,
            });
          }
          if (rem.sameDay && targetDate === due) {
            items.push({
              key: `overflow-due-${occKey}`,
              periodId: latest.id,
              date: due,
              focusDate: due,
              action: 'EXTEND_PERIOD',
              kind: 'OVERFLOW_DUE',
              unconfirmed: false,
              text: `오늘은 ${dueDay}일(휴일) ${liveRule.name} 예정일이지만, 휴일이라 다음 영업일(${bizLabel})에 ${money(liveRule.amount)}이 출금될 예정이에요. 현재 관리 월 기간을 넘어가니 기간 수정으로 날짜를 추가하거나 새 관리 월을 만들어 주세요.`,
            });
          }
        }
        if (ym === finalMonth) break;
        ym = nextYearMonth(ym);
      }
    }

    return items;
  }

  function initialDayIndex(start, end, today) {
    const count = daysBetween(start, end) + 1;
    const preferred = daysBetween(start, addDays(today, -5));
    return Math.max(0, Math.min(preferred, Math.max(0, count - VISIBLE_DAYS)));
  }

  global.JokjebiLedger = {
    VISIBLE_DAYS,
    MAX_AMOUNT,
    FIRST_DATE,
    LAST_DATE,
    REMINDER_TIME_VERSION,
    Kind,
    HolidayShift,
    normalizeHolidayShift,
    defaultReminder,
    parseDateParts,
    formatDate,
    dateToEpochDay,
    epochDayToDate,
    addDays,
    daysBetween,
    parseYearMonth,
    formatYearMonth,
    yearMonthFromDate,
    nextYearMonth,
    prevYearMonth,
    dayOfWeek,
    weekdayShort,
    isHoliday,
    nextBusinessDay,
    prevBusinessDay,
    effectiveDueDate,
    daysInMonth,
    defaultPeriodEnd,
    addMonthsToDate,
    minDate,
    maxDate,
    clampDate,
    seoulToday,
    newId,
    money,
    formatKoreanAmount,
    shortDate,
    monthLabel,
    monthNumber,
    isIntInRange,
    createEmptyLedger,
    latestPeriod,
    totals,
    days,
    carryFor,
    startPeriod,
    updateCarry,
    previewPeriodChanges,
    updatePeriod,
    deletePeriod,
    ruleSyncPeriods,
    saveRule,
    deleteRule,
    saveEntry,
    deleteEntry,
    updateReminder,
    holidayShiftDirection,
    isHolidayShiftedEntry,
    collectNotifications,
    initialDayIndex,
  };
})(globalThis);
