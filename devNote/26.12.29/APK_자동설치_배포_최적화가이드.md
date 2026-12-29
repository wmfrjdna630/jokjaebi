# APK 자동 설치 · 배포 최적화 가이드 (26.12.29)

매번 APK를 직접 다운로드하고 압축 해제해서 폰으로 옮겨 설치하는 번거로움을 없애기 위한 **2가지 최적화 조합** 정리 문서입니다.

- **방법 1 (본인 개발·테스트용)**: **무선 ADB 원클릭 자동 설치** (`dev` 앱, USB 선 불필요)
- **방법 2 (여자친구 폰 + 본인 폰 실사용 배포용)**: **고정 서명 키 + GitHub Releases 자동 업로드 + Obtainium 앱** (`prod` 앱, 버튼 1번 업데이트)

---

## 1. 개발·테스트용: 무선 ADB 원클릭 자동 설치 (`dev`)

같은 Wi-Fi 환경에서 PC와 갤럭시를 무선 ADB로 연결해 두면, GitHub Actions를 기다리거나 APK를 옮길 필요 없이 **PC에서 명령어 1번으로 빌드 → 자동 설치 → 앱 실행**까지 바로 끝낼 수 있습니다.

> 현재 PC의 Android SDK 경로(`%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe`)에 `adb.exe`가 이미 설치되어 있습니다.

### ① 최초 1회 준비 (갤럭시 폰 설정)
1. **설정 → 휴대전화 정보 → 소프트웨어 정보 → `빌드번호` 7번 연속 탭** (개발자 옵션 활성화)
2. **설정 → 개발자 옵션 → `무선 디버깅` 켜기** (PC와 같은 Wi-Fi 연결 상태)
3. **`무선 디버깅` 메뉴 안으로 들어가서 `페어링 코드로 기기 페어링`** 선택
   - 화면에 표시되는 `IP 주소 및 포트`(예: `192.168.0.12:37891`)와 `Wi-Fi 페어링 코드 6자리` 확인

### ② PC에서 페어링 및 연결 (PowerShell)
```powershell
$adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"

# 1) 최초 1회 페어링 (폰 화면의 페어링 IP:포트 입력 후 6자리 코드 입력)
& $adb pair <폰_IP>:<페어링_포트>

# 2) 무선 디버깅 메인 화면에 표시된 'IP 주소 및 포트'로 연결
& $adb connect <폰_IP>:<연결_포트>

# 3) 연결 확인 (device 로 뜨면 성공)
& $adb devices
```

### ③ 원클릭 빌드 + 자동 설치 + 앱 바로 실행
```powershell
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"

# 테스트용(dev) APK 빌드 + 연결된 폰에 자동 덮어쓰기 설치
.\gradlew.bat :app:installDevDebug

# 설치 후 테스트 앱 자동 실행
& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" shell monkey -p com.jokjebi.calendarbudget.dev -c android.intent.category.LAUNCHER 1
```

### 향후 자동화 예정 작업 (방법 1)
- [ ] `scripts/install-dev.ps1` 원클릭 스크립트 추가 (`ANDROID_HOME` 자동 설정 → 연결 기기 확인 → `:app:installDevDebug` → 테스트 앱 자동 실행)
- [ ] (선택) `scripts/install-prod.ps1` 추가 (로컬에서 바로 실사용 앱 설치 시 사용)

---

## 2. 실사용 배포용: GitHub Releases + Obtainium 반자동 업데이트 (`prod`)

안드로이드 보안상 Play Store 외 완전 백그라운드 무인 설치는 불가하지만, **GitHub Releases + Obtainium**을 조합하면 **새 버전 알림 → 업데이트 버튼 1번 → 자동 다운로드 및 데이터 유지 덮어쓰기 설치**까지 가능합니다.

### 전체 흐름
```text
[PC] develop → main 병합 + vX.Y.Z 태그(릴리즈 노트) 푸시
  ↓
[GitHub Actions] 고정 서명 키로 prod APK 빌드 → GitHub Releases에 .apk 직접 첨부
  ↓
[본인/여자친구 폰 · Obtainium] 새 버전 알림 도착 → '업데이트' 버튼 1번 → 자동 덮어쓰기 설치 완료
```

