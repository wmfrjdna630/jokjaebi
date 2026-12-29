# Git 브랜치·커밋·배포 규칙

족제비 가계부 프로젝트는 **실사용(`main`)**과 **개발·테스트(`develop`)**를 안전하게 분리하기 위해 아래 규칙을 따릅니다.

---

## 1. 브랜치 구조

| 브랜치 | 용도 | 빌드 대상 | 규칙 |
| --- | --- | --- | --- |
| `main` | **배포·실사용 전용** | `prod` (`족제비 가계부`) | 직접 개발 커밋 금지 · `develop`에서 검증 완료된 코드만 병합 |
| `develop` | **개발·테스트 전용** | `dev` (`족제비 가계부 (테스트)`) | 새 기능 추가·버그 수정·실험 작업의 기본 브랜치 |
| `feat/*`, `fix/*` *(선택)* | 큰 기능·긴급 수정 작업 | `dev` | 규모가 큰 작업일 때 `develop`에서 분기 후 `develop`으로 병합 |

---

## 2. 커밋 메시지 규칙 (Conventional Commits)

커밋 제목은 **`타입: 변경 요약`** 형식으로 작성합니다.

| 타입 | 사용 시점 | 예시 |
| --- | --- | --- |
| `feat` | 새 기능 추가 | `feat: 고정비 공휴일 다음 영업일 이연 추가` |
| `fix` | 버그 수정 | `fix: 월말 기간 단축 시 이월 잔액 계산 오류 수정` |
| `ui` | 화면·스타일·문구 개선 | `ui: 거래 금액 입력란 증감 화살표 제거` |
| `refactor` | 동작 변경 없는 코드 정리 | `refactor: 고정비 알림 날짜 계산 함수 분리` |
| `build` | Gradle·스크립트·빌드 설정 변경 | `build: 안드로이드 실사용(prod)·테스트용(dev) 빌드 분리` |
| `ci` | GitHub Actions 등 CI/CD 워크플로우 변경 | `ci: GitHub Actions prod·dev APK 자동 빌드 추가` |
| `test` | 테스트 코드 추가·수정 | `test: 휴일 이연 3단계 알림 시나리오 테스트 추가` |
| `docs` | 문서(README, 가이드 등) 수정 | `docs: Git 브랜치·커밋 규칙 문서 추가` |
| `chore` | 설정·기타 유지보수 작업 | `chore: .gitignore에 keystore.properties 추가` |

### 커밋 원칙
- **원자적 커밋**: 하나의 커밋에는 하나의 논리적 변경만 담습니다.
- **검증 후 커밋**: 코드 변경 후 테스트(`testDevDebugUnitTest` / 웹 동작 확인)가 통과한 상태에서 커밋합니다.
- **민감 파일 금지**: 서명 키(`*.jks`, `*.keystore`, `keystore.properties`, `local.properties`)는 절대 커밋하지 않습니다.

---

## 3. 일상 개발 → 테스트 → 실사용 배포 흐름

### ① 개발 및 테스트 (`develop`)
```powershell
git checkout develop
git pull origin develop

# 기능 추가 / 버그 수정 작업 후
.\gradlew.bat :app:testDevDebugUnitTest :app:assembleDevDebug
# 생성된 app/build/outputs/apk/dev/debug/족제비가계부_테스트_v<버전>.apk 를 폰에 설치해 테스트

git add <변경 파일>
git commit -m "feat: 변경 내용 요약"
git push origin develop
```

### ② 실사용 앱 반영 (`develop` → `main`)
테스트 앱(`족제비 가계부 (테스트)`)에서 충분히 검증한 뒤 실사용 앱에 반영합니다.
배포 전 기존 고정 키스토어의 백업과 GitHub Repository secret 설정을 확인합니다. 자세한 절차는 [실사용 APK 서명 키 관리](README.md#실사용-apk-서명-키-관리)를 참고하세요.

```powershell
git checkout main
git pull origin main
git merge --no-ff develop -m "chore: v0.0.1 실사용 배포 반영"

# 필요 시 app/build.gradle의 versionCode(+1) / versionName(버전 규칙 참고) 증가 후 커밋
.\gradlew.bat :app:testProdDebugUnitTest :app:lintProdDebug :app:assembleProdDebug
# 기존 설치와 같은 인증서로 서명됐는지 검증한 후 폰에 덮어쓰기 설치

git push origin main

# 릴리스 버전 태그 + 릴리즈 노트 기록 (필수)
git tag -a v0.0.0 -m "v0.0.0 릴리스 노트..."
git push origin v0.0.0

# 다음 작업을 위해 다시 develop으로 이동
git checkout develop
```

---

## 4. 버전 관리 규칙 (`MAJOR.MINOR.PATCH`, 시작 버전 `v0.0.0`)

[app/build.gradle](app/build.gradle)의 `versionName`은 세 자리 버전(`0.0.0`)으로 관리합니다. (`versionCode`는 안드로이드 업데이트 판별용 정수이므로 새 배포마다 반드시 +1씩 증가시킵니다.)

| 변경 자리 | 올리는 기준 | 예시 |
| --- | --- | --- |
| **세 번째 자리 (`0.0.x`)** | 아주 작은 업데이트 (오타·문구 수정, 사소한 버그 수정, 스타일 미세 조정) | `0.0.0` → `0.0.1` |
| **두 번째 자리 (`0.x.0`)** | 중간 단위 업데이트 (새 기능 추가, 화면/동작 개선, 여러 파일에 걸친 수정) | `0.0.3` → `0.1.0` |
| **첫 번째 자리 (`x.0.0`)** | 완전히 큰 업데이트 (대규모 구조 개편, 정식 릴리스, 데이터/UX 전면 개편) | `0.2.1` → `1.0.0` |

- 상위 자리(`MAJOR` 또는 `MINOR`)가 올라갈 때 하위 자리는 `0`으로 초기화합니다.
- 빌드된 APK 파일명은 자동으로 `족제비가계부_실사용_v<버전>.apk`, `족제비가계부_테스트_v<버전>.apk` 형태로 생성됩니다.
- GitHub Releases에는 고정 서명 검증을 통과한 `jokjebi-budget-prod-v<버전>.apk`가 첨부됩니다. 배포 후 Actions 실행 요약의 실사용 APK 인증서 SHA-256과 Releases의 첨부 파일명을 확인합니다.
- `main` 병합 후에는 반드시 `git tag -a v<버전>`으로 **Annotated 태그**를 생성하고, 태그 메시지에 해당 버전의 **변경 내용(릴리즈 노트)**을 함께 작성해 푸시합니다.

---

## 5. 푸시·운영 금지 사항
- `main` 브랜치에 `git push --force` 금지
- 테스트하지 않은 코드를 `main`에 직접 커밋·푸시 금지
- 실사용 앱 업데이트 전에는 앱 내 **설정 → 데이터 백업 → JSON 내보내기**로 한 번 백업해 두는 것을 권장합니다.
