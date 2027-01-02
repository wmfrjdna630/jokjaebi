# 족제비 가계부 · Google Play Store 출시 가이드

이 문서는 `jokjaebi`(족제비 가계부, 현재 `v0.2.4` / `versionCode 12`)를 기준으로 Obtainium 개인 배포에서 **Google Play Store 정식 출시**로 전환하기 위해 **코드·빌드·권한·데이터 보안·개인정보처리방침·스토어 심사**까지 준비해야 할 내용을 정리한 최신 가이드입니다.

---

## 0. 현재 프로젝트 상태 요약 (`v0.2.4`, `versionCode 12`)

### 이미 충족된 항목
- **Target / Compile SDK**: [app/build.gradle](app/build.gradle)에 `compileSdk 36`, `targetSdk 36`, `minSdk 30` 설정으로 최신 Android 16(API 36) 타겟 요건을 충족합니다.
- **64비트 및 16KB 메모리 페이지 크기 지원**: 순수 Kotlin/WebView 프로젝트로 네이티브(`.so`) 라이브러리가 없어 별도 NDK 재컴파일 없이 호환됩니다.
- **릴리스 빌드·R8 난독화 구성**: `app/build.gradle`에 `buildTypes.release`(`debuggable false`, `minifyEnabled true`, `shrinkResources true`)와 [app/proguard-rules.pro](app/proguard-rules.pro)(`@JavascriptInterface` 유지 규칙 포함)가 구성되어 있습니다.
- **네트워크 보안 및 백업 격리**: `usesCleartextTraffic="false"`, `allowBackup="false"`, `fullBackupContent="false"`, `data_extraction_rules.xml`(클라우드 백업·D2D 기기 전송 제외), `enableOnBackInvokedCallback="true"`가 적용되어 있습니다.
- **실제 매니페스트 권한 및 기능 범위** ([AndroidManifest.xml](app/src/main/AndroidManifest.xml)):
  - `INTERNET`, `ACCESS_NETWORK_STATE`: 선택적 Google 로그인, 클라우드 장부 동기화, Gemini 사진 인식, ChatGPT MCP 연동, 익명 진단 로그 전송 (`https://jokjebi-mcp.ehgns630.workers.dev`)
  - `POST_NOTIFICATIONS`, `RECEIVE_BOOT_COMPLETED`: 고정비 예정 알림 및 자동감지 거래 알림(재부팅 후 알람 복구)
  - `BIND_NOTIFICATION_LISTENER_SERVICE` (`BankNotificationListenerService`): 사용자가 명시적으로 켠 경우에만 은행·카드 결제 푸시 알림을 감지해 대기함에 임시 저장
  - `SYSTEM_ALERT_WINDOW`: 사용자가 명시적으로 켠 경우에만 감지된 거래를 바로 등록할 수 있는 오버레이 팝업 표시
  - *(로그인 없이 완전 오프라인 로컬 가계부로도 모든 핵심 기능을 사용할 수 있습니다.)*

### 출시 전 추가로 작업해야 할 핵심 항목
1. **업로드 키스토어 생성**: Play Store 전용 업로드 키(`.jks`) 생성 및 `keystore.properties` / GitHub Actions 시크릿(`ANDROID_RELEASE_*`) 등록
2. **리소스**: 적응형 앱 아이콘(`Adaptive Icon`, `mipmap-anydpi-v26`) 추가
3. **웹 문서**: 실제 온라인 기능을 모두 반영한 **개인정보처리방침(Privacy Policy)** 및 **계정·데이터 삭제 안내** 공개 URL 게시
4. **그래픽/문구**: 스토어 아이콘(`512×512`), 그래픽 이미지(`1024×500`), 스크린샷, 앱 설명 작성
5. **Play Console 정책 설문**: 데이터 보안(Data Safety), 계정 삭제 URL, 권한 사용 목적 소명(알림 리스너·오버레이), 심사 테스트 계정 안내 작성
6. **테스트/출시**: *(개인 개발자 계정인 경우)* **비공개 테스트 12명 · 14일 연속** 완료 후 프로덕션 출시 신청

