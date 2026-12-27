# 공통 컨트롤러 검증 기록

[설계와 대안 비교](controller.ko.md) · [직접 실행](kkwari/folio.ko.md) · [측정 목록과 소스 해시](../evidence/controller/index.json)

2026-12-25 UTC에 Apple M3 Pro · arm64 · Node.js v26.8.1 · rustc 1.93.0 (254b59607 2026-01-19) 환경에서 측정했다. 측정 목록의 24개 보고서는 같은 소스를 기준으로 한다. 아래 시간의 p50·p95는 [최근접 순위법](../scripts/stats.mjs)으로 구했다. 첫 컴파일과 소스 변경 후 반복 실행을 구분했다.

## 무엇을 검증했나

| 대상 | 실측 | 검사 기준 |
| --- | --- | --- |
| [기본 검사](../evidence/controller/quality.json) | Rust 9건, Node 207건 통과 | 포맷, Clippy, 전체 빌드, 모듈과 테스트 실행 |
| [업무 사례](../evidence/controller/scenarios.json) | 57건 × 6경로 = 342회 | 네이티브·Wasm에서 웹 연결부, CLI, MCP 실행 |
| [조합을 바꾼 추가 검사](../evidence/controller/matrix.json) | 172개 조건, 1,032회 | 경로마다 별도 서비스 대역 사용. 7,050개 상태와 2,964개 요청 대조 |
| [공통 컨트롤러](../evidence/controller/controller.json) | 6개 기능, 42건 × 6경로 = 252회 | 1,410개 상태, 708개 입력 단계, 594개 요청 확인 |
| [허용 범위](../evidence/controller/controller.json) | 22개 조건 × 6경로 = 132회 | 독립 기대값으로 열과 행의 키, 명령 검사. 금액과 원값은 별도 인수 표 사용 |
| [의도적인 오류 주입](../evidence/controller/mutations.json) | 55건 검출 | 전이·입력·계약·정답·노출 권한의 실패 진단 |
| [응답 유실 입력](../evidence/controller/validation.json) | 9개 입력 | 문자열, 숫자, null, 배열, 객체를 불리언과 구별 |

업무 검사는 공통 컨트롤러 검사와 일부 사례를 공유한다. 수치를 더해 서로 다른 사례 수로 세면 안 된다. 웹 연결부를 포함한 여섯 경로의 결과는 화면 없이 비교했다. 실제 DOM과 네트워크는 별도의 브라우저 검사에서 확인했다.

### 기능과 문서가 어긋날 때

| 발행 조건 | 진단 | 원문 위치 | 사례 실행 | 외부 요청 |
| --- | --- | --- | --- | --- |
| 과거 버전을 참조 | CONTRACT_MISMATCH | `$.reads.estimates.contract` | 0 | 0 |
| 금지한 열을 계속 선택 | PRIVATE_FIELD | `$.reads.estimates.fields[4]` | 0 | 0 |

[복사본에서 실행한 정책 변경 실험](../evidence/controller/controllerPolicy.json)에서 두 충돌을 고친 뒤 한국어와 영어에 같은 일곱 열만 남았다. 업무 쪽에서 다시 열을 허용해도 문서에는 자동 추가되지 않았다. [원래 권한과 합계의 기대값](../tests/controller/expected.json)은 바꾸지 않았다.

### 별도로 다시 확인한 세 가지 변경

[추가 관측 자료 목록](../evidence/controller-supplement.json)에는 세 실험의 결과와 화면 비교 자료가 있다. 위 24개 보고서의 생성 절차와 구분한다. [실험별 재현 방법](policy/README.ko.md)을 참고한다.

| 인쇄 정책 적용 위치 | 수정 전 | 수정 후 | 오타 진단 경로 | 변경 횟수 | 검사 p50(초) |
| --- | --- | --- | --- | --- | --- |
| B+ · 호스트 | 3/7 | 7/7 | `$.host.packs` | 6 | 0.749 |
| C · Rust | 3/7 | 7/7 | `$.view.columns[4].grant` | 6 | 2.444 |

[인쇄 정책 변경](../evidence/controller-pair.json)에서는 요구사항을 먼저 고치고 두 구현을 각각 검사했다. 호스트에는 명시적으로 두 검사를 더했다. 공개 조회 조건에 남은 팩 수와 잘못된 권한명은 양쪽 모두 업무 명령 호출 전에 거절했다. 시간은 네이티브 프로세스 기동, 빌드 확인, 권한 7개 조합의 견적과 보관 시도, 공개 조회 2건을 포함한다. Rust만 매번 다시 컴파일했다. 편집과 HTML 렌더링은 제외했다.

