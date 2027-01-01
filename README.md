# 족제비 가계부 · Android & Web

용돈을 받은 날짜에 30일짜리 관리 월을 열고, 날짜별 거래와 잔액을 확인하는 가계부입니다.  
단일 웹 코드(`web/`)를 본체로 사용해 **노트북 웹 브라우저**와 **안드로이드 앱(WebView)**에서 동일한 화면과 기능으로 동작합니다. 모든 기록은 각 기기의 로컬 저장소에 저장되며 오프라인에서 사용할 수 있습니다.

## 노트북(웹 브라우저)에서 보기

- **파일 1개만 전달해서 쓰기**: `dist/족제비가계부.html` 파일 하나에 HTML·CSS·JS·아이콘이 모두 포함돼 있어, 이 파일 1개만 카카오톡·이메일로 보내 Chrome / Edge에서 열면 바로 사용할 수 있습니다.
  - 기록이 브라우저에 계속 유지되도록 바탕화면 등 고정된 폴더에 저장해 두고 같은 파일로 여세요.
- `web/` 소스를 수정한 뒤 단일 파일을 다시 만들려면 PowerShell에서 `.\scripts\build-standalone-web.ps1`을 실행하면 됩니다.
- 안드로이드 빌드를 실행하면 `app/build/outputs/web/족제비가계부.html`과 `dist/족제비가계부.html`이 자동으로 갱신됩니다.

## Android APK (실사용 / 관리자 / 테스트용 분리) + Web 빌드

한 기기에 세 앱을 함께 설치할 수 있습니다. 가계부 저장소와 고정비 알림, 연동 계정은 패키지마다 독립적입니다. prod와 admin은 [중앙 서버 설정](mcp-server/README.md)을 마친 뒤 온라인 기능을 신청합니다. 단독 HTML은 로컬로 동작합니다.

| 구분 | Flavor | 패키지 ID (`applicationId`) | 앱 이름 | 용도 |
| --- | --- | --- | --- | --- |
| **실사용** | `prod` | `com.jokjebi.calendarbudget` | `족제비 가계부` | 실제 데이터 기록 (`main` 브랜치 기준) |
| **관리자** | `admin` | `com.jokjebi.calendarbudget.admin` | `족제비 가계부 관리자` | 개인 설치용 가계부와 승인함, AI 설정, 진단 |
| **테스트용** | `dev` | `com.jokjebi.calendarbudget.dev` | `족제비 가계부 (테스트)` | 새 기능·버그 테스트 (`develop` 브랜치 기준, 남색 아이콘·상단 `TEST` 배지) |

### GitHub Actions에서 APK 자동 빌드 & 다운로드 (SDK 설치 불필요)

`.github/workflows/build-apk.yml` 워크플로우가 브랜치 푸시 시 자동으로 APK를 빌드합니다.

- `develop` 브랜치 푸시 → **`jokjebi-test-apk`** (`족제비가계부_테스트_v<버전>.apk`) 자동 생성
- `main` 브랜치 푸시 → **`jokjebi-prod-apk`** (`족제비가계부_실사용_v<버전>.apk`) 자동 생성
- `v*` 릴리스 태그 푸시 → **GitHub Releases**에 태그 릴리즈 노트와 `jokjebi-budget-prod-v<버전>.apk` 자동 첨부
- GitHub 저장소의 **Actions → Build Android APK** 실행 결과 하단 **Artifacts** 또는 **Releases**에서 바로 다운로드해 폰에 설치할 수 있습니다. (수동 실행 시 `dev` / `prod` / `both` 선택 가능)

### 실사용 APK 서명 키 관리

- GitHub 저장소 **Settings → Secrets and variables → Actions → Repository secrets**의 `ANDROID_DEBUG_KEYSTORE_BASE64`에 기존 고정 키스토어를 등록합니다. 최초 설정 PC의 키는 `%USERPROFILE%\.android\debug.keystore`에 있습니다. 인증서 SHA-256 지문은 `3E:9F:08:4C:CF:BC:CB:1E:8D:E4:0E:31:DE:67:F9:E3:96:E6:BC:46:E8:15:E7:06:D5:FA:21:8D:12:A7:3A:B7`입니다.
- 원본 파일과 지문을 개인 암호화 저장소에 함께 백업해 두고 PC를 바꿀 때 동일한 파일을 복원합니다. 키 파일과 Base64 값은 Git과 로그에 남기지 않습니다. 로그인한 GitHub CLI가 있는 경우 키 값을 화면에 출력하지 않고 등록할 수 있습니다.

  ```powershell
  $keystore = Join-Path $env:USERPROFILE '.android\debug.keystore'
  [Convert]::ToBase64String([IO.File]::ReadAllBytes($keystore)) |
    gh secret set ANDROID_DEBUG_KEYSTORE_BASE64 --repo wmfrjdna630/jokjaebi
  ```

