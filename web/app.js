(function (global) {
  'use strict';

  const L = global.JokjebiLedger;
  const F = global.JokjebiFiles;
  const STORAGE_KEY = 'jokjebi-ledger-v2';
  const LEGACY_KEY = 'payday-calendar-v1';
  const DISMISSED_BANNER_KEY = 'jokjebi-dismissed-banners';
  const ROW_HEIGHT = 44;

  const bridge = global.JokjebiAndroid || null;
  const isAndroidApp = Boolean(bridge);
  const isTestBuild = Boolean(isAndroidApp && typeof bridge.isTestBuild === 'function' && bridge.isTestBuild());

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

  const els = {
    brandBtn: document.getElementById('brand-btn'),
    navTabs: Array.from(document.querySelectorAll('.nav-tab')),
    pageScroll: document.getElementById('page-scroll'),
    pageBody: document.getElementById('page-body'),
    footerSlot: document.getElementById('footer-slot'),
    modalRoot: document.getElementById('modal-root'),
    toast: document.getElementById('toast'),
    backupInput: document.getElementById('backup-file-input'),
  };

  if (!isAndroidApp) {
    document.body.classList.add('is-desktop-shell');
  }
  if (isTestBuild) {
    document.body.classList.add('is-test-build');
    const badge = document.createElement('span');
    badge.className = 'env-badge';
    badge.textContent = 'TEST';
    els.brandBtn.appendChild(badge);
    els.brandBtn.setAttribute('aria-label', '족제비 가계부 테스트용, 달력으로 이동');
  }

  function loadDismissedBanners() {
    try {
      const raw = localStorage.getItem(DISMISSED_BANNER_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function dismissBannerForToday(key) {
    state.dismissedBanners[key] = state.renderedDay;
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

    els.pageBody.appendChild(el('div', { className: 'calendar-title-row' }, [titleText, addPeriodBtn]));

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
      activeTip = null;
      popover.classList.add('hidden');
      popover.classList.remove('align-left', 'align-right');
      fixedInfoBtn.classList.remove('active');
      spendInfoBtn.classList.remove('active');
      fixedInfoBtn.setAttribute('aria-expanded', 'false');
      spendInfoBtn.setAttribute('aria-expanded', 'false');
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

      const card = el('div', { className: cardClasses }, cardChildren);

      const swipeWrap = el('div', { className: 'swipe-entry' }, [
        el('div', { className: 'swipe-delete-bg' }, [
          el('button', {
            type: 'button',
            className: 'swipe-delete-btn',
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
        el('button', {
          type: 'button',
          className: 'btn btn-primary btn-compact',
          disabled: Boolean(state.loadError),
          text: '＋ 일정',
          onClick: () => openRuleDialog(null),
        }),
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
      showToast('가계부 JSON 백업을 읽지 못했어요.');
      return;
    }
    openConfirmDialog(
      '백업 파일 불러오기',
      '현재 저장된 기록을 선택한 백업 파일의 내용으로 바꿀까요?',
      '불러오기',
      () =>
        perform(() => {
          saveLedgerToStorage(parsed);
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
  function clearChildren(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function closeAllModals() {
    state.modalStack = [];
    clearChildren(els.modalRoot);
    els.modalRoot.classList.add('hidden');
    els.modalRoot.setAttribute('aria-hidden', 'true');
  }

  function pushModal(modalEl) {
    state.modalStack.push(modalEl);
    clearChildren(els.modalRoot);
    els.modalRoot.appendChild(modalEl);
    els.modalRoot.classList.remove('hidden');
    els.modalRoot.setAttribute('aria-hidden', 'false');
  }

  function popModal() {
    state.modalStack.pop();
    clearChildren(els.modalRoot);
    if (state.modalStack.length === 0) {
      els.modalRoot.classList.add('hidden');
      els.modalRoot.setAttribute('aria-hidden', 'true');
    } else {
      els.modalRoot.appendChild(state.modalStack[state.modalStack.length - 1]);
    }
  }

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
    keepOpenOnPositive = false,
    onPositive,
  }) {
    const card = el('div', { className: 'modal-card', role: 'dialog', 'aria-modal': 'true' });
    card.appendChild(
      el('div', { className: 'modal-header' }, [
        el('h2', { className: 'modal-title', text: title }),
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
    pushModal(card);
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
    return el('div', { className: 'field-group' }, [
      el('label', { className: 'field-label', text: label }),
      inputEl,
      extraNode || null,
    ]);
  }

  function parseSignedInt(raw, errMsg) {
    const trimmed = String(raw || '').trim();
    if (!/^-?\d+$/.test(trimmed)) throw new Error(errMsg);
    const val = Number(trimmed);
    if (!Number.isSafeInteger(val)) throw new Error(errMsg);
    return val;
  }

  function parsePositiveAmount(raw) {
    const trimmed = String(raw || '').trim();
    if (!/^\d+$/.test(trimmed)) throw new Error('1원 이상인 금액을 입력해 주세요.');
    const val = Number(trimmed);
    if (!L.isIntInRange(val, 1, L.MAX_AMOUNT)) throw new Error('1원 이상인 금액을 입력해 주세요.');
    return val;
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

    let end = existing ? existing.end : L.minDate(L.LAST_DATE, L.addDays(start, 29));

    function suggestedMonth(dateIso) {
      const { d } = L.parseDateParts(dateIso);
      return L.yearMonthFromDate(d >= 25 ? L.addDays(dateIso, 7) : dateIso);
    }

    let month = existing ? existing.month : suggestedMonth(start);
    let monthPicked = Boolean(existing);
    let defaultCarry = existing ? existing.carry : L.carryFor(state.ledger, start, today);

    const carryInput = el('input', {
      type: 'number',
      className: 'field-input',
      value: String(defaultCarry),
    });
    carryInput.addEventListener('focus', () => carryInput.select());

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
        if (carryInput.value.trim() === String(defaultCarry)) {
          carryInput.value = String(revised);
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
          text: '기본 기간은 시작일로부터 30일이며, 생성 후 기간 수정에서 늘리거나 줄일 수 있어요.',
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

    bodyNodes.push(fieldGroup('전월 이월금', carryInput));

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
        const carryValue = parseSignedInt(carryInput.value, '전월 이월금을 입력해 주세요.');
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
    const carryInput = el('input', {
      type: 'number',
      className: 'field-input',
      value: String(period.carry),
    });
    carryInput.addEventListener('focus', () => carryInput.select());

    openModal({
      title: '전월 이월금 수정',
      bodyNodes: [
        el('div', { className: 'modal-note', text: `${L.monthLabel(period.month)} · ${period.title}` }),
        fieldGroup('전월 이월금', carryInput),
      ],
      onPositive: () => {
        const value = parseSignedInt(carryInput.value, '전월 이월금을 입력해 주세요.');
        commit(L.updateCarry(state.ledger, period.id, value));
      },
    });
  }

  function openBudgetDialog() {
    const costInput = el('input', {
      type: 'number',
      inputmode: 'numeric',
      className: 'field-input',
      value: String(state.ledger.spendBudget),
    });
    costInput.addEventListener('focus', () => costInput.select());

    openModal({
      title: '소비 1회 예산 관리',
      bodyNodes: [fieldGroup('소비 1회 예산', costInput)],
      onPositive: () => {
        const value = parsePositiveAmount(costInput.value);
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

  function openRuleDialog(rule) {
    const today = L.seoulToday();
    const targetPeriod = getSyncTargetPeriod();
    let kind = rule ? rule.kind : L.Kind.EXPENSE;
    let day = rule ? rule.day : L.parseDateParts(today).d;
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
        applyCurrentLabel.textContent = isAllowance
          ? `현재 관리 월(${L.monthLabel(targetPeriod.month)} · 시작일 ${L.shortDate(targetPeriod.start)})에도 바로 반영`
          : `현재 관리 월(${L.monthLabel(targetPeriod.month)})의 예정 거래에도 바로 반영`;
      }
    }

    allowanceCheck.addEventListener('change', updateDayUi);
    updateDayUi();

    const amountInput = el('input', {
      type: 'number',
      inputmode: 'numeric',
      className: 'field-input',
      value: rule ? String(rule.amount) : '',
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
        fieldGroup('예상 금액', amountInput),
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
          amount: parsePositiveAmount(amountInput.value),
          account: accountInput.value.trim(),
          variable: variableCheck.checked,
          holidayShift: resolvedShift,
          shiftHoliday: resolvedShift === L.HolidayShift.NEXT,
          notify: isExpense ? notifyCheck.checked : false,
        };
        const applyToCurrent = Boolean(targetPeriod && applyCurrentCheck.checked);
        commit(
          L.saveRule(
            state.ledger,
            updatedRule,
            allowanceCheck.checked,
            today,
            applyToCurrent,
            targetPeriod ? targetPeriod.id : null
          )
        );
        if (allowanceCheck.checked && applyToCurrent && targetPeriod) {
          const suffix = targetPeriod.start > today ? '예정 수입으로 반영했어요.' : '수입으로 반영했어요.';
          showToast(`${L.monthLabel(targetPeriod.month)} 시작일(${L.shortDate(targetPeriod.start)}) ${suffix}`);
        }
      },
    });
  }

  function openEntryDialog(period, dayIso, entry, confirmMode) {
    const today = L.seoulToday();
    const fixed = Boolean(entry && entry.ruleId != null);
    let date = entry ? entry.date : dayIso || L.clampDate(today, period.start, period.end);
    let kind = entry ? entry.kind : L.Kind.EXPENSE;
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

    const amountInput = el('input', {
      type: 'number',
      inputmode: 'numeric',
      className: 'field-input',
      value: entry ? String(entry.amount) : '',
    });
    amountInput.addEventListener('focus', () => amountInput.select());

    const memoInput = el('input', {
      type: 'text',
      className: 'field-input',
      value: entry ? entry.memo || '' : '',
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
            amountInput.value = prepaid ? String(prepaid.amount) : '';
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
        amountInput.value = '';
      }
    }

    const bodyNodes = [];
    let dateInput = null;

    if (confirmMode && entry) {
      bodyNodes.push(
        el('div', {
          className: 'modal-note',
          text: `${L.shortDate(entry.date)} · ${entry.name}${entry.account ? ` · ${entry.account}` : ''}`,
        })
      );
      bodyNodes.push(fieldGroup('실제 결제 금액', amountInput));
      bodyNodes.push(fieldGroup('메모', memoInput));
    } else {
      if (dayIso && !entry) {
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

      if (!entry) bodyNodes.push(prepayBtn);
      bodyNodes.push(fieldGroup('금액', amountInput));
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

    openModal({
      title,
      bodyNodes,
      positive: confirmMode ? '확정' : '저장',
      onPositive: () => {
        if (dateInput && dateInput.value) date = dateInput.value;
        const value = parsePositiveAmount(amountInput.value);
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
            id: L.newId(),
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
      },
    });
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
  global.jokjebiHandleBack = function () {
    if (state.modalStack.length > 0) {
      popModal();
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

  // Midnight / date change check on foreground resume and every 20 seconds
  function syncRenderedDayIfChanged() {
    const nowDay = L.seoulToday();
    if (nowDay !== state.renderedDay) {
      render(captureScroll());
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) syncRenderedDayIfChanged();
  });
  window.addEventListener('focus', syncRenderedDayIfChanged);
  setInterval(syncRenderedDayIfChanged, 20000);

  // Boot
  loadInitialLedger();
  state.selected = L.latestPeriod(state.ledger)?.id || null;
  render();
})(window);
