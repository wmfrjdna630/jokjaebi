# 족제비 가계부 · Google Play Store 출시 가이드

이 문서는 `calendar-budget-android`(족제비 가계부) 프로젝트를 기준으로 Google Play Store에 앱을 출시하기 위해 **코드·리소스·빌드·정책·스토어 등록정보·테스트**까지 처음부터 끝까지 준비해야 할 내용을 정리한 가이드입니다.

---

## 0. 현재 프로젝트 상태 요약

### 이미 충족된 항목
- **Target / Compile SDK**: [app/build.gradle](app/build.gradle)에 `compileSdk 36`, `targetSdk 36`으로 설정되어 최신 Android 16(API 36) 타겟 요건을 충족합니다.
- **Min SDK**: `minSdk 30` (Android 11 이상)으로 안정적입니다.
- **64비트 및 16KB 메모리 페이지 크기 지원**: 순수 Kotlin 프로젝트로 네이티브(`.so`) 라이브러리가 없어 별도 NDK 재컴파일 없이 호환됩니다.
- **권한 최소화**: [AndroidManifest.xml](app/src/main/AndroidManifest.xml)에 `INTERNET`, 위치, 저장소 전체 접근 등 민감 권한이 전혀 없고 시스템 파일 선택기(SAF)만 사용합니다.
- **네트워크 보안 및 백업 설정**: `usesCleartextTraffic="false"`, `allowBackup="false"`, `enableOnBackInvokedCallback="true"`가 적용되어 있습니다.

### 출시 전 추가로 작업해야 할 핵심 항목
1. **코드/빌드**: 릴리스 서명 키(`keystore`) 생성 및 `app/build.gradle` 서명·난독화(`R8`) 설정, `.aab` 빌드
2. **리소스**: 적응형 앱 아이콘(`Adaptive Icon`) 추가
3. **웹 문서**: 개인정보처리방침(Privacy Policy) 웹페이지 작성 및 공개 URL 확보
4. **그래픽/문구**: 스토어 아이콘(`512×512`), 그래픽 이미지(`1024×500`), 스크린샷, 앱 설명 작성
5. **콘솔 설문**: 데이터 보안, 금융 기능 선언, 콘텐츠 등급, 타겟 연령층 등 정책 설문 작성
6. **테스트/출시**: *(개인 개발자 계정인 경우)* **비공개 테스트 12명 · 14일 연속** 완료 후 프로덕션 출시 신청

---

## 1. Google Play Console 개발자 계정 준비

