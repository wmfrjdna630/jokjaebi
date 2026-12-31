# 족제비 가계부 MCP

Cloudflare Worker와 D1으로 Android 가계부를 동기화하고, 계정별로 ChatGPT에서 거래·고정비·관리 월을 조회하고 편집합니다. 서버와 앱이 `web/ledger.js`의 잔액 및 한국 공휴일 계산을 공유합니다.

## 실행과 배포

```powershell
cd mcp-server
npm ci
npm run check
npm test
npx wrangler d1 migrations apply DB --local
npm run dev
```

기존 운영 D1은 `wrangler.jsonc`의 `DB` 바인딩을 사용합니다. 다른 Cloudflare 계정으로 배포하는 경우 `npx wrangler d1 create jokjebi-ledger`로 D1을 만든 뒤 데이터베이스 ID와 `PUBLIC_ORIGIN`을 변경합니다. 로그인한 계정에 마이그레이션과 Worker를 적용합니다.

```powershell
npx wrangler login --scopes account:read user:read workers_scripts:write d1:write
npx wrangler d1 migrations apply DB --remote
npx wrangler deploy
```

## 기기와 ChatGPT 연결

두 사용자에게 각자 다른 앱 연결 코드를 발급합니다. 코드는 24시간 동안 한 번 사용할 수 있고, Git에서 제외된 `.local` 폴더에 저장됩니다. 앱을 다시 연결하거나 같은 계정에 기기를 추가할 때는 기존 파일의 사용자 ID와 `--user 사용자-UUID`를 사용합니다.

```powershell
npm run invite -- --remote owner
npm run invite -- --remote partner
```

1. Android 앱에서 **설정 → 클라우드 동기화 / 닷츠 연동**을 열고 각자의 서버 주소와 앱 연결 코드를 입력합니다. 기존 로컬 장부는 첫 동기화 때 서버에 반영됩니다.
2. **닷츠 연결 코드 발급**을 눌러 10분짜리 일회용 코드를 받습니다.
3. ChatGPT에서 사용자 지정 MCP 서버를 추가합니다. 이름은 **족제비 가계부**, 서버 URL은 `https://jokjebi-mcp.ehgns630.workers.dev/mcp`, 인증 방식은 **OAuth**입니다. 자동 검색이나 동적 클라이언트 등록을 사용합니다.
4. 브라우저에 열린 족제비 연결 승인 화면에 앱에서 받은 닷츠 연결 코드를 입력합니다. 닷츠에서 플러그인을 켜고 “지출이나 수입을 말하면 족제비 가계부에 바로 등록하고, 잔액이나 고정비 질문은 가계부 도구로 조회해 줘”라고 지침을 추가합니다.
5. 설정의 **닷츠 권한 해제**로 해당 계정의 모든 ChatGPT 토큰을 취소할 수 있습니다. **이 기기 연결 해제**는 현재 Android 기기의 토큰을 취소합니다.

OAuth는 OpenAI의 동적 클라이언트 등록과 PKCE S256을 지원합니다. 접근·갱신 토큰은 서버에 해시로 저장하고 앱의 기기 토큰은 Android Keystore로 보호합니다. Google 로그인은 Play 스토어 단계에서 추가할 인증 방식입니다. PC 단독 HTML은 기존 로컬 방식으로 동작합니다.

## 동기화와 복구

변경은 항목별 리비전으로 반영됩니다. 앱은 오프라인에서도 편집을 저장하며 다시 연결하면 미전송 변경을 재시도합니다. 이미 장부가 있는 계정에 처음 연결하는 기기는 같은 ID의 항목에 서버 기록을 적용합니다. 동기화한 뒤 양쪽에서 같은 항목을 바꾸면 최근 편집 시각을 사용합니다. 관리 월 겹침처럼 함께 저장할 수 없는 변경은 오류를 표시하고 로컬 기록을 보존합니다. 한 번의 전송은 750KB로 제한됩니다.

서버는 닷츠가 변경하기 전 값을 최근 30회까지 보관합니다. **되돌리기**는 해당 변경의 영향 범위에만 적용됩니다. 같은 항목에 후속 편집이 있거나 복구하면 장부 구성이 충돌하는 경우 현재 상태를 유지합니다.
