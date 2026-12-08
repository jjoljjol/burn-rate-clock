# Burn-Rate Clock — 회의 비용 실시간 시계

회의가 시작되면 초 단위로 인건비가 올라가는 것을 보여 주는 웹앱(PWA)입니다. 참석 인원과 연봉만 넣으면 시간당·분당·초당 소모액을 계산하고, 목표 시간을 넘기면 화면이 경고로 바뀝니다. 끝나면 슬랙·팀즈에 붙일 수 있는 **회의 영수증**을 만들어 줍니다.

- 앱: https://jjoljjol.github.io/burn-rate-clock/
- 계산 기준·FAQ: https://jjoljjol.github.io/burn-rate-clock/guide.html
- 개인정보처리방침: https://jjoljjol.github.io/burn-rate-clock/privacy.html

## 무엇을 하나

| 기능 | 내용 |
| --- | --- |
| 인건비 설정 | **간편 모드**(참석 인원 + 평균 연봉 슬라이더·프리셋)와 **상세 모드**(직급별 인원·연봉 조합, 직급 추가/삭제) |
| 계산 기준 | 연간 근무시간 기본 2,080시간(변경 가능), 인건비 가중치 1.0배(연봉만) / 1.3배(4대보험·퇴직급여·간접비 포함) |
| 실시간 시계 | 0.1초마다 갱신되는 누적 금액, 초당·분당·시간당 단가, 진행 바 |
| 목표 시간 경고 | 15·30·60분 또는 직접 입력. 초과하면 코랄색 경고와 함께 초과 시간·초과 금액 표시 |
| 일상 환산 | 아메리카노·김밥·국밥·치킨·영화·책 개수로 실시간 환산 |
| 절약 계산 | "15분만 줄였으면" 회당·하루 3회·한 달·1년 절약액 |
| 회의 영수증 | 총 시간·참석 구성·총 비용·환산 품목. 클립보드 복사로 슬랙/팀즈 공유, 최근 8건 기록 |
| 오프라인 | 서비스 워커 앱 셸 캐시 + `manifest.webmanifest`. 홈 화면 설치 지원 |

서버·계정·로그인이 없습니다. 모든 계산과 기록은 브라우저 안에서만 이루어집니다.

## 계산식

```
1인 시간당 인건비 = 연봉 ÷ 연간 근무시간 × 가중치
회의의 시간당 비용 = 참석자별 시간당 인건비의 합
지금까지의 회의비 = 회의의 시간당 비용 × 흐른 초 ÷ 3,600
```

예: 5명 · 평균 연봉 5,500만원 · 2,080시간 · 1.3배 → 1인 34,375원/시간, 5명 171,875원/시간, 분당 2,865원, 초당 47.7원, 30분 85,938원.

자세한 근거(2,080시간, 1.3배의 구성, 보험료율)와 예시 계산은 `guide.html`에 정리되어 있습니다.

## 파일 구성

```
index.html              메인 앱
app-core.js             계산 엔진 (DOM 없는 순수 함수)
app.js                  화면·상태·localStorage
styles.css              앱 스타일
docs.css                가이드·개인정보 문서 스타일
guide.html              계산 기준과 FAQ (FAQPage 구조화 데이터 포함)
privacy.html            개인정보처리방침
terms.html              이용약관
manifest.webmanifest    PWA 매니페스트
sw.js                   서비스 워커 (앱 셸 캐시)
icon.svg                아이콘 원본
icon-192.png            192×192 (any)
icon-512.png            512×512 (any)
icon-maskable-512.png   512×512 (maskable)
scripts/make_icons.py   icon.svg → PNG 아이콘 생성
scripts/test_unit.py    단위 테스트 실행기
tests/unit.test.js      app-core 단위 테스트 (54개)
tests/unit.html         단위 테스트 러너 페이지
tests/e2e_test.py       Playwright E2E (28개, 데스크톱·모바일·PWA)
```

## 로컬에서 실행

```bash
python3 -m http.server 8080
# http://localhost:8080/
```

ES 모듈을 쓰므로 `file://`로 직접 열면 동작하지 않습니다. 간단한 정적 서버가 필요합니다.

## 테스트

```bash
pip install -r tests/requirements.txt   # playwright
python3 -m playwright install chromium

python3 scripts/test_unit.py    # 계산 단위 테스트
python3 tests/e2e_test.py       # 화면·PWA E2E, 스크린샷 생성
```

E2E는 1280×800과 390×844 두 뷰포트에서 시작·일시정지·재개·종료·영수증 복사·새로고침 유지·목표 초과 경고·상세 모드·초기화를 확인하고, 콘솔 오류 0건과 가로 오버플로 0을 검사합니다. 스크린샷은 저장소 밖 `downloads/`에 저장됩니다.

## PWA

- `manifest.webmanifest`에 192·512·maskable PNG와 SVG 아이콘을 등록했습니다.
- `beforeinstallprompt`에서 `preventDefault()`를 호출하지 않습니다. 크롬의 자동 설치 배너가 그대로 동작하고, 이벤트가 잡히면 헤더에 보조 설치 버튼만 나타납니다.
- `sw.js`는 앱 셸을 캐시 우선으로, 문서 요청은 네트워크 우선으로 처리합니다.

## 배포

GitHub Pages(`main` 브랜치 루트)에서 정적 파일로 제공합니다. 빌드 단계는 없습니다.

## 개인정보

- 연봉·참석 인원·회의 기록은 `localStorage`의 `brc.v1` 키에만 저장됩니다.
- 서버 전송, 계정, 자체 분석 도구가 없습니다.
- 광고(Google AdSense)와 호스팅(GitHub Pages)에 대한 내용은 `privacy.html`에 적었습니다.

## 라이선스

MIT · AIorSI (jjoljjol)