1. [Google Play Console](https://play.google.com/console)에서 개발자 계정을 생성합니다 (최초 1회 등록비 \$25).
2. 신원 확인(신분증/전화번호/결제 수단 인증) 및 공개용 개발자 연락처(이메일·주소 등)를 등록합니다.
3. **개인 계정 vs 조직(법인) 계정 확인**:
   - **개인 계정**(2023-11-13 이후 개설): 정식 출시 전에 **비공개 테스트에서 최소 12명의 테스터가 14일 연속 옵트인** 상태를 유지해야 프로덕션 심사를 신청할 수 있습니다.
   - **조직(법인) 계정**: 12명·14일 비공개 테스트 의무가 면제됩니다(사업자 인증 및 D-U-N-S 번호 필요).

---

## 2. 프로젝트 코드·리소스·빌드 추가 사항

### 2-1. 릴리스 서명 키(Upload Keystore) 생성
Google Play는 디버그 키로 서명된 빌드를 허용하지 않습니다. 업로드용 키스토어를 별도로 생성하고 **절대 분실하지 않도록 안전하게 백업**해야 합니다(분실 시 앱 업데이트 불가, Play App Signing 재설정 절차 필요).

1. Android Studio (`Build → Generate Signed App Bundle / APK → Create new...`) 또는 아래 `keytool` 명령으로 키스토어를 생성합니다.
   ```powershell
   keytool -genkeypair -v -keystore jokjebi-upload-key.jks -keyalg RSA -keysize 2048 -validity 10000 -alias jokjebi
   ```
2. 생성한 `.jks` 파일은 Git 저장소 밖에 보관하거나, 프로젝트 안에 둘 경우 `.gitignore`에 포함되었는지 확인합니다(현재 [.gitignore](.gitignore)에 `*.jks`, `*.keystore`가 이미 등록되어 있습니다).
3. 비밀번호를 `build.gradle`에 직접 적지 않도록 루트 폴더에 `keystore.properties`를 만들고 `.gitignore`에 `/keystore.properties`를 추가합니다.

   `keystore.properties` 예시:
   ```properties
   storeFile=C:/경로/jokjebi-upload-key.jks
   storePassword=키스토어_비밀번호
   keyAlias=jokjebi
   keyPassword=키_비밀번호
   ```

   `.gitignore` 추가 권장 줄:
   ```gitignore
   /keystore.properties
   ```

### 2-2. `app/build.gradle`에 릴리스 빌드 설정 추가
현재 [app/build.gradle](app/build.gradle)에는 `buildTypes`가 정의되어 있지 않습니다. 아래 항목을 추가해야 합니다.

- `signingConfigs.release`: `keystore.properties`에서 서명 정보 로드
- `buildTypes.release`:
  - `minifyEnabled true`: R8 코드 축소/난독화 활성화 (앱 용량 감소 및 리버스 엔지니어링 방지)
  - `shrinkResources true`: 미사용 리소스 제거
  - `proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'`
- `app/proguard-rules.pro` 파일 생성 (현재 프로젝트에 없음):
  - 순수 Android 기본 위젯과 `org.json`, `java.time`만 사용하므로 기본 규칙으로 충분하며, 필요 시 `MainActivity`나 리플렉션 사용 클래스 유지 규칙을 넣습니다.

`app/build.gradle` 반영 예시:
```groovy
def keystorePropertiesFile = rootProject.file('keystore.properties')
def keystoreProperties = new Properties()
if (keystorePropertiesFile.exists()) {
    keystoreProperties.load(new FileInputStream(keystorePropertiesFile))
}

android {
    ...
    signingConfigs {
        release {
            if (keystorePropertiesFile.exists()) {
                storeFile file(keystoreProperties['storeFile'])
                storePassword keystoreProperties['storePassword']
                keyAlias keystoreProperties['keyAlias']
                keyPassword keystoreProperties['keyPassword']
            }
        }
    }

    buildTypes {
        release {
            minifyEnabled true
            shrinkResources true
            proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'
            if (keystorePropertiesFile.exists()) {
                signingConfig signingConfigs.release
            }
        }
    }
}
```

> [!IMPORTANT]
> `release` 빌드를 적용한 뒤에는 반드시 실제 기기나 에뮬레이터에서 **릴리스 APK/AAB로 실행 테스트**(특히 JSON 백업/복원, 엑셀 내보내기, 모든 다이얼로그)를 진행해 R8 난독화로 누락되는 부분이 없는지 확인하세요.

### 2-3. 패키지명(`applicationId`) 및 버전 관리
- **`applicationId`**: 현재 `com.jokjebi.calendarbudget`입니다. 한 번 Play Store에 등록하면 변경할 수 없습니다.
- **`versionCode` / `versionName`**:
  - 현재 `versionCode 5`, `versionName '0.1.0'`입니다.
  - Play Store에 새 `.aab`를 업로드할 때마다 `versionCode`는 **반드시 이전보다 큰 정수**여야 합니다.

### 2-4. 적응형 앱 아이콘(Adaptive Icon) 추가
현재 리소스는 [res/drawable-nodpi/ledger_icon.png](app/src/main/res/drawable-nodpi/ledger_icon.png) 단일 PNG만 있습니다. 최신 Android 기기(원형, 둥근 사각형, 물방울형 등)에서 아이콘이 잘리거나 흰 테두리가 생기지 않게 하려면 아래를 추가하는 것이 좋습니다.

- `app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml`
- `app/src/main/res/mipmap-anydpi-v26/ic_launcher_round.xml`
- `ic_launcher_background` (단색 `#FBF6F7` 등) 및 `ic_launcher_foreground` (여백 66/108 안전 영역 맞춘 아이콘)
- [AndroidManifest.xml](app/src/main/AndroidManifest.xml)에 `android:icon="@mipmap/ic_launcher"`, `android:roundIcon="@mipmap/ic_launcher_round"` 지정

*(Android Studio의 `res` 우클릭 → `New → Image Asset`을 쓰면 자동으로 모든 해상도 폴더와 XML을 생성해 줍니다.)*

### 2-5. WebView 마이그레이션 코드 검토
현재 [MainActivity.kt](app/src/main/java/com/jokjebi/calendarbudget/MainActivity.kt#L122-L184)에는 기존 웹뷰 기반 앱에서 `localStorage('payday-calendar-v1')` 데이터를 옮기는 `migrate()` 로직이 들어 있습니다.
- **기존 사용자를 업데이트로 이어가는 경우**: 유지하되, Play Console 심사에 외부 네트워크 통신이 없는 로컬 마이그레이션임을 명확히 알릴 수 있어야 합니다(현재 `shouldOverrideUrlLoading = true`, `INTERNET` 권한 없음으로 안전함).
- **완전히 신규 앱으로 출시하는 경우**: 이 코드가 불필요하다면 제거하면 앱 구조가 더 단순해집니다(웹 버전 JSON 백업 불러오기 기능은 그대로 유지).

### 2-6. Play Store 업로드용 `.aab` 생성 명령
```powershell
.\gradlew.bat :app:clean testDebugUnitTest lintDebug bundleRelease
```
- 생성 파일 경로: `app/build/outputs/bundle/release/app-release.aab`
- Play Console에는 `.apk`가 아닌 이 **`.aab` 파일**을 업로드합니다.

---

## 3. 개인정보처리방침(Privacy Policy) 웹페이지 준비

오프라인 전용 앱이라도 Play Console에서 개인정보처리방침 URL 등록이 필요합니다. GitHub Pages, Notion 공개 페이지, 개인 블로그 등 누구나 로그인 없이 볼 수 있는 URL로 게시하세요.

### 작성에 포함해야 할 필수 내용 (초안)
아래 내용을 바탕으로 웹페이지에 게시하면 됩니다.

> **족제비 가계부 개인정보처리방침**
>
> 1. **수집하는 개인정보 항목**: 「족제비 가계부」는 회원가입, 로그인, 서버 연동을 제공하지 않으며 사용자의 어떠한 개인정보도 수집하거나 외부 서버로 전송하지 않습니다.
> 2. **데이터의 저장 및 처리**: 사용자가 입력한 관리 월, 거래 내역, 고정비 일정, 예산 정보는 사용자 기기 내부 저장소에만 저장됩니다.
> 3. **파일 내보내기 및 불러오기**: 사용자가 직접 선택한 경우에 한해 기기 저장 공간에 JSON 백업 파일 또는 Excel(`.xlsx`) 파일을 생성하거나 불러옵니다. 이 과정에서도 외부 서버로 데이터가 전송되지 않습니다.
> 4. **제3자 제공 및 광고**: 본 앱은 광고 SDK나 분석 도구를 사용하지 않으며, 제3자에게 정보를 제공하지 않습니다.
> 5. **이용자 권리 및 삭제**: 앱을 삭제하거나 기기 설정에서 앱 데이터를 삭제하면 저장된 모든 기록이 즉시 삭제됩니다.
> 6. **문의처**: (개발자 이메일 주소 기재)
> 7. **시행일**: 2026년 O월 O일

---

## 4. 스토어 등록정보 그래픽·텍스트 자산 준비

### 4-1. 이미지 규격
| 항목 | 필수 여부 | 규격 | 비고 |
| --- | --- | --- | --- |
| **앱 아이콘** | 필수 | **512 × 512 px** (32비트 PNG, 최대 1MB) | 투명/라운드 처리는 스토어가 자동 적용하므로 꽉 찬 정사각형 권장 |
| **그래픽 이미지 (Feature Graphic)** | 필수 | **1024 × 500 px** (PNG 또는 JPEG, 최대 15MB) | 앱 대표 배너. 가장자리 여백 두고 로고/핵심 문구 배치 |
| **스마트폰 스크린샷** | 필수 | 최소 **2장** (권장 4~8장), 16:9 또는 9:16, 한 변 최소 320px ~ 최대 3840px | 달력 화면, 날짜 상세/메모, 고정비 관리, 설정/엑셀 내보내기 등 |
| **태블릿 스크린샷 (7인치·10인치)** | 선택 | 16:9 또는 9:16 | 등록하면 태블릿 스토어 노출에 유리 |

### 4-2. 텍스트 문구 (작성 가이드 및 주의사항)
- **앱 이름** (최대 30자): 예) `족제비 가계부 - 달력 예산 관리`
- **간단한 설명** (최대 80자): 예) `용돈·월급 날짜에 맞춰 30일 달력을 열고 남은 고정비와 소비 가능 횟수를 한눈에 확인하세요.`
- **자세한 설명** (최대 4,000자):
  - 주요 기능 설명(용돈/급여일 기준 시작일 설정, 전월 이월금 관리, 남은 고정비·소비 가능 횟수 계산, 거래 메모, 고정비 선결제, `.xlsx` 엑셀 내보내기 & JSON 백업, 완전 오프라인 동작)
