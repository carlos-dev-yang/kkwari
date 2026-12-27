# kkwari 개발 저장소 실행 안내

[한국어 시작 안내](../README.ko.md) · [English](../README.md) · [문서 길잡이](README.md) · [실행 예제](../examples/README.ko.md) · [0.1에서 0.2로 옮기기](kkwari/rename.ko.md)

저장소 루트에서 실행한다. 모든 서버는 로컬 시연용이다. 실데이터와 운영 서비스의 주소·토큰 없이 시작한다. 선별한 소스 검토본에는 일부 도구와 서버가 빠질 수 있으므로 함께 받은 안내를 따른다.

- **업무 규칙**은 [빠른 시작](../examples/quickstart/README.ko.md)과 [CLI 첫 실행](#cli-첫-실행)에서 확인한다. [제본 한도 변경](../examples/quickstart/README.ko.md#규칙-바꾸기)은 임시 사본에서 실행한다.
- **웹 화면**은 [실시간 시연](#실시간으로-확인하기)에서 시작한다. 키트의 `/room`은 [독립 주문 화면](#화면-하나를-독립적으로-만드는-방법)이다. 기본 앱의 같은 경로는 여러 화면을 함께 여는 라이브 룸이다.
- **단가·검색 문서·Studio**는 [단가 시연](#기반-인터페이스와-별도-단가-실험), [공개 문서](#공개-문서가-필요한-경우), [Studio 실행](#기존-studio를-브라우저에서-확인)을 참고한다.
- **업무와 화면을 연결할 때**는 [장바구니 동작](kkwari/README.md)을 먼저 본다. 기존 화면에 표시할 값을 추가하는 방법과 [새 업무나 주소를 등록하는 방법](client/registration.ko.md)은 다르다.
- **변경 검토**에는 [핵심 원칙](principles.ko.md), [초기 설계 연구](client-complexity.ko.md), [컨트롤러 개선 과제](client/controller-work.ko.md), [공개 제안](open-source/proposal.ko.md)을 사용한다.

## 어떤 업무의 코드를 볼까

[실시간 관객 투표](../engine/features/gallery)는 세 관객과 진행자, 전광판을 연결한다. [스토어](../engine/features/market), [라이브 리포트](../engine/features/pulse), [피드](../engine/features/social)는 하나의 Go 서버에서 만난다. [인쇄 견적 보관](../engine/features/press)은 [인쇄비](../engine/features/edition)와 [가격 비교](../engine/features/supply)의 계산을 조합한다. [단가 관리](../engine/features/rates)는 가격표를 변경하고, [투표](../engine/features/vote)는 조건부 한도와 응답 유실, [예약](../engine/features/booking)은 권한·만료·동시 요청을 다룬다. 모듈마다 계약, Rust 구현, 실행 예제를 한 폴더에 둔다. [커널](../engine/src/lib.rs)이 계약을 확인하고, [호스트](../runtime/host.mjs)가 외부 요청을 실행한다. 기본 화면에서는 이 호스트가 브라우저 Worker에 있다.

## 화면 하나를 독립적으로 만드는 방법

1. **개발 저장소 루트**에서 [개발 환경](#실시간으로-확인하기)을 준비하고 `npm run pack:client`를 실행한다. Go 실행 파일과 [주문 예제](../examples/client-kit/README.md), 브라우저 SDK와 타입 선언이 담긴 `dist/kkwari-client-<OS>-<CPU>.tar.gz`가 생성된다.
2. 같은 OS와 CPU의 컴퓨터에서 새 폴더에 압축을 푼다. **키트의 `kkwari/` 폴더**에서 `./folio -site site -db store.json -port 4710`을 실행한다. 포트 4710~4714를 사용한다. [주문 화면](http://127.0.0.1:4710/room)과 [같은 계정 스토어](http://127.0.0.1:4710/shop)를 열어 수량 변경을 확인한다.
3. `Ctrl+C`로 키트를 종료하고 **개발 저장소 루트**로 돌아온다. 아래 `./kkwari`는 저장소의 실행 파일이다. 키트에는 이 파일과 `tests/`가 없다.

화면에 필요한 값 하나부터 살펴본다. `./kkwari ui shop totalKrw`는 합계의 타입과 단위, 표시 예제를 반환한다. `./kkwari ui --compose shop.totalKrw live.revenueKrw`는 주문과 매출을 같은 앱에 연결한다. `./kkwari ui --check tests/client/author-panel.mjs`는 [실제 패널](client/authoring.ko.md)의 타입과 연결을 검사한다.

## 실시간으로 확인하기

기본 앱의 엔진은 브라우저 안에서 실행한다. **문서당 전용 Worker 1개**가 필요한 업무별 Rust/Wasm 인스턴스를 소유한다. 입력과 표시는 React·Vue·DOM이 같은 컨트롤러를 사용한다. Worker가 Go의 HTTP, WebSocket, SSE에 직접 연결한다. 앱을 실행할 때 필요한 파일은 `dist/client/site/`와 `dist/client/folio` 두 항목이다.

[클라이언트 구조와 실험 순서](client.ko.md) · [사례별 판정 기준](../tests/client/acceptance.ko.md) · [전환 전 통합 결과와 재현 명령](client/release.ko.md) · [오프라인 보고서](client/report.ko.md) · [업무 목표](engine-goals.ko.md)

macOS 또는 Linux에 Node.js 24 이상, Rust stable과 Go 1.23 이상을 준비한다. 처음 빌드할 때 npm, Cargo, Go 모듈 의존성을 내려받는다.

```sh
npm ci
rustup target add wasm32-unknown-unknown
npm run dev
```

이미 빌드했다면 `npm start`로 Go 하나를 실행한다. 기존 데이터와 호환되도록 로컬 데이터는 `.relay/client-data/store.json`과 그 옆의 `store.json.gallery`에 남는다. 앱의 런타임 상태는 새로고침할 때 초기화된다. 고정 계정과 포트는 로컬 시연용이며 실제 결제·배송은 발생하지 않는다. 종료할 때는 터미널에서 `Ctrl+C`를 누른다.

개발 앱을 새 DB로 하나 더 실행하려면 다른 터미널에서 개발 저장소 루트로 이동해 아래 명령을 실행한다. 두 번째 [라이브 룸](http://127.0.0.1:4810/room)은 4810~4814번 포트를 쓴다. 아래 표의 주소는 기본 개발 앱(4610~4614) 기준이다.

```sh
./dist/client/folio -site dist/client/site -db "$(mktemp -d)/store.json" -port 4810
```

| 실험 | 실제로 확인할 일 |
| --- | --- |
| [공개 상품](http://127.0.0.1:4610/products/blue/) · [공개 JSON](http://127.0.0.1:4610/products/blue/document.json) | JS를 끄고 상품명·가격과 재고 유무를 확인한다. [고객용 화면](http://127.0.0.1:4610/shop?sku=blue)과 같은 버전의 사실만 비교한다. [허용 범위](client/public-product.ko.md)에 없는 개인 주문은 공개하지 않는다. |
| [라이브 룸](http://127.0.0.1:4610/room) | ‘보기’에서 React와 Vue를 함께 붙인다. Vue에서 ‘집계 정지’를 누른 뒤 장바구니, 피드와 차트를 같은 탭에서 오간다. ‘화면 모두 분리’를 고르고 [같은 계정 스토어](http://127.0.0.1:4610/shop)에서 상품을 담고 [다른 계정 피드](http://127.0.0.1:4611/feed)에 글을 쓴다. Vue 요약만 다시 연결하면 최신 장바구니와 글이 보인다. 집계를 재개한다. |
| [주문](http://127.0.0.1:4610/shop) | 빈 장바구니에 블루 가든 한 장을 담는다. 전송 기록에서 ‘여기부터 측정’을 누르고 창을 닫는다. ‘주문하기 → 수량 수정’을 세 번 실행한다. 기록에 명령 6건, HTTP·새 연결·WS 발신 각 0건이 보여야 한다. 주문 확정은 저장을 요청한다. |
| [실시간 차트](http://127.0.0.1:4610/live) · [피드](http://127.0.0.1:4610/feed) | 차트에서 5분을 고른 뒤 주문·취소와 다른 계정의 게시·좋아요·댓글을 비교한다. 차트 집계를 멈춘 동안에도 피드와 스토어는 바뀐다. |
| [한 컨트롤러에 세 UI](http://127.0.0.1:4610/shared) | React·Vue·DOM 중 한 곳을 눌러 투표한다. ‘모두 분리’ 후 [다른 관객](http://127.0.0.1:4611/vote)으로 투표한다. 구독 0개에서 집계 버전이 오른다. ‘모두 연결’ 직후 표시와 내 선택을 확인한다. 상단에서 WebSocket과 SSE를 바꿔도 화면·기존 선택·제출 시점 기록이 유지된다. |
| [관객](http://127.0.0.1:4610/vote) · [세 번째 관객](http://127.0.0.1:4612/vote) · [진행실](http://127.0.0.1:4613/host) · [전광판](http://127.0.0.1:4614/wall) | 관객의 화면 방식을 바꾸거나 분리한다. 진행실에서 마감·다음 회차·타이머를 조작한다. 기본 관객은 WebSocket을 쓰고 진행실과 전광판은 SSE로 수신한다. [SSE 관객](http://127.0.0.1:4611/vote?transport=sse)도 같은 집계를 본다. |

**첫 검증**은 아래 순서로 실행한다. 실제 브라우저 검사는 테스트마다 임시 디렉터리와 포트를 만든다. 위 시연 데이터에 접근하지 않는다.

```sh
./kkwari context market --case order
./kkwari check market --brief
npm run test:types:client
npm run smoke:realtime
npm run smoke:client
npx playwright install chromium
npm run verify:client
```

- `npm run smoke:client`는 화면 없이 실제 클라이언트 Wasm과 Go를 사용한다. `npm run smoke:realtime`은 컨트롤러와 전송 규칙을 빠르게 검사한다.
- `npm run build` 후 `node scripts/client/verify.mjs --brief offline handoff switch burst`로 로컬 검토, 교차 확인, 전송 전환, 연속 투표만 고를 수 있다. `npm run test:realtime:elapsed`는 실제 무응답 시간을 기다리는 별도 시험이다.
- 브라우저 공통 경계가 바뀌면 `npx playwright install chromium firefox webkit` 후 `npm run test:client:matrix -- headless boot terms`를 실행한다. 같은 산출물로 세 브라우저를 병렬 실행하며 화면 없는 검사는 한 번만 수행한다. 그룹 이름을 생략하면 [기본 목록](../scripts/client/groups.mjs) 전체를 검사한다. macOS의 Playwright Firefox가 시작 단계에서 멈추면 `npm run test:client:matrix -- --isolated-firefox boot terms`로 임시 앱 이름에서 별도 검사할 수 있다. 설치된 Firefox와 Safari 실기기 검사는 별도다.
- `npm run bench:client`는 별도 복사본에서 빈 캐시·무변경·수정·실패·복구를 측정한다. `npm run bench:startup`은 실제 브라우저가 Go에서 내려받은 바이트와 첫 표시 시점을 측정한다.
- `npm run bench:client:delivery`는 투표 72건이 다른 탭의 세 화면에도 반영되는 시간을 잰다. `npm run bench:client:growth`는 업무 100개와 브라우저 빌드 대상 32개를 별개로 늘린다. `npm run bench:client:checks`는 CLI 전체 검사에서 캐시 설정을 비교한다.
- `npm run test:client:repro`는 두 임시 경로와 현재 프로젝트의 배포물을 비교하고, UI나 Worker에서 잘못된 모듈을 가져오는 실수를 검사한다. `node scripts/client/verify.mjs --brief boundary`는 화면에서 API를 직접 호출할 때의 브라우저 차단과 Go 수신 내역을 대조한다.
- `npm run test:client:quick`은 주문과 투표를 브라우저 네 탭에서 검사한다. macOS에 설치된 Firefox와 시스템 WKWebView도 검사하려면 `npm run test:client:quick -- chromium installed-firefox system-wk`를 쓴다. [실행 요건과 판정 기준](../tests/client/platform/README.ko.md)
- `npm run test:client:focused`는 타입, 구독, 실제 Wasm과 Go, 주문 이력을 브라우저 없이 확인한다. `npm run test:client:release`는 세 브라우저 전체와 공통 검사를 실행한다. macOS 격리 실행에는 `npm run test:client:release -- --isolated-firefox`를 쓴다. [모바일 검사](../tests/mobile/README.ko.md)는 가상 기기 준비가 필요하다.
- `npm run evidence:client:check`는 기록된 결과를 다시 판정한다. `npm run report:client`로 `dist/client-report.html`을 만든다. 보고서에는 각 환경의 제출 시간 분포와 알려진 실패가 들어 있다.

## 같은 주소로 서로 다른 화면 열기

세 예제는 서버와 데이터를 따로 쓴다. 위 개발 환경을 준비하고 한 번에 하나씩 실행한다. 각 서버는 `Ctrl+C`로 종료한다.

| 실행 | 열어 볼 주소 | 확인할 일 |
| --- | --- | --- |
| `npm run dev` | 기본 포트의 [라이브 룸](http://127.0.0.1:4610/room) | 여러 업무가 함께 열린다. 고정 계정의 장바구니는 서버를 다시 켜도 남는다. |
| `npm run example:order` | 터미널에 표시된 `/room` | [주문 요약](../examples/order/README.ko.md)에서 금액을 검토하고 요약을 떼거나 붙인다. 주문 확정은 없고 종료하면 임시 데이터가 지워진다. |
| `npm run pack:client` 후 [키트 실행](#화면-하나를-독립적으로-만드는-방법) | 키트의 [주문 화면](http://127.0.0.1:4710/room) | 원래 키트는 주문할 수 있다. [합계 예제](kkwari/folio.ko.md#합계만-보여-주는-화면-만들기)로 교체하면 합계만 보인다. |

응답이 사라지는 경우는 별도 시험으로 재현한다. `npm run build`와 `npx playwright install chromium` 후 `node examples/order/verify.mjs`를 실행한다. 요약을 다시 붙이는 단계에는 추가 요청이 없어야 한다. [주문 응답을 잃는 시험](../tests/client/handoff.mjs)에서는 첫 주문을 한 번만 보내고 자동 조회와 사용자 조회로 같은 주문의 결과를 확인한다.

## 이전 예제와의 관계

기존 `npm run example:live`와 `npm run example:realtime`도 현재 클라이언트를 시작한다. 아래의 단가·발행·Studio는 이전 실험 또는 독립 도구다. 서버에서 엔진을 실행하는 방식은 별도의 실험으로 남겨 두었다. 이전 예제의 전용 명령과 측정값은 [Go 예제 기록](folio.ko.md), [이전 실시간 실험](realtime.ko.md)에 남겼다. 함께 쓰는 [스트림 규약](realtime-wire.ko.md)은 현재 브라우저의 Worker와 화면 사이에서도 사용한다.

## 하나의 컨트롤러로 여러 화면 연결하기

브라우저 SDK의 경로는 `/assets/kkwari.js`다. 같은 빌드에 있는 Worker·Wasm·JS 파일을 함께 사용한다. 키트의 `order.mjs`에서는 상대 경로 `./kkwari.js`를 쓴다. 연결 오류는 `KkwariError`와 해당 오류의 `code`로 구분한다. `kkwari-stream.mjs`는 전송 형식과 연결부를 다루는 개발자용이다.

독립 페이지에서 전체 라이브 룸을 열 때는 `startKkwari('room')`, 주문만 열 때는 `startKkwari('shop')`을 쓴다. 한 문서에서 한 번만 시작한다. 기본 앱이 이미 실행 중이면 그 앱이 넘긴 컨트롤러를 사용한다. `readers(app.controller)`에서 업무별 값을 읽는다. `shop.totalKrw.getSnapshot()`은 즉시 읽고 `shop.view.watch(render)`는 첫 값과 변경을 전달한다. `await shop.query.orderHistory()`는 요청한 목록만 돌려준다. `frame.mutate.review`처럼 제공된 함수는 표시한 시점의 행과 연결된다. 검토는 로컬에서 끝나며 저장도 같은 방식으로 호출한다. [선택 기준과 예제](client.ko.md#ui가-지킬-규칙)를 참고한다.

## 기반 인터페이스와 별도 단가 실험

앱이 작업의 수명을 관리하고 UI에 컨트롤러를 건넨다. 간단한 UI는 `watch(render)`로 최초 값과 이후 변경을 함께 받는다. React에는 `getSnapshot()`과 `subscribe()`를 연결한다. `send(offer, input)`은 현재 허용된 행동을 보낸다. 여러 업무를 한 화면에서 쓸 때는 `openApp()`으로 묶고 `select()`로 필요한 부분만 구독한다. 읽을 수 있는 값과 실행할 수 있는 명령을 엔진이 한 번에 정한다. `send`의 반환값은 제출한 명령의 결과다. 화면은 이후 들어온 갱신까지 포함한 `getSnapshot()`으로 그린다. 이렇게 해야 재고가 갱신되더라도 주문 거부가 주문 성공으로 바뀌지 않는다. 발행 호스트도 공개 범위로 같은 기능을 조회한다. 검색 문서에는 발행자가 승인한 항목만 담는다.

[구조와 설계 비교](controller.ko.md) · [실측과 검증 범위](controller-qa.ko.md) · [독립 기대값](../tests/controller/criteria.ko.md) · [연결 예제](../examples/readers/demo.mjs)

```sh
npm ci
npm run example:controller
```

Node.js 24 이상과 Rust stable이 필요하다. 이 예제는 기본적으로 네이티브 엔진과 임시 SQLite를 사용한다. 종료하면 임시 자료가 삭제된다. `KKWARI_DEMO_DB=.relay/pricing-4215.sqlite npm run example:controller`처럼 파일을 정하면 기존 단가와 견적을 유지한다. 포트가 겹치면 `PORT=4250 npm run example:controller`처럼 시작 포트를 바꾼다. 여섯 개의 연속한 루프백 포트를 쓴다.

| 직접 열기 | 확인할 내용 |
| --- | --- |
| [공개 원문](http://127.0.0.1:4210/print/) · [공개 JSON](http://127.0.0.1:4210/print/document.json) | 자바스크립트 없이도 읽을 수 있는 검색 문서 |
| [공개 문서 구독](http://127.0.0.1:4211/) | 같은 문서의 두 예시를 React 또는 Vue로 표시하고 가격표 변경 시 다시 읽기 |
| [방문자](http://127.0.0.1:4212/) | 조건을 바꿔 계산 |
| [개인](http://127.0.0.1:4213/) | 계산 후 보관과 결과 확인 |
| [구매 담당](http://127.0.0.1:4214/) | 공급사 확인, 보관 권한 없음 |
| [단가 담당](http://127.0.0.1:4215/) | 공급사별 단가를 조회하고 변경 |

새 저장소 또는 b 단가가 1,000원인 상태에서 개인 화면을 열어 201부·2도로 계산하고 28,060원을 확인한다. 단가 화면에서 b의 단가를 1,100원으로 바꾸면 구독 중인 공개 예시는 28,360원이 된다. 개인 화면의 보관 전 견적과 보관 버튼은 함께 사라진다. 다시 계산해 보관한 다음 새 단가를 바로 1,000원으로 돌리면 공개 예시는 28,060원으로 돌아가고 같은 개인 세션의 영수증은 28,360원으로 남는다.

이 포트들은 로그인을 흉내 낸 로컬 호스트다. 누구나 해당 포트의 예시 작업을 사용할 수 있다. 실제 서비스에서는 서버가 계정과 작업 목적에 따라 컨트롤러를 만들고, 권한이 바뀌면 기존 연결을 닫는다. [동일 URL 검사](../tests/controller-browser.mjs)는 서버에서 허용 조건을 교체하며 확인한다.

## 공개 문서가 필요한 경우

기존 독자와 호환되도록 공개 문서의 식별자 **`relay.document/1`**을 유지한다. 전송 문자열과 저장 경로는 기존 자료를 읽는 코드에서 사용하므로 프로젝트 이름과 따로 관리한다. 공개한 값과 단위가 HTML 본문, 설명, 공유 미리보기, JSON-LD, JSON, 텍스트와 마크다운으로 이어진다. 렌더러는 업무 규칙이나 공급가를 받지 않는다. 예약·보관처럼 상태를 바꾸는 작업은 실행 세션의 권한으로 처리한다.

| 확인할 내용 | 로컬 실행과 주소 |
| --- | --- |
| 검색용 첫 응답과 최신 견적 | `npm run serve:public` 뒤 [한국어 원문](http://127.0.0.1:4180/print/), [영문](http://127.0.0.1:4180/en/print/), [JSON](http://127.0.0.1:4180/print/document.json), [마크다운](http://127.0.0.1:4180/print/index.md) |
| 별도 출처의 UI를 교체 | 위 서버를 켜 두고 `npm run example:readers` 뒤 [React 목록과 Vue 표](http://127.0.0.1:4184/) |
| Python에서 문서와 검색용 값을 대조 | 위 공개 원문 서버를 켜고 `python3 docs/check-publication.py http://127.0.0.1:4180`. Python 3.9 이상, 외부 패키지 불필요 |
| 백엔드를 끈 정적 배포 | `npm run serve:static` 뒤 [정적 원문](http://127.0.0.1:4181/print/), 다른 터미널에서 `./kkwari docs verify --origin http://127.0.0.1:4181` |
| 서버를 따로 띄우지 않고 작성하기 | `npm ci` 후 `./kkwari docs context print`, `./kkwari docs describe press.estimate`, `./kkwari docs check print --brief` |

운영 주소·토큰을 설정하지 않은 셸을 사용한다. [설정 처리](../scripts/publication.mjs)에 따라 `./kkwari docs read`, `./kkwari docs publish`, `./kkwari docs serve`는 지정한 서버에서 읽을 수 있다. `./kkwari docs check`와 `npm run build:tools`는 외부 서비스 설정을 사용하지 않는다. 서버들은 [전체 빌드](#기존-studio를-브라우저에서-확인) 후 각 터미널에서 실행한다. 기존 발행 자료와 대조할 때는 예제 주소 `https://relay.example`을 그대로 쓴다. 실제 서비스 주소로 안내하지 않는다. **처음부터 빠르게 시험하려면** `npm ci` 후 `./kkwari docs serve`로 공개 서버와 가상 API를 함께 시작한다. 이 경로는 네이티브로 실행되며 Wasm 타깃 설치를 생략할 수 있다.

[공개 규약과 설치·운영](publication.ko.md) · [실측, 지원 범위와 전환 조건](verification.ko.md) · [발행 전 기대값](../tests/publication/expect.json)

현재 기본 앱의 오프라인 보고서는 `npm run report:client`로 만든다. 별도 호스트 실험은 같은 소스로 `npm run evidence`를 실행한 뒤 `node docs/review.mjs dist/evidence`로 `dist/review.html`을 만든다. 같은 문서의 실제 HTML·JSON·JSON-LD와 업무 사례별 실행 기록을 확인할 수 있다. 추가 검사는 [외부 규격 검사](standards/README.ko.md)와 [다른 운영체제에서 만든 Wasm 대조](verification.ko.md#7-운영체제가-다른-경우)에서 재현할 수 있다.

## 기존 Studio의 서버 렌더링과 Worker 비교

[Studio](http://127.0.0.1:4173/studio)에서 101부를 201부로 바꾸고 **견적 계산**을 누른다. 2도일 때 19,060원이 28,060원으로 바뀐다. React, Vue, JSON을 순서대로 선택하면 같은 엔진의 결과를 각기 다른 형식으로 볼 수 있다. **실행 기록**에서 외부 요청 수와 처음 응답한 UI를 확인한다. [브라우저 Worker로 시작](http://127.0.0.1:4173/studio?engine=worker)하면 단일 업무 Wasm을 받는다.

로컬 서버는 아래 [브라우저 실행 순서](#기존-studio를-브라우저에서-확인)로 켠다. [서버 구조와 재현 절차](studio.ko.md)에 같은 URL의 에이전트별 응답, React·Vue 구독, 백엔드와 DB, 빌드 비용 측정법을 정리했다.

## CLI 첫 실행

macOS 또는 Linux에서 Node.js 24 이상과 Rust 2024 에디션을 지원하는 최신 stable, Cargo가 필요하다. 처음에는 Cargo가 잠금 파일의 의존성을 받는다. 아래 명령은 브라우저와 Wasm 타깃, npm 패키지 설치 없이 실행된다.

```sh
node examples/quickstart/verify.mjs
node examples/quickstart/practice.mjs
./kkwari check vote --brief
./kkwari local vote replay lost --json
./kkwari local edition run edition.quote '{"copies":101,"inks":2}'
```

빠른 시작은 `PASS` 다섯 줄로 끝난다. 다음 제본 실습에서는 14쪽에 용지 네 장과 빈 쪽 두 개가 필요하다. `EXPECTED FAILURE`에서 `$.steps[1].reject`를 확인한다. 기존 규칙이 41쪽을 허용한 지점이다. 새 규칙으로 40쪽을 허용하고 41쪽을 거부하면 마지막 `PASS`가 나온다.

`check vote`는 투표 모듈을 컴파일한 뒤 [업무 사례](../engine/features/vote/cases/)와 [독립 인수 사례](../tests/acceptance/vote/)를 웹 연결부·CLI·MCP에서 대조한다. `replay lost`는 제출 응답이 사라진 경우다. 요청 목록에서 제출은 한 번, 자동 조회는 한 번, 사용자가 명시한 조회는 한 번이다. 마지막 명령은 외부 요청 없이 15,760원을 계산한다.

| 원하는 작업 | 시작점 |
| --- | --- |
| AI에게 한 기능의 코드와 예제만 제공 | `./kkwari context vote --case member` |
| 표시할 열과 명령, 사례별 기대값 확인 | `./kkwari view press --describe --case read` |
| 공통 컨트롤러를 웹 연결부·CLI·MCP에서 비교 | `./kkwari view press --check` |
| 발행할 열과 대상 페이지까지 한 번에 확인 | `./kkwari check --json`의 `publication` |
| 특정 문제의 첫 차이만 확인 | `./kkwari check vote --case member --brief` |
| 별도 평가자가 만든 JSON 사례도 미리 검사 | `./kkwari check vote --against ./my-cases --brief` |
| 로컬 계산 모듈 생성 | `./kkwari new tally` 다음에 `./kkwari check tally` |
| API 조회 모듈 생성 | `./kkwari new stock --api` 다음에 `./kkwari check stock` |
| 여러 명령을 같은 실행에서 처리 | `./kkwari local vote batch --scope review` |
| 투표 도구만 MCP stdio로 제공 | `./kkwari local vote mcp` |
| 현재 소스 전체를 UI 없이 확인 | `./kkwari check --brief` |

`./kkwari local <기능> …`와 `./kkwari check`는 소스를 직접 빌드한다. `./kkwari run`, `verify`, `replay`, `tools`, `mcp`는 마지막 전체 빌드를 사용한다.

### 같은 API 응답을 다른 입력으로 재사용하기

```sh
./kkwari local supply batch <<'INPUT'
{"action":"supply.compare","input":{"itemId":"blue","quantity":2}}
{"action":"supply.resize","input":{"quantity":3}}
INPUT
```

첫 명령은 단가와 재고를 조회한다. 엔진은 수량을 충족하는 판매처만 남기고 배송비를 더해 정렬한다. 수량이 2개일 때는 a와 b 모두 3,300원이고 3개로 바꾸면 b 4,300원, a 4,700원이다. 두 번째 명령에는 API 호출이 없다. UI는 품목·수량과 판매처별 총액을 받는다. 단가·배송비·재고는 공개 결과에서 제외된다. [가격표](../engine/features/supply/fixture.json), [규칙](../engine/features/supply/rules.rs), [검토 사례](../tests/acceptance/supply/reprice.json)를 비교할 수 있다.

## 기존 Studio를 브라우저에서 확인

운영 서비스의 주소와 토큰이 없는 셸에서 실행한다. `build:tools`는 문서 발행용 정적 파일도 만든다.

```sh
rustup target add wasm32-unknown-unknown
npm ci
npm run build:tools
./kkwari verify
npm run start:host
```

- [인쇄 견적](http://127.0.0.1:4173/studio)은 별도 HTTP 프로세스와 `.relay/studio.sqlite`를 쓴다. 보관은 로컬 DB에만 기록한다. 서버가 켜진 상태에서 `npm run agent -- 201 2`로 화면 없이 같은 계산을 할 수 있다.
- [예약 실험실](http://127.0.0.1:4173/)에서 제안 만들기 → 쓰기 응답 유실 켜기 → 승인 → 실행 비교를 선택한다. 기록을 내려받아 `./kkwari replay ./kkwari-trace.json`으로 검증할 수 있다.
- [투표 폼](http://127.0.0.1:4173/?example=vote), [가격 비교 폼](http://127.0.0.1:4173/?example=supply), [서버 네이티브 실행](http://127.0.0.1:4173/?mode=native), [검사기를 뺀 HTML](http://127.0.0.1:4173/plain.html)도 같은 계약을 사용한다.
- `./kkwari pack edition`으로 견적 기능만 검증하고 브라우저 패키지를 만들 수 있다. `dist/packages/edition/current.json`의 `dir` 폴더가 결과물이다. [연결 예제](../examples/quote.html)는 이 폴더를 `edition`이라는 이름으로 사용한다.

**실험실과 분리된 정적 페이지**도 제공한다. `npm run examples`를 실행하고 출력된 `python3 -m http.server …` 명령을 실행하면 [가격표와 인쇄 견적](http://127.0.0.1:4185/)을 열 수 있다. 이 페이지는 [별도 샘플 가격표](../examples/blue.json)를 쓴다. 소스 없이 브라우저 묶음만 받은 경우에는 압축을 푼 폴더에서 `python3 -m http.server 4185 --bind 127.0.0.1`로 실행한다. 브라우저가 모듈과 Worker를 읽으려면 HTTP가 필요하다.

루트 경로의 예약 실험실은 로컬에서 권한과 실패를 바꿔 보는 모의 환경이다. 실데이터 저장과 최종 권한 판단은 실제 백엔드가 담당한다. 화면이나 엔진을 닫으면 실행 메모리는 사라진다. 실행 기록은 테스트 입력이다.

## 검증과 설계

현재 빌드의 검증 범위는 [검사 코드](../tests/client)에서 확인한다. [이전 측정 보고서](client/release.ko.md)는 이름 변경 전 `d37f3a0`에 보관한 기록이다. `npm run check`는 Rust 포맷과 Clippy, 모듈 검사, CLI 도구와 앱 빌드, Go·Rust·Node 테스트, 타입 검사, 여섯 경로 비교를 실행한다. Python 3.9 이상, rustfmt, Clippy와 Wasm 타깃이 필요하다. `npm run verify`는 여기에 독립된 Go와 실제 브라우저 시험을 추가한다. `KKWARI_BROWSERS=chromium,webkit,firefox npm run verify`처럼 설치된 브라우저를 함께 지정할 수 있다.

[이전 정책 실험](policy/README.ko.md)에는 호스트와 Rust의 정책 변경, 공개 원문과 개인 작업의 관계, 재고 계산식 오류를 찾은 사례가 있다. `node docs/controller-qa.mjs --check`는 예전 Git 기준의 증거를 대조한다. 예전 실험용 `npm run evidence`와 `npm run verify:host`는 별도의 실행 환경과 시간이 필요하다.

- [설계와 원래 제안의 차이](architecture.ko.md)
- [기능 작성, 외부 서비스, UI 연결](development.ko.md)
- [Studio 서버, UI 교체와 빌드](studio.ko.md)
- [Studio 도입 전의 실험 방법과 측정 결과](evidence.ko.md)
- [사용자가 정한 제품 목표와 검증 기준](engine-goals.ko.md)

### 실험 기록 읽는 법

[초기 브라우저 검증](client/release.ko.md)과 [현재 검사 순서](client/validation.ko.md)를 구분해 읽는다. 과거 실험의 식별자는 측정 당시의 코드를 구별하기 위한 값이다. 공개 저장소는 새 이력으로 시작하므로 현재 빌드는 [실행 가능한 예제](../examples/README.ko.md)와 독립 시험으로 확인한다.