### ① 1회 필수 작업: 고정 서명 키(`ANDROID_DEBUG_KEYSTORE_BASE64`) 등록
GitHub Actions는 매번 새 임시 러너에서 실행되므로, 고정 서명 키가 없으면 매 빌드마다 서명이 달라져 **덮어쓰기 설치 실패(`앱이 설치되지 않음`)**가 발생합니다.

1. **이 PC의 기존 `debug.keystore`를 그대로 쓸 경우** *(기존에 이 PC에서 빌드해 깔아둔 앱과 서명을 유지하려면 권장)*:
   ```powershell
   [Convert]::ToBase64String([IO.File]::ReadAllBytes("$env:USERPROFILE\.android\debug.keystore")) | Set-Clipboard
   ```
   *(만약 새 키스토어를 처음 만들려면 `README.md`의 `keytool -genkeypair ...` 명령으로 생성 후 Base64 복사)*
2. GitHub 저장소 이동: `https://github.com/wmfrjdna630/jokjaebi`
3. **Settings → Secrets and variables → Actions → New repository secret**
   - **Name**: `ANDROID_DEBUG_KEYSTORE_BASE64`
   - **Secret**: 클립보드에 복사된 Base64 문자열 붙여넣기 후 저장

> **주의**: 서명 키가 처음 바뀌는 1회에 한해서만, 기존 앱에서 **설정 → 데이터 백업 → JSON 내보내기** 후 기존 앱 삭제 → 새 APK 설치 → **백업 파일 불러오기**가 필요합니다. 그 이후부터는 영구적으로 데이터 유지 덮어쓰기 업데이트가 됩니다.

### ② 워크플로우 확장 예정 (`.github/workflows/build-apk.yml`)
- `v*` 태그(`v0.0.1`, `v0.1.0` 등)가 푸시될 때 자동 트리거 추가
- 권한 `permissions: contents: write` 추가
- `prod` APK(`족제비가계부_실사용_v<버전>.apk`) 빌드 후, Git 태그에 작성한 **릴리즈 노트**와 함께 **GitHub Release 자동 생성 + APK 파일 직접 첨부** (ZIP 없이 `.apk` 단일 파일로 바로 다운로드 가능)

### ③ 폰 세팅 (최초 1회 — 본인 & 여자친구 폰)
1. 오픈소스 안드로이드 앱 **Obtainium** 설치 (`https://github.com/ImranR98/Obtainium/releases`)
2. Obtainium 실행 → **앱 추가**
   - **앱 소스 URL**: `https://github.com/wmfrjdna630/jokjaebi`
   - **APK 필터(정규식)** *(실사용 APK만 받도록 지정)*: `족제비가계부_실사용_.*\.apk`
3. Obtainium 설정에서 **백그라운드 업데이트 확인 주기** 켜기 + 알 수 없는 앱 설치 권한 허용
4. 이후부터 새 버전 태그(`v0.0.1` 등)가 올라오면 알림이 뜨고, **업데이트 버튼 1번**으로 바로 설치 완료!

---

## 3. 다음 구현 체크리스트
- [x] `scripts/install-dev.ps1` 무선 ADB 원클릭 빌드·설치·실행 스크립트 작성 및 실기기 설치 검증
- [x] `.github/workflows/build-apk.yml`에 `v*` 태그 기반 **GitHub Release 자동 생성 및 실사용 APK 첨부** 추가
- [x] GitHub Secrets에 `ANDROID_DEBUG_KEYSTORE_BASE64` 등록 완료
- [x] `develop` 커밋·푸시 → `main` 병합 + `v0.1.0` 태그 푸시로 첫 GitHub Release 생성
- [ ] 본인 폰 및 여자친구 폰 Obtainium에 `https://github.com/wmfrjdna630/jokjaebi` 등록 테스트