- **주의할 점 (메타데이터 정책 위반 방지)**:
  - 타사 브랜드명이나 특정 기기명(예: `갤럭시 S26 울트라` 등)을 스토어 설명에 넣지 마세요.
  - "최고", "1위", "무료 다운로드!" 같은 과장·유도성 문구와 해시태그/키워드 나열을 금지합니다.

---

## 5. Google Play Console 정책·설문 작성 가이드

앱을 만든 뒤 대시보드의 **앱 콘텐츠(App content)** 섹션 항목들을 모두 작성해야 합니다.

| 항목 | 족제비 가계부 기준 작성 방향 |
| --- | --- |
| **개인정보처리방침** | 3번에서 만든 공개 URL 입력 |
| **앱 액세스 권한** | **제한 없이 모든 기능 이용 가능** 선택 (로그인 없음) |
| **광고** | **아니요, 앱에 광고가 포함되어 있지 않습니다** 선택 |
| **콘텐츠 등급 (IARC)** | 설문 작성 후 등급 발급 (폭력/선정성/도박/사용자 상호작용 없음 → 전체이용가 등급) |
| **타겟 연령층 및 콘텐츠** | **만 18세 이상** 또는 **13~15세 / 16~17세 / 18세 이상** 권장. *(만 13세 미만을 포함하면 '아동 대상 가족 정책' 심사가 추가되므로 가계부 앱은 포함하지 않는 것이 일반적입니다.)* |
| **뉴스 앱** | **아니요** |
| **COVID-19 접촉자 추적/상태 앱** | **해당 없음** |
| **데이터 보안 (Data Safety)** | "앱이 사용자 데이터를 수집하거나 공유하나요?" → **아니요** *(모든 데이터가 기기 내부에만 저장되고 서버로 전송되지 않기 때문)* |
| **광고 ID** | **아니요** (광고 SDK/광고 ID 미사용) |
| **정부 앱** | **아니요** |
| **금융 기능 (Financial features)** | 가계부 카테고리는 금융 관련 선언 대상이 될 수 있음. 대출·투자·결제·가상자산·송금 등 실제 금융 서비스에 **해당하지 않음**을 정확히 체크해 **"금융 기능을 제공하지 않는 앱(예: 단순 가계부/계산기)"** 또는 해당 없음 항목으로 제출 |
| **스토어 카테고리** | **금융(Finance)** 또는 **라이프스타일(Lifestyle)** |

