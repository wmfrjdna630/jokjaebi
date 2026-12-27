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
# 생성된 app/build/outputs/apk/dev/debug/app-dev-debug.apk 를 폰에 설치해 테스트

git add <변경 파일>
git commit -m "feat: 변경 내용 요약"
git push origin develop
```

### ② 실사용 앱 반영 (`develop` → `main`)
테스트 앱(`족제비 가계부 (테스트)`)에서 충분히 검증한 뒤 실사용 앱에 반영합니다.

```powershell
git checkout main
git pull origin main
git merge --no-ff develop -m "chore: v2.2 실사용 배포 반영"

# 필요 시 app/build.gradle의 versionCode / versionName 증가 후 커밋
.\gradlew.bat :app:testProdDebugUnitTest :app:lintProdDebug :app:assembleProdDebug
# 생성된 app/build/outputs/apk/prod/debug/app-prod-debug.apk 를 폰에 덮어쓰기 설치

git push origin main

# 릴리스 버전 태그 기록 (권장)
git tag v2.2
git push origin v2.2

# 다음 작업을 위해 다시 develop으로 이동
git checkout develop
```

---

## 4. 푸시·운영 금지 사항
- `main` 브랜치에 `git push --force` 금지
- 테스트하지 않은 코드를 `main`에 직접 커밋·푸시 금지
- 실사용 앱 업데이트 전에는 앱 내 **설정 → 데이터 백업 → JSON 내보내기**로 한 번 백업해 두는 것을 권장합니다.