---

## 1. Google Play Console 개발자 계정 준비

1. [Google Play Console](https://play.google.com/console)에서 개발자 계정을 생성합니다 (최초 1회 등록비 \$25).
2. 신원 확인(신분증/전화번호/결제 수단 인증) 및 공개용 개발자 연락처(이메일·주소 등)를 등록합니다.
3. **개인 계정 vs 조직(법인) 계정 확인**:
   - **개인 계정**(2023-11-13 이후 개설): 정식 출시 전 **비공개 테스트에서 최소 12명의 테스터가 14일 연속 옵트인** 상태를 유지해야 프로덕션 심사를 신청할 수 있습니다.
   - **조직(법인) 계정**: 12명·14일 비공개 테스트 의무가 면제됩니다(사업자 인증 및 D-U-N-S 번호 필요).

---

## 2. 릴리스 서명 키·빌드·Obtainium 전환 절차

### 2-1. Google Play 업로드 키스토어 생성
Google Play는 `CN=Android Debug` 디버그 키로 서명된 빌드를 거부합니다. Play Store 전용 업로드 키를 생성하고 **안전한 외부 저장소에 반드시 백업**하세요.

```powershell
keytool -genkeypair -v -keystore jokjebi-upload-key.jks -keyalg RSA -keysize 2048 -validity 10000 -alias jokjebi
```

- 프로젝트 루트에 `keystore.properties`를 생성합니다 (`.gitignore`에 `/keystore.properties`, `*.jks`, `*.keystore`가 이미 등록되어 있어 커밋되지 않습니다):
  ```properties
  storeFile=C:/보관경로/jokjebi-upload-key.jks
  storePassword=키스토어_비밀번호
  keyAlias=jokjebi
  keyPassword=키_비밀번호
  ```
- GitHub Actions CI 자동 서명을 사용하려면 저장소 Secrets에 아래 5개를 등록합니다:
  - `ANDROID_RELEASE_KEYSTORE_BASE64`
  - `ANDROID_RELEASE_STORE_PASSWORD`
  - `ANDROID_RELEASE_KEY_ALIAS`
  - `ANDROID_RELEASE_KEY_PASSWORD`
  - `ANDROID_RELEASE_KEYSTORE_SHA256` (선택, 인증서 SHA-256 검증용)

> [!IMPORTANT]
> **Obtainium 기존 사용자 전환 안내**: 현재 Obtainium으로 설치된 기존 앱은 `ANDROID_DEBUG_KEYSTORE_BASE64` 인증서로 서명되어 있습니다. Google Play 업로드 키로 전환하면 서명 인증서가 달라지므로, 기존 Obtainium 사용자는 **설정 → 데이터 백업 → JSON 내보내기**로 백업(또는 Google 클라우드 동기화 연결) 후 기존 앱을 삭제하고 Play Store 버전을 새로 설치해야 합니다.

### 2-2. Play Store 업로드용 `.aab` 생성 및 R8 검증
```powershell
.\gradlew.bat :app:testProdDebugUnitTest :app:lintProdDebug :app:bundleProdRelease
```
- 생성 파일 경로: `app/build/outputs/bundle/prodRelease/app-prod-release.aab`
- R8(`minifyEnabled true`, `shrinkResources true`)이 적용되므로, 업로드 전 반드시 `assembleProdRelease` 또는 `bundleProdRelease` 설치본으로 **WebView 브리지(`JokjebiAndroid`), JSON 백업/복원, 엑셀 내보내기, Google 로그인·클라우드 동기화, 사진 인식, 알림 자동감지, 고정비 알림**을 실제 기기에서 검증하세요.

### 2-3. 적응형 앱 아이콘(Adaptive Icon) 추가
현재 `app/src/main/res/drawable-nodpi/ledger_icon.png` 단일 PNG만 있어 Android Lint의 `IconLauncherShape` 경고가 발생합니다. 출시 전 Android Studio(`res` 우클릭 → `New → Image Asset`)로 `mipmap-anydpi-v26/ic_launcher.xml` 및 `ic_launcher_round.xml`을 생성하고 `AndroidManifest.xml`에 지정하세요.

---

## 3. 개인정보처리방침(Privacy Policy) 및 계정 삭제 안내 준비

Play Store 심사 통과를 위해 **실제 앱이 수집·전송하는 데이터와 일치하는** 개인정보처리방침 웹페이지(로그인 없이 열람 가능한 공개 URL)를 게시해야 합니다.

### 개인정보처리방침에 반드시 포함해야 할 항목
1. **기본 오프라인 동작**: 사용자는 로그인 없이 기기 내부에만 가계부 데이터를 저장해 사용할 수 있습니다.
2. **선택적 온라인 기능 이용 시 수집·처리하는 정보**:
   - **Google 계정 정보**: Google 로그인 시 계정 식별자(`sub`), 이메일 주소, 표시 이름(계정 식별·클라우드 동기화·서비스 승인 관리 목적)
   - **가계부 데이터**: 클라우드 동기화 또는 ChatGPT(MCP) 연동 승인 사용자가 동기화한 관리 월·거래 내역·고정비·예산 정보(Cloudflare D1에 계정별 격리 저장)
   - **사진 인식 이미지**: 사용자가 명시적으로 전송을 승인한 결제·내역 캡처 이미지(Cloudflare Worker를 거쳐 Google Gemini API로 중계되며, 서버 DB에 이미지 원문이나 인식 결과를 영구 보관하지 않음)
   - **진단 로그**: Google 로그인 기기에서 오류 추적을 위해 수집하는 비식별 진단 이벤트 코드·버전·오류 유형(거래명·금액·계좌번호·API 키 등 금융/개인정보 제외, 최대 7~30일 보관 후 자동 삭제)
   - **은행·카드 결제 알림**: 사용자가 알림 접근 권한을 켠 경우 기기 내부에서만 파싱하여 대기함에 최대 7일 임시 보관하며, 사용자가 등록하지 않은 알림 원문은 외부 서버로 전송하지 않음
3. **제3자 처리자 및 국외 이전 고지**: Cloudflare Workers/D1(동기화·중계), Google OAuth / Gemini API(로그인·사진 인식), OpenAI ChatGPT(사용자가 직접 OAuth로 MCP 연결을 허용한 경우)
4. **보관 기간 및 계정·데이터 삭제 방법 (Play Store 필수 요건)**:
   - 앱 내 `설정 → 로그아웃`으로 기기 토큰을 즉시 삭제할 수 있으며, 서버에 저장된 계정·장부·로그의 완전 삭제를 요청할 수 있는 **웹 삭제 요청 경로(또는 개발자 이메일 및 처리 기한)**를 명시해야 합니다.
5. **문의처 및 시행일**: 개발자 연락처 이메일과 시행일 기재.

---

## 4. 스토어 등록정보 그래픽·텍스트 자산 준비

| 항목 | 필수 여부 | 규격 | 비고 |
| --- | --- | --- | --- |
| **앱 아이콘** | 필수 | **512 × 512 px** (32비트 PNG, 최대 1MB) | 정사각형 권장 |
| **그래픽 이미지 (Feature Graphic)** | 필수 | **1024 × 500 px** (PNG/JPEG, 최대 15MB) | 앱 대표 배너 |
| **스마트폰 스크린샷** | 필수 | 최소 **2장** (권장 4~8장), 16:9 또는 9:16 | 달력, 거래·메모, 고정비, 설정·사진 등록 등 |
| **태블릿 스크린샷** | 선택 | 16:9 또는 9:16 | 등록 시 태블릿 노출 유리 |

- 메타데이터 정책 주의: 타사 브랜드명·특정 기기명, "최고/1위/무료 다운로드!" 등 과장 문구와 키워드 나열 금지.

---

## 5. Google Play Console 정책·설문 작성 가이드 (실제 구현 기준)

| 항목 | 족제비 가계부 (`v0.2.4`) 실제 기준 작성 방향 |
| --- | --- |
| **개인정보처리방침** | 3번 항목을 모두 반영한 공개 URL 입력 |
| **앱 액세스 권한** | 기본 로컬 기능은 로그인 없이 사용 가능하나, 클라우드 동기화·사진 인식·GPT 연동은 Google 로그인 및 관리자 승인이 필요하므로 **"일부 또는 전체 기능이 제한됨"**을 선택하고 심사팀 안내(로컬 기능 즉시 사용 가능 + 필요 시 승인된 테스트 Google 계정 제공)를 기재 |
| **데이터 보안 (Data Safety)** | **"예, 사용자 데이터를 수집하거나 공유합니다"** 선택<br>- **수집 항목**: 개인정보(이름, 이메일 주소, 사용자 ID — 앱 기능/계정 관리, 선택적), 금융 정보(사용자가 클라우드 동기화를 켠 경우 가계부 기록 — 앱 기능, 선택적), 사진(사용자가 사진 인식을 실행한 경우 일시 중계 — 앱 기능, 선택적), 앱 정보 및 성능(진단 로그 — 앱 기능/분석, 익명화)<br>- **전송 중 암호화**: 예 (HTTPS/TLS)<br>- **데이터 삭제 요청 방법 제공**: 예 (웹 삭제 요청 안내 URL 등록 필수) |
| **권한 사용 목적 안내** | `BIND_NOTIFICATION_LISTENER_SERVICE`(결제 푸시 자동감지 — 사용자 옵트인) 및 `SYSTEM_ALERT_WINDOW`(감지 거래 즉시 등록 팝업 — 사용자 옵트인)는 앱 설명·권한 안내 화면·심사 노트에 핵심 사용자 편익과 선택 권한임을 명확히 기술 |
| **광고 / 광고 ID** | **아니요** (현재 광고 SDK 및 `AD_ID` 미사용) |
| **콘텐츠 등급 (IARC)** | 전체이용가 |
| **타겟 연령층** | **만 18세 이상** 또는 **만 13세 이상** 권장 (만 13세 미만 미포함) |
| **금융 기능 (Financial features)** | 대출·투자·송금·결제 중개에 해당하지 않는 **단순 개인 가계부/예산 관리 앱**으로 정확히 선언 |
| **스토어 카테고리** | **금융(Finance)** 또는 **라이프스타일(Lifestyle)** |

---

## 6. 테스트 및 출시 단계

1. **내부 테스트(Internal Testing)**: `app-prod-release.aab` 업로드 후 실기기에서 오프라인 장부, JSON/엑셀, Google 로그인, 동기화, 사진 인식, 알림 자동감지, 고정비 알림 전체를 R8 릴리스 빌드로 검증합니다.
2. **비공개 테스트(Closed Testing — 개인 계정 필수)**: 12명 이상(권장 15~20명)이 14일 연속 옵트인 상태를 유지하고 피드백을 반영해 최소 1회 업데이트합니다.
3. **프로덕션 출시**: 프로덕션 액세스 승인 후 단계적 출시(20% → 50% → 100%)를 권장합니다.

---

## 7. 출시 직전 최종 체크리스트

- [ ] Play Store 전용 업로드 키(`.jks`) 생성, 외부 백업, `keystore.properties` / CI `ANDROID_RELEASE_*` 시크릿 등록
- [ ] `app/proguard-rules.pro` 적용 상태에서 `bundleProdRelease` 실기기 전 기능 검증
- [ ] 적응형 아이콘(`mipmap-anydpi-v26`) 추가 및 Lint 경고 0건 확인
- [ ] `versionCode` / `versionName` 갱신 (`AGENTS.md` 규칙 준수)
- [ ] 실제 온라인 기능(Google OAuth·Cloudflare·Gemini·MCP·진단 로그·계정 삭제)을 반영한 개인정보처리방침 공개 URL 게시
- [ ] Play Console 데이터 보안(수집=예), 계정 삭제 URL, 앱 액세스 안내, 권한 사용 목적 소명 작성 완료
- [ ] 아이콘(`512×512`), 그래픽 이미지(`1024×500`), 스크린샷 2장 이상 등록
- [ ] *(개인 계정)* 비공개 테스트 12명 · 14일 연속 유지 및 프로덕션 액세스 승인
