# 족제비 가계부 · Android & Web

용돈을 받은 날짜에 30일짜리 관리 월을 열고, 날짜별 거래와 잔액을 확인하는 가계부입니다.  
단일 웹 코드(`web/`)를 본체로 사용해 **노트북 웹 브라우저**와 **안드로이드 앱(WebView)**에서 동일한 화면과 기능으로 동작합니다. 모든 기록은 각 기기의 로컬 저장소에 저장되며 오프라인에서 사용할 수 있습니다.

## 노트북(웹 브라우저)에서 보기

- **파일 1개만 전달해서 쓰기**: `dist/족제비가계부.html` 파일 하나에 HTML·CSS·JS·아이콘이 모두 포함돼 있어, 이 파일 1개만 카카오톡·이메일로 보내 Chrome / Edge에서 열면 바로 사용할 수 있습니다.
  - 기록이 브라우저에 계속 유지되도록 바탕화면 등 고정된 폴더에 저장해 두고 같은 파일로 여세요.
- `web/` 소스를 수정한 뒤 단일 파일을 다시 만들려면 PowerShell에서 `.\scripts\build-standalone-web.ps1`을 실행하면 됩니다.
- 안드로이드 빌드를 실행하면 `app/build/outputs/web/족제비가계부.html`과 `dist/족제비가계부.html`이 자동으로 갱신됩니다.

## Android APK + Web 동시 빌드

1. Android Studio에서 `jokjaebi` 프로젝트를 엽니다. SDK Manager에서 **Android 16 (API 36)**과 **Android SDK Build-Tools 35.0.0**을 설치합니다.
2. 명령줄에서는 JDK 17 이상을 사용하고 `ANDROID_HOME`을 SDK 경로로 지정합니다.
3. Windows PowerShell에서 다음 명령을 실행합니다.

   ```powershell
   .\gradlew.bat :app:clean testDebugUnitTest lintDebug assembleDebug
   ```

4. 빌드가 끝나면 두 가지 결과물이 함께 생성됩니다.
   - **Android APK**: `app/build/outputs/apk/debug/app-debug.apk`
   - **단일 Web 파일**: `app/build/outputs/web/족제비가계부.html` (`dist/족제비가계부.html`)

## 기존 기록과 백업

- 안드로이드 앱은 기존 `ledger.json` 저장소를 그대로 유지하므로 기존 v2.1 앱에서 업데이트해도 기록이 유지됩니다.
- 기존 v1 WebView 앱에서 업데이트하거나 구버전 백업을 가져올 때도 버전 1·2 JSON 백업을 모두 불러올 수 있습니다.
- 핸드폰과 노트북 간 기록을 옮길 때는 **설정 → 데이터 백업**에서 **JSON 내보내기**로 저장한 파일을 다른 기기에서 **백업 파일 불러오기**로 선택하세요.

## 관리 월 사용

- **관리 → 고정비 관리**에서 고정 수입을 등록하고 **이 수입을 용돈으로 지정**을 선택하면 새 관리 월의 시작일에 수입이 반영됩니다.
- 달력에서 날짜 표의 왼쪽을 쓸어 날짜를 탐색하고, 오른쪽을 쓸어 페이지를 움직입니다.
- **설정 → 지난 관리 월 조회**에서 관리 월 하나를 골라 달력에서 열거나 `.xlsx`로 저장합니다.
