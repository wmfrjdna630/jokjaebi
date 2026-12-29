# 05. Obtainium 업데이트 오류(`failureConflict`) 원인 분석 및 영구 재발 방지 가이드 (26.12.30)

## 1. 발생한 오류 요약
- **화면 메시지**: `일부 오류가 발생했습니다` / **`failureConflict [족제비 가계부]`**
- **발생 상황**: 폰에 설치된 `v0.1.0` 실사용 앱(`com.jokjebi.calendarbudget`) 위에 Obtainium으로 `v0.1.1` APK를 덮어쓰기 업데이트하려 할 때 설치가 거부됨
- **오류 코드의 정확한 의미**:
  - 안드로이드 `PackageInstaller`의 **`STATUS_FAILURE_CONFLICT`** 오류입니다.
  - 같은 패키지 ID(`com.jokjebi.calendarbudget`)를 가진 앱을 업데이트할 때, **기존 설치 앱의 서명 인증서(SHA-256)와 새 APK의 서명 인증서(SHA-256)가 서로 다르면** 안드로이드 보안 정책이 데이터 탈취를 막기 위해 덮어쓰기 설치를 무조건 차단합니다.

---

## 2. 실제 APK 포렌식 검증 결과 (100% 확인된 팩트)

GitHub Releases에 올라간 `v0.1.0`, `v0.1.1` APK와 현재 로컬 PC에서 빌드된 APK의 실제 서명 인증서를 `apksigner verify --print-certs` 및 `keytool`로 직접 추출·비교한 결과, **세 개가 모두 완전히 다른 서명 키**로 서명되어 있었습니다.

| 대상 APK / 키스토어 | 인증서 생성 시각 (`Valid from`) | SHA-256 인증서 지문 | 비고 |
| --- | --- | --- | --- |
| **GitHub Release `v0.1.0`** (`_._v0.1.0.apk`) | `2026-12-29 23:39:52 KST` | `4E:8D:39:66:...:D2:CB:18:A3:9B:E2:3B:75:6D:3C:12:A3:46:B4:56:56:8E` | **현재 폰에 설치된 인증서 지문과 100% 일치** (CI 실행 54초 뒤 즉석 생성된 임시 키!) |
| **GitHub Release `v0.1.1`** (`_._v0.1.1.apk`) | `2026-12-30 00:25:00 KST` | `D3:12:0F:C4:...:9E:B7:03:14:1A:D1:96:ED:1A:07:07:2C:B2:79:0B:83` | CI 실행 53초 뒤 **또 새로 생성된 임시 키!** |
| **현재 PC 로컬 `~/.android/debug.keystore`** | `2026-11-30 21:54:41 KST` | `3E:9F:08:4C:...:96:E6:BC:46:E8:15:E7:06:D5:FA:21:8D:12:A7:3A:B7` | 이 PC에서 빌드할 때 쓰이는 원래 고정 키 |

### 핵심 결론
- `v0.1.0`은 CI 빌드 시점(`23:39:52`)에 임시 생성된 키로 서명되었고,
- `v0.1.1`은 다음 CI 빌드 시점(`00:25:00`)에 **또 다른 새 임시 키**로 서명되었습니다.
- 즉, **GitHub Actions가 고정 서명 키를 실제로 사용하지 못하고 매번 새 임시 서명 키를 만들고 있었던 것**이 직접 원인입니다.

---

## 3. 왜 고정 서명 키가 적용되지 않았는가? (근본 원인 3가지 + 부수 문제 1가지)

