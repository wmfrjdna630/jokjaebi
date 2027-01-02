(function (global) {
  'use strict';

  const services = { vision: '사진 인식', dots: 'GPT 연동' };
  const channels = { prod: '실사용', dev: '테스트', admin: '관리자', server: '서버' };
  const states = { approved: '승인됨', pending: '대기', denied: '거절됨', none: '미신청' };
  const events = {
    approve: '승인', deny: '거절', revoke: '해제', block: '계정 차단', unblock: '차단 해제',
    limits: '등급·한도 변경', key_replace: '키 등록·교체', key_clear: '키 삭제', config: '운영 설정 변경',
    owner_device: '관리자 기기 연결', clear_logs_dev: '테스트 로그 삭제',
    clear_logs_non_error: '비오류 로그 삭제', clear_logs_before_7d: '7일 이전 로그 삭제',
    ok: '인식 성공', parse: '결과 형식 오류', timeout: '시간 초과', network: '연결 오류', pending: '처리 중',
    conflict: '동기화 충돌', 402: '402 크레딧 부족', 429: '429 호출 제한'
  };
  const time = value => value ? new Date(value).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' }) : '기록 없음';

  const logTitles = {
    'ledger.load': '장부 불러오기 실패', 'ledger.save': '장부 저장 실패', 'ledger.validation': '장부 데이터 확인 필요',
    'backup.restore': '백업 복원 실패', 'backup.export': '백업 내보내기 실패',
    'backup.excel': '엑셀 내보내기 실패', 'backup.picker': '파일 선택 화면 열기 실패',
    'alarm.permission': '고정비 알림 누락', 'alarm.schedule': '고정비 알림 예약 실패',
    'alarm.deliver': '고정비 알림 표시 실패', 'alarm.date': '고정비 알림 날짜 오류', 'alarm.boot': '재부팅 후 알림 복구 실패',
    'detect.parse': '자동감지 해석 실패', 'detect.store': '자동감지 저장 실패', 'detect.notification': '자동감지 알림 표시 실패',
    'overlay.permission': '자동감지 팝업 권한 없음', 'overlay.display': '자동감지 팝업 표시 실패',
    'vision.prepare': '사진 준비 실패', 'vision.request': '사진 인식 실패', 'vision.upstream_error': '사진 인식 실패',
    'vision.result': '사진 인식 결과 읽기 실패', 'auth.google': 'Google 로그인 실패',
    'auth.browser': 'Google 로그인 브라우저 열기 실패', 'auth.credentials': '기기 인증 정보 오류',
    'auth.device': '기기 인증 오류', 'sync.request': '클라우드 동기화 실패', 'sync.conflict': '클라우드 동기화 충돌',
    'sync.state': '기기 동기화 기록 오류', 'sync.rollback': '동기화 되돌리기 실패', 'sync.complete': '클라우드 동기화 완료',
    'mcp.request': 'GPT 연동 실패', 'mcp.tool': 'GPT 도구 오류', 'admin.request': '관리자 요청 실패',
    'app.start': '앱 시작', 'widget.update': '홈 위젯 갱신 실패', 'web.runtime': '화면 실행 오류', 'web.rejection': '화면 비동기 처리 오류',
    'web.console': '웹뷰 실행 오류', 'web.renderer': '웹뷰 예기치 않은 종료', 'server.request': '서버 요청 실패',
  };
  const reasons = {
    LOCATION_UNSUPPORTED: 'Gemini 지역 차단', API_KEY: 'Gemini 키 오류', MODEL: 'Gemini 모델 오류', IMAGE: '지원하지 않는 이미지',
    SCHEMA: 'Gemini 응답 형식 오류', QUOTA: 'Gemini 호출 한도 초과', 401: '인증 실패', 402: '크레딧 부족',
    403: '접근 거부', 404: '요청 경로 없음', 429: '호출 제한',
    quota: '일·월 사용 한도 초과', parse: '응답 형식 오류', timeout: '시간 초과', network: '네트워크 연결 오류',
    decode: '이미지 읽기 오류', compress: '이미지 압축 오류', size: '파일 크기 초과', version: '지원하지 않는 백업 버전',
    format: '파일 형식 오류', permission: '알림 또는 표시 권한 꺼짐', unavailable: '서비스 설정 또는 시스템 서비스 확인 필요',
    ledger_conflict: '관리 월 또는 기록 변경 충돌', body_too_large: '요청 크기 초과', maintenance: '서버 점검 중',
    blocked: '차단된 계정', google_account_conflict: '다른 계정에 연결된 장부', invalid_google_auth: '로그인 요청 만료 또는 오류',
    google_failed: 'Google 계정 확인 실패', owner_required: '관리자 권한 필요', invalid_device: '재로그인 필요',
    invalid_admin: '관리자 인증 실패', stale: '동시에 변경된 설정', invalid_settings: '설정값 오류',
    invalid_origin: '허용되지 않은 요청 출처', unauthorized: '인증 만료 또는 거부', not_approved: '승인되지 않은 계정 또는 기능',
    period_not_found: '해당 날짜의 관리 월 없음', ledger_operation: '가계부 작업 실패', rate_limited: '짧은 시간 과다 호출 (429)',
    server_error: '요청 처리 실패 (500)', IOException: '저장소 또는 연결 오류', JSONException: '데이터 형식 오류',
    SecurityException: '권한 오류', SocketTimeoutException: '응답 시간 초과', ActivityNotFoundException: '지원 앱 없음',
  };
  const severity = { ERROR: '에러', WARN: '경고', INFO: '정보', DEBUG: '디버그' };
  const logComponents = {
    Ledger: '장부', Backup: '백업·내보내기', Alarm: '고정비 알림', AutoDetect: '자동감지',
    Overlay: '팝업', Vision: '사진 인식', Auth: '인증', Sync: '동기화', Mcp: 'GPT', Admin: '관리자', App: '앱', Web: '웹뷰', Server: '서버'
  };
  const ranges = { '24h': '24시간', '7d': '7일', '30d': '30일' };
  const day = 86_400_000;
  const dateFormat = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric' });
  const clockFormat = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const shortTime = at => (dateFormat.format(at) === dateFormat.format(Date.now()) ? '오늘' : dateFormat.format(at)) +
    ' ' + clockFormat.format(at);

  function appVersion(log) {
    if (!log.version_code) return '';
    const bridge = global.JokjebiAndroid;
    const version = log.version_name || (log.version_code === bridge?.appVersionCode?.()
      ? bridge.appVersionName?.()
      : ({ 10: '0.2.2', 11: '0.2.3', 12: '0.2.4', 13: '0.2.5', 14: '0.3.0' })[log.version_code]);
    return version ? 'v' + version + '(' + log.version_code + ')' : '빌드 ' + log.version_code;
  }

  function logTitle(log) {
    const type = log.error_type || '';
    const parts = type ? type.split(':') : [];
    const label = Object.hasOwn(logTitles, log.event) ? logTitles[log.event] : log.component + ' · ' + log.event;
    const matchedKey = [...parts].reverse().find(value => Object.hasOwn(reasons, value));
    const upstream = parts.filter(value => /^(?:[45]\d\d|[A-Z]{3})$/.test(value)).join('·');
    let reason = matchedKey ? reasons[matchedKey] : '';
    if (!reason && type) {
      if (parts[0] && /^5\d\d$/.test(parts[0])) reason = '서버 응답 오류';
      else if (parts[0] && /^4\d\d$/.test(parts[0])) reason = '잘못된 요청';
      else reason = '(' + type + ')';
    }
    return label + (reason ? ' · ' + reason : '') + (upstream ? ' (' + upstream + ')' : '');
  }

  function groupLogs(items) {
    const groups = [];
    for (const item of items) {
      const last = groups.at(-1);
      const first = last?.item;
      if (first && first.created_at - item.created_at <= 600_000 &&
        ['user_id', 'app_channel', 'level', 'component', 'event', 'error_type'].every(key => first[key] === item[key])) {
        last.count++;
        last.oldest = item.created_at;
      } else groups.push({ item, count: 1, oldest: item.created_at });
    }
    return groups;
  }

  let sessionOwner = '';
  let adminOpen = false;

  global.JokjebiAdmin = function ({ el, cloud, openModal, openConfirmDialog, closeAllModals, showToast, field, select, copyText }) {
    if (adminOpen) return;
    adminOpen = true;
    const stack = (...children) => el('div', { className: 'settings-stack' }, children);
    const hint = text => el('div', { className: 'muted-text', text });
    const heading = text => el('strong', { text });
    const row = (...children) => el('div', { className: 'setting-row' }, children);
    const button = (text, onClick, style = '', disabled = false) =>
      el('button', { type: 'button', className: 'btn btn-compact ' + style, text, onClick, disabled });
    const actions = (...children) => el('div', { className: 'period-card-actions' }, children);
    const input = (type, value, extra) => el('input', { type, value, className: 'field-input', autocomplete: 'off', ...extra });
    const number = value => input('number', value ?? '', { min: 0, step: 1, inputmode: 'numeric', placeholder: '기본값' });
    const read = (node, optional = false) => {
      if (optional && !node.value && !node.validity.badInput) return null;
      if (!node.value || !node.checkValidity()) throw new Error('한도와 버전은 0 이상의 정수로 입력해 주세요.');
      return Number(node.value);
    };
    const password = input('password', '', { maxlength: 128, placeholder: '관리자 인증값' });
    const content = stack();
    const status = el('div', { className: 'field-hint', role: 'status' });
    let data;
    let tab = '승인함';
    let busy = false;
    let closed = false;
    let local = false;
    let logSlot;
    let logItems = [];
    let logUsers = [];
    let logSummary;
    let logCursor;
    let logError = '';
    let logLoading = false;
    let logRequest = 0;
    let searchDraft = '';
    const filters = { view: 'problems', range: '7d', channel: '', component: '', userId: '', q: '' };
    const card = openModal({
      title: '관리자 운영', bodyNodes: [status, content], positive: null, negative: '닫기',
      onClose: () => {
        closed = true;
        adminOpen = false;
        delete global.jokjebiAdminGoogleSignedIn;
        password.value = '';
        data = null;
        logRequest++;
        logItems = [];
        logUsers = [];
        content.replaceChildren();
      },
    });
    card.classList.add('admin-console');
    global.jokjebiAdminGoogleSignedIn = () => {
      sessionOwner = '';
      request('dashboard');
    };

    function login() {
      content.replaceChildren(button('관리자 Google 로그인', cloud.googleLogin, 'btn-primary'),
        button('이 기기 로컬 로그', () => showLogs(true)),
        hint('운영 화면을 닫아도 앱을 종료하거나 잠글 때까지 인증이 유지돼요.'),
        el('details', {}, [el('summary', { text: '비상용 관리자 인증' }), field('관리자 인증값', password),
        button('인증하고 열기', () => {
          if (busy || !password.value.trim()) return;
          sessionOwner = password.value.trim();
          password.value = '';
          request('dashboard');
        })]));
    }

    async function request(action, body = {}) {
      if (busy || closed) return;
      busy = true;
      status.textContent = '처리 중…';
      content.inert = true;
      try {
        const result = await cloud.admin(action, { ...body, owner: sessionOwner });
        if (closed) return;
        data = result;
        render();
        if (tab === '로그' && !local) loadLogs();
        if (action !== 'dashboard') {
          showToast('운영 설정을 반영했어요.');
          cloud.refresh();
        }
      } catch (error) {
        if (closed) return;
        status.textContent = error.message;
        if (!data || error.code === 'invalid_admin') {
          sessionOwner = '';
          if (error.code === 'invalid_admin' && cloud.snapshot().adminUnlocked) cloud.lockAdmin();
          data = null;
          login();
        }
      } finally {
        busy = false;
        content.inert = false;
      }
    }

    function render() {
      status.textContent = '';
      const pending = data.users.filter(u => Object.keys(services).some(s => u[s] === 'pending'));
      const tabs = ['승인함', '사용자', '설정', '진단', '로그'].map(name => button(
        name === '승인함' ? `승인함 ${pending.length}` : name === '로그' ? `로그 ${data.errorLogs24h || 0}` : name,
        () => {
          if (name === '로그') showLogs(false);
          else { tab = name; render(); }
        }, name === tab ? 'btn-primary' : ''));
      const c = data.config;
      const ownConnected = cloud.snapshot().connected;
      content.replaceChildren(
        row(heading(`사진 인식 ${c.enabled ? 'ON' : 'OFF'} · ${c.maintenance ? '점검 중' : '정상 운영'}`),
          actions(
            button('새로고침', () => request('dashboard')),
            button('잠금', () => {
              sessionOwner = '';
              cloud.lockAdmin();
              data = null;
              closeAllModals();
              showToast('관리자 세션을 잠갔어요.');
            }))),
        sessionOwner && !ownConnected && row(hint('이 관리자 기기가 아직 본인 계정에 연결되지 않았어요.'),
          button('내 기기 즉시 연결', async () => {
            if (busy || closed) return;
            await cloud.connectOwner(sessionOwner);
            if (!closed) request('dashboard');
          }, 'btn-primary')),
        hint(`오늘 ${data.counts.today}/${c.total_daily}회 · 이번 달 ${data.counts.this_month}/${c.total_monthly}회 (한국 시간)`),
        actions(...tabs));
      if (tab === '설정') settings(c);
      else if (tab === '진단') diagnostics();
      else if (tab === '로그') { content.appendChild(logSlot = stack()); renderLogs(); }
      else {
        const list = tab === '승인함' ? pending : data.users;
        if (!list.length) content.appendChild(hint(tab === '승인함' ? '대기 중인 신청이 없어요.' : '등록된 사용자가 없어요.'));
        for (const user of list) content.appendChild(member(user));
      }
      card.querySelector('.modal-body').scrollTop = 0;
    }

    function member(u) {
      const label = `${u.display_name || u.nickname || '기존 계정'} · ${u.email || u.user_id.slice(0, 8)}`;
      const channelLabel = channels[u.app_channel] || u.app_channel || '실사용';
      const save = (action, more = {}) => request('users', { user: u.user_id, version: u.version, action, ...more });
      const box = el('section', { className: 'panel settings-stack' }, [
        heading(`[${channelLabel}] ${label}`), hint(`${u.tier} · ${u.blocked ? '차단됨' : '신청 ' + time(u.requested_at)}`), u.memo && hint(u.memo),
      ]);
      for (const [key, title] of Object.entries(services)) {
        const state = u[key];
        if (tab === '승인함' && state !== 'pending') continue;
        const change = action => save(action, { service: key });
        box.appendChild(row(hint(`${title} · ${states[state]}`),
          state === 'pending' && actions(
            button('승인', () => change('approve'), 'btn-primary'),
            button('거절', () => change('deny'))),
          state === 'approved' && button('해제', () => openConfirmDialog(key === 'dots' ? 'GPT 연결 해제' : title + ' 해제',
            label + (key === 'dots' ? '의 GPT 권한과 연결을 해제할까요?' : '의 사진 인식 권한을 해제할까요?'),
            '해제', () => { change('revoke'); }, true))));
      }
      if (tab === '사용자') {
        const isAdminOwner = u.app_channel === 'admin' && u.tier === 'OWNER';
        const tierChoices = isAdminOwner ? ['OWNER'] : ['FREE', 'VIP', 'PRO'];
        const tier = select(tierChoices.map(t => [t, t]), tierChoices.includes(u.tier) ? u.tier : tierChoices[0]);
        tier.disabled = isAdminOwner;
        const daily = number(u.daily);
        const monthly = number(u.monthly);
        box.append(
          el('details', {}, [
            el('summary', { text: '운영 상세' }),
            button('이 사용자 로그 보기', () => showLogs(false, u.user_id)),
            hint(`최근 동기화 ${time(u.last_sync)} · 스냅샷 ${u.snapshots}개 · GPT ${u.linked ? '연결됨' : '미연결'}`),
            u.dots !== 'pending' && u.dots !== 'approved' && row(hint(`기존 동기화 권한 · ${states[u.cloud]}`),
              u.cloud === 'pending' && actions(
                button('승인', () => save('approve', { service: 'cloud' })),
                button('거절', () => save('deny', { service: 'cloud' }))),
              u.cloud === 'approved' && button('해제', () => openConfirmDialog('기존 동기화 권한 해제',
                label + '의 동기화 권한을 해제할까요?', '해제', () => save('revoke', { service: 'cloud' }), true))),
          ]),
          hint(`오늘 ${u.today}회 · 이번 달 ${u.this_month}회 · 빈칸은 기본 한도`),
          field('등급', tier), row(field('일 한도', daily), field('월 한도', monthly)),
          actions(button('등급·한도 저장', () => {
            try { save('limits', { tier: tier.value, daily: read(daily, true), monthly: read(monthly, true) }); }
            catch (error) { showToast(error.message); }
          }), button(u.blocked ? '차단 해제' : '계정 차단', () => openConfirmDialog('계정 상태 변경',
            label + (u.blocked ? '의 재신청을 허용할까요?' : '의 모든 권한과 GPT 연결을 해제하고 차단할까요?'),
            '확인', () => { save(u.blocked ? 'unblock' : 'block'); }, !u.blocked), u.blocked ? '' : 'btn-danger', isAdminOwner)));
      }
      return box;
    }

    function settings(c) {
      const key = input('password', '', { maxlength: 512, placeholder: c.hasKey ? '등록됨 · 교체할 때만 입력' : '새 키 입력' });
      const model = input('text', c.model, { maxlength: 120 });
      const notice = el('textarea', { className: 'field-input', value: c.notice, maxlength: 300, rows: 3 });
      const controls = {};
      const logLevel = select([['OFF', '꺼짐'], ['ERROR', '에러만'], ['WARN', '에러+경고 (기본)'],
      ['INFO', '주요 흐름'], ['DEBUG', '상세 디버그']], c.log_upload_level || 'WARN');
      const toggle = (name, title) => {
        controls[name] = el('input', { type: 'checkbox', checked: !!c[name] });
        return el('label', { className: 'setting-row' }, [title, controls[name]]);
      };
      const limit = (name, label) => field(label, controls[name] = number(c[name]));
      const bridge = global.JokjebiAndroid;
      const currentAdminVersion = bridge?.appVersionName?.()
        ? `현재 관리자 앱: v${bridge.appVersionName()}` + (bridge.appVersionCode?.() ? ` (${bridge.appVersionCode()})` : '')
        : '';
      content.append(
        toggle('enabled', '사진 인식 허용'), toggle('pilot', 'VIP·OWNER만 시범 사용'),
        field('Gemini API 키', key), toggle('clearKey', '등록된 키 삭제'), field('모델', model),
        hint('0은 중지예요. 외부 호출 실패도 1회로 계산해요.'),
        row(limit('daily', '기본 일 한도'), limit('monthly', '기본 월 한도')),
        row(limit('total_daily', '전체 일 한도'), limit('total_monthly', '전체 월 한도')),
        toggle('maintenance', '온라인 서비스 점검'), field('공지', notice), limit('min_version', '최소 권장 versionCode'),
        currentAdminVersion && hint(currentAdminVersion),
        field('로그 수집 레벨', logLevel),
        button('운영 설정 저장', () => {
          try {
            const next = { version: c.version, model: model.value.trim(), notice: notice.value.trim(), log_upload_level: logLevel.value };
            for (const [name, node] of Object.entries(controls)) {
              next[name] = node.type === 'checkbox' ? Number(node.checked) : read(node);
            }
            next.clearKey = !!next.clearKey;
            if (key.value.trim()) next.key = key.value.trim();
            if (next.clearKey && (next.key || next.enabled)) throw new Error('키 삭제 시 인식을 끄고 새 키 입력란을 비워 주세요.');
            if (next.enabled && !next.key && !c.hasKey) throw new Error('먼저 API 키를 등록해 주세요.');
            openConfirmDialog('운영 설정 적용', '모든 사용자에게 새 설정을 적용할까요?', '적용', () => {
              key.value = '';
              request('ai-config', next);
            });
          } catch (error) { showToast(error.message); }
        }, 'btn-primary'));
    }

    function showLogs(own, userId) {
      tab = '로그';
      local = own;
      if (userId) {
        Object.assign(filters, { view: 'problems', range: '7d', channel: '', component: '', userId, q: '' });
        searchDraft = '';
      }
      if (data) render();
      else {
        content.replaceChildren(button('관리자 로그인으로 돌아가기', () => { tab = '승인함'; login(); }), logSlot = stack());
      }
      loadLogs();
    }

    async function loadLogs(more = false) {
      const version = ++logRequest;
      logError = '';
      if (!more) { logItems = []; logCursor = null; }
      logLoading = true;
      renderLogs();
      try {
        if (local) {
          const items = JSON.parse(global.JokjebiAndroid.getLocalLogs());
          const now = Date.now();
          const cutoff = now - day * { '24h': 1, '7d': 7, '30d': 30 }[filters.range];
          logItems = items.filter(item => item.created_at >= cutoff && (!filters.component || filters.component === item.component) &&
            (!filters.q || [item.event, item.error_type, item.callsite, item.component].join(' ').toLowerCase().includes(filters.q.toLowerCase())))
            .sort((a, b) => b.created_at - a.created_at);
          logSummary = {
            error24h: items.filter(item => item.level === 'ERROR' && item.created_at >= now - day).length,
            warn24h: items.filter(item => item.level === 'WARN' && item.created_at >= now - day).length
          };
        } else {
          const body = Object.fromEntries(Object.entries(filters).filter(([, value]) => value));
          if (more) body.cursor = logCursor;
          const result = await cloud.admin('logs', { ...body, owner: sessionOwner });
          if (closed || version !== logRequest) return;
          logItems.push(...result.items);
          logSummary = result.summary;
          logUsers = result.users;
          logCursor = result.nextCursor;
        }
      } catch (error) {
        if (closed || version !== logRequest) return;
        if (error.code === 'invalid_admin') {
          sessionOwner = '';
          cloud.lockAdmin();
          data = null;
          logItems = [];
          logUsers = [];
          tab = '승인함';
          status.textContent = '관리자 인증을 다시 확인해 주세요.';
          login();
        } else logError = local ? '이 기기 로그를 읽지 못했어요.' : '서버 로그를 불러오지 못했어요.';
      } finally {
        if (!closed && version === logRequest) {
          logLoading = false;
          if (tab === '로그') renderLogs();
        }
      }
    }

    function logDetails(group) {
      const { item, count, oldest } = group;
      const timestamp = (count > 1 ? time(oldest) + ' ~ ' : '') + time(item.created_at) + ' (KST)';
      const code = item.component + ' · ' + item.event + (item.error_type ? ' (' + item.error_type + ')' : '');
      const location = [item.source, item.callsite].filter(Boolean).join(' · ');
      const meta = typeof item.meta_json === 'string' ? item.meta_json : JSON.stringify(item.meta_json);
      return [timestamp, code, location, meta && meta !== '{}' ? meta : ''].filter(Boolean);
    }

    function copyLogGroups(groups) {
      copyText('가계부 진단 로그', groups.map(group => {
        const item = group.item;
        return [[severity[item.level], channels[item.app_channel], logTitle(item), appVersion(item),
        group.count > 1 ? '×' + group.count : ''].filter(Boolean).join(' · '), ...logDetails(group)].join('\n');
      }).join('\n\n'));
    }

    function renderLogs() {
      if (!logSlot?.isConnected) return;
      const chip = (text, click, selected) => {
        const node = button(text, click, selected ? 'btn-primary' : '');
        node.setAttribute('aria-pressed', String(selected));
        return node;
      };
      const change = (name, value) => { filters[name] = value; loadLogs(); };
      const users = logUsers.length ? logUsers : (data?.users || []);
      const displayName = u => u?.display_name || u?.nickname || '기존 계정';
      const userName = id => {
        const matched = users.find(u => u.user_id === id);
        return matched ? displayName(matched) : '등록 사용자';
      };
      const userOption = u => {
        const ch = channels[u.app_channel] || u.app_channel;
        return (ch ? `[${ch}] ` : '') + displayName(u) + ' (' + u.user_id.slice(0, 6) + ')';
      };
      const groups = groupLogs(logItems);
      const openCards = new Set(Array.from(logSlot.querySelectorAll('.log-card[open]'), node => node.dataset.logId));
      const search = input('search', searchDraft, {
        maxlength: 80, placeholder: '이벤트·오류 코드·파일',
        onInput: event => { searchDraft = event.currentTarget.value; }
      });
      const component = select([['', '전체 기능'], ...Object.entries(logComponents)], filters.component,
        () => change('component', component.value));
      const range = select(Object.entries(ranges), filters.range, () => change('range', range.value));
      const user = select([['', '전체 사용자'], ...users.map(u => [u.user_id, userOption(u)])], filters.userId,
        () => change('userId', user.value));
      const details = el('details', { className: 'log-filters' }, [
        el('summary', { text: '세부 필터' }),
        row(field('기능', component), !local && field('사용자', user), field('기간', range)),
        el('form', { onSubmit: event => { event.preventDefault(); searchDraft = search.value; change('q', searchDraft.trim()); } },
          [row(field('검색', search), el('button', { type: 'submit', className: 'btn btn-compact', text: '검색' }))]),
      ]);
      details.open = Boolean(logSlot.querySelector('.log-filters')?.open || filters.q || filters.component || filters.userId);
      logSlot.replaceChildren(
        actions(...(data ? [['problems', '에러·경고'], ['errors', '에러만'], ['all', '전체']].map(([value, name]) =>
          chip(name, () => { local = false; change('view', value); }, !local && filters.view === value)) : []),
          chip('이 기기 로컬', () => showLogs(true), local)),
        details,
      );
      if (logSummary && !logLoading && !logError) {
        logSlot.prepend(heading(`최근 24시간 · 에러 ${logSummary.error24h}건 · 경고 ${logSummary.warn24h}건`));
      }
      if (!local) details.before(actions(...[['', '전체 앱'], ...Object.entries(channels)].map(([value, name]) =>
        chip(name, () => change('channel', value), filters.channel === value))));
      if (logLoading) logSlot.appendChild(el('div', { role: 'status', className: 'muted-text', text: '로그를 불러오는 중…' }));
      if (logError) logSlot.appendChild(row(hint(logError), button('다시 시도', () => loadLogs())));
      if (!groups.length && !logLoading && !logError) {
        const label = local || filters.view === 'all' ? '로그' : filters.view === 'errors' ? '오류' : '오류·경고';
        logSlot.appendChild(hint(`최근 ${ranges[filters.range]}간 표시할 ${label}가 없어요.`));
      }
      for (const group of groups) {
        const { item, count } = group;
        logSlot.appendChild(el('details', { className: 'log-card panel', dataset: { logId: item.id }, open: openCards.has(item.id) }, [
          el('summary', {}, [
            el('span', { className: 'log-title' }, [
              el('span', { className: 'log-level log-level-' + item.level.toLowerCase(), text: severity[item.level] }),
              el('span', { className: 'log-level', text: channels[item.app_channel] }),
              el('strong', { text: logTitle(item) }),
            ]),
            el('span', { className: 'log-context' }, [
              el('span', {
                className: 'muted-text',
                text: [shortTime(item.created_at), item.user_id && userName(item.user_id), appVersion(item)].filter(Boolean).join(' · ')
              }),
              count > 1 && heading('×' + count),
            ]),
          ]),
          el('div', { className: 'log-detail' }, [
            ...logDetails(group).map(line => hint(line)),
            actions(button('원인 분석용 복사', () => copyLogGroups([group])),
              item.user_id && button('이 사용자 로그만 보기', () => showLogs(false, item.user_id))),
          ]),
        ]));
      }
      logSlot.appendChild(actions(
        local && button('로컬 새로고침', () => loadLogs()),
        !local && logCursor && button('더 불러오기', () => loadLogs(true), '', logLoading),
        groups.length > 0 && button('목록 복사', () => copyLogGroups(groups)),
        data && !local && button('테스트 로그 비우기', () => openConfirmDialog('테스트 로그 비우기',
          '테스트 앱에서 수집한 서버 로그를 삭제할까요?', '비우기', clearDevLogs, true), 'btn-danger', logLoading),
      ));
    }

    async function clearDevLogs() {
      try {
        const result = await cloud.admin('logs/clear', { scope: 'dev', owner: sessionOwner });
        if (closed) return;
        showToast(`테스트 로그 ${result.deleted}건을 삭제했어요.`);
        request('dashboard');
      } catch (_) {
        if (!closed) showToast('테스트 로그를 비우지 못했어요.');
      }
    }

    function diagnostics() {
      content.appendChild(heading('최근 24시간 · 한국 시간'));
      if (!data.recent.length) content.appendChild(hint('호출·오류 기록이 없어요.'));
      for (const item of data.recent) {
        content.appendChild(hint(`${events[item.result] || item.result} ${item.count}건 · 최근 ${time(item.latest)}`));
      }
      content.appendChild(heading('최근 운영 변경 20건'));
      for (const item of data.audit) {
        const [action, service] = item.result.split('_');
        const label = events[item.result] || `${services[service] || '기존 동기화'} ${events[action]}`;
        content.appendChild(hint(`${time(item.created_at)} · ${item.user_id?.slice(0, 8) || '전체'} · ${label}`));
      }
    }

    if (sessionOwner || cloud.snapshot().adminUnlocked) request('dashboard');
    else login();
  };
})(window);
