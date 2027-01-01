(function (global) {
  'use strict';

  const services = { vision: '사진 인식', dots: 'GPT 연동' };
  const channels = { prod: '실사용', dev: '테스트', admin: '관리자' };
  const states = { approved: '승인됨', pending: '대기', denied: '거절됨', none: '미신청' };
  const events = { approve: '승인', deny: '거절', revoke: '해제', block: '계정 차단', unblock: '차단 해제',
    limits: '등급·한도 변경', key_replace: '키 등록·교체', key_clear: '키 삭제', config: '운영 설정 변경',
    owner_device: '관리자 기기 연결',
    ok: '인식 성공', parse: '결과 형식 오류', timeout: '시간 초과', network: '연결 오류', pending: '처리 중',
    conflict: '동기화 충돌', 402: '402 크레딧 부족', 429: '429 호출 제한' };
  const time = value => value ? new Date(value).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' }) : '기록 없음';

  let sessionOwner = '';
  let adminOpen = false;

  global.JokjebiAdmin = function ({ el, cloud, openModal, openConfirmDialog, closeAllModals, showToast, field, select }) {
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
    const card = openModal({
      title: '관리자 운영', bodyNodes: [status, content], negative: '닫기',
      onClose: () => {
        closed = true;
        adminOpen = false;
        delete global.jokjebiAdminGoogleSignedIn;
        password.value = '';
        data = null;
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
      const tabs = ['승인함', '사용자', '설정', '진단'].map(name => button(
        name === '승인함' ? `승인함 ${pending.length}` : name, () => { tab = name; render(); }, name === tab ? 'btn-primary' : ''));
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
        const tier = select(['FREE', 'VIP', 'OWNER', 'PRO'].map(t => [t, t]), u.tier);
        const daily = number(u.daily);
        const monthly = number(u.monthly);
        box.append(
          el('details', {}, [
            el('summary', { text: '운영 상세' }),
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
            '확인', () => { save(u.blocked ? 'unblock' : 'block'); }, !u.blocked), u.blocked ? '' : 'btn-danger')));
      }
      return box;
    }

    function settings(c) {
      const key = input('password', '', { maxlength: 512, placeholder: c.hasKey ? '등록됨 · 교체할 때만 입력' : '새 키 입력' });
      const model = input('text', c.model, { maxlength: 120 });
      const notice = el('textarea', { className: 'field-input', value: c.notice, maxlength: 300, rows: 3 });
      const controls = {};
      const toggle = (name, title) => {
        controls[name] = el('input', { type: 'checkbox', checked: !!c[name] });
        return el('label', { className: 'setting-row' }, [title, controls[name]]);
      };
      const limit = (name, label) => field(label, controls[name] = number(c[name]));
      content.append(
        toggle('enabled', '사진 인식 허용'), toggle('pilot', 'VIP·OWNER만 시범 사용'),
        field('Gemini API 키', key), toggle('clearKey', '등록된 키 삭제'), field('모델', model),
        hint('0은 중지예요. 외부 호출 실패도 1회로 계산해요.'),
        row(limit('daily', '기본 일 한도'), limit('monthly', '기본 월 한도')),
        row(limit('total_daily', '전체 일 한도'), limit('total_monthly', '전체 월 한도')),
        toggle('maintenance', '온라인 서비스 점검'), field('공지', notice), limit('min_version', '최소 권장 versionCode'),
        button('운영 설정 저장', () => {
          try {
            const next = { version: c.version, model: model.value.trim(), notice: notice.value.trim() };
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