### 원인 ① `app/build.gradle`에 서명 키 경로가 명시되지 않아 AGP가 OS 기본 경로를 제멋대로 탐색함
- 현재 [app/build.gradle](../../app/build.gradle)에는 `signingConfigs.debug`가 명시되어 있지 않아, Android Gradle Plugin(AGP `8.13.2`)이 기본값으로 내부 경로 탐색(`AndroidLocationsProvider`)을 수행합니다.
- 반면 [.github/workflows/build-apk.yml](../../.github/workflows/build-apk.yml) (`L94–96`)은 시크릿을 **`$HOME/.android/debug.keystore`** 경로에만 복원하고, **`ANDROID_USER_HOME`도 설정하지 않았습니다.**
- GitHub Actions `ubuntu-latest` (Ubuntu 24.04) 환경에서는 `XDG_CONFIG_HOME` / `ANDROID_USER_HOME` 등의 환경 변수 해석에 따라 AGP가 `$HOME/.android/debug.keystore` 대신 **다른 경로(예: `~/.config/.android/debug.keystore`)**를 기본 위치로 잡을 수 있으며, 그 경로에 파일이 없으면 복원된 고정 키를 무시하고 새 임시 `debug.keystore`를 즉석 생성해 버립니다.
- 실제로 `v0.1.0`, `v0.1.1` 워크플로우의 체크런 어노테이션에는 `ANDROID_DEBUG_KEYSTORE_BASE64 시크릿이 없어 임시 서명 키로 빌드합니다` 경고가 뜨지 않았으므로, **시크릿 복원 단계는 통과했는데도 AGP가 복원된 파일이 아닌 다른 위치에 새 임시 키를 생성했을 가능성**이 매우 높습니다. *(GitHub Actions 웹 화면 → `v0.1.1` 실행 → `Restore fixed debug keystore` 로그 및 Summary에서 `KEYSTORE_MODE`가 `fixed`였는지 최종 확인 권장)*

### 원인 ② 시크릿 누락/오류 시에도 빌드가 실패하지 않고 임시 키 APK를 그대로 릴리스해 버리는 구조
- 현재 `build-apk.yml` (`L95–102`)은 만약 `ANDROID_DEBUG_KEYSTORE_BASE64`가:
  - Repository Secrets가 아닌 **Environment Secrets**에 잘못 등록되었거나,
  - 이름 오타가 있거나,
  - 값이 비어 있는 경우에도
  **빌드를 멈추지 않고(`exit 1` 없음) 경고만 출력한 뒤 임시 키로 GitHub Release까지 자동 발행**해 버립니다.

### 원인 ③ 빌드된 APK의 실제 서명 지문(SHA-256) 자동 검증 누락
- APK 빌드 후 `apksigner verify --print-certs`로 **실제 APK에 찍힌 SHA-256이 기대한 고정 키의 SHA-256과 같은지 대조하는 단계**가 없었기 때문에, 엉뚱한 임시 키로 서명된 APK가 그대로 배포되었습니다.

### 부수 발견 ④ GitHub Releases에서 한글 APK 파일명이 `_._v0.1.1.apk`로 깨짐
- Obtainium 스크린샷을 보면 다운로드된 파일명이 **`_._v0.1.1.apk`**로 표시됩니다.
- 이유: `족제비가계부_실사용_v0.1.1.apk`를 GitHub Releases에 업로드하면 GitHub가 자산 파일명에서 비ASCII(한글) 문자를 제거해 `_._v0.1.1.apk`로 자동 치환합니다.
- 이로 인해 Obtainium 가이드에 적어둔 정규식 필터(`족제비가계부_실사용_.*\.apk`)를 적용하면 오히려 APK를 못 찾을 수 있습니다. GitHub Release 업로드용 파일명은 **영문 ASCII(예: `jokjebi-budget-prod-v0.1.1.apk`)**로 통일하는 것이 안전합니다.

---

## 4. 지금 당장 어떻게 해결해야 하는가? (중요 주의사항!)

> **⚠️ 지금 당장 앱을 지우고 `v0.1.1`을 다시 깔면 안 됩니다!**  
> 현재 올라간 `v0.1.1` 역시 임시 키(`D3:12:...`)로 서명되어 있기 때문에, 지금 재설치하더라도 다음 `v0.1.2` 업데이트 시 **똑같은 `failureConflict`가 또 발생**합니다.

### 올바른 해결 순서 (딱 1회만 재설치로 영구 해결)
1. **먼저 코드 & GitHub Actions 고정 서명 버그 수정** (아래 5장의 4중 안전장치 적용)
2. GitHub 저장소 `Settings → Secrets and variables → Actions → Repository secrets`에 `ANDROID_DEBUG_KEYSTORE_BASE64`가 정확히 등록되어 있는지 재확인 *(로컬 PC의 `~/.android/debug.keystore` Base64 기준, SHA-256: `3E:9F:08:4C:...`)*
3. 수정된 워크플로우로 새 버전(예: **`v0.1.2`**) 배포 → GitHub Actions 로그에서 **실제 APK 서명 SHA-256이 `3E:9F:08:4C:...`와 100% 일치하며 통과**했는지 확인
4. **본인 폰 & 여자친구 폰에서 최초 1회 안전 전환** (현재 깔린 `v0.1.0`의 임시 키 `4E:8D:...`는 이미 소멸했으므로 이 1회 전환은 불가피):
   1. 기존 `족제비 가계부` 앱 실행 → **설정 → 데이터 백업 → JSON 내보내기** (백업 파일 저장 확인!)
   2. 기존 `족제비 가계부` 앱 삭제
   3. Obtainium에서 `v0.1.2` 설치 (설치 후 Obtainium 화면의 인증서 지문이 `3E:9F:08:4C:...`로 바뀌었는지 확인)
   4. 앱 실행 → **설정 → 데이터 백업 → 백업 파일 불러오기**로 방금 저장한 JSON 복원
