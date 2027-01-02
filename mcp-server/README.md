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
```

## 중앙 운영 전환

`0003_operations.sql`은 기존 가계부와 기기 토큰을 유지하면서 기존 사용자의 클라우드와 GPT를 허용합니다. 사진 인식은 기본 중지이며 별도 승인을 받습니다. 기존 운영 DB의 백업과 대상 계정을 확인하고 마이그레이션을 먼저 적용합니다. 구형 서버에는 새 앱의 신청·상태 API가 없습니다.

Worker에 서로 다른 비밀값 두 개를 등록합니다. 각각 암호학적으로 무작위인 32바이트를 표준 Base64로 인코딩한 값을 사용합니다. 관리자 인증값은 기기 연결 코드와 별도입니다. 셸 기록, 저장소, APK에 값을 넣지 않습니다. 로컬 개발에는 Git에서 제외한 `.dev.vars`를 사용합니다.

```powershell
npx wrangler secret put ADMIN_TOKEN
npx wrangler secret put VISION_MASTER_KEY
npx wrangler deploy
```

- `ADMIN_TOKEN`은 Google로 로그인할 수 없을 때 관리자 앱, 웹 또는 CLI에서 사용하는 비상 인증값입니다. 유출되면 Worker에서 즉시 교체합니다.
- `VISION_MASTER_KEY`는 D1의 Gemini 키를 암호화합니다. 안전한 장소에 백업합니다. 교체할 때는 인식을 먼저 끄고 새 마스터키 적용 후 관리자 앱에서 Gemini 키를 다시 등록합니다.
- 관리자 앱의 **설정 → 관리자 운영 · 승인함 → 설정**에서 모델, 키, 개인 기본·전체 한도와 사진 인식 허용을 설정합니다. 실제 키는 조회할 수 없습니다. 0은 중지이며 사용자별 빈칸은 기본값입니다. VIP·OWNER 시범 공개 역시 승인된 사용자만 이용합니다.
- 실사용·테스트 앱의 설정에서 Google로 로그인한 뒤 서비스를 신청합니다. 승인함에 앱 종류, Google 이름, 이메일이 표시됩니다. GPT 연동을 승인하면 앱 사용 중(포그라운드) 자동 동기화도 시작됩니다. 승인 상태는 앱 복귀 시와 사용 중 1분 간격으로 갱신합니다.
- **사용자** 화면에서 계정 차단·해제와 한도 변경을 수행합니다. 관리자가 GPT 연동을 해제하면 GPT 연결과 자동 동기화 권한이 함께 해제됩니다. 기기를 바꾸거나 앱을 다시 설치하면 같은 Google 계정으로 서버 장부와 승인 상태를 복구할 수 있습니다.
- **진단**에는 한국 시간 기준 최근 24시간의 인식 결과·충돌과 최근 운영 변경 20건이 표시됩니다. 동기화 시각은 분 단위로 갱신합니다. 이미지와 인식 결과는 Worker가 중계하며 D1 운영 기록에는 저장하지 않습니다. 이력 표시 범위와 DB 보존 기간은 별개이며 현재 자동 삭제는 없습니다.

## Google 로그인 및 ChatGPT 연결

Google OAuth 웹 클라이언트의 승인된 리디렉션 URI에 `https://jokjebi-mcp.ehgns630.workers.dev/oauth/google/callback`을 등록합니다. `0004_google_auth.sql`을 적용하고 Worker에 `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `OWNER_EMAIL`을 등록한 뒤 배포합니다. Google OAuth 앱이 테스트 모드인 경우 사용할 계정을 Google Cloud Console의 테스트 사용자에 추가합니다.

```powershell
npx wrangler d1 migrations apply DB --remote
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put OWNER_EMAIL
npx wrangler deploy
```

1. Android 앱의 **설정 → 사진 인식 · GPT 연동**에서 Google로 로그인합니다. 기존 기기 계정을 승계할 경우 기존 앱을 삭제하거나 기기 연결을 해제하기 전에 로그인합니다.
2. 관리자 앱에서 `OWNER_EMAIL`로 로그인하면 기존 `OWNER`에 연결됩니다. 관리자 운영 인증은 앱 종료 또는 **잠금**까지 유지됩니다.
3. 실사용 앱에서 GPT 연동을 신청하고 승인되면 **GPT 연결 주소 복사**를 눌러 사용자 지정 MCP 서버를 등록합니다. 이름은 **족제비 가계부**, 인증 방식은 **OAuth**입니다.
4. ChatGPT 연결 화면에서 가계부 앱과 같은 Google 계정을 선택하고 **허용**을 누릅니다. **GPT 연결 해제**로 해당 계정의 ChatGPT 연결을 끊을 수 있습니다.

서버는 OpenAI의 동적 클라이언트 등록과 PKCE S256을 지원합니다. 접근·갱신 토큰은 서버에 해시로 저장하고 앱의 기기 토큰은 Android Keystore로 보호합니다. Android 앱은 로그인 없이 로컬 장부를 사용할 수 있고 PC 단독 HTML은 로컬에서 동작합니다.

## 동기화와 복구

변경은 항목별 리비전으로 반영됩니다. 앱은 오프라인에서도 편집을 저장하며 다시 연결하면 미전송 변경을 재시도합니다. 이미 장부가 있는 계정에 처음 연결하는 기기는 같은 ID의 항목에 서버 기록을 적용합니다. 동기화한 뒤 양쪽에서 같은 항목을 바꾸면 최근 편집 시각을 사용합니다. 관리 월 겹침처럼 함께 저장할 수 없는 변경은 오류를 표시하고 로컬 기록을 보존합니다. 한 번의 전송은 750KB로 제한됩니다.

서버는 GPT가 변경하기 전 값을 최근 30회까지 보관합니다. MCP의 되돌리기 도구는 해당 변경의 영향 범위에만 적용됩니다. 같은 항목에 후속 편집이 있거나 복구하면 장부 구성이 충돌하는 경우 현재 상태를 유지합니다.