---

## 6. 테스트 및 출시 단계 (처음부터 끝까지 순서)

### 1단계: 내부 테스트 (Internal Testing) — 자체 검증
1. `app-release.aab`를 **내부 테스트** 트랙에 먼저 업로드합니다. (심사 없이 몇 분 내 테스트 가능)
2. 내 테스트 계정으로 Play Store 링크를 통해 실제 폰에 설치해 아래 항목을 점검합니다.
   - 첫 실행 → `+`로 관리 월 생성 (11월 25일 등 임의 시작일 테스트)
   - `전월 이월` 행 클릭 수정 및 `기간 수정` 동작 확인
   - 거래 추가/수정 시 `메모` 입력 및 날짜 상세 표시 확인
   - `관리` 탭에서 소비 1회 예산·고정비·용돈 지정 동작 확인
   - `설정` 탭에서 JSON 백업/복원 및 `.xlsx` 엑셀 내보내기 동작 확인
   - 기기 글자 크기 확대/축소, 화면 회전, 시스템 뒤로가기 제스처 확인

### 2단계: 비공개 테스트 (Closed Testing) — 개인 계정 필수 14일 과정
*(개인 계정으로 처음 출시하는 경우에만 필수)*
1. **비공개 테스트** 트랙을 만들고 `app-release.aab`를 올린 뒤 심사 제출(최초 비공개 테스트 심사에는 보통 1~3일 이상 소요).
2. 승인되면 **테스터 12명 이상**에게 웹/Play Store 옵트인 링크를 전달합니다.
   - 이메일 목록에만 추가하면 안 되며, **테스터가 직접 링크를 눌러 "테스터 되기"를 수락하고 Play Store에서 앱을 설치**해야 카운트됩니다.
