# Relay 클라이언트 통합 검토 결과

> **이름 변경 전 기록** · 아래 파일명과 측정값은 `relay-client-integrated-1`(`d37f3a0`) 기준이다. 이전 태그는 공개 저장소에 포함되지 않는다. 현재 버전에는 [kkwari 검증 순서](validation.ko.md)를 적용한다.

`relay-client-review-1`(`26620bd`)을 네 작업 트리의 공통 기준으로 사용했다. 실행한 소스는 `6ce40a2`다. 이 소스와 검토가 끝난 자료는 `relay-client-integrated-1` 태그에서 함께 볼 수 있다. 소스와 관측 자료의 지문(`index.json`)으로 대조할 수 있다. [핵심 원칙](../principles.ko.md)과 [독립 판정 기준](../../tests/client/acceptance.ko.md)에 따라 구현을 고치기 전에 정상과 거부 조건을 분리했다.

## 구독 순서에 의존하던 문제

앱의 여러 화면은 같은 컨트롤러를 읽는다. 한 화면이 늦게 붙거나 잠시 떨어져도 업무는 계속된다. 이때 **화면의 구독 수**와 **앱이 업무를 사용할 권한**은 별개다. 문제가 된 경로는 Go의 저장과 무관하게 [화면 없는 시험](../../tests/client/owned-lifetime.test.mjs)에서 재현됐다. 같은 25건을 기준점에 적용하면 24건이 실패했다. 통합본에서는 25건 모두 통과했다.

| 경계 | 기준점에서 관찰한 실패 | 통합본의 판정 기준 |
| --- | --- | --- |
| 첫 읽기 | 한 구독을 등록하는 동안 다른 업무에서 31,000원이 56,000원으로 바뀌거나 권한을 잃어도 옛 값으로 앱이 열렸다 | 등록이 끝나면 현재값과 초기값이 모두 56,000원이다. 권한을 잃었으면 첫 화면을 내보내지 않고 열기를 거부한다. |
| 정리 중 재호출 | 앱을 비운 뒤에도 먼저 닫힌 연결의 콜백이 보관한 형제 업무에서 52,000원을 읽고 전송 함수를 한 번 호출했다 | 종료 원인이 전달된 시점에 앱과 소유 업무의 읽기·제출을 모두 막는다. 그 뒤에 중단·해제·종료 알림을 보낸다. 여섯 등록 순서에서 실제 전송 호출은 0건이다. |
| 다시 붙은 화면 | 기존 Reader는 비었지만 같은 앱으로 새 Reader를 만들면 `shop.totalKrw` 접근이 `TypeError`로 끝났다 | 앱을 열 때 결정한 슬롯 이름을 유지한다. 철회 후 기존·신규 Reader의 초기값·현재값과 첫 구독값은 모두 `undefined`다. |

[순서 교차 실험](../../experiments/ownership/verify.mjs)은 등록 순서 6가지와 첫 데이터 도착 순서 6가지를 독립적으로 바꿨다. 세 업무 중 종료를 시작한 업무, 종료 패킷과 연결 거부, 권한 철회와 만료, 중단 리스너가 연결보다 먼저 등록됐는지도 바꿨다. 총 864조합이다. 정리 중 11,232번 현재값과 초기값을 읽고, 각 시점에 앱·자식·독립 조합을 통해 모두 33,696번 제출했다. 옛 값 노출과 전송 함수 도달은 각각 0건이었다. 이 과정에서는 순서를 통제하기 위해 메모리 안에서 전송 함수를 사용했다.

소유권과 종료는 [앱](../../runtime/app.mjs)과 [컨트롤러](../../runtime/controller.mjs)가 관리한다. [실시간 연결](../../adapters/realtime.mjs)과 [조회](../../client/query.mjs)도 같은 수명을 확인한다. UI가 종료 콜백 순서를 맞추거나 마지막에 새로고침할 필요는 없다. 별도 `compose`로 일부 업무를 관찰하는 경우 철회된 업무는 비우고 독립 소유자의 업무는 계속 표시한다. 일시적인 재연결은 해당 연결에만 적용한다. [상세 동작](controller-lifetime.ko.md)