| 단계 | 공개 201부(원) | 같은 세션의 영수증(원) | 직전과 다른 문서 수 | 공개 GET |
| --- | --- | --- | --- | --- |
| 최초 | 28,060 | 없음 | 기준 | 71 |
| 단가 인상 | 28,360 | 없음 | 2 | 71 |
| 개인 보관 | 28,360 | 28,360 | 0 | 71 |
| 단가 복원 | 28,060 | 28,360 | 2 | 71 |

[Python 독립 클라이언트](../evidence/controller-http.json)에서 네이티브와 Wasm 서버를 각각 위와 같이 확인했다. 각 시점에 공개 문서 5개, 에이전트 문자열 12종과 HTML·JSON-LD·JSON의 값을 대조했다. 표의 GET은 시점별 정상 조회 수다. 별도로 지난 문서 버전 조회 4회와 첫 보관 명령 재사용 2회가 서버마다 HTTP 409로 거절됐다. 거절된 보관 요청은 백엔드로 가지 않았다. 같은 개인 세션에서 저장 여부를 확인하고 기존 견적의 금액을 표시했다.

[재고 계산식 변경](../evidence/controller-stock.json)에서는 공급자 재고에서 최대 3개를 제외했다. 재고 4개에서 0을 반환하는 결함이 기존 사례를 통과하고 독립 사례의 기대값 1에서 걸렸다. 수정 뒤 기존 2건과 추가 9건을 6경로에서 66회 검사했다. 아래의 재고 **노출 범위** 변경과는 별개인 실험이다.

## 브라우저와 실제 요청

| 브라우저 | 서버 엔진 | 호스트 용도 | 같은 URL에서 교체 | UI 교체 시 추가 조회 | axe 위반 / 미판정 |
| --- | --- | --- | --- | --- | --- |
| chromium | native | 5 | 4회 | 0회 | 0 / 0 |
| webkit | wasm | 5 | 4회 | 0회 | 0 / 0 |

- [브라우저 원자료](../evidence/controller/controllerBrowser.json)의 공통 진입 스크립트는 9,457바이트였다. 다섯 호스트의 진입 파일을 바이트 단위로 비교했다. 프레임워크, 지연 로딩한 코드, CSS와 이미지는 여기 포함하지 않았다.
- 서버에서 작업 허용 범위를 교체한 뒤 이전 값과 동작이 지워지는지 확인했다. 별도로 개인 요청 진행 중 권한을 철회했다. chromium의 철회 시 403 응답 관측 1회, 관련 콘솔 출력 1회 · webkit의 철회 시 403 응답 관측 0회, 관련 콘솔 출력 0회. 테스트가 예상한 철회 이외의 오류와 경고는 없었다.
- 공급사 b의 팩 단가를 1,000원에서 1,100원으로 바꿨다. 201부 보관 전 견적(`pressReady`)과 보관 제안이 사라졌고 공개 금액은 28,060원에서 28,360원으로 올랐다. 다시 계산해 보관하고 단가를 되돌리자 공개 금액은 28,060원, 영수증은 28,360원이었다. [계산 직후](screens/controller/personal-1360.png) · [단가 편집](screens/controller/pricing-1360.png) · [이전 견적 철회](screens/controller/outdated-390.png) · [개인 견적 재조회](screens/controller/refreshed-1360.png) · [보관 완료](screens/controller/receipt-320.png) · [구매 화면](screens/controller/purchasing-390.png)
- React와 Vue가 받는 값, UI를 바꿨을 때의 추가 조회, 서로 다른 사용자의 작업 접근, 오래된 명령, 조회 중 역순 변경, 응답 유실과 중복 처리를 각각 검사했다. [브라우저 검사](../tests/controller-browser.mjs) · [전송과 철회](../tests/view-transport.test.mjs) · [독립 실행과 실제 SQLite](../tests/controller.test.mjs)
- [기존 Studio 검사](../evidence/controller/studio.json)에서는 동일 주소의 User-Agent에 따라 React, Vue, JSON을 골랐다. 새 컨트롤러는 서버가 정한 사용자와 작업 목적에 따라 값을 제한한다. 이 두 축은 서로 독립적이다. 새 화면의 Wasm은 WebKit 실험에서 **서버가** 실행했다. 브라우저 Worker 실행은 Studio와 배포 패키지에서 따로 검사했다.