3. **14일 연속 12명 이상 옵트인 유지**:
   - 중도에 앱을 삭제하거나 옵트아웃해 12명 아래로 떨어지지 않도록 여유 있게 **15~20명**을 모집해 두는 것이 안전합니다.
   - 14일 동안 테스터들이 실제로 앱을 실행해 보도록 안내하고, 피드백을 받아 `versionCode`를 올려 **최소 1회 이상 업데이트 배포**를 해 두는 것이 좋습니다.

### 3단계: 프로덕션 액세스 신청 및 정식 출시
1. 14일 조건이 충족되면 Play Console 대시보드에서 **프로덕션 액세스 신청**을 누릅니다.
2. 신청서 질문에 구체적으로 답변합니다.
   - *테스터 모집 방법*: 지인/동료/커뮤니티 등 실제 모집 경로를 구체적으로 작성
   - *테스트 중 받은 피드백*: 예) "첫 관리 월 전월 이월금 수정 불편, 시작일 선택 제한, 거래 메모 부재, 관리 월 선택 버튼 위치 등"
   - *피드백 반영 및 변경 내용*: 실제로 개선한 내역과 `versionCode` 업데이트 이력을 명확히 작성
3. 프로덕션 액세스가 승인되면 **프로덕션** 트랙에 최종 `.aab`를 업로드하고 국가(대한민국 등)를 선택해 심사를 제출합니다.
4. 최초 프로덕션 심사는 보통 **수일~7일** 정도 걸릴 수 있으며, 승인 후에는 **단계적 출시(예: 20% → 50% → 100%)**를 활용하면 문제가 생겨도 빠르게 대응할 수 있습니다.

---

## 7. 출시 직전 최종 체크리스트