[실제 브라우저 시험](../../tests/client/lifetime.ko.md)에서는 다른 탭에서 장바구니를 바꾼 뒤 게시 요청을 잘못된 인증으로 보내 Go의 401을 유도했다. 철회된 화면에서 이전 수량 변경 동작, 이전 조회, 새 Reader의 조회를 각각 호출했다. Chromium·WebKit·격리한 Playwright Firefox 모두 세 호출이 `FORBIDDEN`이었고 Worker 메시지, Go 추가 요청, 저장 변경은 각각 0건이었다. 늦게 도착한 화면 준비 결과도 다시 표시되지 않았다.

이 보장은 클라이언트가 종료를 통지받은 시점부터 적용된다. 서버가 결정을 내리고 통지가 도착하기 전까지의 지연은 남는다. 이미 전송한 쓰기의 저장 여부는 서버에서 확인해야 한다. 외부 코드가 복사해 둔 값까지 지울 수는 없다.

### 첫 통합 검사에서 발견한 회귀

첫 후보 `4d9f3cc`에서 실제 Go를 중지하자 Chromium·WebKit·Firefox 모두 공유 투표 화면이 오프라인 상태로 바뀌지 않았다. [업무 세션](../../runtime/session.mjs)은 끊긴 동안에도 이전 동작과 구분되도록 버전을 붙인 `RECONNECTING` 상태를 발행한다. 포트와 버전만 확인하면 화면에 ‘연결됨’이 남는다.

수정본은 포트·유효한 버전·재연결 상태를 함께 검사한다. [전송 시험](../../tests/realtime/protocol.test.mjs)은 재연결 중에 도착한 생존 신호만으로 온라인이 되지 않는지와 폐기 후 뒤늦은 정상 데이터가 무시되는지도 검사한다. [브라우저 시험](../../tests/client/restart.mjs)은 Go를 실제로 중단하고 다시 띄운다. 같은 Worker와 Wasm을 유지하면서 표시가 ‘연결됨 → 재연결 중 → 연결됨’으로 바뀌고, 오프라인 동안 투표 동작이 사라지며, 쓰기가 자동으로 반복되지 않는지 확인한다. 세 브라우저에서 이 시험과 401 시험을 선별 통과한 다음 수정본의 통합 검사를 실행했다. 첫 후보의 기록은 최종 자료에 포함하지 않았다.

## 네 작업의 검토 결과

| 작업 | 수정과 검증 |
| --- | --- |
| [A · 계약과 타입 생성](authoring.ko.md) | Rust가 해석한 입력을 선언 파일 교체 직전에 다시 대조하고 임시 파일을 완성한 후 교체한다. 계약을 바꿨다 되돌리거나 생성 도중 다른 편집을 해도 낡은 선언은 통과하지 않는다. 관련 없는 오류와 대상 오류를 분리한 38개 검사를 실행했다. |
| [B · 앱과 업무 수명](controller-lifetime.ko.md) | 등록 중 변경, 정리 중 재호출, 이전 동작과 조회, 지연 회신을 UI 없이 검사했다. 실제 Worker와 Go에서는 전송 시도와 저장 결과를 따로 대조했다. |
| [C · 빌드와 변경 비용](costs.ko.md) | 소스·도구·압축·캐시 조건과 실제 컴파일 범위를 대조한다. 다른 환경에서 나온 수치가 섞이거나 필수 관측이 빠지면 해당 파일과 재실행 명령을 표시한다. |
| [D · 배포와 결과 판정](report.ko.md) | 배치 전 실패와 교체 후 정리 경고를 분리했다. 외부 키트의 공통 자산과 Go를 대조한다. 공개 상품의 허용 필드 7개, 가격·품절 전이, 옛 주문 거부, Firefox 격리 여부, 브라우저별 결과 수를 다시 검사한다. |

## 검증 결과를 읽는 법