### 기존 공개 화면과 육안 대조

[기존 1,360px](screens/controller/before-1360.png) · [변경 후 1,360px](screens/controller/published-1360.png) · [기존 390px](screens/controller/before-390.png) · [변경 후 390px](screens/controller/published-390.png)

1. 주황색 심벌, Relay 이름, 원문 링크와 구분선의 배치가 유지됐다.
2. 밝은 바탕에 제목과 한국어 설명을 배치한 순서가 같았다.
3. 포스터와 롤러 사진을 데스크톱에서는 제목 옆, 모바일에서는 본문 아래에 표시했다.
4. 두 예시의 16개 값과 파란 합계가 동일했다. 좁은 화면에서 320px 폭의 보관 번호는 줄바꿈됐다.
5. 변경 통지를 받는 예제에서 수동으로 다시 읽는 버튼을 뺐다. 하단은 새 문서 버전에 맞춰 바뀐다.

2개 브라우저에서 각 5개 상태를 axe로 검사했다. 화면 낭독기와 사용자 대상의 접근성 시험은 별도다.

## 작성과 빌드 비용

[투표 기능 반복 검사](../evidence/controller/measure.json)의 첫 단독 검사는 6.739초였다. 매회 명령 시작부터 종료까지 측정했다.

| 작업 | 횟수 | p50(초) | p95(초) |
| --- | --- | --- | --- |
| 투표 기능, 소스 변경 없음 | 20 | 0.502 | 0.517 |
| 투표 기능, 소스 변경 | 20 | 1.077 | 1.460 |
| 잘못된 시나리오를 고칠 위치 확인 | 20 | 0.336 | 0.414 |
| 잘못된 상태 조회 지연값 확인 | 20 | 1.744 | 1.925 |
| 전체 네이티브, 소스 변경 없음 | 20 | 1.025 | 1.064 |
| 전체 네이티브, 소스 변경 | 20 | 1.926 | 2.129 |
| 빌드된 업무 사례를 여섯 경로에서 대조 | 20 | 0.266 | 0.275 |

[재고 정책 실험](../evidence/controller/controllerPolicy.json)에서 파일 6개를 생성했고 노출 정책 변경은 `contract.json`과 `views.json`에 한정했다. 일반 텍스트 출력 예제는 371바이트다. 처음 컴파일한 `view --describe`는 5.979초, 빌드 전 원문을 읽는 `context --view`는 0.067초였다. 두 값은 각각 한 번 관측했다.

### 기능 수가 늘어날 때

[합성 실험](../scripts/scale.mjs)의 최초 단독 검사 대상은 `tally`다. 모듈 수를 늘리기 전 한 번 측정했으며 5.922초가 걸렸다. 그 뒤에 각 규모에서 코드를 고치고 단독 검사를 반복했다. 아래의 전체 검사는 같은 복사본에서 규모마다 한 번씩 돌렸다.

| 모듈 수 | 단독 변경 횟수 | p50(초) | p95(초) | 전체 1회(초) | 단독 패키지(바이트) |
| --- | --- | --- | --- | --- | --- |
| 1 | 20 | 0.997 | 1.101 | 3.341 | 76,364 |
| 10 | 20 | 0.956 | 1.063 | 2.006 | 76,364 |
| 100 | 20 | 0.951 | 1.069 | 3.952 | 76,364 |
| 300 | 20 | 1.016 | 1.104 | 9.513 | 76,364 |

[합성 기능 규모 실험](../evidence/controller/scale.json)은 같은 단순 계산 모듈을 생성해 개수를 늘렸다. 선택한 기능의 문맥은 3,038바이트였고 그 해시와 패키지 경로가 모든 규모에서 동일했다. 패키지 크기는 JSON을 제외한 파일별 gzip 크기의 합이다. 실제 업무 수백 개에 걸친 의존성과 호출량은 재현하지 않았다.

| 기능 교대 방식 | 변경 없이 교대 p50(초) | 인쇄 소스 변경 p50(초) | 개발 캐시(MiB) |
| --- | --- | --- | --- |
| 공용 빌드 단위 | 1.500 | 1.163 | 110.2 |
| 기능별 빌드 단위 | 0.452 | 1.210 | 213.5 |