- [ ] `keystore.properties` 및 업로드 키(`.jks`) 생성 및 안전한 외부 백업 완료
- [ ] `app/build.gradle`에 `signingConfigs.release` 및 `minifyEnabled true`, `shrinkResources true` 적용
- [ ] `app/proguard-rules.pro` 추가 및 릴리스 빌드 정상 동작 검증
- [ ] 적응형 아이콘(`mipmap-anydpi-v26`) 추가
- [ ] `versionCode` / `versionName` 확인 및 `bundleRelease`로 `app-release.aab` 생성
- [ ] 개인정보처리방침 웹페이지 공개 및 URL 동작 확인
- [ ] 아이콘(`512×512`), 그래픽 이미지(`1024×500`), 스크린샷 2장 이상 준비
- [ ] Play Console 모든 앱 콘텐츠 설문(데이터 보안, 금융 선언, 콘텐츠 등급, 타겟 연령 등) 완료
- [ ] *(개인 계정)* 비공개 테스트 12명 이상 · 14일 연속 유지 및 프로덕션 액세스 승인
- [ ] 프로덕션 심사 제출 및 출시 완료

---

## 8. Google AdMob 광고 넣기 (광고 수익화 시 추가 사항)

앱에 Google 광고(AdMob)를 넣는 경우, 아래의 **AdMob 설정 → 코드 연동 → Play Console 정책 수정**이 추가로 필요합니다. *(광고를 넣지 않을 때는 5번 표의 기준을 그대로 유지하면 됩니다.)*