통합 기록(`quality.json`)은 같은 실행의 브라우저 원자료(`matrix.json`)와 연결된다. 엔진·화면이 비어 있어야 하는 시점과 허용 동작, 저장 건수는 각각 독립 기준에 대조했다. 최종 `npm run verify`는 392.5초가 걸렸다. 그 안에서 세 브라우저와 공통 검사를 병렬로 실행한 시간은 351.1초다. 별도 측정과 기기 준비 시간은 제외했다.

| 관찰 범위 | 결과 |
| --- | --- |
| 화면 없는 검사 | Rust 14건, Node 499건, 업무 87개 사례의 네이티브·Wasm 522회 대조, Go 경쟁 상태 검사, 공개 문서 5개 |
| 세 브라우저 | 공통 3개 묶음은 한 번, 브라우저 전용 34개 묶음은 Chromium·WebKit·격리된 Playwright Firefox가 각각 실행했다. 총 525건의 결과 행이다. 한 결과에 여러 탭을 쓰는 시험이 있다. |
| 로컬 명령과 화면 교체 | UI 없는 로컬 명령 43회에서 외부 HTTP·WS 전송 0건. 복합 화면에서 구독 수 4 → 0 → 4, 재부착한 React·Vue의 첫 합계는 모두 56,000원. 재부착을 위한 조회 0건 |
| 같은 금액의 다른 주문 | 주문 비교(`comparison.json`) 36회 중 일반 32회는 한 건씩, 경쟁 4회는 두 건씩 Go에 저장됐다. 총 40건 모두 56,000원이었다. 저장 금액과 별도로 최초 제출의 확인 위치를 검증했다. |
| 공개 상품과 주문 조건 | [상품 시험](../../tests/client/product.mjs)에서 가격과 재고를 바꿨다. 별도 [가격 변경 시험](../../tests/publication/price-revision.mjs)에서 할인 후 배송비가 붙어 총액이 같아도 옛 장바구니 요청은 409, 저장 0건이다. 재검토한 주문만 허용한다. |
| 실패 검출 | 잘못된 입력·구현 60개(`mutation.json`)를 모두 검출했다. 별도 실험에서는 잘못된 계약, 생성 선언, 컴파일 결과, UI와 Worker 간 잘못된 의존성, 깨진 Rust 코드로 빌드가 실패해도 기존 배포물을 유지했다. |
| 교차 검사 | 설치된 Firefox와 시스템 WKWebView 등(`quick.json`)에서 화면 재부착 시 조회와 콘솔 오류 0건. WebKit의 빈 문서·정적 SVG·스토어 새 탭·스토어 재탐색은 각각 90회 완료했다. 이전 두 멈춤의 원인은 확정하지 못했다. |
| 모바일 | Android 14·16 에뮬레이터(API 이미지 34·36.1)와 iOS 18.3·27.3 시뮬레이터에서 백그라운드 복귀, 로컬 검토와 복귀, 56,000원 주문 한 건, 서버 재시작, 401 후 개인 행 0건과 자동 재접속 0건을 확인했다. |

재현 빌드(`repro.json`)는 서로 다른 두 경로에서 새로 시작했다. 정적 파일 109개와 그 안의 Wasm 4개, Go 실행 파일이 현재 배포물과 일치했다. 정적 트리 지문은 `90077a9b2b02b39e`, Go는 `bea456483d6673ed`로 시작한다. `relay-stream.mjs`의 gzip 레벨 9 크기는 7,535바이트다. 이 숫자는 스트림 모듈 한 파일만 가리킨다.

### 화면 전달과 시작 비용

[전달 시간 측정](report.ko.md)은 세 탭의 React·Vue·DOM 중 마지막으로 같은 상태를 보고한 시각을 사용했다. 발신은 브라우저별로 WebSocket 36회와 HTTP POST 36회다. 다른 두 탭은 각각 WebSocket과 SSE로 수신했다. 중앙값은 7.96~10.03ms, 95백분위는 11.56~13.57ms였다. 가장 느린 1회는 Firefox의 WebSocket 129.59ms였다. 로컬 Go 저장과 자동화 전달 지연을 포함한다. 화면 픽셀이 표시된 시각이나 인터넷 왕복 시간은 측정하지 않았다.

