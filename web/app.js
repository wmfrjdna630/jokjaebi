(function (global) {
  'use strict';

  const L = global.JokjebiLedger;
  const F = global.JokjebiFiles;
  const B = global.JokjebiBatchImport;
  const STORAGE_KEY = 'jokjebi-ledger-v2';
  const LEGACY_KEY = 'payday-calendar-v1';
  const DISMISSED_BANNER_KEY = 'jokjebi-dismissed-banners';
  const ROW_HEIGHT = 44;

  const bridge = global.JokjebiAndroid || null;
  const isAndroidApp = Boolean(bridge);
  const supportsAutoDetect = typeof bridge?.getAutoDetectConfig === 'function';
  const supportsImageImport = typeof bridge?.analyzeBatchImages === 'function';
  const isTestBuild = Boolean(isAndroidApp && typeof bridge.isTestBuild === 'function' && bridge.isTestBuild());

  const isAdmin = Boolean(bridge?.isAdminBuild?.());
  const supportsWidget = !isAdmin && typeof bridge?.getWidgetConfig === 'function';
  const managed = isAndroidApp;
  const state = {
    ledger: L.createEmptyLedger(),
    page: 'CALENDAR',
    selected: null,
    showAllPeriods: false,
    expanded: null,
    activeEntryId: null,
    renderedDay: L.seoulToday(),
    loadError: null,
    modalStack: [],
    toastTimer: null,
    dismissedBanners: loadDismissedBanners(),
    closeInfoPopover: null,
  };
  let batchDialog = null;
  let batchImages = { items: [], revision: 0 };
  let batchImagePreview = null;
  let batchRequest = null;
  let batchRequestId = 0;
  const cloud = global.JokjebiCloudSync.create(bridge, {
    ledger: () => state.ledger,
    canSync: () => !state.loadError && state.modalStack.length === 0,
    applyLedger(nextLedger) {
      saveLedgerToStorage(nextLedger);
      state.ledger = nextLedger;
      state.activeEntryId = null;
      if (!nextLedger.periods.some((period) => period.id === state.selected)) {
        state.selected = L.latestPeriod(nextLedger)?.id || null;
        state.expanded = null;
      }
    },
    notice: showToast,
    openAdmin: () => {
      if (global.jokjebiAdminGoogleSignedIn) global.jokjebiAdminGoogleSignedIn();
      else openAdmin();
    },
    changed: () => {
      render(captureScroll());
      batchDialog?.refresh();
    },
  });

  const els = {
    app: document.getElementById('app'),
    brandBtn: document.getElementById('brand-btn'),
    navTabs: Array.from(document.querySelectorAll('.nav-tab')),
    pageScroll: document.getElementById('page-scroll'),
    pageBody: document.getElementById('page-body'),
    footerSlot: document.getElementById('footer-slot'),
    modalRoot: document.getElementById('modal-root'),
    toast: document.getElementById('toast'),
    backupInput: document.getElementById('backup-file-input'),
    detectedInboxSlot: document.getElementById('detected-inbox-slot'),
    detectedInboxBtn: document.getElementById('detected-inbox-btn'),
  };

  if (!isAndroidApp) {
    document.body.classList.add('is-desktop-shell');
  }
  if (isTestBuild || isAdmin) {
    document.body.classList.add('is-test-build');
    const badge = document.createElement('span');
    badge.className = 'env-badge';
    badge.textContent = isAdmin ? '관리자' : 'TEST';
    els.brandBtn.appendChild(badge);
    els.brandBtn.setAttribute('aria-label', isAdmin ? '족제비 가계부 관리자, 달력으로 이동' : '족제비 가계부 테스트용, 달력으로 이동');
  }

  function loadDismissedBanners() {
    try {
      const raw = localStorage.getItem(DISMISSED_BANNER_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return {};
      const today = L.seoulToday();
      const pruned = {};
      let changed = false;
      for (const [key, day] of Object.entries(parsed)) {
        if (typeof day === 'string' && day >= today) pruned[key] = day;
        else changed = true;
      }
      if (changed) localStorage.setItem(DISMISSED_BANNER_KEY, JSON.stringify(pruned));
      return pruned;
    } catch (_) {
      return {};
    }
  }

  function dismissBannerForToday(key) {
    const next = {};
    for (const [k, day] of Object.entries(state.dismissedBanners)) {
      if (day >= state.renderedDay) next[k] = day;
    }
    next[key] = state.renderedDay;
    state.dismissedBanners = next;
    try {
      localStorage.setItem(DISMISSED_BANNER_KEY, JSON.stringify(state.dismissedBanners));
    } catch (_) {
      // ignore storage failure
    }
  }

  function isBannerDismissed(key) {
    return state.dismissedBanners[key] === state.renderedDay;
  }

  function showToast(msg) {
    if (!msg) return;
    if (isAndroidApp && typeof bridge.toast === 'function') {
      bridge.toast(String(msg));
      return;
    }
    els.toast.textContent = String(msg);
    els.toast.classList.remove('hidden');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      els.toast.classList.add('hidden');
    }, 2200);
  }

  function saveLedgerToStorage(nextLedger) {
    const encoded = F.encodeBackup(nextLedger);
    if (isAndroidApp) {
      const ok = bridge.saveLedger(encoded);
      if (!ok) throw new Error('변경 사항을 저장하지 못했어요.');
    } else {
      try {
        localStorage.setItem(STORAGE_KEY, encoded);
      } catch (_) {
        throw new Error('기기에 기록을 저장하지 못했어요.');
      }
    }
  }

  function safeGetLocalStorage(key) {
    try {
      return localStorage.getItem(key);
    } catch (_) {
      return null;
    }
  }

  function needsReminderMigration(raw) {
    try {
      const parsed = JSON.parse(String(raw).replace(/^\uFEFF/, ''));
      const rem = parsed && parsed.state && parsed.state.reminder;
      return !rem || typeof rem.defaultHourVersion !== 'number' || rem.defaultHourVersion < L.REMINDER_TIME_VERSION;
    } catch (_) {
      return false;
    }
  }

  function loadInitialLedger() {
    try {
      if (isAndroidApp) {
        const raw = bridge.loadLedger();
        if (raw && raw.length > 0) {
          const decoded = F.decodeBackup(raw);
          if (needsReminderMigration(raw)) {
            saveLedgerToStorage(decoded);
          }
          state.ledger = decoded;
          return;
        }
        const legacy = safeGetLocalStorage(LEGACY_KEY);
        if (legacy) {
          const migrated = F.decodeBackup({ version: 1, state: JSON.parse(legacy) });
          saveLedgerToStorage(migrated);
          state.ledger = migrated;
          return;
        }
        state.ledger = L.createEmptyLedger();
      } else {
        const raw = safeGetLocalStorage(STORAGE_KEY);
        if (raw) {
          const decoded = F.decodeBackup(raw);
          if (needsReminderMigration(raw)) {
            saveLedgerToStorage(decoded);
          }
          state.ledger = decoded;
          return;
        }
        const legacy = safeGetLocalStorage(LEGACY_KEY);
        if (legacy) {
          const migrated = F.decodeBackup({ version: 1, state: JSON.parse(legacy) });
          saveLedgerToStorage(migrated);
          state.ledger = migrated;
          return;
        }
        state.ledger = L.createEmptyLedger();
      }
    } catch (_) {
      state.loadError = '기기에 저장된 기록을 읽지 못했어요. 백업 파일을 불러올 수 있어요.';
      state.page = 'SETTINGS';
      state.ledger = L.createEmptyLedger();
    }
  }

  function captureScroll() {
    const list = document.getElementById('date-list');
    return {
      pageTop: els.pageScroll.scrollTop,
      listTop: list ? list.scrollTop : null,
    };
  }

  function commit(nextLedger, opts) {
    const { focus = null, opened = null } = opts || {};
    if (state.loadError) {
      throw new Error('백업 파일을 불러온 뒤 기록을 저장할 수 있어요.');
    }
    const restore = captureScroll();
    saveLedgerToStorage(nextLedger);
    cloud?.record(state.ledger, nextLedger);
    state.ledger = nextLedger;
    state.activeEntryId = null;
    if (opened) {
      state.page = 'CALENDAR';
      state.selected = opened.id;
      state.expanded = null;
    } else {
      const stillValid = state.selected && nextLedger.periods.some((p) => p.id === state.selected);
      state.selected = stillValid ? state.selected : (L.latestPeriod(nextLedger)?.id || null);
      if (focus) state.expanded = focus;
    }
    render(opened ? null : restore, focus);
  }

  function perform(fn) {
    try {
      fn();
    } catch (err) {
      global.JokjebiLogger?.event('ledger.validation', err?.name);
      showToast(err && err.message ? err.message : '변경 사항을 저장하지 못했어요.');
    }
  }

  function setPage(nextPage) {
    if (nextPage === state.page) return;
    state.page = nextPage;
    state.expanded = null;
    state.activeEntryId = null;
    render();
  }

  function openPeriod(period) {
    state.selected = period.id;
    state.page = 'CALENDAR';
    state.expanded = null;
    state.activeEntryId = null;
    render();
  }

  function getSyncTargetPeriod() {
    if (state.selected) {
      const selected = state.ledger.periods.find((p) => p.id === state.selected);
      if (selected) return selected;
    }
    const today = L.seoulToday();
    const ongoing = state.ledger.periods.find((p) => today >= p.start && today <= p.end);
    return ongoing || L.latestPeriod(state.ledger);
  }

  function focusDateInCalendar(dateIso) {
    state.expanded = dateIso;
    state.activeEntryId = null;
    render(null, dateIso);
  }

  // DOM helper
  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'className') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k === 'value') node.value = String(v);
        else if (k.startsWith('on') && typeof v === 'function') {
          node.addEventListener(k.slice(2).toLowerCase(), v);
        } else if (k === 'dataset') {
          for (const [dk, dv] of Object.entries(v)) node.dataset[dk] = dv;
        } else if (k === 'disabled') {
          node.disabled = Boolean(v);
        } else if (k === 'checked') {
          node.checked = Boolean(v);
        } else {
          node.setAttribute(k, String(v));
        }
      }
    }
    if (children) {
      for (const child of Array.isArray(children) ? children : [children]) {
        if (child === null || child === undefined || child === false) continue;
        node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
      }
    }
    return node;
  }

  function render(restore, focus) {
    state.renderedDay = L.seoulToday();
    state.closeInfoPopover = null;
    for (const tab of els.navTabs) {
      tab.classList.toggle('active', tab.dataset.page === state.page);
    }
    els.pageBody.innerHTML = '';
    els.footerSlot.innerHTML = '';
    els.footerSlot.classList.add('hidden');

    if (state.loadError) {
      els.pageBody.appendChild(el('div', { className: 'error-banner', text: state.loadError }));
    }
    if (managed && cloud) {
      const remote = cloud.snapshot().remote;
      const lines = [remote.notice, remote.maintenance && '서버 점검 중 · 기기에는 계속 기록할 수 있어요.',
        remote.minVersion > bridge.versionCode() && '최신 앱으로 업데이트해 주세요.'].filter(Boolean);
      if (lines.length) els.pageBody.appendChild(el('aside', { className: 'panel service-notice', role: 'status', text: lines.join('\n') }));
    }

    if (state.page === 'CALENDAR') renderCalendar(restore, focus);
    else if (state.page === 'MANAGE') renderManage();
    else renderSettings();

    if (restore && typeof restore.pageTop === 'number') {
      els.pageScroll.scrollTop = restore.pageTop;
    } else if (!restore) {
      els.pageScroll.scrollTop = 0;
    }
  }

  function orDash(val) {
    return val === 0 ? '—' : L.money(val);
  }

  function plannedAmount(val) {
    return val > 0 ? `예정 ${L.money(val)}` : null;
  }

  function renderReminderBanners(period, totals, today) {
    const latest = L.latestPeriod(state.ledger);
    const isActivePeriod =
      (latest && period.id === latest.id) || (today >= period.start && today <= period.end);
    if (!isActivePeriod) return;
    const banners = [];

    // Unconfirmed variable fixed expenses due today or earlier
    for (const u of totals.unconfirmed) {
      banners.push({
        key: `unconfirmed-${u.id}`,
        amber: true,
        text: `${L.shortDate(u.date)} ${u.name}의 실제 지출 금액을 입력해 주세요.`,
        date: u.date,
        periodId: period.id,
        dismissible: false,
      });
    }

    // Fixed expense notifications (Web: all reminders; Android: overflow period-extension notices)
    const notifications = L.collectNotifications(state.ledger, today);
    for (const item of notifications) {
      if (item.unconfirmed) continue; // already shown above
      if (isAndroidApp && item.action !== 'EXTEND_PERIOD') continue;
      if (latest && period.id !== latest.id && item.periodId !== period.id) continue;
      if (isBannerDismissed(item.key)) continue;
      banners.push({
        key: item.key,
        amber: item.action === 'EXTEND_PERIOD',
        text: item.text,
        date: item.focusDate || item.date,
        periodId: item.periodId,
        action: item.action || null,
        dismissible: true,
      });
    }

    if (banners.length === 0) return;

    const stack = el('div', { className: 'reminder-stack' });
    for (const b of banners) {
      const item = el('div', { className: `notice-banner${b.amber ? ' is-amber' : ''}` }, [
        el('button', {
          type: 'button',
          className: 'notice-banner-btn',
          text: b.text,
          onClick: () => {
            if (b.action === 'EXTEND_PERIOD') {
              const targetPeriod = state.ledger.periods.find((p) => p.id === b.periodId) || period;
              if (targetPeriod && !state.loadError) openPeriodDialog(targetPeriod);
              return;
            }
            if (b.periodId && b.periodId !== period.id) {
              const targetPeriod = state.ledger.periods.find((p) => p.id === b.periodId);
              if (targetPeriod) {
                state.selected = targetPeriod.id;
                state.expanded = b.date;
                state.activeEntryId = null;
                render(null, b.date);
                return;
              }
            }
            focusDateInCalendar(b.date);
          },
        }),
        b.dismissible
          ? el('button', {
              type: 'button',
              className: 'notice-close',
              'aria-label': '알림 닫기',
              text: '✕',
              onClick: () => {
                dismissBannerForToday(b.key);
                render(captureScroll());
              },
            })
          : null,
      ]);
      stack.appendChild(item);
    }
    els.pageBody.appendChild(stack);
  }

  function renderCalendar(restore, focus) {
    const period = state.ledger.periods.find((p) => p.id === state.selected) || null;
    const latest = L.latestPeriod(state.ledger);
    const today = state.renderedDay;

    if (period) {
      const totalsPreview = L.totals(state.ledger, period, today);
      renderReminderBanners(period, totalsPreview, today);
    }

    const titleText = el('div', { className: 'calendar-title-text' }, [
      el('h1', { className: 'heading-xl', text: period ? period.title : '관리 월' }),
      period
        ? el('div', {
            className: 'subtitle',
            text: `${L.monthLabel(period.month)} · ${L.shortDate(period.start)} ~ ${L.shortDate(period.end)}`,
          })
        : null,
    ]);

    const addPeriodBtn = el('button', {
      type: 'button',
      className: 'btn btn-primary btn-plus',
      'aria-label': '새 관리 월',
      disabled: Boolean(state.loadError),
      text: '+',
      onClick: () => openPeriodDialog(null),
    });

    els.pageBody.appendChild(el('div', { className: 'calendar-title-row' }, [
      titleText,
      el('div', { className: 'batch-actions' }, [batchButton(B.ENTRIES), addPeriodBtn]),
    ]));

    if (!period) {
      const empty = el('div', { className: 'panel empty-panel mt-18' }, [
        el('div', { className: 'muted-text', text: '등록된 관리 월이 없어요.' }),
        el('button', {
          type: 'button',
          className: 'btn btn-primary',
          disabled: Boolean(state.loadError),
          text: '첫 관리 월 시작하기',
          onClick: () => openPeriodDialog(null),
        }),
      ]);
      els.pageBody.appendChild(empty);
      return;
    }

    // Return button when viewing a non-latest period
    if (latest && period.id !== latest.id) {
      els.pageBody.appendChild(
        el('div', { className: 'past-return-bar' }, [
          el('span', { text: `${L.monthLabel(period.month)} 기록을 보고 있어요` }),
          el('button', {
            type: 'button',
            className: 'btn btn-compact btn-primary',
            text: '최신 월로 돌아가기',
            onClick: () => openPeriod(latest),
          }),
        ])
      );
    }

    const totals = L.totals(state.ledger, period, today);
    renderBudgetCards(totals, today);

    // Merged toolbar: 기간 수정 + ＋ 거래
    const toolbar = el('div', { className: 'table-toolbar' }, [
      el('h2', { className: 'heading-sm', text: '날짜별 내역' }),
      el('div', { className: 'table-toolbar-actions' }, [
        el('button', {
          type: 'button',
          className: 'btn btn-compact',
          disabled: Boolean(state.loadError),
          text: '기간 수정',
          onClick: () => openPeriodDialog(period),
        }),
        el('button', {
          type: 'button',
          className: 'btn btn-compact',
          disabled: Boolean(state.loadError),
          text: '＋ 거래',
          onClick: () => openEntryDialog(period, null, null),
        }),
      ]),
    ]);
    els.pageBody.appendChild(toolbar);

    const table = el('div', { className: 'date-table' });
    table.appendChild(
      el('div', { className: 'table-grid table-header' }, [
        el('div', { text: '날짜' }),
        el('div', { text: '지출' }),
        el('div', { text: '수입' }),
        el('div', { text: '잔액' }),
      ])
    );

    const days = L.days(period, today);
    const totalRows = days.length + 1; // +1 for carry row scrolling inside list
    const visibleCount = Math.min(L.VISIBLE_DAYS, totalRows);
    const list = el('div', {
      id: 'date-list',
      className: 'date-list',
    });
    list.style.maxHeight = `${ROW_HEIGHT * visibleCount}px`;
    if (totalRows >= L.VISIBLE_DAYS) {
      list.style.height = `${ROW_HEIGHT * visibleCount}px`;
    }

    attachSplitScrollBehavior(list);

    // Item 1: 전월 이월 inside scrollable date list like a date row
    const carryItem = el('div', { className: 'date-item carry-item' }, [
      el(
        'button',
        {
          type: 'button',
          className: 'table-grid carry-row',
          'aria-label': `전월 이월, ${L.money(period.carry)}, 수정`,
          onClick: () => {
            if (!state.loadError) openCarryDialog(period);
          },
        },
        [
          el('div', null, [
            el('div', { className: 'cell-main cell-bold', text: '전월 이월' }),
            el('div', { className: 'cell-note', text: '수정' }),
          ]),
          el('div', { className: 'cell-main cell-bold table-cell-right amt-muted', text: '—' }),
          el('div', { className: 'cell-main cell-bold table-cell-right amt-muted', text: '—' }),
          el('div', { className: 'cell-main cell-bold table-cell-right amt-balance', text: L.money(period.carry) }),
        ]
      ),
    ]);
    list.appendChild(carryItem);

    days.forEach((day, idx) => {
      const isOpened = day.date === state.expanded;
      const isToday = day.date === today;
      const item = el('div', { className: 'date-item', dataset: { date: day.date, index: String(idx) } });

      const hasPending = day.pendingExpense > 0 || day.pendingIncome > 0;
      const isPlannedOnly = day.pendingPlannedExpense > 0 && day.pendingFixedExpense === 0;
      const dayLabel = `${L.shortDate(day.date)}${isToday ? ' · 오늘' : ''}`;

      let dateNote = null;
      if (day.hasUnconfirmed) {
        dateNote = el('div', { className: 'cell-note is-amber', text: '금액 확인' });
      } else if (hasPending) {
        dateNote = el('div', {
          className: `cell-note${isPlannedOnly ? ' is-purple' : ''}`,
          text: isPlannedOnly ? '예정지출' : '예정',
        });
      }

      const pendingExpText = plannedAmount(day.pendingExpense);
      const pendingExpNote = pendingExpText
        ? el('div', {
            className: `cell-note${day.pendingPlannedExpense > 0 ? ' is-purple' : ''}`,
            text: pendingExpText,
          })
        : null;

      const rowBtn = el(
        'button',
        {
          type: 'button',
          className: `table-grid date-row${isToday ? ' is-today' : ''}${isOpened ? ' is-opened' : ''}`,
          'aria-expanded': isOpened ? 'true' : 'false',
        },
        [
          el('div', null, [
            el('div', { className: `cell-main${isToday ? ' cell-bold' : ''}`, text: dayLabel }),
            dateNote,
          ]),
          el('div', { className: 'table-cell-right' }, [
            el('div', {
              className: `cell-main${isToday ? ' cell-bold' : ''} ${day.expense === 0 ? 'amt-muted' : 'amt-expense'}`,
              text: orDash(day.expense),
            }),
            pendingExpNote,
          ]),
          el('div', { className: 'table-cell-right' }, [
            el('div', {
              className: `cell-main${isToday ? ' cell-bold' : ''} ${day.income === 0 ? 'amt-muted' : 'amt-income'}`,
              text: orDash(day.income),
            }),
            plannedAmount(day.pendingIncome)
              ? el('div', { className: 'cell-note', text: plannedAmount(day.pendingIncome) })
              : null,
          ]),
          el('div', { className: 'table-cell-right' }, [
            el('div', { className: 'cell-main amt-balance', text: L.money(day.balance) }),
          ]),
        ]
      );

      rowBtn.addEventListener('click', () => {
        const saved = captureScroll();
        const opening = !isOpened;
        state.expanded = opening ? day.date : null;
        state.activeEntryId = null;
        render(saved);
        if (opening) {
          requestAnimationFrame(() => {
            const newList = document.getElementById('date-list');
            const target = newList && newList.querySelector(`.date-item[data-date="${day.date}"]`);
            if (newList && target) {
              const targetBottom = target.offsetTop + target.offsetHeight;
              if (targetBottom > newList.scrollTop + newList.clientHeight) {
                newList.scrollTop = Math.max(0, targetBottom - newList.clientHeight);
              }
            }
          });
        }
      });

      item.appendChild(rowBtn);
      if (isOpened) {
        item.appendChild(renderDayDetail(period, day));
      }
      list.appendChild(item);
    });

    table.appendChild(list);
    els.pageBody.appendChild(table);

    // Position scroll inside date list (+1 offset for carry row when not at top)
    requestAnimationFrame(() => {
      if (restore && typeof restore.listTop === 'number' && !focus) {
        list.scrollTop = restore.listTop;
      } else {
        const defaultDayIdx = L.initialDayIndex(period.start, period.end, today);
        let targetRowIdx = defaultDayIdx === 0 ? 0 : defaultDayIdx + 1;
        if (focus) {
          const focusDayIdx = L.daysBetween(period.start, focus);
          if (focusDayIdx >= 0 && focusDayIdx < days.length) {
            const focusRowIdx = focusDayIdx + 1;
            const curTopIdx = restore && typeof restore.listTop === 'number'
              ? Math.floor(restore.listTop / ROW_HEIGHT)
              : targetRowIdx;
            if (focusRowIdx < curTopIdx || focusRowIdx >= curTopIdx + L.VISIBLE_DAYS - 3) {
              targetRowIdx = Math.max(0, focusRowIdx - 2);
            } else if (restore && typeof restore.listTop === 'number') {
              list.scrollTop = restore.listTop;
              return;
            }
          }
        }
        list.scrollTop = targetRowIdx * ROW_HEIGHT;
      }
    });

    renderFooter(period, totals);
  }

  function attachSplitScrollBehavior(list) {
    let rightSideTouch = false;
    let lastY = 0;

    list.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches.length !== 1) return;
        const rect = list.getBoundingClientRect();
        const x = e.touches[0].clientX - rect.left;
        rightSideTouch = x >= rect.width / 2;
        lastY = e.touches[0].clientY;
      },
      { passive: true }
    );

    list.addEventListener(
      'touchmove',
      (e) => {
        if (!rightSideTouch || e.touches.length !== 1) return;
        const currentY = e.touches[0].clientY;
        const delta = lastY - currentY;
        lastY = currentY;
        if (Math.abs(delta) > 0) {
          els.pageScroll.scrollTop += delta;
          if (e.cancelable) e.preventDefault();
        }
      },
      { passive: false }
    );
  }

  function renderBudgetCards(totals, today) {
    let activeTip = null;
    const popoverText = el('div', { className: 'info-popover-text' });
    const popoverClose = el('button', {
      type: 'button',
      className: 'info-popover-close',
      'aria-label': '설명 닫기',
      text: '✕',
      onClick: (e) => {
        e.stopPropagation();
        hideTip();
      },
    });
    const popover = el('div', { className: 'info-popover hidden', role: 'tooltip' }, [
      popoverText,
      popoverClose,
    ]);

    const tips = {
      fixed: '이번 관리 월에 아직 결제일이 지나지 않은 고정 지출의 합계예요. [관리 → 고정비 관리]에서 추가·수정할 수 있어요.',
      spend: `자유 소비 가능 금액(현재 잔액 − 남은 고정비 − 예정 지출)을 1회 소비 예산(${L.money(state.ledger.spendBudget)})으로 나눈 횟수예요. 기준 금액은 [관리 → 소비 1회 예산 관리]에서 바꿀 수 있어요.`,
    };

    const fixedInfoBtn = el('button', {
      type: 'button',
      className: 'info-icon-btn',
      'aria-label': '남은 고정비 설명',
      'aria-expanded': 'false',
      text: 'i',
    });

    const spendInfoBtn = el('button', {
      type: 'button',
      className: 'info-icon-btn',
      'aria-label': '소비 가능 횟수 설명',
      'aria-expanded': 'false',
      text: 'i',
    });

    function hideTip() {
      const wasOpen = activeTip !== null;
      activeTip = null;
      popover.classList.add('hidden');
      popover.classList.remove('align-left', 'align-right');
      fixedInfoBtn.classList.remove('active');
      spendInfoBtn.classList.remove('active');
      fixedInfoBtn.setAttribute('aria-expanded', 'false');
      spendInfoBtn.setAttribute('aria-expanded', 'false');
      return wasOpen;
    }

    function toggleTip(which, e) {
      e.stopPropagation();
      if (activeTip === which) {
        hideTip();
        return;
      }
      activeTip = which;
      popoverText.textContent = tips[which];
      popover.classList.remove('hidden', 'align-left', 'align-right');
      popover.classList.add(which === 'fixed' ? 'align-left' : 'align-right');
      fixedInfoBtn.classList.toggle('active', which === 'fixed');
      spendInfoBtn.classList.toggle('active', which === 'spend');
      fixedInfoBtn.setAttribute('aria-expanded', which === 'fixed' ? 'true' : 'false');
      spendInfoBtn.setAttribute('aria-expanded', which === 'spend' ? 'true' : 'false');
    }

    fixedInfoBtn.addEventListener('click', (e) => toggleTip('fixed', e));
    spendInfoBtn.addEventListener('click', (e) => toggleTip('spend', e));
    popover.addEventListener('click', (e) => e.stopPropagation());
    state.closeInfoPopover = hideTip;

    const fixedCard = el('div', { className: 'panel panel-pink budget-card' }, [
      el('div', { className: 'budget-card-label-row' }, [
        el('div', { className: 'budget-card-label', text: '남은 고정비' }),
        fixedInfoBtn,
      ]),
      el('div', { className: 'budget-card-value', text: L.money(totals.fixedExpense) }),
      el('div', { className: 'budget-card-sub', text: `${totals.pending.length}건` }),
    ]);

    if (totals.pending.length > 0) {
      const next = totals.pending[0];
      const dDays = L.daysBetween(today, next.date);
      const desc = [`D-${dDays}`, next.name, next.account].filter(Boolean).join(' · ');
      fixedCard.appendChild(el('div', { className: 'budget-card-note', text: desc }));
    }

    const spendCard = el('div', { className: 'panel panel-lavender budget-card' }, [
      el('div', { className: 'budget-card-label-row' }, [
        el('div', { className: 'budget-card-label', text: '소비 가능 횟수' }),
        spendInfoBtn,
      ]),
      el('div', { className: 'budget-card-value', text: `${totals.spends}회` }),
      el('div', { className: 'budget-card-sub', text: `1회 ${L.money(state.ledger.spendBudget)}` }),
      el('div', { className: 'budget-card-note', text: `자투리 ${L.money(totals.remainder)}` }),
    ]);

    const cardsWrap = el('div', { className: 'budget-cards-wrap' }, [
      el('div', { className: 'budget-grid' }, [fixedCard, spendCard]),
      popover,
    ]);
    els.pageBody.appendChild(cardsWrap);

    if (totals.plannedExpense > 0) {
      els.pageBody.appendChild(
        el('div', { className: 'free-bar is-purple' }, [
          el('div', { className: 'free-bar-label', text: `예정 지출 (약속) · ${totals.planned.length}건` }),
          el('div', { className: 'free-bar-value', text: L.money(totals.plannedExpense) }),
        ])
      );
    }

    els.pageBody.appendChild(
      el('div', { className: 'free-bar' }, [
        el('div', { className: 'free-bar-label', text: '자유 소비 가능 금액' }),
        el('div', {
          className: `free-bar-value${totals.available < 0 ? ' negative' : ''}`,
          text: L.money(totals.available),
        }),
      ])
    );
  }

  function renderDayDetail(period, day) {
    const today = state.renderedDay;
    const isFuture = day.date > today;
    const detail = el('div', { className: 'day-detail' });

    if (day.entries.length === 0) {
      detail.appendChild(el('div', { className: 'day-empty', text: '등록된 거래가 없어요.' }));
    }

    for (const entry of day.entries) {
      const kindLabel = L.Kind.label(entry.kind);
      const isFixed = entry.ruleId != null;
      const isFutureExpense = isFuture && entry.kind === L.Kind.EXPENSE;
      const isPlannedFuture = isFutureExpense && !isFixed;
      const isUnconfirmedDue = !isFuture && Boolean(entry.unconfirmed);
      const showMemoAsTitle = !isFixed && entry.name === kindLabel && Boolean(entry.memo);
      const displayTitle = showMemoAsTitle ? entry.memo : entry.name;
      const isActive = state.activeEntryId === entry.id;

      const subNodes = [];
      if (isFutureExpense) {
        subNodes.push(
          el('span', {
            className: `badge ${isPlannedFuture ? 'badge-purple' : 'badge-rose'}`,
            text: '예정지출',
          })
        );
        if (isFixed) subNodes.push(document.createTextNode('고정비'));
      } else if (isUnconfirmedDue) {
        subNodes.push(el('span', { className: 'badge badge-amber', text: '금액 미확정' }));
      } else {
        const typeText = entry.kind === L.Kind.EXPENSE && isFixed ? '소비' : kindLabel;
        subNodes.push(document.createTextNode(typeText));
      }

      const shiftDir = L.holidayShiftDirection(state.ledger, period, entry);
      if (shiftDir === L.HolidayShift.NEXT) {
        subNodes.push(
          el('span', {
            className: 'badge badge-slate',
            text: `${L.shortDate(entry.due)} 예정 · 다음 영업일`,
          })
        );
      } else if (shiftDir === L.HolidayShift.PREV) {
        subNodes.push(
          el('span', {
            className: 'badge badge-slate',
            text: `${L.shortDate(entry.due)} 예정 · 직전 영업일`,
          })
        );
      }

      if (entry.account) {
        subNodes.push(document.createTextNode(` · ${entry.account}`));
      }
      if (!showMemoAsTitle && entry.memo) {
        subNodes.push(document.createTextNode(` · ${entry.memo}`));
      }

      const amountClass =
        entry.kind === L.Kind.INCOME
          ? 'amt-income'
          : isPlannedFuture
            ? 'amt-purple'
            : 'amt-expense';

      const cardClasses = [
        'entry-card',
        isPlannedFuture ? 'is-planned' : '',
        isUnconfirmedDue ? 'is-unconfirmed' : '',
      ]
        .filter(Boolean)
        .join(' ');

      const cardChildren = [
        el('div', { className: 'entry-main-row' }, [
          el('div', { className: 'entry-info' }, [
            el('div', { className: 'entry-title-row' }, [
              el('div', { className: 'entry-title', text: displayTitle }),
            ]),
            el('div', { className: 'entry-sub' }, subNodes),
          ]),
          el('div', { className: `entry-amount ${amountClass}`, text: L.money(entry.amount) }),
          isUnconfirmedDue
            ? el('button', {
                type: 'button',
                className: 'btn btn-compact btn-amber',
                disabled: Boolean(state.loadError),
                text: '실제 금액',
                onClick: (e) => {
                  e.stopPropagation();
                  openEntryDialog(period, day.date, entry, true);
                },
              })
            : null,
        ]),
      ];

      if (isActive) {
        cardChildren.push(
          el('div', { className: 'entry-actions-row' }, [
            el('button', {
              type: 'button',
              className: 'btn btn-compact',
              disabled: Boolean(state.loadError),
              text: '수정',
              onClick: (e) => {
                e.stopPropagation();
                openEntryDialog(period, day.date, entry, false);
              },
            }),
            el('button', {
              type: 'button',
              className: 'btn btn-compact btn-danger',
              disabled: Boolean(state.loadError),
              text: '삭제',
              onClick: (e) => {
                e.stopPropagation();
                confirmEntryRemoval(period, entry, displayTitle);
              },
            }),
          ])
        );
      }

      const card = el('div', {
        className: cardClasses,
        role: 'button',
        tabindex: '0',
        'aria-expanded': String(state.activeEntryId === entry.id),
        dataset: { entryId: entry.id },
      }, cardChildren);

      const swipeWrap = el('div', { className: 'swipe-entry' }, [
        el('div', { className: 'swipe-delete-bg', 'aria-hidden': 'true' }, [
          el('button', {
            type: 'button',
            className: 'swipe-delete-btn',
            tabindex: '-1',
            text: '삭제',
            onClick: (e) => {
              e.stopPropagation();
              card.style.transform = 'translateX(0px)';
              confirmEntryRemoval(period, entry, displayTitle);
            },
          }),
        ]),
        card,
      ]);

      attachEntrySwipeAndClick(card, period, entry, displayTitle);
      detail.appendChild(swipeWrap);
    }

    detail.appendChild(
      el('div', { className: 'day-detail-actions' }, [
        el('button', {
          type: 'button',
          className: 'btn btn-compact',
          disabled: Boolean(state.loadError),
          text: '＋ 이 날짜에 거래 추가',
          onClick: () => openEntryDialog(period, day.date, null, false),
        }),
      ])
    );

    return detail;
  }

  function attachEntrySwipeAndClick(card, period, entry, displayTitle) {
    let startX = 0;
    let startY = 0;
    let currentX = 0;
    let isSwiping = false;
    let moved = false;
    let openOffset = 0;

    card.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      startX = e.clientX;
      startY = e.clientY;
      currentX = openOffset;
      isSwiping = false;
      moved = false;
      card.setPointerCapture(e.pointerId);
    });

    card.addEventListener('pointermove', (e) => {
      if (!card.hasPointerCapture(e.pointerId)) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (!isSwiping) {
        if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
          isSwiping = true;
          moved = true;
          card.classList.add('dragging');
        } else if (Math.abs(dy) > 12) {
          card.releasePointerCapture(e.pointerId);
          return;
        }
      }
      if (isSwiping) {
        const next = Math.min(0, Math.max(-145, openOffset + dx));
        currentX = next;
        card.style.transform = `translateX(${next}px)`;
      }
    });

    function finishPointer(e) {
      if (card.hasPointerCapture(e.pointerId)) {
        card.releasePointerCapture(e.pointerId);
      }
      card.classList.remove('dragging');
      if (isSwiping) {
        if (currentX <= -118) {
          openOffset = 0;
          card.style.transform = 'translateX(0px)';
          confirmEntryRemoval(period, entry, displayTitle);
        } else if (currentX <= -40) {
          openOffset = -78;
          card.style.transform = 'translateX(-78px)';
        } else {
          openOffset = 0;
          card.style.transform = 'translateX(0px)';
        }
        isSwiping = false;
      }
    }

    card.addEventListener('pointerup', finishPointer);
    card.addEventListener('pointercancel', finishPointer);

    card.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      if (moved) {
        moved = false;
        return;
      }
      if (openOffset < 0) {
        openOffset = 0;
        card.style.transform = 'translateX(0px)';
        return;
      }
      const saved = captureScroll();
      state.activeEntryId = state.activeEntryId === entry.id ? null : entry.id;
      render(saved);
    });

    card.addEventListener('keydown', (e) => {
      if (e.target !== card) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        const saved = captureScroll();
        state.activeEntryId = state.activeEntryId === entry.id ? null : entry.id;
        render(saved);
        const restored = els.pageBody.querySelector(`.entry-card[data-entry-id="${CSS.escape(entry.id)}"]`);
        restored?.focus();
      }
    });
  }

  function confirmEntryRemoval(period, entry, displayTitle) {
    if (state.loadError) return;
    const isFixed = entry.ruleId != null;
    const title = isFixed ? '고정 거래 삭제' : '거래 삭제';
    const message = isFixed
      ? `이번 달의 '${displayTitle} (${L.money(entry.amount)})' 거래만 삭제할까요?\n\n고정비 일정 자체는 유지되며 다음 달에는 정상 반영돼요.`
      : `'${displayTitle} (${L.money(entry.amount)})' 거래를 삭제할까요?`;
    openConfirmDialog(
      title,
      message,
      '삭제',
      () =>
        perform(() => {
          commit(L.deleteEntry(state.ledger, period.id, entry.id), { focus: entry.date });
        }),
      true
    );
  }

  function renderFooter(period, totals) {
    els.footerSlot.classList.remove('hidden');
    const bar = el('div', { className: 'footer-bar' }, [
      el('div', { className: 'footer-month', text: `${L.monthNumber(period.month)}월 합계` }),
      footerCell('지출', totals.expense),
      footerCell('수입', totals.income),
      footerCell('잔액', totals.balance),
    ]);
    els.footerSlot.appendChild(bar);
  }

  function footerCell(label, amount) {
    return el('div', { className: 'footer-cell' }, [
      el('div', { className: 'footer-label', text: label }),
      el('div', { className: 'footer-value', text: L.money(amount) }),
    ]);
  }

  function renderManage() {
    els.pageBody.appendChild(el('h1', { className: 'heading-lg', text: '관리' }));

    const budgetPanel = el('section', { className: 'panel mt-15' }, [
      el('h2', { className: 'heading-md', text: '소비 1회 예산 관리' }),
      el('div', { className: 'budget-display-row' }, [
        el('div', { className: 'budget-display-value', text: L.money(state.ledger.spendBudget) }),
        el('button', {
          type: 'button',
          className: 'btn btn-compact',
          disabled: Boolean(state.loadError),
          text: '수정',
          onClick: openBudgetDialog,
        }),
      ]),
    ]);
    els.pageBody.appendChild(budgetPanel);

    const rulesPanel = el('section', { className: 'panel mt-12' }, [
      el('div', { className: 'row-between' }, [
        el('h2', { className: 'heading-md', text: '고정비 관리' }),
        el('div', { className: 'batch-actions' }, [
          batchButton(B.RULES),
          el('button', {
            type: 'button',
            className: 'btn btn-primary btn-compact',
            disabled: Boolean(state.loadError),
            text: '＋ 일정',
            onClick: () => openRuleDialog(null),
          }),
        ]),
      ]),
    ]);

    if (state.ledger.rules.length === 0) {
      rulesPanel.appendChild(el('div', { className: 'muted-text mt-8', text: '등록된 일정이 없어요.' }));
    } else {
      for (const rule of state.ledger.rules) {
        rulesPanel.appendChild(el('div', { className: 'rule-divider' }));
        const schedule =
          rule.id === state.ledger.allowanceId ? '관리 월 시작일 자동 반영' : `매월 ${rule.day}일`;
        const meta = [L.Kind.label(rule.kind), schedule, rule.account].filter(Boolean).join(' · ');
        const isExpense = rule.kind === L.Kind.EXPENSE;
        const holidayShift = L.normalizeHolidayShift(rule);
        const shiftBadgeText =
          holidayShift === L.HolidayShift.PREV
            ? '휴일→직전 영업일'
            : holidayShift === L.HolidayShift.NEXT
              ? '휴일→다음 영업일'
              : null;
        rulesPanel.appendChild(
          el('div', { className: 'rule-row' }, [
            el('div', { className: 'rule-info' }, [
              el('div', { className: 'rule-name' }, [
                document.createTextNode(rule.name),
                rule.variable ? el('span', { className: 'badge badge-amber', text: '미확정' }) : null,
                shiftBadgeText && rule.id !== state.ledger.allowanceId
                  ? el('span', { className: 'badge badge-slate', text: shiftBadgeText })
                  : null,
                isExpense && rule.notify === false
                  ? el('span', { className: 'badge badge-muted', text: '알림 꺼짐' })
                  : null,
              ]),
              el('div', { className: 'rule-meta', text: meta }),
              el('div', {
                className: 'rule-amount',
                text: `${rule.variable ? '예상 ' : ''}${L.money(rule.amount)}`,
              }),
            ]),
            el('button', {
              type: 'button',
              className: 'btn btn-compact',
              disabled: Boolean(state.loadError),
              text: '수정',
              onClick: () => openRuleDialog(rule),
            }),
          ])
        );
      }
    }
    els.pageBody.appendChild(rulesPanel);
  }

  function renderSettings() {
    els.pageBody.appendChild(el('h1', { className: 'heading-lg', text: '설정' }));
    if (isAdmin) els.pageBody.appendChild(el('button', { className: 'btn btn-primary btn-full mt-12',
      type: 'button', text: '관리자 운영 · 승인함', onClick: openAdmin }));
    if (cloud) els.pageBody.appendChild(renderCloudSettings());

    // Item 3 (Plan A) & Item 4: Period card list with direct 달력 / 엑셀 buttons
    const today = state.renderedDay;
    const allPeriods = state.ledger.periods.slice().reverse();
    const latest = L.latestPeriod(state.ledger);

    const archivePanel = el('section', { className: 'panel mt-15' }, [
      el('h2', { className: 'heading-md', text: '관리 월 조회' }),
    ]);

    if (allPeriods.length === 0) {
      archivePanel.appendChild(el('div', { className: 'muted-text mt-8', text: '저장된 관리 월이 없어요.' }));
    } else {
      const visible = state.showAllPeriods ? allPeriods : allPeriods.slice(0, 4);
      const cardList = el('div', { className: 'period-card-list' });
      for (const p of visible) {
        const isLatest = Boolean(latest && p.id === latest.id);
        const isOngoing = isLatest && p.end >= today;
        cardList.appendChild(
          el('div', { className: `period-card${isLatest ? ' is-latest' : ''}` }, [
            el('div', { className: 'period-card-info' }, [
              el('div', { className: 'period-card-title-row' }, [
                el('span', { className: 'period-card-month', text: L.monthLabel(p.month) }),
                isOngoing
                  ? el('span', { className: 'badge badge-rose', text: '진행 중' })
                  : isLatest
                    ? el('span', { className: 'badge badge-slate', text: '최신' })
                    : null,
              ]),
              el('div', {
                className: 'period-card-sub',
                text: `${p.title} · ${L.shortDate(p.start)} ~ ${L.shortDate(p.end)}`,
              }),
            ]),
            el('div', { className: 'period-card-actions' }, [
              el('button', {
                type: 'button',
                className: 'btn btn-compact',
                text: '달력',
                onClick: () => openPeriod(p),
              }),
              el('button', {
                type: 'button',
                className: 'btn btn-compact',
                text: '엑셀',
                onClick: () => requestExcelExport(p),
              }),
            ]),
          ])
        );
      }
      archivePanel.appendChild(cardList);

      if (allPeriods.length > 4) {
        archivePanel.appendChild(
          el('button', {
            type: 'button',
            className: 'btn btn-full btn-compact mt-8',
            text: state.showAllPeriods ? '접기' : `전체 보기 (${allPeriods.length}개)`,
            onClick: () => {
              state.showAllPeriods = !state.showAllPeriods;
              render(captureScroll());
            },
          })
        );
      }
    }
    els.pageBody.appendChild(archivePanel);

    // Item 5: Fixed expense notification settings (Default 09:00)
    const rem = state.ledger.reminder || L.defaultReminder();
    const timeVal = `${String(rem.hour).padStart(2, '0')}:${String(rem.minute).padStart(2, '0')}`;
    const enabledCheck = el('input', { type: 'checkbox', checked: rem.enabled });
    const dayBeforeCheck = el('input', { type: 'checkbox', checked: rem.dayBefore });
    const sameDayCheck = el('input', { type: 'checkbox', checked: rem.sameDay });
    const timeInput = el('input', { type: 'time', value: timeVal });

    function saveReminderState() {
      const parts = (timeInput.value || '09:00').split(':');
      const hour = Math.max(0, Math.min(23, Number(parts[0]) || 0));
      const minute = Math.max(0, Math.min(59, Number(parts[1]) || 0));
      const nextRem = {
        enabled: enabledCheck.checked,
        hour,
        minute,
        dayBefore: dayBeforeCheck.checked,
        sameDay: sameDayCheck.checked,
      };
      if (isAndroidApp && nextRem.enabled && typeof bridge.requestNotificationPermission === 'function') {
        bridge.requestNotificationPermission();
      }
      perform(() => {
        commit(L.updateReminder(state.ledger, nextRem));
      });
    }

    enabledCheck.addEventListener('change', saveReminderState);
    dayBeforeCheck.addEventListener('change', saveReminderState);
    sameDayCheck.addEventListener('change', saveReminderState);
    timeInput.addEventListener('change', saveReminderState);

    const reminderPanel = el('section', { className: 'panel mt-12' }, [
      el('h2', { className: 'heading-md', text: '고정비 알림' }),
      el('div', { className: 'settings-stack' }, [
        el('label', { className: 'checkbox-row' }, [
          enabledCheck,
          el('span', { text: '고정비 알림 사용' }),
        ]),
        el('div', { className: 'setting-row' }, [
          el('span', { text: '알림 시간 (기본 09:00)' }),
          timeInput,
        ]),
        el('label', { className: 'checkbox-row' }, [
          dayBeforeCheck,
          el('span', { text: '1일 전 알림 받기' }),
        ]),
        el('label', { className: 'checkbox-row' }, [
          sameDayCheck,
          el('span', { text: '당일 알림 받기' }),
        ]),
      ]),
      el('div', {
        className: 'helper-note',
        text: isAndroidApp
          ? '설정한 시간에 1일 전·당일 푸시 알림으로 안내해 드려요. 휴일 이연 고정비는 전날(1일 전 ON 시)·예정일(이연 안내)·영업일 당일에 알려드리고, 항목별 알림은 [관리 → 고정비 관리]에서 끌 수 있어요.'
          : '웹에서는 앱을 열 때 상단 배너로 표시되고, 모바일 앱에서는 설정한 시간에 푸시 알림이 울려요. 항목별 알림 ON/OFF는 [관리 → 고정비 관리]에서 바꿀 수 있어요.',
      }),
    ]);
    els.pageBody.appendChild(reminderPanel);

    if (supportsWidget) els.pageBody.appendChild(renderWidgetSettings());
    if (supportsAutoDetect) els.pageBody.appendChild(renderAutoDetectSettings());

    const backupPanel = el('section', { className: 'panel mt-12' }, [
      el('h2', { className: 'heading-md', text: '데이터 백업' }),
      el('div', { className: 'settings-stack' }, [
        el('button', {
          type: 'button',
          className: 'btn btn-full',
          disabled: Boolean(state.loadError),
          text: 'JSON 내보내기',
          onClick: exportJsonFile,
        }),
        el('button', {
          type: 'button',
          className: 'btn btn-full',
          text: '백업 파일 불러오기',
          onClick: triggerBackupImport,
        }),
      ]),
    ]);
    els.pageBody.appendChild(backupPanel);

    if (isAndroidApp && typeof bridge.appVersionName === 'function') {
      const versionName = bridge.appVersionName();
      const versionCode = typeof bridge.appVersionCode === 'function'
        ? bridge.appVersionCode()
        : (typeof bridge.versionCode === 'function' ? bridge.versionCode() : null);
      const channelLabel = isAdmin ? '관리자' : isTestBuild ? '테스트' : '실사용';
      const versionBadgeClass = isAdmin || isTestBuild ? 'badge badge-slate' : 'badge badge-rose';
      const versionPanel = el('section', { className: 'panel mt-12' }, [
        el('h2', { className: 'heading-md', text: '앱 정보' }),
        el('div', { className: 'settings-stack' }, [
          el('div', { className: 'setting-row' }, [
            el('span', { text: '현재 버전' }),
            el('div', { className: 'version-meta' }, [
              el('span', { className: versionBadgeClass, text: channelLabel }),
              el('strong', {
                className: 'version-value',
                text: versionCode ? `v${versionName} (${versionCode})` : `v${versionName}`,
              }),
            ]),
          ]),
        ]),
      ]);
      els.pageBody.appendChild(versionPanel);
    }
  }

  function cloudButton(text, onClick, disabled) {
    return el('button', { type: 'button', className: 'btn btn-compact', text, onClick, disabled });
  }

  let loadingAdmin = false;
  function openAdmin() {
    if (!isAdmin || loadingAdmin) return;
    if (global.JokjebiAdmin) {
      global.JokjebiAdmin({ el, cloud, openModal, openConfirmDialog, closeAllModals, showToast,
        field: batchField, select: batchSelect, copyText: copyGptText });
      return;
    }
    loadingAdmin = true;
    const script = el('script', { src: 'admin.js',
      onLoad: () => { loadingAdmin = false; openAdmin(); },
      onError: () => { loadingAdmin = false; showToast('관리자 화면을 열지 못했어요.'); },
    });
    document.head.appendChild(script);
  }

  const services = { vision: '사진 인식', dots: 'GPT 연동' };
  const gptInstructions = '지출이나 수입을 말하면 족제비 가계부에 바로 등록하고, 잔액이나 고정비 질문은 가계부 도구로 조회해 줘.';
  function openApplication(service, remote) {
    const memo = el('input', { className: 'field-input', maxlength: 100, placeholder: '선택 사항' });
    const message = service === 'vision'
      ? '인식할 때 선택한 사진을 서버를 거쳐 Google Gemini로 전송해요.'
      : '승인되면 이 기기와 서버 사이에서 가계부 변경 내용이 자동으로 반영돼요. ChatGPT 연결에는 별도 동의가 필요해요.';
    openModal({
      title: services[service] + ' 신청', positive: '동의하고 신청',
      bodyNodes: [el('p', { text: message }), el('p', { text: [remote.name, remote.email].filter(Boolean).join(' · ') }),
        batchField('관리자에게 보낼 메모', memo),
        el('div', { className: 'field-hint', text: 'Google 이름, 이메일과 메모는 관리자에게 보여요. 계좌번호 등 개인정보는 적지 마세요.' })],
      onPositive: () => {
        cloud.apply((remote.name || remote.nickname || remote.email || 'Google 사용자').slice(0, 25), memo.value.trim(), service);
      },
    });
  }

  function renderApplications(panel, { remote, connected, google, adminUnlocked, busy }) {
    const labels = { none: '미신청', pending: '승인 대기 중', approved: '승인됨', denied: '거절됨' };
    const box = el('div', { className: 'settings-stack service-access' });
    if (remote.id) box.appendChild(el('div', { className: 'muted-text',
      text: [remote.name || remote.nickname || '기존 계정', remote.email || remote.id].join(' · ') }));
    if ((!isAdmin && !google) || (isAdmin && !adminUnlocked)) {
      const label = isAdmin ? '관리자 Google 로그인' : 'Google로 로그인';
      if (!isAdmin) box.appendChild(el('p', { className: 'field-hint',
        text: 'Google 계정으로 로그인하면 사진 인식과 GPT 연동을 신청할 수 있어요.' }));
      box.appendChild(el('button', { type: 'button', className: 'btn btn-primary btn-compact', text: label,
        onClick: cloud.googleLogin, disabled: busy }));
    }
    if (remote.blocked) box.appendChild(el('strong', { text: '이 계정은 이용이 제한됐어요.' }));
    else if (!isAdmin || remote.id) {
      for (const [key, label] of Object.entries(services)) {
        const value = remote[key] || 'none';
        const canApply = !isAdmin && google && remote.id && (value === 'none' || value === 'denied');
        const status = key === 'vision' && value === 'approved' && !remote.visionReady ? '일시 중지' : labels[value];
        box.appendChild(el('div', { className: 'setting-row' }, [
          el('div', {}, [el('strong', { text: label }), el('div', { className: 'muted-text', text: status })]),
          canApply && cloudButton(value === 'denied' ? '재신청' : '신청', () => openApplication(key, remote),
            busy || (key !== 'vision' && !!state.loadError)),
        ]));
      }
    }
    if (!remote.blocked && remote.dots === 'approved' && remote.cloud === 'approved' && !isAdmin) {
      if (isTestBuild) {
        box.appendChild(el('p', { className: 'field-hint', text: 'ChatGPT는 실사용 앱 장부에 연결돼요. 실사용 앱에서 연결을 설정해 주세요.' }));
      } else {
        box.appendChild(el('div', { className: 'period-card-actions' }, [
          google && cloudButton('GPT 연결 주소 복사', copyGptAddress, busy),
          google && cloudButton('GPT 연결 방법 보기', openGptGuide, busy),
          gptDisconnectButton(busy),
        ]));
      }
    }
    box.appendChild(el('div', { className: 'period-card-actions' }, [
      cloudButton('상태 새로고침', cloud.refresh, busy),
      connected && cloudButton('로그아웃', () => openConfirmDialog('Google 계정 로그아웃',
        '이 기기에서 로그아웃할까요? 같은 Google 계정으로 다시 로그인하면 서버 기록을 불러올 수 있어요.',
        '로그아웃', cloud.disconnect, true), busy),
    ]));
    panel.appendChild(box);
  }

  function renderCloudSettings() {
    const config = cloud.snapshot();
    const title = '사진 인식 · GPT 연동';
    const panel = el('section', { className: 'panel mt-12', 'aria-label': title }, [
      el('h2', { className: 'heading-md', text: title }),
    ]);
    if (config.status) panel.appendChild(el('p', { className: 'muted-text', role: 'status', text: config.status }));
    renderApplications(panel, config);
    return panel;
  }

  function gptDisconnectButton(busy) {
    return cloudButton('GPT 연결 해제', () => openConfirmDialog('GPT 연결 해제',
      '이 계정에 연결된 모든 ChatGPT 세션을 끊을까요?', '해제', cloud.revokeDots), busy);
  }

  function copyGptAddress() {
    return copyGptText('GPT 연결 주소', `${cloud.snapshot().url}/mcp`);
  }

  async function copyGptText(label, value) {
    if (typeof bridge?.copyText === 'function') {
      bridge.copyText(label, value);
      return;
    }
    try {
      await navigator.clipboard.writeText(value);
      showToast('클립보드에 복사했어요.');
    } catch (_) {
      const text = el('textarea', { className: 'field-input', value, rows: 3, readonly: true, 'aria-label': label });
      openModal({ title: label, bodyNodes: [text], negative: '닫기' });
      text.focus();
      text.select();
    }
  }

  function openGptGuide() {
    const step = (title, ...children) => el('li', {}, [el('strong', { text: title }), ...children]);
    const line = text => el('div', { text });
    openModal({
      title: 'GPT 연결 방법',
      negative: '닫기',
      bodyNodes: [
        el('p', { text: 'ChatGPT 웹의 Business, Enterprise, Edu 워크스페이스에서 사용자 지정 MCP 서버를 연결할 수 있어요. 한 번 연결한 뒤 대화에서 족제비 가계부를 선택하면 조회·등록을 요청할 수 있어요. 등록 전에 ChatGPT가 확인을 요청할 수 있어요.' }),
        el('ol', { className: 'gpt-guide-steps' }, [
          step('연결 주소 복사', line('아래 버튼을 눌러 족제비 서버 주소를 복사해요.'),
            cloudButton('GPT 연결 주소 복사', copyGptAddress)),
          step('ChatGPT에서 플러그인 열기',
            line('브라우저에서 chatgpt.com에 로그인하고 해당 워크스페이스를 선택해요. 플러그인 → + → 사용자 지정 MCP 서버 추가로 이동해요. 메뉴가 없으면 워크스페이스 관리자에게 추가를 요청해 주세요.')),
          step('서버 정보 입력', line('이름 · 족제비 가계부'), line('서버 URL · 1단계에서 복사한 주소'),
            line('인증 · OAuth (Client ID와 Secret 입력란은 비워 두세요.)'),
            line('연결 안내를 확인한 뒤 플러그인을 만들어요.')),
          step('Google 계정으로 연결 허용',
            line('연결 화면에서 실사용 족제비 가계부 앱과 같은 Google 계정으로 계속한 뒤 허용을 눌러요.')),
          step('가계부에 요청하기',
            line('새 대화에서 @를 입력하고 족제비 가계부를 선택해요.'),
            line('“오늘 점심 국밥 11,000원 썼어”'),
            line('“지금 쓸 수 있는 돈 얼마야?”'),
            line('“이번 달 남은 고정비 알려줘”'),
            cloudButton('추천 GPT 지침 복사', () => copyGptText('추천 GPT 지침', gptInstructions))),
        ]),
      ],
    });
  }

  function detectionPermissionRow(title, granted, openSettings) {
    return el('div', { className: 'setting-row detection-permission-row' }, [
      el('span', { text: title }),
      el('span', { className: 'badge ' + (granted ? 'badge-slate' : 'badge-amber'), text: granted ? '허용됨' : '허용 필요' }),
      el('button', { type: 'button', className: 'btn btn-compact', text: '설정', 'aria-label': title + ' 설정', onClick: openSettings }),
    ]);
  }

  function renderWidgetSettings() {
    let config = { privacyMode: 'SHOW_ALL', themeStyle: 'SOLID' };
    try {
      config = { ...config, ...JSON.parse(bridge.getWidgetConfig()) };
    } catch (_) {
      // use default widget config
    }

    const privacySelect = el('select', { className: 'field-select', 'aria-label': '위젯 금액 표시 방식' }, [
      el('option', { value: 'SHOW_ALL', text: '모두 표시 (금액 · 횟수)' }),
      el('option', { value: 'COUNT_ONLY', text: '횟수만 표시 (금액 숨김)' }),
      el('option', { value: 'HIDE_ALL', text: '모두 숨김' }),
    ]);
    privacySelect.value = config.privacyMode;

    const themeSelect = el('select', { className: 'field-select', 'aria-label': '위젯 배경 스타일' }, [
      el('option', { value: 'SOLID', text: '기본 (라이트·다크 자동)' }),
      el('option', { value: 'TRANSLUCENT', text: '반투명 (배경 비침)' }),
    ]);
    themeSelect.value = config.themeStyle;

    function save(patch) {
      if (!bridge.saveWidgetConfig(JSON.stringify({ ...config, ...patch }))) {
        showToast('위젯 설정을 저장하지 못했어요.');
      }
      refreshWidgetSettings();
    }

    privacySelect.addEventListener('change', () => save({ privacyMode: privacySelect.value }));
    themeSelect.addEventListener('change', () => save({ themeStyle: themeSelect.value }));

    const canPin = typeof bridge.canPinWidget === 'function' && bridge.canPinWidget();
    return el('section', { id: 'widget-settings', className: 'panel mt-12' }, [
      el('h2', { className: 'heading-md', text: '홈 화면 위젯' }),
      el('div', { className: 'settings-stack' }, [
        canPin
          ? el('button', {
            type: 'button',
            className: 'btn btn-primary btn-full',
            text: '홈 화면에 위젯 추가',
            onClick: () => {
              if (!bridge.requestPinWidget()) {
                showToast('홈 화면 빈 곳을 길게 눌러 위젯을 추가해 주세요.');
              }
            },
          })
          : null,
        el('label', { className: 'field-group' }, [
          el('span', { className: 'field-label', text: '금액 표시 방식' }),
          privacySelect,
        ]),
        el('label', { className: 'field-group' }, [
          el('span', { className: 'field-label', text: '배경 스타일' }),
          themeSelect,
        ]),
        el('div', {
          className: 'helper-note',
          text: '기본 5×1(4×1 호환) 크기로 소비 가능 금액·횟수와 + 빠른 추가를 보여줘요. 위젯을 아래로 늘리면(5×2) 다음 고정비 일정도 함께 볼 수 있어요.',
        }),
      ]),
    ]);
  }

  function refreshWidgetSettings() {
    document.getElementById('widget-settings')?.replaceWith(renderWidgetSettings());
  }

  function openWidgetQuickAdd() {
    if (state.loadError) {
      showToast('가계부 데이터를 복구한 뒤 거래를 추가해 주세요.');
      return;
    }
    closeAllModals();
    const today = L.seoulToday();
    const period = state.ledger.periods.find((p) => p.start <= today && today <= p.end)
      || L.latestPeriod(state.ledger);
    if (!period) {
      setPage('CALENDAR');
      openPeriodDialog(null);
      showToast('먼저 첫 관리 월을 시작해 주세요.');
      return;
    }
    if (today > period.end) {
      openPeriod(period);
      openPeriodDialog(null);
      showToast('이전 관리 월이 끝났어요. 새 관리 월을 먼저 시작해 주세요.');
      return;
    }
    openPeriod(period);
    openEntryDialog(period, null, null, false, null, { focusAmount: true });
  }

  function renderAutoDetectSettings() {
    const config = JSON.parse(bridge.getAutoDetectConfig());
    const mode = el('select', { className: 'field-select', 'aria-label': '알림 표시 방식' }, [
      el('option', { value: 'OVERLAY', text: '화면 중앙 팝업' }),
      el('option', { value: 'NOTIFICATION', text: '상단 알림만' }),
      el('option', { value: 'INBOX_ONLY', text: '대기함에만 저장' }),
    ]);
    mode.value = config.displayMode;

    function save(patch) {
      if (!bridge.saveAutoDetectConfig(JSON.stringify({ ...config, ...patch }))) {
        showToast('자동 감지 설정을 저장하지 못했어요.');
      }
      refreshAutoDetectSettings();
    }

    function toggle(label, key) {
      return el('label', { className: 'checkbox-row' }, [
        el('input', { type: 'checkbox', checked: config[key], onChange: (event) => save({ [key]: event.target.checked }) }),
        el('span', { text: label }),
      ]);
    }

    mode.addEventListener('change', () => save({ displayMode: mode.value }));
    const showNotificationPermission = config.displayMode === 'NOTIFICATION' ||
      (config.displayMode === 'OVERLAY' && config.notifyWhileLocked);
    return el('section', { id: 'auto-detect-settings', className: 'panel mt-12' }, [
      el('h2', { className: 'heading-md', text: '자동 알림 감지' }),
      el('div', { className: 'settings-stack' }, [
        toggle('은행·카드·문자 알림 자동 감지', 'enabled'),
        detectionPermissionRow('알림 접근 권한', bridge.isNotificationListenerEnabled(), () => bridge.openNotificationListenerSettings()),
        el('label', { className: 'field-group' }, [
          el('span', { className: 'field-label', text: '알림 표시 방식' }),
          mode,
        ]),
        config.displayMode === 'OVERLAY'
          ? detectionPermissionRow('다른 앱 위에 표시 권한', bridge.canDrawOverlays(), () => bridge.openOverlaySettings())
          : null,
        config.displayMode !== 'INBOX_ONLY' ? toggle('잠금 중 상단 알림 받기', 'notifyWhileLocked') : null,
        showNotificationPermission
          ? detectionPermissionRow('상단 알림 권한', bridge.canShowDetectedNotifications(), () => bridge.openDetectedNotificationSettings())
          : null,
        toggle('카카오톡 금융사 알림톡 감지', 'allowKakaoAlimTalk'),
        el('div', {
          className: 'helper-note',
          text: '은행·카드·문자 앱의 알림 및 내용 미리보기가 켜져 있어야 금액을 읽을 수 있어요. 감지가 자주 끊기면 기기의 배터리 설정에서 이 앱을 ‘제한 없음’으로 바꿔 주세요.',
        }),
        el('button', {
          type: 'button', className: 'btn btn-full', text: '배터리 최적화 설정', onClick: () => bridge.openBatteryOptimizationSettings(),
        }),
        (isTestBuild || isAdmin)
          ? el('button', {
            type: 'button', className: 'btn btn-full', text: '테스트 팝업 띄우기', onClick: () => bridge.showTestDetectedPopup(),
          })
          : null,
      ]),
    ]);
  }

  function refreshAutoDetectSettings() {
    document.getElementById('auto-detect-settings')?.replaceWith(renderAutoDetectSettings());
  }

  function refreshDetectedInbox() {
    const entries = JSON.parse(bridge.getPendingDetectedEntries());
    els.detectedInboxBtn.textContent = '미등록 알림 ' + entries.length + '건';
    els.detectedInboxSlot.classList.toggle('hidden', entries.length === 0);
    const list = state.modalStack.map((card) => card.querySelector('.detected-entry-list')).find(Boolean);
    if (!list) return;
    const receivedTime = new Intl.DateTimeFormat('ko-KR', {
      timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
    });
    list.replaceChildren(...entries.map((draft) => el('article', { className: 'detected-entry' }, [
      el('div', { className: 'detected-entry-heading' }, [
        el('strong', { text: draft.institution }),
        el('span', {
          className: 'badge ' + (draft.direction === 'UNKNOWN' ? 'badge-amber' : 'badge-rose'),
          text: { EXPENSE: '지출 추정', INCOME: '수입 추정' }[draft.direction] || '유형 확인 필요',
        }),
      ]),
      el('strong', { className: 'detected-entry-amount', text: L.money(draft.amount) }),
      draft.merchant ? el('div', { text: draft.merchant }) : null,
      el('time', { className: 'detected-entry-time', text: '수신 ' + receivedTime.format(draft.receivedAt) }),
      el('details', { className: 'detected-entry-source' }, [
        el('summary', { text: '알림 원문' }),
        el('div', { className: 'detected-entry-raw', text: draft.rawText }),
      ]),
      el('div', { className: 'detected-entry-actions' }, [
        el('button', { type: 'button', className: 'btn btn-primary', text: '등록', onClick: () => openDetectedDraft(draft) }),
        el('button', {
          type: 'button', className: 'btn', text: '무시',
          onClick: () => {
            if (!bridge.dismissDetectedEntry(draft.id)) showToast('감지 건을 삭제하지 못했어요.');
            refreshDetectedInbox();
          },
        }),
      ]),
    ])));
    if (entries.length === 0) {
      list.appendChild(el('div', { className: 'modal-message', text: '미등록 알림이 없어요.' }));
    }
  }

  function openDetectedInbox() {
    openModal({
      title: '감지 대기함', bodyNodes: [el('div', { className: 'detected-entry-list' })],
      positive: null, negative: null,
    });
    refreshDetectedInbox();
  }

  function openDetectedDraft(draft) {
    if (state.loadError) {
      showToast('가계부 데이터를 복구한 뒤 감지 대기함에서 등록해 주세요.');
      return;
    }
    if (state.ledger.periods.some((period) => period.entries.some((entry) => entry.id === draft.id))) {
      if (!bridge.dismissDetectedEntry(draft.id)) showToast('이미 등록된 알림이에요.');
      refreshDetectedInbox();
      return;
    }
    const period = state.ledger.periods.find((p) => p.start <= draft.date && draft.date <= p.end);
    if (!period) {
      showToast(draft.date + '에 해당하는 관리 월이 없어요. 알림은 감지 대기함에 남겨 뒀어요.');
      return;
    }
    if (state.modalStack.some((card) => card.dataset.detectedId === draft.id)) return;
    openPeriod(period);
    openEntryDialog(period, draft.date, null, false, draft);
  }

  // Export & Import
  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('파일을 저장했어요.');
  }

  function exportJsonFile() {
    try {
      const filename = `jokjebi-${L.seoulToday()}.json`;
      const text = F.encodeBackup(state.ledger);
      if (isAndroidApp) {
        bridge.exportJson(filename, text);
      } else {
        downloadBlob(new Blob([text], { type: 'application/json;charset=utf-8' }), filename);
      }
    } catch (_) {
      showToast('파일을 만들지 못했어요.');
    }
  }

  function requestExcelExport(period) {
    const today = L.seoulToday();
    const futureCount = period.entries.filter((e) => e.date > today).length;
    if (futureCount === 0) {
      exportExcelFile(period, true, today);
      return;
    }

    const includeFutureCheck = el('input', { type: 'checkbox', checked: true });
    openModal({
      title: '엑셀 내보내기',
      bodyNodes: [
        el('div', { className: 'modal-note', text: `${L.monthLabel(period.month)} · ${period.title}` }),
        el('div', {
          className: 'modal-message',
          text: `아직 지나지 않은 미래 예정 거래가 ${futureCount}건 있어요.`,
        }),
        el('label', { className: 'checkbox-row' }, [
          includeFutureCheck,
          el('span', { text: "미래 예정 거래 포함 (구분에 '(예정)' 표시)" }),
        ]),
        el('div', {
          className: 'field-hint',
          text: `체크를 해제하면 오늘(${L.shortDate(today)})까지 발생한 거래만 내보내요.`,
        }),
      ],
      positive: '내보내기',
      onPositive: () => {
        exportExcelFile(period, includeFutureCheck.checked, today);
      },
    });
  }

  function exportExcelFile(period, includeFuture, today) {
    try {
      const filename = `jokjebi-${period.month}.xlsx`;
      const useFuture = includeFuture !== undefined ? Boolean(includeFuture) : true;
      const refToday = today || L.seoulToday();
      if (isAndroidApp) {
        bridge.exportExcel(filename, period.id, useFuture, refToday);
      } else {
        const bytes = F.buildExcelBytes(period, { includeFuture: useFuture, today: refToday });
        downloadBlob(new Blob([bytes], { type: F.XLSX_MIME }), filename);
      }
    } catch (_) {
      showToast('파일을 만들지 못했어요.');
    }
  }

  function triggerBackupImport() {
    if (isAndroidApp) {
      bridge.openBackup();
      return;
    }
    els.backupInput.value = '';
    els.backupInput.click();
  }

  function handleBackupText(rawText) {
    let parsed;
    try {
      parsed = F.decodeBackup(rawText);
    } catch (_) {
      global.JokjebiLogger?.event('backup.restore');
      showToast('가계부 JSON 백업을 읽지 못했어요.');
      return;
    }
    openConfirmDialog(
      '백업 파일 불러오기',
      cloud?.snapshot().syncEnabled
        ? '현재 기록을 백업 내용으로 바꾸고 서버에 저장된 장부에도 적용할까요?'
        : '현재 저장된 기록을 선택한 백업 파일의 내용으로 바꿀까요?',
      '불러오기',
      () =>
        perform(() => {
          saveLedgerToStorage(parsed);
          cloud?.record(state.ledger, parsed);
          state.ledger = parsed;
          state.loadError = null;
          state.selected = L.latestPeriod(parsed)?.id || null;
          state.showAllPeriods = false;
          state.expanded = null;
          state.activeEntryId = null;
          state.page = 'CALENDAR';
          render();
          showToast('백업을 불러왔어요.');
        })
    );
  }

  els.backupInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    if (file.size > 32 * 1024 * 1024) {
      showToast('가계부 JSON 백업을 읽지 못했어요.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => handleBackupText(String(reader.result || ''));
    reader.onerror = () => showToast('가계부 JSON 백업을 읽지 못했어요.');
    reader.readAsText(file, 'utf-8');
  });

  // Modal Engine
  const modalCloseHandlers = new WeakMap();

  function clearChildren(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  const modalReturnFocus = new WeakMap();
  const FOCUSABLE_SELECTOR = 'button:not([disabled]):not([tabindex="-1"]), [href]:not([tabindex="-1"]), input:not([disabled]):not([type="hidden"]):not([tabindex="-1"]), select:not([disabled]):not([tabindex="-1"]), textarea:not([disabled]):not([tabindex="-1"]), [tabindex]:not([tabindex="-1"])';

  function setBackgroundInert(inert) {
    if (els.app) {
      els.app.inert = inert;
      els.app.setAttribute('aria-hidden', String(inert));
    }
    if (els.backupInput) {
      els.backupInput.inert = inert;
      els.backupInput.tabIndex = inert ? -1 : 0;
    }
  }

  function focusModalCard(modalEl) {
    const first = modalEl.querySelector('input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])');
    (first || modalEl).focus();
  }

  function closeAllModals() {
    const cards = state.modalStack.splice(0).reverse();
    const opener = cards.length ? modalReturnFocus.get(cards[cards.length - 1]) : null;
    clearChildren(els.modalRoot);
    els.modalRoot.classList.add('hidden');
    els.modalRoot.setAttribute('aria-hidden', 'true');
    setBackgroundInert(false);
    cards.forEach((card) => modalCloseHandlers.get(card)?.());
    if (opener && opener.isConnected && typeof opener.focus === 'function') opener.focus();
    cloud?.schedule();
  }

  function pushModal(modalEl) {
    if (document.activeElement && document.activeElement !== document.body) {
      modalReturnFocus.set(modalEl, document.activeElement);
    }
    state.modalStack.push(modalEl);
    clearChildren(els.modalRoot);
    els.modalRoot.appendChild(modalEl);
    els.modalRoot.classList.remove('hidden');
    els.modalRoot.setAttribute('aria-hidden', 'false');
    setBackgroundInert(true);
    focusModalCard(modalEl);
  }

  function popModal() {
    const card = state.modalStack.pop();
    const opener = card ? modalReturnFocus.get(card) : null;
    clearChildren(els.modalRoot);
    if (state.modalStack.length === 0) {
      els.modalRoot.classList.add('hidden');
      els.modalRoot.setAttribute('aria-hidden', 'true');
      setBackgroundInert(false);
      cloud?.schedule();
    } else {
      const nextCard = state.modalStack[state.modalStack.length - 1];
      els.modalRoot.appendChild(nextCard);
      focusModalCard(nextCard);
    }
    modalCloseHandlers.get(card)?.();
    if (state.modalStack.length === 0 && opener && opener.isConnected && typeof opener.focus === 'function') {
      opener.focus();
    }
  }

  els.modalRoot.addEventListener('keydown', (e) => {
    const activeCard = state.modalStack[state.modalStack.length - 1];
    if (!activeCard) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      popModal();
      return;
    }
    if (e.key !== 'Tab') return;
    const focusables = Array.from(activeCard.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
      (node) => node.offsetParent !== null && !node.closest('.hidden')
    );
    if (!focusables.length) {
      e.preventDefault();
      activeCard.focus();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey) {
      if (document.activeElement === first || !activeCard.contains(document.activeElement)) {
        e.preventDefault();
        last.focus();
      }
    } else if (document.activeElement === last || !activeCard.contains(document.activeElement)) {
      e.preventDefault();
      first.focus();
    }
  });

  let backdropDown = false;
  els.modalRoot.addEventListener('pointerdown', (e) => {
    backdropDown = e.target === els.modalRoot;
  });
  els.modalRoot.addEventListener('click', (e) => {
    if (backdropDown && e.target === els.modalRoot) popModal();
    backdropDown = false;
  });

  function openModal({
    title,
    bodyNodes,
    positive = '저장',
    positiveDanger = false,
    negative = '취소',
    neutral = null,
    positiveDisabled = false,
    keepOpenOnPositive = false,
    onPositive,
    onClose,
  }) {
    const titleId = `modal-title-${L.newId()}`;
    const card = el('div', {
      className: 'modal-card',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': titleId,
      tabindex: '-1',
    });
    card.appendChild(
      el('div', { className: 'modal-header' }, [
        el('h2', { id: titleId, className: 'modal-title', text: title }),
        el('button', {
          type: 'button',
          className: 'modal-close-btn',
          'aria-label': '닫기',
          text: '✕',
          onClick: popModal,
        }),
      ])
    );
    const body = el('div', { className: 'modal-body' }, bodyNodes);
    card.appendChild(body);

    const actions = el('div', { className: 'modal-actions' });
    if (neutral) {
      actions.appendChild(
        el('button', {
          type: 'button',
          className: `modal-action-btn ${neutral.danger ? 'modal-action-danger' : 'modal-action-neutral'} modal-actions-spacer`,
          text: neutral.label,
          onClick: () => {
            if (!neutral.keepOpen) popModal();
            neutral.action();
          },
        })
      );
    }
    if (negative) {
      actions.appendChild(
        el('button', {
          type: 'button',
          className: 'modal-action-btn modal-action-negative',
          text: negative,
          onClick: popModal,
        })
      );
    }
    if (positive && onPositive) {
      actions.appendChild(
        el('button', {
          type: 'button',
          className: `modal-action-btn ${positiveDanger ? 'modal-action-danger' : 'modal-action-positive'}`,
          text: positive,
          disabled: positiveDisabled,
          onClick: () => {
            try {
              const shouldClose = onPositive();
              if (!keepOpenOnPositive && shouldClose !== false) popModal();
            } catch (err) {
              showToast(err && err.message ? err.message : '입력 값을 확인해 주세요.');
            }
          },
        })
      );
    }
    card.appendChild(actions);
    if (onClose) modalCloseHandlers.set(card, onClose);
    pushModal(card);
    return card;
  }

  function openConfirmDialog(title, message, positiveLabel, onConfirm, danger) {
    openModal({
      title,
      bodyNodes: [el('div', { className: 'modal-message', text: message })],
      positive: positiveLabel,
      positiveDanger: Boolean(danger),
      onPositive: onConfirm,
    });
  }

  function openOptionPicker(title, options, currentIdx, clearLabel, onSelect) {
    const list = el('div', { className: 'option-list' });
    options.forEach((label, idx) => {
      list.appendChild(
        el('button', {
          type: 'button',
          className: `option-item${idx === currentIdx ? ' selected' : ''}`,
          text: label,
          onClick: () => {
            popModal();
            onSelect(idx);
          },
        })
      );
    });
    openModal({
      title,
      bodyNodes: [list],
      positive: null,
      neutral: clearLabel
        ? {
            label: clearLabel,
            action: () => onSelect(-1),
          }
        : null,
    });
  }

  function openYearMonthPicker(initialYm, onSelect) {
    const parsed = L.parseYearMonth(initialYm);
    const yearInput = el('input', {
      type: 'number',
      className: 'field-input',
      min: 1900,
      max: 9999,
      value: parsed.y,
    });
    const monthSelect = el('select', { className: 'field-select' });
    for (let m = 1; m <= 12; m++) {
      const opt = el('option', { value: m, text: `${m}월` });
      if (m === parsed.m) opt.selected = true;
      monthSelect.appendChild(opt);
    }
    openModal({
      title: '관리 연월',
      bodyNodes: [
        el('div', { className: 'ym-grid' }, [
          el('div', { className: 'field-group' }, [
            el('label', { className: 'field-label', text: '연도' }),
            yearInput,
          ]),
          el('div', { className: 'field-group' }, [
            el('label', { className: 'field-label', text: '월' }),
            monthSelect,
          ]),
        ]),
      ],
      positive: '선택',
      onPositive: () => {
        const y = Number(yearInput.value);
        const m = Number(monthSelect.value);
        if (!Number.isInteger(y) || y < 1900 || y > 9999) {
          throw new Error('올바른 연도를 입력해 주세요.');
        }
        onSelect(L.formatYearMonth(y, m));
      },
    });
  }

  function openDayOfMonthPicker(initialDay, onSelect) {
    const grid = el('div', { className: 'day-grid' });
    for (let d = 1; d <= 31; d++) {
      grid.appendChild(
        el('button', {
          type: 'button',
          className: `day-cell-btn${d === initialDay ? ' selected' : ''}`,
          text: String(d),
          onClick: () => {
            popModal();
            onSelect(d);
          },
        })
      );
    }
    openModal({
      title: '매월 예정일',
      bodyNodes: [grid],
      positive: null,
    });
  }

  function fieldGroup(label, inputEl, extraNode) {
    const control = inputEl?.matches?.('input, select, textarea, button')
      ? inputEl
      : inputEl?.querySelector?.('.amount-input-field, input, select, textarea, button');
    if (control && !control.id) control.id = `field-${L.newId()}`;
    return el('div', { className: 'field-group' }, [
      el('label', { className: 'field-label', text: label, for: control?.id || null }),
      inputEl,
      extraNode || null,
    ]);
  }

  function createAmountInput({ value, placeholder, allowNegative = false, selectOnFocus = false }) {
    const input = el('input', {
      id: L.newId(), type: 'text', inputmode: 'numeric', autocomplete: 'off',
      className: 'field-input amount-input-field', placeholder,
    });
    const hint = el('span', { className: 'amount-korean-hint', 'aria-live': 'polite' });
    let formatted = '';
    const sign = allowNegative ? el('button', {
      type: 'button',
      className: 'amount-sign-btn',
      text: '±',
      'aria-label': '음수 입력',
      onClick: () => {
        setValue(formatted.startsWith('-') ? formatted.slice(1) : `-${formatted}`);
        input.focus();
      },
    }) : null;
    const box = el('div', { className: 'amount-input-box' }, [sign, input, hint]);

    function write(display, amount) {
      formatted = display;
      if (input.value !== display) input.value = display;
      hint.textContent = L.formatKoreanAmount(amount);
      sign?.setAttribute('aria-pressed', String(display.startsWith('-')));
    }

    function setValue(value) {
      const raw = String(value ?? '');
      const compact = raw.replace(/,/g, '');
      if (!compact || (allowNegative && compact === '-')) {
        write(compact, 0);
        return;
      }
      const amount = Number(compact);
      if (!/^-?\d+$/.test(compact) || !L.isIntInRange(amount, allowNegative ? -L.MAX_AMOUNT : 0, L.MAX_AMOUNT)) {
        write(raw, 0);
        return;
      }
      write(`${compact.startsWith('-') ? '-' : ''}${Math.abs(amount).toLocaleString('ko-KR')}`, amount);
    }

    function formatInput(event) {
      if (event.isComposing) return;
      const normalize = (text) => text.normalize('NFKC');
      const raw = normalize(input.value).trimStart();
      const digits = raw.replace(/\D/g, '');
      const beforeCaret = normalize(input.value.slice(0, input.selectionStart)).replace(/\D/g, '').length;
      const negative = allowNegative && /^[-−–]/.test(raw);
      const previous = formatted;
      const overflow = digits.length > String(L.MAX_AMOUNT).length;
      if (overflow) input.value = previous;
      else setValue(`${negative ? '-' : ''}${digits}`);

      let remaining = overflow ? Math.max(0, beforeCaret - 1) : beforeCaret;
      let caret = formatted.startsWith('-') ? 1 : 0;
      for (; caret < formatted.length && remaining > 0; caret++) {
        if (/\d/.test(formatted[caret])) remaining--;
      }
      if (event.inputType === 'deleteContentForward' && formatted === previous && formatted[caret] === ',') caret++;
      input.setSelectionRange(caret, caret);
    }

    input.addEventListener('input', formatInput);
    input.addEventListener('compositionend', formatInput);
    if (selectOnFocus) input.addEventListener('focus', () => input.select());
    setValue(value);
    return { box, input, setValue };
  }

  function parseSignedInt(raw, errMsg) {
    const trimmed = String(raw || '').trim().replace(/,/g, '');
    if (!/^-?\d+$/.test(trimmed)) throw new Error(errMsg);
    const val = Number(trimmed);
    if (!Number.isSafeInteger(val)) throw new Error(errMsg);
    return val;
  }

  function parsePositiveAmount(raw) {
    const trimmed = String(raw || '').trim().replace(/,/g, '');
    if (!/^\d+$/.test(trimmed)) throw new Error('1원 이상인 금액을 입력해 주세요.');
    const val = Number(trimmed);
    if (!L.isIntInRange(val, 1, L.MAX_AMOUNT)) throw new Error('1원 이상인 금액을 입력해 주세요.');
    return val;
  }

  function batchButton(mode) {
    return el('button', {
      type: 'button', className: 'btn btn-compact', text: '사진 등록', disabled: Boolean(state.loadError),
      onClick: () => openBatchImport(mode),
    });
  }

  function batchField(label, control) {
    return el('label', { className: 'batch-field' }, [el('span', { className: 'field-label', text: label }), control]);
  }

  function batchSelect(options, value, onChange) {
    const select = el('select', { className: 'field-input', onChange }, options.map(([key, label]) =>
      el('option', { value: key, text: label })
    ));
    select.value = value;
    return select;
  }

  async function copyBatchPrompt(prompt, textarea) {
    if (supportsImageImport) {
      bridge.copyBatchPrompt(prompt);
      return;
    }
    try {
      await navigator.clipboard.writeText(prompt);
    } catch (_) {
      const copy = el('textarea', {
        className: 'batch-copy-buffer', value: prompt, readonly: true, 'aria-label': '복사용 AI 프롬프트',
      });
      textarea.after(copy);
      copy.select();
      const success = document.execCommand('copy');
      if (!success) {
        copy.className = 'field-input batch-textarea';
        showToast('프롬프트를 직접 복사해 주세요.');
        return;
      }
      copy.remove();
    }
    showToast('AI 프롬프트를 복사했어요.');
  }

  function openBatchImport(initialMode, shared = false) {
    if (state.loadError) {
      showToast('백업 파일을 불러온 뒤 기록을 저장할 수 있어요.');
      return;
    }
    if (batchDialog) {
      if (shared) {
        while (batchDialog.card !== state.modalStack.at(-1)) popModal();
        batchDialog.showImages();
      }
      return;
    }

    let tab = supportsImageImport ? 'image' : 'text';
    const mode = batchSelect([[B.ENTRIES, '거래 내역'], [B.RULES, '고정비 일정']], initialMode, () => refresh());
    const textInput = el('textarea', {
      className: 'field-input batch-textarea', placeholder: 'AI 결과 붙여넣기', 'aria-label': 'AI 결과 붙여넣기',
      onPaste: () => setTimeout(() => {
        if (textInput.value.trim() && dialog.card === state.modalStack.at(-1)) preview();
      }, 0),
    });
    const textError = el('div', { className: 'batch-error', role: 'status' });
    const imageError = el('div', { className: 'batch-error', role: 'status' });
    const imageStatus = el('div', { className: 'field-hint', role: 'status' });
    const keyHint = el('p', { className: 'field-hint' });
    const thumbnails = el('div', { className: 'batch-thumbnails' });
    const imageTab = el('button', { type: 'button', className: 'btn', text: '캡처 자동 인식', onClick: () => { tab = 'image'; refresh(); } });
    const textTab = el('button', { type: 'button', className: 'btn', text: '결과 붙여넣기', onClick: () => { tab = 'text'; refresh(); } });
    const pick = el('button', { type: 'button', className: 'btn', text: '갤러리에서 선택', onClick: () => bridge.pickBatchImages() });
    const imagePanel = el('div', { className: 'batch-panel' }, [
      el('p', { className: 'field-hint', text: '갤러리에서 최대 5장을 선택하거나 다른 앱의 공유 메뉴에서 보내세요.' }),
      el('div', { className: 'batch-actions' }, [pick]),
      thumbnails, imageStatus, keyHint, imageError,
    ]);
    const textPanel = el('div', { className: 'batch-panel' }, [
      el('p', { className: 'field-hint', text: 'AI에 캡처와 프롬프트를 보내고, 받은 결과를 아래에 붙여넣으세요.' }),
      el('button', {
        type: 'button', className: 'btn', text: 'AI 프롬프트 복사',
        onClick: () => copyBatchPrompt(B.prompt(mode.value, L.seoulToday()), textInput),
      }),
      textInput, textError,
    ]);

    function preview() {
      try {
        const rows = B.parse(textInput.value, mode.value, state.ledger);
        textError.textContent = '';
        openBatchReview(mode.value, rows);
      } catch (err) {
        textError.textContent = err.message;
      }
    }

    function requestAnalysis() {
      const { items, revision } = batchImages;
      const chosenMode = mode.value;
      openConfirmDialog('Gemini로 이미지 보내기',
        managed ? `사진 ${items.length}장을 가계부 서버를 거쳐 Google Gemini로 전송할까요? 계좌번호 등 민감한 정보가 없는지 확인해 주세요. 인식 요청 1회가 차감돼요.` :
        `사진 ${items.length}장을 Google Gemini로 보내 인식할까요? 사진에 계좌번호 등 민감한 정보가 있는지 확인해 주세요. API 사용량에 따라 요금이 발생할 수 있어요.`,
        '전송하고 인식', () => {
          if (revision !== batchImages.revision || batchRequest) {
            showToast('선택한 사진을 확인한 뒤 다시 시도해 주세요.');
            return;
          }
          const id = ++batchRequestId;
          batchRequest = { id, dialog, mode: chosenMode, revision };
          imageError.textContent = '';
          refresh();
          bridge.analyzeBatchImages(id, revision, B.prompt(chosenMode, L.seoulToday()), JSON.stringify(B.schema(chosenMode)));
        });
    }

    function renderImages() {
      thumbnails.replaceChildren(...batchImages.items.map(({ id, thumbnail }, index) => {
        const label = `사진 ${index + 1}`;
        const image = el('img', { className: thumbnail ? '' : 'hidden', src: thumbnail || null, alt: '', dataset: { batchImageId: id } });
        const expand = el('button', {
          type: 'button', className: 'batch-thumbnail-open', 'aria-label': `${label} 확대 보기`,
          onClick: () => openBatchImagePreview(id, label, expand),
        }, [label, image]);
        return el('div', { className: 'batch-thumbnail' }, [
          expand,
          el('button', {
            type: 'button', className: 'batch-thumbnail-remove', 'aria-label': `${label} 삭제`, text: '×',
            onClick: () => bridge.removeBatchImage(id),
          }),
        ]);
      }));
    }

    function refresh() {
      const image = tab === 'image';
      const busy = Boolean(batchRequest);
      const snapshot = cloud?.snapshot();
      const remote = snapshot?.remote;
      const hasKey = remote?.vision === 'approved' && remote.visionReady && !remote.blocked && !remote.maintenance;
      keyHint.textContent = isAdmin
        ? (!snapshot?.connected
          ? '설정에서 [관리자 계정 즉시 연결] 후 사진 인식을 사용할 수 있어요.'
          : '관리자 운영 → 설정에서 Gemini API 키를 등록하고 사진 인식을 켜 주세요.')
        : remote?.vision === 'approved' ? '사진 인식을 잠시 이용할 수 없어요. 결과 붙여넣기는 가능해요.'
        : '설정에서 사진 인식을 신청하고 승인 상태를 확인해 주세요.';
      textError.textContent = '';
      imageTab.setAttribute('aria-pressed', String(image));
      textTab.setAttribute('aria-pressed', String(!image));
      imagePanel.classList.toggle('hidden', !image);
      textPanel.classList.toggle('hidden', image);
      pick.disabled = busy;
      thumbnails.querySelectorAll('.batch-thumbnail-remove').forEach((button) => { button.disabled = busy; });
      mode.disabled = busy && image;
      textTab.disabled = busy && image;
      const count = batchImages.items.length;
      imageStatus.textContent = busy ? 'Gemini가 사진을 읽고 있어요…' : count ? `사진 ${count}장 선택됨` : '선택된 사진이 없어요.';
      keyHint.classList.toggle('hidden', hasKey);
      action.textContent = image ? '사진 인식' : '검수 목록 보기';
      action.disabled = image && (busy || !count || !hasKey);
    }

    const card = openModal({
      title: '사진 등록',
      bodyNodes: [
        batchField('등록할 유형', mode),
        supportsImageImport ? el('div', { className: 'batch-tabs' }, [imageTab, textTab]) : null,
        supportsImageImport ? imagePanel : null,
        textPanel,
      ],
      positive: '검수 목록 보기', negative: '닫기', keepOpenOnPositive: true,
      onPositive: () => tab === 'image' ? requestAnalysis() : preview(),
      onClose: () => {
        batchDialog = null;
        if (!batchRequest) clearBatchImages();
      },
    });
    const action = card.querySelector('.modal-action-positive');
    const dialog = { card, refresh, renderImages, imageError, showImages() { tab = 'image'; } };
    batchDialog = dialog;
    renderImages();
    refresh();
  }

  function clearBatchImages() {
    batchImages.items = [];
    if (supportsImageImport) bridge.clearBatchImages(batchImages.revision);
  }

  function openBatchImagePreview(id, label, trigger) {
    const image = el('img', { className: 'batch-lightbox-image hidden', alt: `${label} 확대 이미지` });
    const status = el('p', { className: 'batch-lightbox-status', role: 'status', text: '사진을 불러오고 있어요…' });
    const card = openModal({
      title: `${label} 미리보기`,
      bodyNodes: [status, image],
      negative: null,
      onClose: () => {
        batchImagePreview = null;
        trigger.focus();
      },
    });
    card.classList.add('batch-lightbox');
    card.querySelector('.modal-close-btn').focus();
    batchImagePreview = { id, image, status };
    bridge.getBatchImagePreview(id);
  }

  function openBatchReview(mode, rows) {
    const ruleMode = mode === B.RULES;
    const targetPeriod = ruleMode ? getSyncTargetPeriod() : null;
    const syncPeriods = targetPeriod ? L.ruleSyncPeriods(state.ledger, targetPeriod.id) : [];
    const applyCurrent = el('input', { type: 'checkbox', checked: Boolean(targetPeriod) });
    let checks = B.review(rows, mode, state.ledger);
    const controls = rows.map((row, index) => {
      const select = el('input', { type: 'checkbox', onChange: () => { row.selected = select.checked; refresh(); } });
      const badges = el('div', { className: 'batch-badges', role: 'status' });
      function edit(key, value) {
        const wasDuplicate = checks[index].duplicate;
        row[key] = value;
        if (row.selected === true && !wasDuplicate && B.review(rows, mode, state.ledger)[index].duplicate) row.selected = null;
        refresh();
      }
      function input(label, key, attributes) {
        return batchField(label, el('input', {
          className: 'field-input', type: 'text', value: row[key], ...attributes,
          onInput: (event) => edit(key, event.target.value),
        }));
      }
      function toggle(label, key) {
        const check = el('input', { type: 'checkbox', checked: row[key], onChange: () => edit(key, check.checked) });
        return el('label', { className: 'checkbox-row', dataset: { batchOption: key } }, [check, el('span', { text: label })]);
      }
      const kind = batchSelect([['', '선택'], [L.Kind.EXPENSE, '지출'], [L.Kind.INCOME, '수입']], row.kind,
        (event) => edit('kind', event.target.value));
      const amount = createAmountInput({ value: row.amount });
      amount.input.addEventListener('input', () => edit('amount', amount.input.value));
      const account = input('계좌·카드', 'account');
      const notify = ruleMode ? toggle('고정비 알림', 'notify') : null;
      const card = el('section', { className: 'batch-review-row' }, [
        el('label', { className: 'checkbox-row' }, [select, el('span', { text: `${index + 1}번 항목 등록` })]),
        badges,
        input(ruleMode ? '일정 이름' : '거래 이름', 'name'),
        ruleMode ? null : input('날짜', 'date', { type: 'date', min: L.FIRST_DATE, max: L.LAST_DATE }),
        el('div', { className: 'batch-fields' }, [
          ruleMode ? input('매월 예정일 (1~31)', 'day', { type: 'number', min: 1, max: 31, inputmode: 'numeric' }) : null,
          batchField('거래 유형', kind),
          ruleMode ? null : account,
        ]),
        batchField('금액 (원)', amount.box),
        ruleMode ? account : null,
        ruleMode ? batchField('주말·공휴일 처리', batchSelect(Object.values(L.HolidayShift)
          .filter((value) => typeof value === 'string').map((value) => [value, L.HolidayShift.label(value)]),
          row.holidayShift, (event) => edit('holidayShift', event.target.value))) : null,
        ruleMode ? toggle('금액 변동 (미확정)', 'variable') : null,
        notify,
      ]);
      return { card, select, badges, notify };
    });

    function refresh() {
      checks = B.review(rows, mode, state.ledger);
      checks.forEach((check, index) => {
        const { card, select, badges, notify } = controls[index];
        select.checked = check.selected;
        select.disabled = !check.enabled;
        card.classList.toggle('batch-review-low', rows[index].low);
        if (notify) notify.classList.toggle('hidden', rows[index].kind !== L.Kind.EXPENSE);
        const notices = [];
        if (check.noPeriod) notices.push(['관리 월 없음', 'batch-error']);
        if (check.invalid) notices.push(['필수 항목을 확인해 주세요', 'batch-error']);
        if (rows[index].low) notices.push(['인식 불확실', 'badge badge-amber']);
        if (check.duplicate) {
          const label = check.existingDuplicate
            ? (ruleMode ? '이미 등록된 고정비와 유사' : '이미 등록된 내역과 유사')
            : '이번 목록에 유사한 항목 있음';
          notices.push([label, 'badge batch-duplicate']);
        }
        if (check.period) notices.push([L.monthLabel(check.period.month), 'badge badge-slate']);
        const signature = JSON.stringify(notices);
        if (badges.dataset.notices !== signature) {
          badges.dataset.notices = signature;
          badges.replaceChildren(...notices.map(([text, className]) => el('span', { className, text })));
        }
      });
      const count = checks.filter((check) => check.selected).length;
      action.textContent = `선택한 ${count}건 등록`;
      action.disabled = count === 0;
    }

    const card = openModal({
      title: ruleMode ? '고정비 일정 검수' : '거래 내역 검수',
      bodyNodes: [
        targetPeriod ? el('label', { className: 'checkbox-row' }, [applyCurrent,
          el('span', { text: `${ruleSyncPeriodLabel(syncPeriods)}의 예정 거래에도 바로 반영` }),
        ]) : null,
        ...controls.map((control) => control.card),
      ],
      positive: '등록', negative: '돌아가기', keepOpenOnPositive: true,
      onPositive: () => {
        const periodId = applyCurrent.checked ? targetPeriod?.id : null;
        if (periodId && !state.ledger.periods.some((period) => period.id === periodId)) throw new Error('반영할 관리 월을 다시 선택해 주세요.');
        const result = B.save(state.ledger, rows, mode, L.seoulToday(), periodId);
        if (!result.count) { refresh(); return; }
        commit(result.ledger);
        popModal();
        if (batchDialog && batchDialog.card === state.modalStack.at(-1)) popModal();
        showToast(`${result.count}건을 등록했어요.`);
      },
    });
    const action = card.querySelector('.modal-action-positive');
    refresh();
  }

  // Dialogs
  function openPeriodDialog(existing, prefilledStart) {
    const today = L.seoulToday();
    const existingIdx = existing ? state.ledger.periods.findIndex((p) => p.id === existing.id) : -1;
    const prevPeriod = existingIdx > 0 ? state.ledger.periods[existingIdx - 1] : null;
    const nextPeriod = existingIdx >= 0 && existingIdx + 1 < state.ledger.periods.length
      ? state.ledger.periods[existingIdx + 1]
      : null;

    const minStart = prevPeriod ? L.addDays(prevPeriod.end, 1) : L.FIRST_DATE;
    const maxEnd = nextPeriod ? L.addDays(nextPeriod.start, -1) : L.LAST_DATE;

    let start;
    if (existing) {
      start = existing.start;
    } else if (prefilledStart) {
      start = L.clampDate(prefilledStart, L.FIRST_DATE, L.LAST_DATE);
    } else {
      const candidate = L.clampDate(today, L.FIRST_DATE, L.LAST_DATE);
      if (!state.ledger.periods.some((p) => p.start === candidate)) {
        start = candidate;
      } else {
        const latest = L.latestPeriod(state.ledger);
        start = latest ? L.clampDate(L.addDays(latest.end, 1), L.FIRST_DATE, L.LAST_DATE) : candidate;
      }
    }

    let end = existing ? existing.end : L.defaultPeriodEnd(start);

    function suggestedMonth(dateIso) {
      const { d } = L.parseDateParts(dateIso);
      const month = L.yearMonthFromDate(dateIso);
      return d + 7 > L.daysInMonth(month) && d >= 25 ? L.nextYearMonth(month) : month;
    }

    let month = existing ? existing.month : suggestedMonth(start);
    let monthPicked = Boolean(existing);
    let defaultCarry = existing ? existing.carry : L.carryFor(state.ledger, start, today);

    const carryInput = createAmountInput({ value: defaultCarry, allowNegative: true, selectOnFocus: true });

    const startInput = el('input', {
      type: 'date',
      className: 'field-input',
      value: start,
      min: existing ? minStart : L.FIRST_DATE,
      max: existing ? maxEnd : L.LAST_DATE,
    });

    function refreshDefaultCarry(newStart) {
      if (existing) return;
      try {
        const revised = L.carryFor(state.ledger, newStart, today);
        if (carryInput.input.value.replace(/,/g, '') === String(defaultCarry)) {
          carryInput.setValue(revised);
        }
        defaultCarry = revised;
      } catch (_) {
        // ignore
      }
    }

    // Item 8: When creating a new period, selecting 관리 연월 sets start date to 1st of that month
    const monthBtn = el('button', {
      type: 'button',
      className: 'btn choice-btn',
      text: L.monthLabel(month),
      onClick: () =>
        openYearMonthPicker(month, (picked) => {
          month = picked;
          monthPicked = true;
          monthBtn.textContent = L.monthLabel(month);
          if (!existing) {
            const firstOfMonth = `${month}-01`;
            start = L.clampDate(firstOfMonth, L.FIRST_DATE, L.LAST_DATE);
            startInput.value = start;
            refreshDefaultCarry(start);
          }
        }),
    });

    const titleInput = el('input', {
      type: 'text',
      className: 'field-input',
      value: existing ? existing.title : '',
      placeholder: '예: 12월 생활비',
    });

    let endInput = null;
    let daysPill = null;
    let syncCarryCheck = null;
    let syncCarryRow = null;

    function updatePeriodMeta() {
      if (!existing || !daysPill) return;
      try {
        const count = L.daysBetween(start, end) + 1;
        daysPill.textContent = count > 0 ? `총 ${count}일 (${L.shortDate(start)} ~ ${L.shortDate(end)})` : '종료일은 시작일 이후여야 해요.';
      } catch (_) {
        daysPill.textContent = '';
      }
    }

    startInput.addEventListener('change', () => {
      if (!startInput.value) return;
      start = startInput.value;
      if (!monthPicked && !existing) {
        month = suggestedMonth(start);
        monthBtn.textContent = L.monthLabel(month);
      }
      refreshDefaultCarry(start);
      updatePeriodMeta();
    });

    const startHint = !existing
      ? el('div', {
          className: 'field-hint',
          text: '1일에 시작하면 해당 월 말일까지, 그 외에는 다음 달의 시작일 전날까지예요. 다음 달에 해당 날짜가 없으면 말일까지로 정해지며, 생성 후 기간 수정에서 조정할 수 있어요.',
        })
      : null;

    const bodyNodes = [
      fieldGroup('관리 연월', monthBtn),
      fieldGroup('제목', titleInput),
      fieldGroup('시작일', startInput, startHint),
    ];

    if (existing) {
      endInput = el('input', {
        type: 'date',
        className: 'field-input',
        value: end,
        min: minStart,
        max: maxEnd,
      });
      daysPill = el('div', { className: 'period-days-pill' });

      function setEnd(nextEnd) {
        if (nextEnd < start) {
          showToast('종료일은 시작일보다 앞일 수 없어요.');
          return;
        }
        if (nextEnd > maxEnd) {
          showToast('다음 관리 월과 겹칠 수 없어요.');
          return;
        }
        end = nextEnd;
        endInput.value = end;
        updatePeriodMeta();
      }

      endInput.addEventListener('change', () => {
        if (!endInput.value) return;
        end = endInput.value;
        updatePeriodMeta();
      });

      const endRow = el('div', { className: 'date-stepper-row' }, [
        el('button', {
          type: 'button',
          className: 'step-btn',
          text: '-1일',
          onClick: () => setEnd(L.addDays(end, -1)),
        }),
        endInput,
        el('button', {
          type: 'button',
          className: 'step-btn',
          text: '+1일',
          onClick: () => setEnd(L.addDays(end, 1)),
        }),
      ]);

      bodyNodes.push(fieldGroup('종료일 (늘리기 / 줄이기)', endRow, daysPill));
      updatePeriodMeta();
    }

    bodyNodes.push(fieldGroup('전월 이월금', carryInput.box));

    // Item 3: Only direct previous period (when nextPeriod exists) can optionally sync carry
    if (existing && nextPeriod) {
      syncCarryCheck = el('input', { type: 'checkbox', checked: false });
      syncCarryRow = el('label', { className: 'checkbox-row' }, [
        syncCarryCheck,
        el('span', { text: `직전 가계부 잔액을 다음 월(${L.monthLabel(nextPeriod.month)}) 이월금으로 반영` }),
      ]);
      bodyNodes.push(syncCarryRow);
    }

    const neutral = existing
      ? {
          label: '삭제',
          danger: true,
          action: () =>
            openConfirmDialog(
              '관리 월 삭제',
              `${L.monthLabel(existing.month)} · ${existing.title}을 삭제할까요?`,
              '삭제',
              () =>
                perform(() => {
                  const next = L.deletePeriod(state.ledger, existing.id);
                  commit(next, { opened: L.latestPeriod(next) });
                }),
              true
            ),
        }
      : null;

    function executePeriodUpdate(carryValue, startNextAfter) {
      const syncCarry = Boolean(syncCarryCheck && syncCarryCheck.checked);
      const next = L.updatePeriod(
        state.ledger,
        existing.id,
        month,
        titleInput.value,
        start,
        end,
        carryValue,
        today,
        syncCarry
      );
      const updated = next.periods.find((p) => p.id === existing.id);
      commit(next, { opened: updated });
      if (startNextAfter) {
        openPeriodDialog(null, L.addDays(end, 1));
      }
    }

    function runDeletionCheckThenSave(carryValue, startNextAfter) {
      const preview = L.previewPeriodChanges(state.ledger, existing.id, start, end, today);
      if (preview.totalDropped === 0) {
        closeAllModals();
        perform(() => executePeriodUpdate(carryValue, startNextAfter));
        return;
      }
      const lines = ['기간을 줄이면 제외되는 날짜의 아래 내역이 함께 삭제돼요.'];
      if (preview.droppedOther.length > 0) {
        lines.push(`• 일반/완료 거래: ${preview.droppedOther.length}건`);
      }
      if (preview.droppedFixed.length > 0) {
        lines.push(
          `• 예정 고정 지출: ${preview.droppedFixed.length}건 (총 ${L.money(preview.droppedFixedSum)})`
        );
      }
      lines.push('\n계속 진행할까요?');

      openModal({
        title: '줄어드는 날짜의 거래 삭제',
        bodyNodes: [el('div', { className: 'modal-message', text: lines.join('\n') })],
        positive: '삭제하고 저장',
        positiveDanger: true,
        keepOpenOnPositive: true,
        onPositive: () => {
          closeAllModals();
          perform(() => executePeriodUpdate(carryValue, startNextAfter));
        },
      });
    }

    openModal({
      title: existing ? '기간 수정' : '새 관리 월',
      bodyNodes,
      positive: existing ? '저장' : '시작하기',
      keepOpenOnPositive: Boolean(existing),
      neutral,
      onPositive: () => {
        if (!startInput.value) throw new Error('올바른 시작일을 선택해 주세요.');
        start = startInput.value;
        const carryValue = parseSignedInt(carryInput.input.value, '전월 이월금을 입력해 주세요.');
        if (!existing) {
          const next = L.startPeriod(state.ledger, month, titleInput.value, start, carryValue, today);
          const created = next.periods.find((p) => p.month === month);
          commit(next, { opened: created });
          return true;
        }

        if (!endInput || !endInput.value) throw new Error('올바른 종료일을 선택해 주세요.');
        end = endInput.value;
        // Dry-run validation before showing warning dialogs
        L.updatePeriod(state.ledger, existing.id, month, titleInput.value, start, end, carryValue, today, false);

        const isLatest = existing.id === L.latestPeriod(state.ledger)?.id;
        if (isLatest && end < today && end < existing.end) {
          const nextStartDay = L.addDays(end, 1);
          openModal({
            title: '이번 가계부 종료',
            bodyNodes: [
              el('div', {
                className: 'modal-message',
                text: `종료일을 오늘(${L.shortDate(today)}) 이전으로 줄이면 이번 가계부가 종료됩니다.\n끊긴 다음 날(${L.shortDate(nextStartDay)})을 기준으로 새 가계부를 시작할까요?\n\n※ 종료한 가계부는 나중에 다시 이어붙일 수 없어요.`,
              }),
            ],
            positive: '새 가계부 시작',
            keepOpenOnPositive: true,
            neutral: {
              label: '종료만 하기',
              action: () => runDeletionCheckThenSave(carryValue, false),
            },
            onPositive: () => {
              popModal();
              runDeletionCheckThenSave(carryValue, true);
            },
          });
          return false;
        }

        runDeletionCheckThenSave(carryValue, false);
        return false;
      },
    });
  }

  function openCarryDialog(period) {
    const carryInput = createAmountInput({ value: period.carry, allowNegative: true, selectOnFocus: true });

    openModal({
      title: '전월 이월금 수정',
      bodyNodes: [
        el('div', { className: 'modal-note', text: `${L.monthLabel(period.month)} · ${period.title}` }),
        fieldGroup('전월 이월금', carryInput.box),
      ],
      onPositive: () => {
        const value = parseSignedInt(carryInput.input.value, '전월 이월금을 입력해 주세요.');
        commit(L.updateCarry(state.ledger, period.id, value));
      },
    });
  }

  function openBudgetDialog() {
    const costInput = createAmountInput({ value: state.ledger.spendBudget, selectOnFocus: true });

    openModal({
      title: '소비 1회 예산 관리',
      bodyNodes: [fieldGroup('소비 1회 예산', costInput.box)],
      onPositive: () => {
        const value = parsePositiveAmount(costInput.input.value);
        commit({ ...state.ledger, spendBudget: value });
      },
    });
  }

  function createAccordion(title, contentNodes) {
    let open = false;
    const arrow = el('span', { className: 'accordion-arrow', text: '▸' });
    const summaryEl = el('span', { className: 'accordion-summary' });
    const bodyEl = el('div', { className: 'accordion-body hidden' }, contentNodes);
    const toggleBtn = el(
      'button',
      {
        type: 'button',
        className: 'accordion-toggle',
        'aria-expanded': 'false',
        onClick: () => {
          open = !open;
          arrow.textContent = open ? '▾' : '▸';
          toggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
          bodyEl.classList.toggle('hidden', !open);
        },
      },
      [
        el('span', { className: 'accordion-title' }, [arrow, document.createTextNode(` ${title}`)]),
        summaryEl,
      ]
    );
    const box = el('div', { className: 'accordion-box' }, [toggleBtn, bodyEl]);
    return {
      el: box,
      setSummary(text) {
        summaryEl.textContent = text || '';
      },
    };
  }

  function ruleSyncPeriodLabel(periods) {
    const month = L.monthLabel(periods[0].month);
    return periods.length > 1 ? `현재 및 이후 관리 월(${month} 외 ${periods.length - 1}개)` : `현재 관리 월(${month})`;
  }

  function ruleSaveMessage(rule, before, after, targetPeriod, today) {
    const saved = `'${rule.name}' 일정을 저장했어요.`;
    if (!targetPeriod) return saved;
    const periods = L.ruleSyncPeriods(after, targetPeriod.id);
    const fields = ['date', 'due', 'amount', 'name', 'account', 'kind', 'unconfirmed'];
    const applied = [];
    let hasUpcoming = false;
    for (const period of periods) {
      const oldEntries = before.periods.find((p) => p.id === period.id).entries;
      const previous = new Map(oldEntries.filter((e) => e.ruleId === rule.id).map((e) => [e.id, e]));
      const matching = period.entries.filter((e) => e.ruleId === rule.id);
      hasUpcoming ||= matching.some((e) => e.date >= today || e.unconfirmed);
      const changed = matching.filter((e) => {
        const old = previous.get(e.id);
        return !old || fields.some((field) => e[field] !== old[field]);
      });
      if (changed.length) applied.push({ period, changed });
    }
    if (applied.length > 1) return `'${rule.name}' 일정을 관리 월 ${applied.length}곳에 반영했어요.`;
    if (!applied.length) {
      return hasUpcoming ? saved : `${saved} 적용할 날짜가 없어 새 관리 월부터 반영돼요.`;
    }
    const { period, changed } = applied[0];
    const month = L.monthLabel(period.month);
    if (changed.length > 1) return `'${rule.name}' 일정을 ${month} 관리 월에 ${changed.length}건 반영했어요.`;
    const { date, kind } = changed[0];
    const when = date > today ? `${L.shortDate(date)}(예정)` : date === today ? `오늘(${L.shortDate(date)})` : L.shortDate(date);
    return `${month} 관리 월 ${when} ${L.Kind.label(kind)}에 '${rule.name}' 일정을 반영했어요.`;
  }

  function openRuleDialog(rule) {
    const today = L.seoulToday();
    const targetPeriod = getSyncTargetPeriod();
    const syncPeriods = targetPeriod ? L.ruleSyncPeriods(state.ledger, targetPeriod.id) : [];
    let kind = rule ? rule.kind : L.Kind.EXPENSE;
    const tomorrow = today < L.LAST_DATE ? L.addDays(today, 1) : today;
    const suggestedDate = targetPeriod ? L.clampDate(tomorrow, targetPeriod.start, targetPeriod.end) : tomorrow;
    let day = rule ? rule.day : L.parseDateParts(suggestedDate).d;
    let holidayShift = rule ? L.normalizeHolidayShift(rule) : L.HolidayShift.NONE;

    const HOLIDAY_SHIFT_OPTIONS = [
      { value: L.HolidayShift.NONE, label: '이동 안 함 (예정일 그대로)' },
      { value: L.HolidayShift.PREV, label: '직전 영업일로 이동 (월급 등)' },
      { value: L.HolidayShift.NEXT, label: '다음 영업일로 이동 (카드·공과금 등)' },
    ];

    const nameInput = el('input', {
      type: 'text',
      className: 'field-input',
      value: rule ? rule.name : '',
    });

    const allowanceCheck = el('input', {
      type: 'checkbox',
      checked: Boolean(rule && rule.id === state.ledger.allowanceId),
    });
    const allowanceWrap = el('div', { className: `field-group${kind === L.Kind.INCOME ? '' : ' hidden'}` }, [
      el('label', { className: 'checkbox-row' }, [
        allowanceCheck,
        el('span', { text: '관리 월 시작일에 자동 반영 (월급·용돈 등)' }),
      ]),
      el('div', {
        className: 'field-hint',
        text: '관리 월 시작일에 맞춰 자동으로 들어오게 할 수입만 체크하세요. 매달 정해진 날짜(예: 25일 월급 · 휴일 시 직전 영업일)에 들어오는 수입은 체크하지 않고 아래에서 휴일 이동을 선택하세요.',
      }),
    ]);

    const variableCheck = el('input', {
      type: 'checkbox',
      checked: Boolean(rule && rule.variable),
    });
    const variableRow = el('label', { className: 'checkbox-row' }, [
      variableCheck,
      el('span', { text: '금액이 매달 달라져요 (미확정 고정비)' }),
    ]);

    const dayBtn = el('button', {
      type: 'button',
      className: 'btn choice-btn',
      text: `${day}일`,
      onClick: () =>
        openDayOfMonthPicker(day, (picked) => {
          day = picked;
          updateDayUi();
        }),
    });

    const holidayShiftBtn = el('button', {
      type: 'button',
      className: 'btn choice-btn',
      text: L.HolidayShift.label(holidayShift),
      onClick: () => {
        const curIdx = HOLIDAY_SHIFT_OPTIONS.findIndex((o) => o.value === holidayShift);
        openOptionPicker(
          '주말·공휴일 처리',
          HOLIDAY_SHIFT_OPTIONS.map((o) => o.label),
          curIdx >= 0 ? curIdx : 0,
          null,
          (idx) => {
            if (idx >= 0 && HOLIDAY_SHIFT_OPTIONS[idx]) {
              holidayShift = HOLIDAY_SHIFT_OPTIONS[idx].value;
              updateDayUi();
            }
          }
        );
      },
    });
    const holidayShiftGroup = fieldGroup(
      '주말·공휴일 처리',
      holidayShiftBtn,
      el('div', {
        className: 'field-hint',
        text: '대한민국 공식 공휴일(대체공휴일 포함) 및 주말에 예정일이 겹칠 때의 이동 방향을 선택해요.',
      })
    );

    const applyCurrentCheck = el('input', { type: 'checkbox', checked: true });
    const applyCurrentLabel = el('span', { text: '' });
    const applyCurrentRow = targetPeriod
      ? el('label', { className: 'checkbox-row' }, [applyCurrentCheck, applyCurrentLabel])
      : null;

    function updateDayUi() {
      const isAllowance = allowanceCheck.checked;
      dayBtn.disabled = isAllowance;
      dayBtn.textContent = isAllowance ? '관리 월 시작일' : `${day}일`;
      holidayShiftBtn.disabled = isAllowance;
      holidayShiftBtn.textContent = isAllowance ? '관리 월 시작일 기준' : L.HolidayShift.label(holidayShift);
      if (targetPeriod) {
        const label = ruleSyncPeriodLabel(syncPeriods);
        applyCurrentLabel.textContent = isAllowance
          ? `${label}의 시작일에도 바로 반영`
          : `${label}의 예정 거래에도 바로 반영`;
      }
    }

    allowanceCheck.addEventListener('change', updateDayUi);
    updateDayUi();

    const amountInput = createAmountInput({
      value: rule?.amount,
      placeholder: '예상 금액 (원)',
    });

    const accountInput = el('input', {
      type: 'text',
      className: 'field-input',
      value: rule ? rule.account : '',
      placeholder: '예: 하나은행 (선택)',
    });

    const notifyCheck = el('input', {
      type: 'checkbox',
      checked: rule ? (rule.kind === L.Kind.EXPENSE ? rule.notify !== false : true) : true,
    });
    const notifyRow = el('label', { className: `checkbox-row${kind === L.Kind.EXPENSE ? '' : ' hidden'}` }, [
      notifyCheck,
      el('span', { text: '이 고정비 알림 받기' }),
    ]);

    const extraAccordion = createAccordion('추가 옵션', [
      fieldGroup('입출금 계좌', accountInput),
      notifyRow,
    ]);

    function updateAccordionSummary() {
      const parts = [];
      const acc = accountInput.value.trim();
      if (acc) parts.push(acc);
      if (kind === L.Kind.EXPENSE) {
        if (!notifyCheck.checked) parts.push('알림 꺼짐');
        extraAccordion.setSummary(parts.length > 0 ? parts.join(' · ') : '계좌·알림');
      } else {
        extraAccordion.setSummary(parts.length > 0 ? parts.join(' · ') : '입출금 계좌');
      }
    }

    accountInput.addEventListener('input', updateAccordionSummary);
    notifyCheck.addEventListener('change', updateAccordionSummary);
    updateAccordionSummary();

    const kindBtn = el('button', {
      type: 'button',
      className: 'btn choice-btn',
      text: L.Kind.label(kind),
      onClick: () =>
        openOptionPicker('거래 유형', ['지출', '수입'], kind === L.Kind.INCOME ? 1 : 0, null, (idx) => {
          kind = idx === 1 ? L.Kind.INCOME : L.Kind.EXPENSE;
          kindBtn.textContent = L.Kind.label(kind);
          const isIncome = kind === L.Kind.INCOME;
          allowanceWrap.classList.toggle('hidden', !isIncome);
          notifyRow.classList.toggle('hidden', isIncome);
          if (!isIncome) {
            allowanceCheck.checked = false;
          }
          updateDayUi();
          updateAccordionSummary();
        }),
    });

    const neutral = rule
      ? {
          label: '삭제',
          danger: true,
          action: () => {
            const matchingCount = targetPeriod
              ? targetPeriod.entries.filter((e) => e.ruleId === rule.id).length
              : 0;
            if (targetPeriod && matchingCount > 0) {
              const deleteCurrentCheck = el('input', { type: 'checkbox', checked: true });
              openModal({
                title: '고정비 일정 삭제',
                bodyNodes: [
                  el('div', {
                    className: 'modal-message',
                    text: `'${rule.name}' 고정비 일정을 삭제할까요?`,
                  }),
                  el('label', { className: 'checkbox-row' }, [
                    deleteCurrentCheck,
                    el('span', {
                      text: `현재 관리 월(${L.monthLabel(targetPeriod.month)} · ${targetPeriod.title})의 달력 거래 ${matchingCount}건도 함께 삭제`,
                    }),
                  ]),
                  el('div', {
                    className: 'field-hint',
                    text: '체크하면 현재 관리 월의 달력과 남은 고정비에서 바로 제거돼요. 체크를 해제하면 이미 달력에 있는 거래는 유지되고 다음 관리 월부터 적용되지 않아요.',
                  }),
                ],
                positive: '삭제',
                positiveDanger: true,
                onPositive: () =>
                  perform(() =>
                    commit(
                      L.deleteRule(state.ledger, rule.id, {
                        periodId: targetPeriod.id,
                        deleteEntries: deleteCurrentCheck.checked,
                      })
                    )
                  ),
              });
            } else {
              openConfirmDialog(
                '고정비 일정 삭제',
                `'${rule.name}' 고정비 일정을 삭제할까요?\n\n앞으로 새로 만드는 관리 월부터 적용되지 않아요.`,
                '삭제',
                () =>
                  perform(() =>
                    commit(
                      L.deleteRule(state.ledger, rule.id, {
                        periodId: targetPeriod ? targetPeriod.id : null,
                        deleteEntries: false,
                      })
                    )
                  ),
                true
              );
            }
          },
        }
      : null;

    openModal({
      title: '고정비 관리',
      bodyNodes: [
        fieldGroup('일정 이름', nameInput),
        fieldGroup('거래 유형', kindBtn),
        allowanceWrap,
        variableRow,
        fieldGroup('매월 예정일', dayBtn),
        holidayShiftGroup,
        fieldGroup('예상 금액', amountInput.box),
        extraAccordion.el,
        applyCurrentRow,
      ],
      neutral,
      onPositive: () => {
        const title = nameInput.value.trim();
        if (!title) throw new Error('일정 이름을 입력해 주세요.');
        const isExpense = kind === L.Kind.EXPENSE;
        const resolvedShift = allowanceCheck.checked ? L.HolidayShift.NONE : holidayShift;
        const updatedRule = {
          id: rule ? rule.id : L.newId(),
          name: title,
          kind,
          day,
          amount: parsePositiveAmount(amountInput.input.value),
          account: accountInput.value.trim(),
          variable: variableCheck.checked,
          holidayShift: resolvedShift,
          shiftHoliday: resolvedShift === L.HolidayShift.NEXT,
          notify: isExpense ? notifyCheck.checked : false,
        };
        const applyToCurrent = Boolean(targetPeriod && applyCurrentCheck.checked);
        const before = state.ledger;
        const next = L.saveRule(
          before, updatedRule, allowanceCheck.checked, today, applyToCurrent, targetPeriod?.id
        );
        commit(next);
        showToast(ruleSaveMessage(updatedRule, before, next, applyToCurrent ? targetPeriod : null, today));
      },
    });
  }

  function openEntryDialog(period, dayIso, entry, confirmMode, draft, opts) {
    const focusAmount = Boolean(opts?.focusAmount);
    const today = L.seoulToday();
    const fixed = Boolean(entry && entry.ruleId != null);
    let date = entry ? entry.date : dayIso || L.clampDate(today, period.start, period.end);
    let kind = draft
      ? ({ EXPENSE: L.Kind.EXPENSE, INCOME: L.Kind.INCOME }[draft.direction] || null)
      : entry ? entry.kind : L.Kind.EXPENSE;
    let prepaid = null;
    const pending = !entry ? L.totals(state.ledger, period, today).pending : [];

    const nameInput = fixed
      ? el('input', {
          type: 'text',
          className: 'field-input',
          value: entry.name,
        })
      : null;

    const accountInput = fixed
      ? el('input', {
          type: 'text',
          className: 'field-input',
          value: entry.account || '',
          placeholder: '입출금 계좌 (선택)',
        })
      : null;

    const amountInput = createAmountInput({ value: entry?.amount ?? draft?.amount, selectOnFocus: true });

    const memoInput = el('input', {
      type: 'text',
      className: 'field-input',
      value: entry ? entry.memo || '' : draft?.memo ?? '',
      placeholder: '예: 점심 식사, 약속 예산 (선택)',
    });

    const prepayBtn = el('button', {
      type: 'button',
      className: 'btn btn-full',
      text: '고정비 미리 결제',
      onClick: () => {
        const candidates = pending.filter((p) => date < p.date);
        if (candidates.length === 0) {
          showToast('이 날짜에 미리 결제할 고정비가 없어요.');
          return;
        }
        openOptionPicker(
          '고정비 미리 결제',
          candidates.map((c) => `${L.shortDate(c.date)} · ${c.name} · ${L.money(c.amount)}`),
          candidates.indexOf(prepaid),
          '일반 지출',
          (idx) => {
            prepaid = idx >= 0 ? candidates[idx] : null;
            if (!draft) amountInput.setValue(prepaid?.amount);
            prepayBtn.textContent = prepaid ? `고정비 미리 결제 · ${prepaid.name}` : '고정비 미리 결제';
          }
        );
      },
    });

    function updatePrepayUi() {
      const visible = !entry && kind === L.Kind.EXPENSE && date <= today && pending.length > 0;
      prepayBtn.classList.toggle('hidden', !visible);
      if (prepaid && (!visible || date >= prepaid.date)) {
        prepaid = null;
        prepayBtn.textContent = '고정비 미리 결제';
        if (!draft) amountInput.setValue('');
      }
    }

    const bodyNodes = [];
    let dateInput = null;
    let dialog;
    if (draft) {
      bodyNodes.push(el('div', { className: 'detected-draft-source' }, [
        el('strong', { text: draft.institution + ' · 알림 원문' }),
        el('div', { className: 'detected-entry-raw', text: draft.rawText }),
      ]));
    }

    if (confirmMode && entry) {
      bodyNodes.push(
        el('div', {
          className: 'modal-note',
          text: `${L.shortDate(entry.date)} · ${entry.name}${entry.account ? ` · ${entry.account}` : ''}`,
        })
      );
      bodyNodes.push(fieldGroup('실제 결제 금액', amountInput.box));
      bodyNodes.push(fieldGroup('메모', memoInput));
    } else {
      if (dayIso && !entry && !draft) {
        bodyNodes.push(el('div', { className: 'modal-note', text: L.shortDate(date) }));
      } else {
        // Item 7: Fixed entries can also edit date freely within period range
        dateInput = el('input', {
          type: 'date',
          className: 'field-input',
          value: date,
          min: period.start,
          max: period.end,
        });
        dateInput.addEventListener('change', () => {
          if (!dateInput.value) return;
          date = dateInput.value;
          updatePrepayUi();
        });
        bodyNodes.push(fieldGroup('날짜', dateInput));
      }

      if (fixed) {
        bodyNodes.push(fieldGroup('거래 이름', nameInput));
      }

      if (draft) {
        const hint = el('div', {
          className: kind ? 'helper-note' : 'detected-type-required',
          text: kind ? '자동 추정됨 · 탭해서 변경' : '저장하려면 지출 또는 수입을 선택해 주세요.',
        });
        const choices = el('div', { className: 'detected-type-choices', role: 'group', 'aria-label': '거래 유형' });
        for (const option of [L.Kind.EXPENSE, L.Kind.INCOME]) {
          choices.appendChild(el('button', {
            type: 'button', className: 'btn', text: L.Kind.label(option), value: option, 'aria-pressed': String(kind === option),
            onClick: () => {
              kind = option;
              for (const sibling of choices.children) sibling.setAttribute('aria-pressed', String(sibling.value === kind));
              hint.className = 'helper-note';
              hint.textContent = '선택한 유형으로 저장돼요.';
              choices.classList.remove('needs-type');
              dialog.querySelector('.modal-action-positive').disabled = false;
              updatePrepayUi();
            },
          }));
        }
        choices.classList.toggle('needs-type', !kind);
        bodyNodes.push(fieldGroup('거래 유형', choices, hint));
      } else {
        const kindBtn = el('button', {
          type: 'button',
          className: 'btn choice-btn',
          text: L.Kind.label(kind),
          onClick: () =>
            openOptionPicker('거래 유형', ['지출', '수입'], kind === L.Kind.INCOME ? 1 : 0, null, (idx) => {
              kind = idx === 1 ? L.Kind.INCOME : L.Kind.EXPENSE;
              kindBtn.textContent = L.Kind.label(kind);
              updatePrepayUi();
            }),
        });
        bodyNodes.push(fieldGroup('거래 유형', kindBtn));
      }

      if (!entry) bodyNodes.push(prepayBtn);
      bodyNodes.push(fieldGroup('금액', amountInput.box));
      if (fixed) {
        const entryExtra = createAccordion('추가 옵션', [fieldGroup('입출금 계좌', accountInput)]);
        const syncEntryExtra = () => {
          entryExtra.setSummary(accountInput.value.trim() || '입출금 계좌');
        };
        accountInput.addEventListener('input', syncEntryExtra);
        syncEntryExtra();
        bodyNodes.push(entryExtra.el);
      }
      bodyNodes.push(fieldGroup('메모', memoInput));
      updatePrepayUi();
    }

    const title = confirmMode
      ? '실제 금액 확정'
      : fixed
        ? '고정 거래 수정'
        : entry
          ? '거래 수정'
          : '거래 추가';

    dialog = openModal({
      title,
      bodyNodes,
      positive: confirmMode ? '확정' : '저장',
      positiveDisabled: !kind,
      onPositive: () => {
        if (!kind) throw new Error('거래 유형을 선택해 주세요.');
        if (draft && !dateInput.value) throw new Error('날짜를 선택해 주세요.');
        if (dateInput && dateInput.value) date = dateInput.value;
        const value = parsePositiveAmount(amountInput.input.value);
        const memoText = memoInput.value.trim();
        let updated;
        if (prepaid) {
          updated = { ...prepaid, amount: value, date, memo: memoText, unconfirmed: false };
        } else if (confirmMode && entry) {
          updated = { ...entry, amount: value, memo: memoText, unconfirmed: false };
        } else if (fixed) {
          const nextName = nameInput.value.trim();
          if (!nextName) throw new Error('거래 이름을 입력해 주세요.');
          updated = {
            ...entry,
            name: nextName,
            kind,
            amount: value,
            date,
            account: accountInput.value.trim(),
            memo: memoText,
            unconfirmed: date <= today ? false : Boolean(entry.unconfirmed),
          };
        } else if (entry) {
          const oldKindLabel = L.Kind.label(entry.kind);
          updated = {
            ...entry,
            amount: value,
            date,
            kind,
            name: entry.name === oldKindLabel ? L.Kind.label(kind) : entry.name,
            memo: memoText,
          };
        } else {
          updated = {
            id: draft?.id || L.newId(),
            name: L.Kind.label(kind),
            kind,
            amount: value,
            date,
            account: '',
            ruleId: null,
            due: null,
            memo: memoText,
            unconfirmed: false,
          };
        }
        commit(L.saveEntry(state.ledger, period, updated, today, Boolean(prepaid)), { focus: date });
        if (draft) {
          if (!bridge.dismissDetectedEntry(draft.id)) showToast('거래는 저장됐어요. 대기함을 갱신하지 못했어요.');
          refreshDetectedInbox();
        }
      },
    });
    if (draft) dialog.dataset.detectedId = draft.id;
    if (focusAmount) requestAnimationFrame(() => amountInput.input.focus());
  }

  // Navigation & Global Events
  els.brandBtn.addEventListener('click', () => setPage('CALENDAR'));
  els.navTabs.forEach((btn) => {
    btn.addEventListener('click', () => setPage(btn.dataset.page));
  });

  document.addEventListener('click', () => {
    if (state.closeInfoPopover) state.closeInfoPopover();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (state.modalStack.length > 0) {
        popModal();
      } else if (state.closeInfoPopover) {
        state.closeInfoPopover();
      }
    }
  });

  // Android Back Button & Native Callbacks
  if (supportsAutoDetect) {
    els.detectedInboxBtn.addEventListener('click', openDetectedInbox);
    global.jokjebiOpenEntryDraft = (json) => openDetectedDraft(JSON.parse(json));
    global.jokjebiRefreshAutoDetect = (includeSettings) => {
      refreshDetectedInbox();
      if (includeSettings) refreshAutoDetectSettings();
    };
  }
  if (supportsWidget) {
    global.jokjebiOpenQuickAdd = openWidgetQuickAdd;
  }

  global.jokjebiHandleBack = function () {
    if (state.modalStack.length > 0) {
      popModal();
      return true;
    }
    if (state.closeInfoPopover && state.closeInfoPopover()) {
      return true;
    }
    if (state.page !== 'CALENDAR') {
      setPage('CALENDAR');
      return true;
    }
    if (state.expanded !== null) {
      const saved = captureScroll();
      state.expanded = null;
      state.activeEntryId = null;
      render(saved);
      return true;
    }
    return false;
  };

  global.jokjebiOnBackupLoaded = function (rawText) {
    handleBackupText(rawText);
  };

  global.jokjebiOnBackupError = function (msg) {
    showToast(msg || '가계부 JSON 백업을 읽지 못했어요.');
  };

  global.jokjebiOnBatchImages = function (items, revision, shared, error) {
    batchImages = { items: shared || batchDialog ? items : [], revision };
    if (shared) openBatchImport(B.ENTRIES, true);
    if (!batchDialog) {
      if (shared) clearBatchImages();
      return;
    }
    batchDialog.imageError.textContent = error;
    batchDialog.renderImages();
    batchDialog.refresh();
  };

  global.jokjebiOnBatchThumbnail = function (id, thumbnail) {
    const item = batchImages.items.find((image) => image.id === id);
    if (!item) return;
    item.thumbnail = thumbnail;
    const image = batchDialog?.card.querySelector(`[data-batch-image-id="${id}"]`);
    if (image) {
      image.src = thumbnail;
      image.classList.remove('hidden');
    }
  };

  global.jokjebiOnBatchImagePreview = function (id, preview) {
    if (batchImagePreview?.id !== id) return;
    const { image, status } = batchImagePreview;
    if (!preview) {
      status.textContent = '사진을 열지 못했어요. 사진을 다시 선택해 주세요.';
      return;
    }
    image.src = preview;
    image.classList.remove('hidden');
    status.classList.add('hidden');
  };

  global.jokjebiOnBatchAnalysis = function (id, raw, error) {
    if (batchRequest?.id !== id) return;
    const { dialog, mode, revision } = batchRequest;
    batchRequest = null;
    batchDialog?.refresh();
    if (dialog.card !== state.modalStack.at(-1) || revision !== batchImages.revision) return;
    try {
      if (error) throw new Error(error);
      openBatchReview(mode, B.parse(raw, mode, state.ledger));
    } catch (err) {
      if (!error) global.JokjebiLogger?.event('vision.result', err?.name);
      dialog.imageError.textContent = err.message;
    }
  };

  // Midnight / date change check on foreground resume and every 20 seconds
  function syncRenderedDayIfChanged() {
    const nowDay = L.seoulToday();
    if (nowDay !== state.renderedDay) {
      render(captureScroll());
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      syncRenderedDayIfChanged();
      cloud?.schedule(0);
    }
  });
  window.addEventListener('focus', syncRenderedDayIfChanged);
  function refreshServices() {
    if (managed) cloud?.refresh();
    else cloud?.schedule(0);
  }
  window.addEventListener('online', refreshServices);
  setInterval(syncRenderedDayIfChanged, 20000);
  if (cloud) setInterval(() => {
    if (!document.hidden) refreshServices();
  }, 60000);
  if (cloud) setInterval(() => {
    if (!document.hidden && navigator.onLine && cloud.snapshot().syncEnabled) cloud.schedule(0);
  }, 10000);
  global.jokjebiCloudResume = refreshServices;

  // Boot
  loadInitialLedger();
  cloud?.init();
  state.selected = L.latestPeriod(state.ledger)?.id || null;
  render();
  if (supportsAutoDetect) refreshDetectedInbox();
})(window);