5. **완료!** 이후 `v0.1.3`, `v0.2.0` 등 모든 후속 업데이트는 **데이터 100% 유지 + Obtainium 업데이트 버튼 1번**으로 영구 정상 동작합니다.

---

## 5. 앞으로 같은 문제가 절대 다시 발생하지 않도록 하는 영구 재발 방지 방안 (5중 안전장치)

### 안전장치 1. `app/build.gradle`에 고정 서명 키 경로 명시 (AGP 기본 경로 의존 제거)
OS나 AGP 버전이 `~/.android`를 보든 `~/.config/.android`를 보든 절대 흔들리지 않도록, **`app/build.gradle`의 `signingConfigs.debug`에서 키스토어 파일 경로를 직접 지정**합니다.

```groovy
android {
    signingConfigs {
        debug {
            def ciKeystore = System.getenv('JOKJEBI_DEBUG_KEYSTORE_PATH')
            if (ciKeystore) {
                storeFile file(ciKeystore)
                storePassword 'android'
                keyAlias 'androiddebugkey'
                keyPassword 'android'
            }
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
    }
}
```
- **로컬 PC 빌드**: 환경 변수 `JOKJEBI_DEBUG_KEYSTORE_PATH`가 없으므로 기존 PC의 `~/.android/debug.keystore` (`3E:9F:...`) 그대로 사용 → PC 로컬 빌드/무선 ADB 설치와 GitHub Actions 빌드가 **완벽히 동일한 서명 키**를 공유!
- **GitHub Actions CI 빌드**: `JOKJEBI_DEBUG_KEYSTORE_PATH="${{ runner.temp }}/fixed-debug.keystore"`를 지정해 복원한 키스토어를 AGP가 **100% 강제로** 사용하게 함.

> **장기 권장(Play Store 출시까지 염두에 둘 경우)**:  
> 지금은 `debug` 빌드를 실사용으로 배포 중이지만, 향후 Play Store 출시나 정식 `release` 빌드로 전환할 때는 `debug.keystore`와 별개로 전용 릴리스 키스토어(`jokjebi-release.jks`)를 `signingConfigs.release`로 분리 관리하는 것이 정석입니다. (단, 키를 바꿀 때는 1회 재설치가 필요하므로 지금 개인 배포 단계에서는 고정 `debug.keystore`로 통일하는 것이 가장 간편합니다.)

### 안전장치 2. `v*` 릴리스 태그 빌드 시 시크릿 누락·손상 즉시 차단 (Fail-Fast)
`.github/workflows/build-apk.yml`에서 릴리스 빌드(`release == 'true'`)인데 `ANDROID_DEBUG_KEYSTORE_BASE64`가 없거나 `keytool` 검증이 실패하면 **절대 임시 키로 넘어가지 않고 즉시 `exit 1`로 실패**시킵니다.

```bash
KEYSTORE_PATH="${RUNNER_TEMP}/fixed-debug.keystore"
if [ -n "$DEBUG_KEYSTORE_B64" ]; then
  printf '%s' "$DEBUG_KEYSTORE_B64" | tr -d '[:space:]' | base64 -d > "$KEYSTORE_PATH"
  keytool -list -keystore "$KEYSTORE_PATH" -alias androiddebugkey -storepass android > /dev/null
  echo "JOKJEBI_DEBUG_KEYSTORE_PATH=$KEYSTORE_PATH" >> "$GITHUB_ENV"
  echo "KEYSTORE_MODE=fixed" >> "$GITHUB_ENV"
else
  if [ "${{ steps.targets.outputs.release }}" = "true" ]; then
    echo "::error::ANDROID_DEBUG_KEYSTORE_BASE64 시크릿이 없어 실사용 릴리스를 중단합니다."
    exit 1
  fi
  echo "KEYSTORE_MODE=ephemeral" >> "$GITHUB_ENV"
fi
```
- 추가로 `tr -d '[:space:]'`를 사용해 시크릿 복사 시 앞뒤 공백·탭·줄바꿈이 섞였더라도 안전하게 디코딩되도록 보강합니다.