시작 측정(`startup.json`)은 화면마다 새 브라우저 컨텍스트 10개를 사용했다. 복합 화면 `/room`의 Wasm 세 모듈은 첫 진입 때 합계 213,884바이트였다. DOM 준비와 두 차례 화면 갱신 콜백까지의 시간 중앙값은 Chromium 83.3ms, WebKit 154ms였다. 먼저 연 탭이 남은 상태에서 두 번째 탭으로 전송한 Wasm 본문은 두 브라우저 모두 0바이트였다. 모든 탭을 닫은 뒤 같은 컨텍스트에서 다시 열면 Chromium은 0바이트, WebKit은 213,884바이트였다. 열려 있는 탭에서의 재사용과 모든 탭을 닫은 뒤의 캐시 동작을 구분해야 한다.

### 수정과 검증에 든 시간

Apple M3 Pro 12코어, macOS arm64, Node 26.8.1, Rust 1.93.0, Go 1.26.3에서 측정했다. 기본 설정(`build.json`)과 개발용 증분 캐시(`build-incremental.json`)는 각각 프로젝트 출력과 Go 빌드 캐시가 비어 있는 복사본에서 시작했다. 설치해 둔 의존성의 다운로드는 제외한다. 첫 빌드는 1회, 무변경과 같은 동작을 유지하는 주문 코드 변경 5회씩은 중앙값이다.

| 측정 항목 | 기본 | 개발용 증분 캐시 사용 |
| --- | ---: | ---: |
| 첫 정적 파일·Wasm·Go 빌드 | 7.44초 | 7.13초 |
| 무변경 빌드 | 0.42초 | 0.45초 |
| 주문 코드 수정 후 빌드 | 1.05초 | 1.08초 |
| 수정 후 주문 업무 검사 | 1.59초 | 1.66초 |
| 수정 후 빌드·주문 검사·실제 Wasm과 Go 확인 합계 | 3.15초 | 3.35초 |
| 마지막 네이티브 캐시 | 52.0 MiB | 98.5 MiB |

합계는 각 시도의 시간을 더한 뒤 중앙값을 취했다. 두 설정 모두 주문 모듈 수정 때마다 브라우저 컴파일은 1건이었다. 잘못된 금액을 12회 넣었을 때 첫 시도와 마지막 시도 사이의 Wasm 캐시와 배포물 크기 차이는 0 KiB였다. 잘못된 금액을 찾아 멈추는 네이티브 검사 중앙값은 기본 1.70초, 증분 1.51초였다. 정상 수정을 처음부터 끝까지 확인하는 시간과 캐시 크기를 기준으로 기본 설정을 유지했다.

전체 업무 검사(`check-cost.json`)는 결과가 달랐다. 100개 기능에서 주문 코드를 세 번 고쳤을 때 `./relay check` 전체 시간의 중앙값은 기본 6.64초, 증분 5.44초였다. 마지막 네이티브 캐시는 각각 71.2 MiB와 235.8 MiB였다. 전체 검사를 반복하며 디스크 여유가 있다면 증분 설정의 이점이 있다.

기능 확장 시험(`growth.json`)에서는 업무 소스를 10개에서 40개, 100개로 늘렸다. 추가분은 생성한 조회 예제다. 관련 없는 기능이 늘 때 주문 모듈과 브라우저의 추가 컴파일은 0건이었다. 100개일 때 이미 빌드된 주문 검사 10사례는 0.38초, 전체 267사례 검사는 7.40초가 걸렸다. 두 업무에서 읽기 예제를 만드는 도구는 최초 9개 컴파일 후 다시 컴파일하지 않았다. 예제는 계속 965바이트였고, 100개일 때 반복 생성 3회의 중앙값은 0.33초였다.

별도 시험에서 실제 배포 모듈을 4·12·32개로 늘리면 Worker의 gzip 본문은 각각 18,560·19,478·21,674바이트였다. 주문 코드만 고치면 세 조건 모두 주문 모듈 하나가 다시 컴파일됐다. Chromium의 `/shop`은 주문만, `/room`은 주문·매출·피드만 내려받았다. 모듈 수가 늘어도 Worker 자체의 크기와 빌드 시간이 그대로 유지되는 것은 아니다.