[Cargo 빌드 단위 실험](../evidence/controller/switching.json)은 첫 순회 뒤 기능 넷과 전체 검사를 5번씩 돌렸다. 인쇄 소스 변경은 방식마다 5회였다. 기능 교대에서 재사용 효과가 컸고 캐시는 늘었다. 같은 기능의 실제 수정이 매번 빨라진다고 볼 수는 없다. Studio의 화면만 수정한 빌드는 React p50 0.142초와 Vue p50 0.139초였고 Rust 호출은 0회였다.

### 배포 빌드와 검색 원문

| 배포 순서 | 첫 빌드 범위(초) | 직후 재빌드 범위(초) |
| --- | --- | --- |
| 순차 | 31.017~31.494 | 1.667~1.771 |
| 병렬 | 16.041~16.068 | 1.380~1.453 |

[배포 빌드 실험](../evidence/controller/releaseBuild.json)은 설치한 npm 패키지와 Cargo 레지스트리를 재사용하고 `target`과 `dist`가 없는 별도 폴더에서 각 방식을 2회씩 교대로 실행했다. 배포 식별자를 포함해 비교한 7개 파일의 해시가 같았다. 표본 수가 작아 범위를 표시했다.

| 공개 HTML 제공 방식 | 요청 수 | p50(ms) | p95(ms) | 요청당 외부 조회 |
| --- | --- | --- | --- | --- |
| static | 50 | 1.564 | 1.818 | 0 |
| hybrid | 50 | 1.518 | 1.667 | 0 |
| request | 50 | 5.563 | 6.268 | 2 |
| wasm-static | 50 | 1.491 | 1.634 | 0 |
| wasm-hybrid | 50 | 1.516 | 1.739 | 0 |
| wasm-request | 50 | 5.551 | 7.341 | 2 |

[로컬 HTTP 응답](../evidence/controller/publicationCost.json)은 다섯 차례 준비 후 순차 요청을 끝까지 읽은 시간이다. 인터넷, CDN과 화면 표시 시간을 포함하지 않는다. [공개 페이지 검사](../evidence/controller/publication.json)는 chromium 151.0.7922.34 · webkit 26.0에서 진행했다. [로컬 HTTPS 배포](../evidence/controller/deployment.json)는 5개 문서의 20개 표현을 비교하고 잘못된 배포 7건을 거부했다.

## 재현과 적용 한계

```sh
npm ci
rustup target add wasm32-unknown-unknown
npx playwright install chromium webkit
./relay check press --brief
./relay view press --check
./relay check --brief
npm run check
RELAY_BROWSERS=chromium,webkit npm run verify
npm run evidence:check
node docs/policy/controller-check.mjs --check
node docs/policy/http-check.mjs --check
node docs/controller-qa.mjs --check
node docs/review.mjs
RELAY_BROWSERS=chromium,webkit node docs/check-review.mjs
```

이 측정에서 Chromium은 잠금 파일에 기록된 Playwright를, WebKit은 로컬에 이미 설치한 Playwright 1.58.2를 `RELAY_PLAYWRIGHT_WEBKIT`으로 지정했다. 같은 명령도 브라우저 버전과 기기에 따라 시간이 달라진다. 새 측정은 `RELAY_BROWSERS=chromium,webkit npm run evidence`로 생성한다. `npm run evidence:check -- dist/evidence`는 새 파일을 확인한다. `node docs/review.mjs dist/evidence`는 새 측정으로 오프라인 보고서를 만든다.

- 실험에서 서비스 경계는 기존 백엔드를 흉내 낸 로컬 HTTP와 SQLite다. 실제 인증, 사용자별 소유권 검사, 서비스 간 통지 유실·재연결과 캐시 무효화, 운영 부하는 해당 배포 환경에서 확인해야 한다. 라이브 예제의 변경 통지는 단일 프로세스에 한정된다.
- 재배포 전 정적 문서는 과거 발행 시점의 값이다. 검색에 필요한 초기 HTML·링크·구조화 자료의 일치를 확인했다. 실제 검색 노출과 순위, 외부 AI의 선택은 측정하지 않았다.
- 짧은 기능 변경 검사와 작은 문맥은 개발 비용의 일부다. 모델별 반복 횟수, 실패 비용, 변경당 총비용, 실제 팀의 생산성 증가는 측정하지 않았다.