### 안전장치 3. APK 빌드 직후 실제 서명 SHA-256 자동 대조 검증 (Release Gate)
릴리스 업로드 직전에 **복원한 키스토어의 SHA-256**과 **방금 빌드된 APK의 실제 서명 SHA-256**을 `apksigner`로 직접 비교해, 일치하지 않으면 GitHub Release 생성을 원천 차단합니다.

```bash
EXPECTED_SHA256=$(keytool -list -v -keystore "$JOKJEBI_DEBUG_KEYSTORE_PATH" -alias androiddebugkey -storepass android \
  | grep -m1 'SHA256:' | sed -E 's/.*SHA256:\s*//' | tr -d ':' | tr '[:upper:]' '[:lower:]')

APKSIGNER=$(find "$ANDROID_HOME/build-tools" -name apksigner | sort -V | tail -n 1)
ACTUAL_SHA256=$("$APKSIGNER" verify --print-certs "$APK_PATH" \
  | grep -m1 'SHA-256 digest:' | awk '{print $NF}' | tr '[:upper:]' '[:lower:]')

echo "Expected SHA-256: $EXPECTED_SHA256"
echo "Actual   SHA-256: $ACTUAL_SHA256"

if [ -z "$EXPECTED_SHA256" ] || [ "$EXPECTED_SHA256" != "$ACTUAL_SHA256" ]; then
  echo "::error::APK 서명 인증서가 고정 키와 일치하지 않아 릴리스를 중단합니다!"
  exit 1
fi
```
- 이 검증이 들어가면 **`failureConflict`를 유발하는 잘못 서명된 APK가 GitHub Releases에 올라가는 것 자체가 원천 불가능**해집니다.

### 안전장치 4. GitHub Release 첨부 APK 파일명 영문 ASCII 통일
- 로컬/Actions 아티팩트는 기존대로 유지하거나, **GitHub Release에 업로드할 파일명**은 한글이 깨지지 않도록 영문으로 복사해 업로드합니다.
  - 예: `jokjebi-budget-prod-v0.1.2.apk`
- Obtainium의 APK 필터도 `jokjebi-budget-prod-.*\.apk`로 깔끔하게 매칭됩니다.

### 안전장치 5. 고정 서명 키 영구 백업 관리
- 로컬 PC를 포맷하거나 노트북을 바꿔도 서명 키가 영구 유지되도록 아래 2가지를 안전한 개인 저장소(비밀번호 관리자·암호화 클라우드 등, **Git 저장소 제외**)에 백업해 둡니다.
  1. `%USERPROFILE%\.android\debug.keystore` 파일 원본
  2. 기대 SHA-256 지문 기록: `3E:9F:08:4C:CF:BC:CB:1E:8D:E4:0E:31:DE:67:F9:E3:96:E6:BC:46:E8:15:E7:06:D5:FA:21:8D:12:A7:3A:B7`

---

## 6. 다음 실행 체크리스트
- [ ] GitHub Actions `v0.1.1` 로그에서 `Restore fixed debug keystore` 결과 확인 및 `ANDROID_DEBUG_KEYSTORE_BASE64`가 **Repository secrets**에 정확히 들어있는지 확인
- [ ] `app/build.gradle`에 `signingConfigs.debug` 명시적 경로(`JOKJEBI_DEBUG_KEYSTORE_PATH`) 적용
- [ ] `.github/workflows/build-apk.yml`에 Fail-Fast + `apksigner` SHA-256 일치 검증 + 영문 릴리스 APK 파일명 적용
- [ ] 수정 반영 후 `v0.1.2` 배포 → CI 로그에서 `Expected SHA-256 == Actual SHA-256 (3e9f084c...)` 통과 확인
- [ ] 본인/여자친구 폰에서 **JSON 백업 → 기존 앱 삭제 → Obtainium으로 `v0.1.2` 설치 → JSON 복원** (최초 1회만)

