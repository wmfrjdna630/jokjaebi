(function (global) {
  'use strict';

  const L = global.JokjebiLedger;

  function encodeBackup(ledger) {
    const rem = ledger.reminder || L.defaultReminder();
    const payload = {
      version: 2,
      state: {
        spendBudget: ledger.spendBudget,
        allowanceId: ledger.allowanceId ?? null,
        reminder: {
          enabled: Boolean(rem.enabled),
          hour: rem.hour,
          minute: rem.minute,
          dayBefore: Boolean(rem.dayBefore),
          sameDay: Boolean(rem.sameDay),
          defaultHourVersion: rem.defaultHourVersion ?? L.REMINDER_TIME_VERSION,
        },
        rules: ledger.rules.map((r) => {
          const holidayShift = L.normalizeHolidayShift(r);
          return {
            id: r.id,
            name: r.name,
            kind: r.kind,
            day: r.day,
            amount: r.amount,
            account: r.account || '',
            variable: Boolean(r.variable),
            holidayShift,
            shiftHoliday: holidayShift === L.HolidayShift.NEXT,
            notify: r.kind === 'EXPENSE' ? (r.notify === undefined ? true : Boolean(r.notify)) : false,
          };
        }),
        periods: ledger.periods.map((p) => ({
          id: p.id,
          month: p.month,
          title: p.title,
          start: p.start,
          end: p.end,
          carry: p.carry,
          entries: p.entries.map((e) => ({
            id: e.id,
            name: e.name,
            kind: e.kind,
            amount: e.amount,
            date: e.date,
            account: e.account || '',
            ruleId: e.ruleId ?? null,
            due: e.due ?? null,
            memo: e.memo || '',
            unconfirmed: Boolean(e.unconfirmed),
          })),
          rules: p.rules.map((r) => {
            const holidayShift = L.normalizeHolidayShift(r);
            return {
              id: r.id,
              name: r.name,
              kind: r.kind,
              day: r.day,
              amount: r.amount,
              account: r.account || '',
              variable: Boolean(r.variable),
              holidayShift,
              shiftHoliday: holidayShift === L.HolidayShift.NEXT,
              notify: r.kind === 'EXPENSE' ? (r.notify === undefined ? true : Boolean(r.notify)) : false,
            };
          }),
          allowanceId: p.allowanceId ?? null,
          extensionDays: p.extensionDays || 0,
          skippedOccurrences: p.skippedOccurrences || [],
        })),
      },
    };
    return JSON.stringify(payload, null, 2);
  }

  function reqString(obj, key) {
    if (!obj || typeof obj[key] !== 'string') throw new Error(`문자열이 필요해요: ${key}`);
    return obj[key];
  }

  function optString(obj, key) {
    if (!obj || obj[key] === undefined || obj[key] === null) return null;
    if (typeof obj[key] !== 'string') throw new Error(`문자열이 필요해요: ${key}`);
    return obj[key];
  }

  function reqInt(obj, key) {
    if (!obj || typeof obj[key] !== 'number' || !Number.isInteger(obj[key])) {
      throw new Error(`정수가 필요해요: ${key}`);
    }
    return obj[key];
  }

  function reqArray(obj, key) {
    if (!obj || !Array.isArray(obj[key])) throw new Error(`배열이 필요해요: ${key}`);
    return obj[key];
  }

  function reqKind(value) {
    if (value !== 'EXPENSE' && value !== 'INCOME') throw new Error('알 수 없는 거래 유형이에요.');
    return value;
  }

  function legacyKind(type) {
    if (type === 'income') return 'INCOME';
    if (type === 'expense' || type === 'investment' || type === 'exchange' || type === 'saving') {
      return 'EXPENSE';
    }
    throw new Error('알 수 없는 거래 유형이에요.');
  }

  function decodeReminder(value) {
    if (!value || typeof value !== 'object') return L.defaultReminder();
    const ver = value.defaultHourVersion === undefined || value.defaultHourVersion === null
      ? 1
      : reqInt(value, 'defaultHourVersion');
    const migrated = ver < L.REMINDER_TIME_VERSION;
    return {
      enabled: value.enabled === undefined ? true : Boolean(value.enabled),
      hour: migrated ? 9 : (value.hour === undefined ? 9 : reqInt(value, 'hour')),
      minute: migrated ? 0 : (value.minute === undefined ? 0 : reqInt(value, 'minute')),
      dayBefore: value.dayBefore === undefined ? true : Boolean(value.dayBefore),
      sameDay: value.sameDay === undefined ? true : Boolean(value.sameDay),
      defaultHourVersion: L.REMINDER_TIME_VERSION,
    };
  }

  function decodeRule(value) {
    const kind = reqKind(reqString(value, 'kind'));
    const isExpense = kind === 'EXPENSE';
    const rawShift = optString(value, 'holidayShift');
    let holidayShift;
    if (rawShift === L.HolidayShift.NONE || rawShift === L.HolidayShift.PREV || rawShift === L.HolidayShift.NEXT) {
      holidayShift = rawShift;
    } else {
      holidayShift = Boolean(value.shiftHoliday) ? L.HolidayShift.NEXT : L.HolidayShift.NONE;
    }
    return {
      id: reqString(value, 'id'),
      name: reqString(value, 'name'),
      kind,
      day: reqInt(value, 'day'),
      amount: reqInt(value, 'amount'),
      account: reqString(value, 'account'),
      variable: Boolean(value.variable),
      holidayShift,
      shiftHoliday: holidayShift === L.HolidayShift.NEXT,
      notify: isExpense ? (value.notify === undefined ? true : Boolean(value.notify)) : false,
    };
  }

  function decodeEntry(value) {
    const due = optString(value, 'due');
    if (due !== null) L.parseDateParts(due);
    const date = reqString(value, 'date');
    L.parseDateParts(date);
    return {
      id: reqString(value, 'id'),
      name: reqString(value, 'name'),
      kind: reqKind(reqString(value, 'kind')),
      amount: reqInt(value, 'amount'),
      date,
      account: reqString(value, 'account'),
      ruleId: optString(value, 'ruleId'),
      due,
      memo: optString(value, 'memo') || '',
      unconfirmed: Boolean(value.unconfirmed),
    };
  }

  function decodePeriod(value) {
    const start = reqString(value, 'start');
    const end = reqString(value, 'end');
    L.parseDateParts(start);
    L.parseDateParts(end);
    const month = reqString(value, 'month');
    L.parseYearMonth(month);
    const extensionDays = Object.prototype.hasOwnProperty.call(value, 'extensionDays')
      ? Math.max(0, reqInt(value, 'extensionDays'))
      : 0;
    const skippedOccurrences = Array.isArray(value.skippedOccurrences)
      ? value.skippedOccurrences.filter((x) => typeof x === 'string')
      : [];
    return {
      id: reqString(value, 'id'),
      month,
      title: reqString(value, 'title'),
      start,
      end,
      carry: reqInt(value, 'carry'),
      entries: reqArray(value, 'entries').map(decodeEntry),
      rules: reqArray(value, 'rules').map(decodeRule),
      allowanceId: optString(value, 'allowanceId'),
      extensionDays,
      skippedOccurrences,
    };
  }

  function decodeLegacy(state) {
    const accounts = new Map();
    for (const acc of reqArray(state, 'accounts')) {
      accounts.set(reqString(acc, 'id'), reqString(acc, 'name'));
    }
    const oldRules = reqArray(state, 'rules');
    const templates = {
      r0: ['휴대폰 요금', 'expense', '4', '24000', 'a2', '월 4일은 임시 설정'],
      r1: ['엔화 환전', 'exchange', '4', '100000', 'a2', '하나 트래블로그'],
      r2: ['월급', 'income', '10', '400000', 'a1', '예상 금액'],
      r3: ['SCHG 3주 자동매수', 'investment', '11', '150000', 'a1', '실제 체결일과 금액은 달라질 수 있음'],
      r4: ['K-패스 교통비', 'expense', '15', '90000', 'a1', '20시 · 예상 80,000~100,000원'],
      r5: ['용돈', 'income', '29', '500000', 'a0', '28~30일 · 실제 수령일에 새 관리 월 시작'],
    };

    const months = reqArray(state, 'months')
      .slice()
      .sort((a, b) => {
        const sa = reqString(a, 'start');
        const sb = reqString(b, 'start');
        return sa < sb ? -1 : sa > sb ? 1 : 0;
      });

    const activeRules = oldRules.filter((rule) => {
      const fields = ['name', 'type', 'day', 'amount', 'account', 'note'].map((k) =>
        rule[k] === undefined || rule[k] === null ? '' : String(rule[k])
      );
      const active = rule.active === undefined ? true : Boolean(rule.active);
      const id = reqString(rule, 'id');
      const tpl = templates[id];
      const matchesTemplate = tpl && tpl.every((v, idx) => v === fields[idx]);
      return active && reqString(rule, 'type') !== 'transfer' && (months.length > 0 || !matchesTemplate);
    });

    const rules = activeRules.map((r) => {
      const kind = legacyKind(reqString(r, 'type'));
      return {
        id: reqString(r, 'id'),
        name: reqString(r, 'name'),
        kind,
        day: reqInt(r, 'day'),
        amount: reqInt(r, 'amount'),
        account: accounts.get(reqString(r, 'account')) || '',
        variable: false,
        holidayShift: L.HolidayShift.NONE,
        shiftHoliday: false,
        notify: kind === 'EXPENSE',
      };
    });

    const allowanceIds = new Set(
      oldRules
        .filter((r) => Boolean(r.startsMonth) && reqString(r, 'type') === 'income')
        .map((r) => reqString(r, 'id'))
    );
    const allowance = (rules.find((r) => allowanceIds.has(r.id)) || {}).id || null;

    const entriesByMonth = new Map();
    for (const m of months) entriesByMonth.set(reqString(m, 'id'), []);

    for (let i = 0; i < months.length; i++) {
      const month = months[i];
      const monthStart = reqString(month, 'start');
      L.parseDateParts(monthStart);
      const nextStart = i + 1 < months.length ? reqString(months[i + 1], 'start') : null;
      for (const item of reqArray(month, 'entries')) {
        const type = reqString(item, 'type');
        const status = reqString(item, 'status');
        if (type === 'transfer' || status === 'canceled') continue;
        const date = reqString(item, 'date');
        L.parseDateParts(date);
        if (date < monthStart || date > L.LAST_DATE) throw new Error('거래 날짜가 올바르지 않아요.');
        let target = month;
        if (nextStart && date >= nextStart) {
          if (status !== 'done') continue;
          for (let j = months.length - 1; j >= 0; j--) {
            if (reqString(months[j], 'start') <= date) {
              target = months[j];
              break;
            }
          }
        }
        const ruleId = optString(item, 'ruleId');
        const due = ruleId == null || (allowanceIds.has(ruleId) && date === monthStart) ? null : date;
        entriesByMonth.get(reqString(target, 'id')).push({
          id: reqString(item, 'id'),
          name: reqString(item, 'name'),
          kind: legacyKind(type),
          amount: reqInt(item, 'amount'),
          date,
          account: accounts.get(reqString(item, 'account')) || '',
          ruleId,
          due,
          memo: '',
          unconfirmed: false,
        });
      }
    }

    const periods = months.map((month, i) => {
      const ym = reqString(month, 'title');
      const { m } = L.parseYearMonth(ym);
      const start = reqString(month, 'start');
      const entries = entriesByMonth.get(reqString(month, 'id'));
      let end;
      if (i + 1 < months.length) {
        end = L.addDays(reqString(months[i + 1], 'start'), -1);
      } else {
        const baseEnd = L.minDate(L.addDays(start, 29), L.LAST_DATE);
        const maxEntryDate = entries.reduce((acc, e) => (e.date > acc ? e.date : acc), start);
        end = L.maxDate(baseEnd, maxEntryDate);
      }
      return {
        id: reqString(month, 'id'),
        month: ym,
        title: `${m}월 달력 가계부`,
        start,
        end,
        carry: reqInt(month, 'carry'),
        entries,
        rules: rules.map((r) => ({ ...r })),
        allowanceId: allowance,
        extensionDays: 0,
        skippedOccurrences: [],
      };
    });

    return {
      periods,
      rules,
      allowanceId: allowance,
      spendBudget: reqInt(state, 'dateCost'),
      reminder: L.defaultReminder(),
    };
  }

  const MAX_ID_LEN = 128;
  const MAX_TEXT_LEN = 200;
  const MAX_MEMO_LEN = 2000;

  function validateLedger(ledger) {
    function checkRules(rules, allowanceId) {
      const ids = new Set();
      for (const r of rules) {
        if (!r.id || !r.id.trim() || r.id.length > MAX_ID_LEN || ids.has(r.id)) throw new Error('중복되거나 비어 있는 규칙 ID예요.');
        ids.add(r.id);
        if (!r.name || !r.name.trim() || r.name.length > MAX_TEXT_LEN) throw new Error('규칙 이름이 올바르지 않아요.');
        if (r.account && r.account.length > MAX_TEXT_LEN) throw new Error('계좌 이름이 너무 길어요.');
        if (!L.isIntInRange(r.day, 1, 31)) throw new Error('규칙 예정일이 올바르지 않아요.');
        if (!L.isIntInRange(r.amount, 1, L.MAX_AMOUNT)) throw new Error('규칙 금액이 올바르지 않아요.');
      }
      if (allowanceId != null && !rules.some((r) => r.id === allowanceId && r.kind === 'INCOME')) {
        throw new Error('관리 월 시작일 자동 반영 규칙이 올바르지 않아요.');
      }
    }

    if (!L.isIntInRange(ledger.spendBudget, 1, L.MAX_AMOUNT)) {
      throw new Error('소비 1회 예산이 올바르지 않아요.');
    }
    const rem = ledger.reminder || L.defaultReminder();
    if (!L.isIntInRange(rem.hour, 0, 23) || !L.isIntInRange(rem.minute, 0, 59)) {
      throw new Error('알림 시간이 올바르지 않아요.');
    }
    checkRules(ledger.rules, ledger.allowanceId);

    const periodIds = new Set();
    const periodMonths = new Set();
    const entryIds = new Set();
    for (let i = 0; i < ledger.periods.length; i++) {
      const p = ledger.periods[i];
      if (!p.id || !p.id.trim() || p.id.length > MAX_ID_LEN || periodIds.has(p.id)) throw new Error('관리 월 ID가 올바르지 않아요.');
      periodIds.add(p.id);
      if (periodMonths.has(p.month)) throw new Error('중복된 관리 연월이 있어요.');
      periodMonths.add(p.month);
      if (!p.title || !p.title.trim() || p.title.length > MAX_TEXT_LEN) throw new Error('관리 월 제목이 올바르지 않아요.');
      L.parseYearMonth(p.month);
      L.parseDateParts(p.start);
      L.parseDateParts(p.end);
      if (p.start < L.FIRST_DATE || p.end < p.start || p.end > L.LAST_DATE) {
        throw new Error('관리 기간이 올바르지 않아요.');
      }
      // Gaps between periods are allowed; overlaps are not.
      if (i > 0 && ledger.periods[i - 1].end >= p.start) {
        throw new Error('관리 기간이 서로 겹쳐 있어요.');
      }
      if (!L.isIntInRange(p.carry, -L.MAX_AMOUNT, L.MAX_AMOUNT)) {
        throw new Error('전월 이월금이 올바르지 않아요.');
      }
      checkRules(p.rules, p.allowanceId);
      for (const e of p.entries) {
        if (!e.id || !e.id.trim() || e.id.length > MAX_ID_LEN || entryIds.has(e.id)) throw new Error('거래 ID가 올바르지 않아요.');
        entryIds.add(e.id);
        if (!e.name || !e.name.trim() || e.name.length > MAX_TEXT_LEN) throw new Error('거래 이름이 올바르지 않아요.');
        if (e.account && e.account.length > MAX_TEXT_LEN) throw new Error('계좌 이름이 너무 길어요.');
        if (e.memo && e.memo.length > MAX_MEMO_LEN) throw new Error('거래 메모가 너무 길어요.');
        if (e.date < p.start || e.date > p.end) throw new Error('거래 날짜가 관리 기간 밖이에요.');
        if (!L.isIntInRange(e.amount, 1, L.MAX_AMOUNT)) throw new Error('거래 금액이 올바르지 않아요.');
        if (e.due != null) {
          if (!e.ruleId || e.due < L.FIRST_DATE || e.due > L.LAST_DATE) {
            throw new Error('예정 거래 정보가 올바르지 않아요.');
          }
        }
      }
    }
  }

  function decodeBackup(bundleOrText) {
    const bundle =
      typeof bundleOrText === 'string'
        ? JSON.parse(bundleOrText.replace(/^\uFEFF/, ''))
        : bundleOrText;
    if (!bundle || typeof bundle !== 'object') throw new Error('백업 형식이 올바르지 않아요.');
    const state = bundle.state;
    if (!state || typeof state !== 'object') throw new Error('백업 상태가 비어 있어요.');
    const version = reqInt(bundle, 'version');
    let ledger;
    if (version === 1) {
      ledger = decodeLegacy(state);
    } else if (version === 2) {
      const periods = reqArray(state, 'periods');
      ledger = {
        periods: periods.map((p) => decodePeriod(p)),
        rules: reqArray(state, 'rules').map(decodeRule),
        allowanceId: optString(state, 'allowanceId'),
        spendBudget: reqInt(state, 'spendBudget'),
        reminder: decodeReminder(state.reminder),
      };
    } else {
      throw new Error('지원하지 않는 백업 버전이에요.');
    }
    validateLedger(ledger);
    return ledger;
  }

  // Pure JS OOXML (.xlsx) generator using STORED ZIP entries (zero external dependencies)
  function escapeXml(value) {
    let out = '';
    for (const ch of String(value)) {
      const code = ch.codePointAt(0);
      if (code === 38) out += '&amp;';
      else if (code === 60) out += '&lt;';
      else if (code === 62) out += '&gt;';
      else if (code === 13) out += '&#13;';
      else if (
        code === 9 ||
        code === 10 ||
        (code >= 32 && code <= 0xd7ff) ||
        (code >= 0xe000 && code <= 0xfffd) ||
        (code >= 0x10000 && code <= 0x10ffff)
      ) {
        out += ch;
      }
    }
    return out;
  }

  const CRC_TABLE = (function () {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      table[i] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function buildZip(files) {
    const encoder = new TextEncoder();
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const file of files) {
      const nameBytes = encoder.encode(file.name);
      const dataBytes = encoder.encode(file.content);
      const crc = crc32(dataBytes);

      const local = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true);
      lv.setUint16(8, 0, true);
      lv.setUint16(10, 0, true);
      lv.setUint16(12, 0x21, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, dataBytes.length, true);
      lv.setUint32(22, dataBytes.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      local.set(nameBytes, 30);

      localParts.push(local, dataBytes);

      const central = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(central.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, 0, true);
      cv.setUint16(14, 0x21, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, dataBytes.length, true);
      cv.setUint32(24, dataBytes.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      central.set(nameBytes, 46);
      centralParts.push(central);

      offset += local.length + dataBytes.length;
    }

    const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    const totalLen = offset + centralSize + eocd.length;
    const out = new Uint8Array(totalLen);
    let pos = 0;
    for (const part of localParts) {
      out.set(part, pos);
      pos += part.length;
    }
    for (const part of centralParts) {
      out.set(part, pos);
      pos += part.length;
    }
    out.set(eocd, pos);
    return out;
  }

  function buildExcelBytes(period, options) {
    const opts = options || {};
    const includeFuture = opts.includeFuture !== undefined ? Boolean(opts.includeFuture) : true;
    const today = opts.today || L.seoulToday();
    const pkgNs = 'http://schemas.openxmlformats.org/package/2006';
    const docNs = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const sheetNs = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const header = '<?xml version="1.0" encoding="UTF-8"?>';

    function makeRow(rowNum, cells) {
      let s = `<row r="${rowNum}">`;
      for (let i = 0; i < cells.length; i++) {
        const ref = `${String.fromCharCode(65 + i)}${rowNum}`;
        const cell = cells[i];
        if (typeof cell === 'number') {
          s += `<c r="${ref}"><v>${cell}</v></c>`;
        } else {
          s += `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell)}</t></is></c>`;
        }
      }
      s += '</row>';
      return s;
    }

    const filtered = includeFuture
      ? period.entries.slice()
      : period.entries.filter((e) => e.date <= today);
    const sorted = filtered.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    let sheetXml =
      `${header}<worksheet xmlns="${sheetNs}"><cols>` +
      '<col min="1" max="2" width="15" customWidth="1"/>' +
      '<col min="3" max="3" width="28" customWidth="1"/>' +
      '<col min="4" max="6" width="17" customWidth="1"/>' +
      '<col min="7" max="7" width="24" customWidth="1"/>' +
      '</cols><sheetData>';
    sheetXml += makeRow(1, ['날짜', '관리 월', '거래 이름', '수입·지출 구분', '금액', '계좌명', '메모']);
    for (let i = 0; i < sorted.length; i++) {
      const e = sorted[i];
      const isFuture = e.date > today;
      const kindLabel = isFuture ? `${L.Kind.label(e.kind)} (예정)` : L.Kind.label(e.kind);
      sheetXml += makeRow(i + 2, [
        e.date,
        period.month,
        e.name,
        kindLabel,
        e.amount,
        e.account || '',
        e.memo || '',
      ]);
    }
    sheetXml += '</sheetData></worksheet>';

    return buildZip([
      {
        name: '[Content_Types].xml',
        content:
          `${header}<Types xmlns="${pkgNs}/content-types">` +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/>' +
          '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
          '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
          '</Types>',
      },
      {
        name: '_rels/.rels',
        content:
          `${header}<Relationships xmlns="${pkgNs}/relationships">` +
          `<Relationship Id="rId1" Type="${docNs}/officeDocument" Target="xl/workbook.xml"/>` +
          '</Relationships>',
      },
      {
        name: 'xl/workbook.xml',
        content:
          `${header}<workbook xmlns="${sheetNs}" xmlns:r="${docNs}">` +
          '<sheets><sheet name="거래 내역" sheetId="1" r:id="rId1"/></sheets>' +
          '</workbook>',
      },
      {
        name: 'xl/_rels/workbook.xml.rels',
        content:
          `${header}<Relationships xmlns="${pkgNs}/relationships">` +
          `<Relationship Id="rId1" Type="${docNs}/worksheet" Target="worksheets/sheet1.xml"/>` +
          '</Relationships>',
      },
      {
        name: 'xl/worksheets/sheet1.xml',
        content: sheetXml,
      },
    ]);
  }

  global.JokjebiFiles = {
    XLSX_MIME: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    encodeBackup,
    decodeBackup,
    validateLedger,
    buildExcelBytes,
  };
})(globalThis);
