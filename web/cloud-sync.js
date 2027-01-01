(function (global) {
  'use strict';

  const L = global.JokjebiLedger;
  const M = global.JokjebiSyncModel;

  function create(bridge, app) {
    if (typeof bridge?.cloudRequest !== 'function') return null;

    const requests = new Map();
    let nextId = 0;
    let config = JSON.parse(bridge.cloudSettings());
    let remote = {};
    let refreshing = false;
    let meta = freshState();
    let status = config.error || '';
    let remoteError = '';
    let timer = null;
    let busy = false;
    let paused = false;
    let googleCallbackPending = false;

    function syncEnabled() {
      return config.connected && (!config.managed ||
        (remote.cloud === 'approved' && !remote.blocked && !remote.maintenance));
    }

    async function refresh() {
      if (!config.managed || refreshing || busy) return;
      refreshing = true;
      const before = config;
      try {
        const next = await request(config.connected ? 'status' : 'public');
        if (config !== before) return;
        const changed = JSON.stringify(remote) !== JSON.stringify(next) || remoteError;
        remote = next;
        remoteError = '';
        if (changed) app.changed();
        schedule(0);
      } catch (error) {
        if (config !== before) return;
        remoteError = error.message;
        if (error.code === 'invalid_device') {
          remote = {};
          config = { ...config, google: false, adminUnlocked: false };
        }
        app.changed();
      } finally {
        refreshing = false;
      }
    }

    global.jokjebiCloudResponse = (id, raw) => {
      const handler = requests.get(id);
      if (!handler) return;
      requests.delete(id);
      try {
        const payload = JSON.parse(raw);
        if (payload.error) throw Object.assign(new Error(payload.message), { code: payload.error });
        handler.resolve(payload);
      } catch (error) {
        handler.reject(error);
      }
    };

    function request(action, body = {}) {
      return new Promise((resolve, reject) => {
        const id = ++nextId;
        requests.set(id, { resolve, reject });
        try {
          bridge.cloudRequest(id, action, JSON.stringify(body));
        } catch (error) {
          requests.delete(id);
          reject(error);
        }
      });
    }

    function freshState() {
      return { revision: 0, baseline: M.flatten(L.createEmptyLedger()), editTimes: {}, pending: null,
        lastSync: 0, seen: 0, history: [], journal: null };
    }

    function persist(next) {
      if (!bridge.cloudSaveState(JSON.stringify(next))) throw new Error('동기화 기록을 기기에 저장하지 못했어요.');
      meta = next;
    }

    function completeJournal() {
      if (!meta.journal) return;
      const { before, target } = meta.journal;
      const current = M.flatten(app.ledger());
      const next = M.apply(target, M.diff(before, current));
      if (M.diff(current, next).length) app.applyLedger(M.inflate(next));
      persist({ ...meta, journal: null });
    }

    function init() {
      if (config.managed) refresh();
      if (!config.connected) return;
      try {
        const raw = bridge.cloudLoadState();
        if (raw) meta = JSON.parse(raw);
        if (app.canSync()) completeJournal();
      } catch (error) {
        paused = true;
        status = '기기에 저장된 동기화 기록을 읽지 못했어요.';
      }
      schedule();
    }

    function record(before, after) {
      if (!config.connected || paused) return;
      try {
        const editTimes = { ...meta.editTimes };
        for (const { key } of M.diff(M.flatten(before), M.flatten(after))) editTimes[key] = Date.now();
        persist({ ...meta, editTimes });
      } catch (error) {
        status = error.message;
      }
      schedule();
    }

    function schedule(delay = 750) {
      clearTimeout(timer);
      if (!syncEnabled() || paused) return;
      timer = setTimeout(sync, delay);
    }

    async function syncOnce() {
      completeJournal();
      let reference = meta.baseline;
      if (!meta.pending) {
        let changes = M.diff(meta.baseline, M.flatten(app.ledger()));
        let known = new Set();
        if (changes.length && meta.revision === 0) {
          const existing = await request('pull', { since: 0 });
          if (!app.canSync()) return;
          known = new Set(existing.changes.map(({ key }) => key));
          changes = M.diff(meta.baseline, M.flatten(app.ledger()));
        }
        if (changes.length) {
          reference = M.apply(meta.baseline, changes);
          const unsent = changes.filter(({ key }) => !known.has(key));
          if (unsent.length) {
            const pending = {
              id: L.newId(), baseRevision: meta.revision,
              changes: unsent.map((change) => ({ ...change, updatedAt: meta.editTimes[change.key] ?? Date.now() })),
              existing: changes.filter(({ key }) => known.has(key)),
            };
            persist({ ...meta, pending });
          }
        }
      }

      const pending = meta.pending;
      let conflicts = 0;
      if (pending) {
        const { existing = [], ...upload } = pending;
        reference = M.apply(meta.baseline, [...pending.changes, ...existing]);
        try {
          const receipt = await request('push', upload);
          conflicts = receipt.conflicts;
        } catch (error) {
          if (['invalid_changes', 'ledger_conflict', 'body_too_large'].includes(error.code)) {
            persist({ ...meta, pending: null });
          }
          throw error;
        }
      }
      const pulled = await request('pull', { since: meta.revision });
      if (!app.canSync()) return;

      const baseline = M.flatten(M.inflate(M.apply(meta.baseline, pulled.changes)));
      const local = M.flatten(app.ledger());
      const serverTimes = new Map(pulled.changes.map((change) => [change.key, change.updatedAt]));
      const localEdits = M.diff(reference, local).filter(({ key }) => {
        const updatedAt = meta.editTimes[key];
        return updatedAt === undefined || (serverTimes.get(key) ?? 0) <= updatedAt;
      });
      const merged = M.apply(baseline, localEdits);
      M.inflate(merged);
      const editTimes = Object.fromEntries(localEdits.map(({ key }) => [key, meta.editTimes[key] ?? Date.now()]));
      const newest = { ...meta, baseline, revision: pulled.revision, pending: null, editTimes,
        history: pulled.history, lastSync: Date.now(), journal: null };
      if (M.diff(local, merged).length) {
        persist({ ...newest, journal: { before: local, target: merged } });
        completeJournal();
      } else {
        persist(newest);
      }
      if (conflicts) app.notice(`최근 변경이 ${conflicts}개 항목에 반영됐어요.`);
      if (localEdits.length) schedule();
    }

    async function sync() {
      if (busy || paused || !syncEnabled() || !app.canSync() || document.hidden) return;
      const previousRevision = meta.revision;
      const previousSync = meta.lastSync;
      const previousStatus = status;
      busy = true;
      try {
        await syncOnce();
        status = '';
      } catch (error) {
        status = error.message;
      } finally {
        busy = false;
        if (meta.revision !== previousRevision || status !== previousStatus || (!previousSync && meta.lastSync)) app.changed();
        exchangeGoogle();
      }
    }

    async function action(run) {
      if (busy) {
        app.notice('동기화가 끝난 뒤 다시 시도해 주세요.');
        return;
      }
      busy = true;
      try {
        await run();
        status = '';
      } catch (error) {
        status = error.message;
        app.notice(status);
      } finally {
        busy = false;
        app.changed();
        exchangeGoogle();
      }
    }

    function exchangeGoogle() {
      if (!googleCallbackPending || busy) return;
      googleCallbackPending = false;
      action(async () => {
        remote = await request('google-exchange');
        config = JSON.parse(bridge.cloudSettings());
        remoteError = '';
        if (!remote.sameAccount) {
          paused = false;
          meta = freshState();
        }
        schedule(0);
        app.notice('Google 계정으로 로그인했어요.');
        if (config.adminUnlocked) app.openAdmin?.();
      });
    }

    global.jokjebiGoogleReady = () => {
      googleCallbackPending = true;
      exchangeGoogle();
    };

    return {
      init,
      record,
      schedule,
      refresh,
      googleLogin: () => action(() => request('google-start')),
      lockAdmin: () => {
        bridge.cloudLockAdmin();
        config = { ...config, adminUnlocked: false };
        app.changed();
      },
      admin: (name, body) => {
        if (!bridge.isAdminBuild?.() || !['dashboard', 'users', 'ai-config'].includes(name)) throw new Error('관리자 인증이 필요해요.');
        return request(name, body);
      },
      connectOwner: (owner) => action(async () => {
        if (!bridge.isAdminBuild?.()) throw new Error('관리자 앱에서만 사용할 수 있어요.');
        remote = await request('owner-device', { owner });
        remoteError = '';
        paused = false;
        meta = freshState();
        config = JSON.parse(bridge.cloudSettings());
        app.notice('관리자 계정으로 바로 연결했어요.');
        schedule(0);
      }),
      apply: (nickname, memo, service) => action(async () => {
        if (bridge.isAdminBuild?.()) throw new Error('관리자 앱은 신청 없이 관리자 계정 즉시 연결을 사용해 주세요.');
        remote = await request('apply', { nickname, memo, service });
        remoteError = '';
        if (!config.connected) {
          paused = false;
          meta = freshState();
        }
        config = { ...config, connected: true };
        app.notice('신청을 보냈어요. 승인되면 자동으로 반영돼요.');
        schedule();
      }),
      snapshot: () => ({ ...config, remote, syncEnabled: syncEnabled(), status: remoteError || status,
        busy, lastSync: meta.lastSync, history: meta.history, seen: meta.seen }),
      pair: (url, code) => action(async () => {
        const result = await request('pair', { url, code });
        config = { connected: true, url: result.url };
        paused = false;
        meta = freshState();
        schedule();
      }),
      revokeDots: () => action(async () => {
        await request('revoke-dots');
        app.notice('닷츠 연결을 해제했어요.');
      }),
      disconnect: () => action(async () => {
        await request('disconnect');
        config = { ...config, connected: false, google: false, adminUnlocked: false };
        remote = {};
        remoteError = '';
        meta = freshState();
        app.notice('이 기기의 클라우드 동기화를 해제했어요.');
      }),
      rollback: (revision) => action(async () => {
        if (paused || !syncEnabled() || !app.canSync()) return;
        await syncOnce();
        await request('rollback', { revision, id: L.newId() });
        await syncOnce();
        app.notice('닷츠 변경을 되돌렸어요.');
      }),
      dismiss: (revision) => {
        try {
          persist({ ...meta, seen: Math.max(meta.seen, revision) });
          app.changed();
        } catch (error) {
          app.notice(error.message);
        }
      },
    };
  }

  global.JokjebiCloudSync = { create };
})(globalThis);