무료 배송까지 남은 금액을 추가하고 빈 장바구니 정책을 바꾸는 시험(`change.json`)은 틀린 구현을 먼저 넣고 화면 없이 최초 차이를 찾는다. 필드 추가는 1.66초, 정책 변경은 0.42초에 `$.expect.storefront.freeShippingGapKrw`의 불일치를 진단했다. 제품 계약·업무 파일은 각각 2개·1개를 수정했다. 생성 파일과 평가 자료까지 세면 9개·3개다. 타입 검사와 재생성, 수정 후 빌드, 세 소비자와 Go 확인 등을 포함해 각 단계에서 실행한 명령 시간의 합계는 9.11초·7.43초였다. 편집·검토에 걸린 시간과 AI 비용은 포함하지 않는다.

각 수치는 이 장비의 로컬 실행에서 측정했다. 일부 브라우저 검사와 기기 검사, 빌드는 병행했다. 새 복사본·재사용한 캐시·검사 대상이 다른 실험 간 차이를 특정 컴파일 옵션 하나의 효과로 해석하지 않는다.

화면을 모두 떼어도 연결은 살아 있다. [구독이 없는 동안의 시험](../../tests/client/idle.mjs)에서는 8.5초 동안 차트 SSE 표본 묶음을 Chromium은 9건, WebKit과 Firefox는 8건씩 계속 받았다. 측정 구간의 초당 본문 크기는 각각 5,218·4,637·4,637바이트였다. 이 값은 SSE 메시지 본문만 센다. 연결 제어, 로컬 포트 전달, CPU 비용은 별도다.

운영 환경의 인증·결제·인터넷 부하·장기 연결, Safari 앱과 모바일 실기기, 외부 검색 순위와 AI 생산성 향상률은 측정 범위 밖이다. 탭 종료 이후의 작업 복원은 엔진의 책임에 포함하지 않는다.

## 직접 확인할 순서

