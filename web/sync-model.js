(function (global) {
  'use strict';

  const L = global.JokjebiLedger;
  const F = global.JokjebiFiles;
  const key = (type, id) => JSON.stringify([type, id]);
  const settings = ['allowanceId', 'spendBudget', 'reminder'];

  function flatten(ledger) {
    const entities = Object.create(null);
    const canonical = JSON.parse(F.encodeBackup(ledger)).state;
    for (const id of settings) entities[key('setting', id)] = canonical[id];
    for (const rule of canonical.rules) entities[key('rule', rule.id)] = rule;
    for (const { entries, ...period } of canonical.periods) {
      entities[key('period', period.id)] = period;
      for (const entry of entries) entities[key('entry', entry.id)] = { ...entry, periodId: period.id };
    }
    return entities;
  }

  function inflate(entities) {
    const ledger = L.createEmptyLedger();
    const periods = new Map();
    const entries = [];
    for (const [entityKey, value] of Object.entries(entities)) {
      const [type, id] = JSON.parse(entityKey);
      if (type === 'setting' && settings.includes(id)) {
        ledger[id] = value;
      } else if (type === 'entry' && value?.id === id) {
        entries.push(value);
      } else if (type === 'period' && value?.id === id) {
        periods.set(id, { ...value, entries: [] });
      } else if (type === 'rule' && value?.id === id) {
        ledger.rules.push(value);
      } else {
        throw new Error('동기화 항목의 형식이 올바르지 않아요.');
      }
    }
    for (const { periodId, ...entry } of entries) {
      const parent = periods.get(periodId);
      if (!parent) throw new Error('거래가 속한 관리 월을 찾지 못했어요.');
      parent.entries.push(entry);
    }
    ledger.periods = Array.from(periods.values()).sort((a, b) => a.start.localeCompare(b.start));
    return F.decodeBackup({ version: 2, state: ledger });
  }

  function same(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
  }

  function diff(before, after) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    return Array.from(keys)
      .filter((entityKey) => !same(before[entityKey], after[entityKey]))
      .map((entityKey) => ({ key: entityKey, value: after[entityKey] ?? null,
        deleted: !Object.hasOwn(after, entityKey) }));
  }

  function apply(entities, changes) {
    const result = Object.assign(Object.create(null), entities);
    for (const change of changes) {
      if (change.deleted) delete result[change.key];
      else result[change.key] = change.value;
    }
    return result;
  }

  global.JokjebiSyncModel = { flatten, inflate, diff, apply };
})(globalThis);