- Actions의 모든 `prod` 빌드는 고정 키가 있어야 실행됩니다. 복원한 키와 빌드된 APK의 서명 인증서가 각각 위 지문과 일치해야 실사용 APK가 업로드됩니다. **Actions 실행 요약**에서 검증된 APK 지문을 확인할 수 있습니다. 시크릿 누락 시 임시 키 빌드는 `dev`에만 허용됩니다.
- 다른 PC에서 실사용 APK를 직접 설치할 때도 같은 키로 빌드합니다. 빌드 전에 `JOKJEBI_DEBUG_KEYSTORE_PATH`에 복원한 키의 절대 경로를 지정할 수 있습니다. 설치 전에 Git Bash에서 `bash scripts/check-apk-signing.sh verify '<APK 경로>'`로 확인합니다.

### Obtainium 업데이트와 기존 설치 전환

- Obtainium에 `https://github.com/wmfrjdna630/jokjaebi`를 등록합니다. APK 필터를 설정했다면 `^jokjebi-budget-prod-v[0-9]+\.[0-9]+\.[0-9]+\.apk$`로 바꿉니다.
- GitHub에서 받은 `v0.1.0` 또는 `v0.1.1`이 폰에 설치돼 있다면, 위 지문 검증을 통과한 새 실사용 릴리스가 나온 뒤 한 번만 전환합니다.

  1. 기존 앱의 **설정 → 데이터 백업 → JSON 내보내기**에서 백업하고, 앱 저장소 밖에 저장된 파일을 확인합니다.
  2. 기존 앱을 삭제하고 Obtainium에서 검증된 새 실사용 버전을 설치합니다.
  3. **설정 → 데이터 백업 → 백업 파일 불러오기**에서 복원하고 기존 기록을 확인합니다.

- 이미 위 지문으로 서명된 실사용 앱은 일반 업데이트로 설치할 수 있습니다.

### 로컬 PC에서 직접 빌드

1. Android Studio에서 `jokjaebi` 프로젝트를 엽니다. SDK Manager에서 **Android 16 (API 36)**과 **Android SDK Build-Tools 35.0.0**을 설치합니다.
2. 명령줄에서는 JDK 17 이상을 사용하고 `ANDROID_HOME`을 SDK 경로로 지정합니다.
3. Windows PowerShell에서 용도에 맞게 빌드합니다.

   ```powershell
   # 테스트용 APK 빌드 (develop 브랜치)
   .\gradlew.bat :app:testDevDebugUnitTest :app:assembleDevDebug

   # 실사용 APK 빌드 (main 브랜치)
   .\gradlew.bat :app:testProdDebugUnitTest :app:lintProdDebug :app:assembleProdDebug

   # 개인 설치용 관리자 APK 빌드
   .\gradlew.bat :app:testAdminDebugUnitTest :app:lintAdminDebug :app:assembleAdminDebug

   # 실사용 + 테스트용 동시 빌드
   .\gradlew.bat :app:clean :app:testProdDebugUnitTest :app:assembleProdDebug :app:assembleDevDebug
   ```

4. 빌드가 끝나면 아래 경로에 결과물이 생성됩니다.
   - **실사용 Android APK**: `app/build/outputs/apk/prod/debug/족제비가계부_실사용_v<버전>.apk`
   - 관리자 APK는 `app/build/outputs/apk/admin/debug/족제비가계부_관리자_v<버전>.apk`입니다. Actions에는 관리자 APK를 업로드하지 않습니다.
   - **테스트용 Android APK**: `app/build/outputs/apk/dev/debug/족제비가계부_테스트_v<버전>.apk`
   - **Play Store 출시용 AAB**: `.\gradlew.bat :app:bundleProdRelease` → `app/build/outputs/bundle/prodRelease/app-prod-release.aab`
   - **단일 Web 파일 (테스트용)**: `app/build/outputs/web/족제비가계부.html` (`dist/족제비가계부.html`)

## Git 브랜치·커밋·버전 규칙

- `main`: **배포·실사용 전용** 브랜치 (`prod` 빌드 기준)
- `develop`: **개발·테스트 전용** 브랜치 (`dev` 빌드 기준)
- 자세한 브랜치 운영·커밋 메시지·버전(`v0.0.0` 기준 `0.0.1` / `0.1.0` / `1.0.0`)·푸시 규칙은 [GIT_WORKFLOW.md](./GIT_WORKFLOW.md)를 참고하세요.

## 기존 기록과 백업

- 안드로이드 앱은 기존 `ledger.json` 저장소를 그대로 유지하므로 기존 v2.1 앱에서 업데이트해도 기록이 유지됩니다.
- 기존 v1 WebView 앱에서 업데이트하거나 구버전 백업을 가져올 때도 버전 1·2 JSON 백업을 모두 불러올 수 있습니다.
- 핸드폰과 노트북 간 기록을 옮길 때는 **설정 → 데이터 백업**에서 **JSON 내보내기**로 저장한 파일을 다른 기기에서 **백업 파일 불러오기**로 선택하세요.

## 관리 월 사용

- **관리 → 고정비 관리**에서 고정 수입을 등록하고 **이 수입을 용돈으로 지정**을 선택하면 새 관리 월의 시작일에 수입이 반영됩니다.
- 달력에서 날짜 표의 왼쪽을 쓸어 날짜를 탐색하고, 오른쪽을 쓸어 페이지를 움직입니다.
- **설정 → 지난 관리 월 조회**에서 관리 월 하나를 골라 달력에서 열거나 `.xlsx`로 저장합니다.