- `npm ci`, `rustup target add wasm32-unknown-unknown`, `npm run dev`로 [복합 화면](http://127.0.0.1:4610/room)을 연다. 실행 시 정적 자산과 로컬 Go가 필요하다. 브라우저의 전용 Worker 한 개가 주문, 매출, 피드의 Rust/Wasm 모듈을 실행한다. 화면과 Go 사이에서 업무를 실행하는 별도 서버는 없다.
- `npm run pack:client`는 설치한 OS와 CPU용 독립 [프린트 주문 예제](../../examples/client-kit/README.md)를 만든다. 화면의 교체와 문서 전체의 종료를 구분한다. [예제 생성과 검사](authoring.ko.md), [동기 읽기와 명령](../client.ko.md#ui가-지킬-규칙), [제출 결과와 현재값](controller-lifetime.ko.md), [독립 조회](typed-queries.ko.md)를 참고한다.
- `./relay ui shop totalKrw`와 `./relay ui --compose shop.totalKrw live.revenueKrw`는 지정한 업무의 현재 계약을 Rust로 해석한다. `npm run generate:types:client`는 브라우저에 연결된 네 업무만 읽는다. `./relay ui --check tests/client/author-panel.mjs`는 SDK 전체의 최신 여부와 화면 코드를 검사한다. 제품 빌드는 실제 Wasm 생성에 사용한 계약과 타입을 대조한다. 업무 코드의 컴파일과 전체 동작 확인은 `./relay check --brief`와 `npm run check`에서 따로 진행한다.
- `npm run test:client:focused`는 브라우저 없이, `npm run test:client:quick`은 브라우저 네 탭에서 핵심 경로를 확인한다. [짧은 교차 검사](../../tests/client/platform/README.ko.md)와 [모바일](../../tests/mobile/README.ko.md)은 각각 준비한 환경에서 실행한다. [공개 상품](public-product.ko.md)은 개인 장바구니와 같은 카탈로그의 발행 허용 항목만 읽는다.

## 같은 소스에서 결과를 재현하는 방법

일상적인 수정은 변경한 경계부터 확인한다. `node --test tests/client/owned-lifetime.test.mjs`는 구독 순서와 종료 시 재호출을 브라우저 없이 검사한다. `node experiments/ownership/verify.mjs`는 864가지 순서 실험만 따로 실행한다. 화면 코드와 연결을 함께 바꾼 경우에는 빌드 후 `node scripts/client/verify.mjs --brief lifetime authority restart`로 실제 Worker와 Go까지 확인한다. 배포 후보를 정할 때 아래의 전체 절차를 사용한다.

**통합 검증**에서는 `npm run verify`가 내부에서 `npm run check`를 실행한다. `--release`를 주면 이후 브라우저 단계를 세 엔진과 공통 검사로 확장한다. 공통 검사는 한 번만 실행하고 각 엔진의 결과를 개별 대조한다. 결과 건수와 열린 탭 수는 서로 다른 단위다. 새 관측 자료를 수집할 때는 같은 실행의 원문 지문을 품질 기록에 남긴다.

아래 명령은 저장된 관측과 같은 macOS 환경에서 실행한다. [브라우저](../../tests/client/platform/README.ko.md), [가상 기기](../../tests/mobile/README.ko.md), [변경 비용 측정](costs.ko.md)에 필요한 도구를 먼저 준비한다. Node와 npm이 사용하는 Node 버전, zlib가 같아야 배포 바이트를 대조할 수 있다. `quality.mjs`가 통합 검증을 호출하므로 같은 후보에서 별도로 `npm run verify`를 먼저 돌릴 필요가 없다.

```sh
set -e
unset RELAY_EDITS RELAY_REPEATS CARGO_PROFILE_DEV_INCREMENTAL RELAY_CLIENT_KIT
mkdir -p .relay
out=$(mktemp -d .relay/candidate.XXXXXX)
node scripts/client/quality.mjs --release "$out/matrix.json" > "$out/quality.json"
node scripts/client/repro.mjs > "$out/repro.json"
node scripts/mutate.mjs > "$out/mutation.json"
node tests/client/platform/quick.mjs chromium installed-firefox system-wk > "$out/quick.json"
for mode in empty static tabs repeat
do
  node tests/client/navigation.mjs webkit "$mode" > "$out/nav-$mode.json"
done
RELAY_ANDROID='android-34;google_apis;arm64-v8a' node tests/mobile/verify.mjs android > "$out/mobile-a34.json"
RELAY_ANDROID='android-36.1;google_apis_playstore;arm64-v8a' node tests/mobile/verify.mjs android > "$out/mobile-a36.json"
RELAY_IOS=18-3 node tests/mobile/verify.mjs ios > "$out/mobile-i18.json"
RELAY_IOS=27-3 node tests/mobile/verify.mjs ios > "$out/mobile-i27.json"
node scripts/client/bench.mjs > "$out/build.json"
node scripts/client/bench.mjs --incremental > "$out/build-incremental.json"
node scripts/client/growth.mjs > "$out/growth.json"
node scripts/client/change-cost.mjs > "$out/change.json"
node scripts/client/check-cost.mjs > "$out/check-cost.json"
RELAY_BROWSERS=chromium,webkit node tests/client/startup.mjs > "$out/startup.json"
node experiments/order/verify.mjs --json > "$out/comparison.json"
node scripts/client/evidence.mjs --print-index "$out" > "$out/index.json"
```

위 명령은 새 폴더에만 기록한다. `--print-index`는 각 자료를 독립 기준에 대조한 다음 소스와 파일의 지문을 출력한다. 출력한 지문을 승인 여부로 사용하지 않는다. 사람이 반례와 범위를 검토한 뒤 채택한 자료와 색인을 함께 `evidence/client-current`에 보관한다. `npm run evidence:check`는 보관된 기록을 확인하고, `npm run evidence:client:check -- --local`은 로컬 배포물과도 대조한다. `npm run test:client:report`는 [보고서](report.ko.md)를 생성하고 화면 폭, 접근성, 화면에 인쇄한 수치와 원자료를 확인한다. 이전 기록은 `node scripts/client/evidence.mjs --archive`로 별도 확인할 수 있다.