### 8-1. AdMob 계정 및 앱/광고 단위 등록
1. [Google AdMob](https://admob.google.com)에 가입·로그인하고 정산용 애드센스·결제 정보를 연결합니다.
2. **앱 → 앱 추가**에서 Android 앱을 등록해 **AdMob 앱 ID**(`ca-app-pub-XXXXXXXXXXXXXXXX~YYYYYYYYYY`)를 발급받습니다.
   - Play Store 출시 전이면 "스토어에 아직 등록되지 않음"으로 먼저 만들고, 출시 후 스토어 앱을 연결할 수 있습니다.
3. **광고 단위 추가**에서 배너(`Banner`) 등 원하는 형식을 생성해 **광고 단위 ID**(`ca-app-pub-XXXXXXXXXXXXXXXX/ZZZZZZZZZZ`)를 발급받습니다.

> [!CAUTION]
> **개발·테스트 중에는 반드시 Google 공식 테스트 ID만 사용하세요.**  
> 본인 기기에서 실제 광고 ID로 광고를 반복 노출·클릭하면 무효 트래픽으로 AdMob 계정이 정지될 수 있습니다.
> - 테스트 앱 ID: `ca-app-pub-3940256099942544~3347511713`
> - 테스트 배너 단위 ID: `ca-app-pub-3940256099942544/6300978111`

### 8-2. 프로젝트 코드·설정 변경 사항

1. **[app/build.gradle](app/build.gradle) 의존성 추가**
   ```groovy
   dependencies {
       implementation 'com.google.android.gms:play-services-ads:25.5.0'
       // 유럽(EEA)·영국 등 글로벌 배포 시 GDPR 동의 팝업(UMP SDK) 필수:
       implementation 'com.google.android.ump:user-messaging-platform:4.0.0'
       testImplementation 'junit:junit:4.13.2'
   }
   ```
   *(이 SDK를 포함하면 `INTERNET`, `ACCESS_NETWORK_STATE`, `com.google.android.gms.permission.AD_ID` 권한이 빌드시 매니페스트에 자동 병합됩니다.)*

2. **[AndroidManifest.xml](app/src/main/AndroidManifest.xml)에 앱 ID 추가**
   `<application>` 태그 안에 `<meta-data>`를 추가합니다.
   ```xml
   <meta-data
       android:name="com.google.android.gms.ads.APPLICATION_ID"
       android:value="ca-app-pub-3940256099942544~3347511713" />
   ```
   *(배포 직전에 본인의 실제 AdMob 앱 ID로 교체합니다. `build.gradle`의 `manifestPlaceholders`를 쓰면 debug는 테스트 ID, release는 실제 ID로 자동 분리할 수 있습니다.)*

3. **[MainActivity.kt](app/src/main/java/com/jokjebi/calendarbudget/MainActivity.kt) 초기화 및 배너 배치**
   - **동의 확인 및 초기화**: 글로벌(특히 EU/영국) 배포 대상이라면 `UserMessagingPlatform`으로 동의 상태(`consentInformation.canRequestAds()`)를 먼저 확인한 뒤 `MobileAds.initialize(this) {}`를 1회 호출합니다. (한국 전용 배포라도 추후 확장을 위해 UMP 흐름을 넣어 두는 것이 안전합니다.)
   - **배너 뷰 위치**: 현재 `render()`는 화면을 다시 그릴 때마다 `root.removeAllViews()`를 호출합니다. `AdView`까지 매번 지웠다가 새로 만들면 광고가 계속 재요청되므로, `onCreate`에서 `frame` 내부 최상위 `LinearLayout`을 `[콘텐츠 영역(root, weight=1)]` + `[하단 고정 배너 슬롯]`으로 분리해 `AdView`를 **한 번만 생성·유지**하는 것이 좋습니다.
   - **생명주기 연동**: `onResume()`에서 `adView?.resume()`, `onPause()`에서 `adView?.pause()`, `onDestroy()`에서 `adView?.destroy()`를 호출합니다.
   - **배치 주의**: 배너가 `○월 합계` 푸터나 시스템 내비게이션 바, 버튼과 겹쳐 실수로 클릭을 유도하지 않도록 여백을 확보해야 합니다(AdMob 우발적 클릭 정책 위반 방지).

### 8-3. 광고를 넣을 때 바뀌는 Play Console · 법적 설정

광고를 추가하면 3번(개인정보처리방침)과 5번(Play Console 설문)의 아래 항목을 반드시 수정해야 합니다.

| 항목 | 광고 없을 때 | 광고(AdMob) 넣었을 때 |
| --- | --- | --- |
| **광고 포함 여부** | 아니요 | **예, 앱에 광고가 포함되어 있습니다** |
| **광고 ID (AD_ID)** | 아니요 | **예 — 광고 또는 마케팅 목적** |
| **데이터 보안 (Data Safety)** | 수집·공유 안 함 | **수집 및 공유함으로 변경** — AdMob SDK가 수집하는 항목(기기 또는 기타 ID[광고 ID], 대략적 위치, 앱 상호작용, 비정상 종료 로그/진단 정보 등)을 Google Play 데이터 보안 가이드에 맞춰 체크 |
| **개인정보처리방침** | 수집 없음만 명시 | **"Google AdMob 등 제3자 광고 SDK가 맞춤형 광고 제공, 성과 측정, 사기 방지를 위해 광고 ID 및 기기·앱 사용 정보를 수집·처리할 수 있음"** 문구와 [Google 개인정보처리방침](https://policies.google.com/privacy) 안내 추가 |
| **`app-ads.txt`** | 불필요 | **권장** — 스토어 등록정보에 적은 개발자 웹사이트 루트(`https://도메인/app-ads.txt`)에 AdMob이 발급한 `google.com, pub-..., DIRECT, ...` 한 줄 게시 |
| **타겟 연령층** | 일반 | **만 13세 미만 미포함 유지 권장** *(아동 포함 시 가족 인증 광고 SDK 및 비맞춤형 광고 설정 추가 의무 발생)* |

### 8-4. 광고 연동 시 추가 체크리스트
- [ ] 개발/디버그 빌드에서는 테스트 앱 ID·테스트 광고 단위 ID만 사용하는지 확인
- [ ] 출시용 `release` 빌드에 실제 AdMob 앱 ID·광고 단위 ID가 들어갔는지 확인 (프로덕션 배포 전 테스트 기기에서 실제 광고 차단/테스트 기기 등록 확인)
- [ ] 배너 광고가 버튼·하단 합계·시스템 바와 겹치지 않는지 확인
- [ ] 개인정보처리방침 웹페이지에 AdMob 광고 ID·데이터 수집 내용 반영
- [ ] Play Console **광고**, **광고 ID**, **데이터 보안** 설문을 AdMob 기준으로 업데이트
- [ ] *(도메인 보유 시)* `app-ads.txt` 게시 및 AdMob 대시보드에서 크롤링 확인


