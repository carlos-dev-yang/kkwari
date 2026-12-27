# 한 탭에서 여러 화면이 공유하는 kkwari

**브라우저의 한 문서가 앱 하나를 소유한다.** 앱이 열려 있는 동안 주문·피드·차트는 화면 수와 무관하게 실행된다. 각 업무는 허용 동작, 중간 상태, 외부 요청과 그 결과를 별도로 관리한다. 한 사용자가 두 탭을 열면 두 앱이 생긴다. 같은 계정의 두 앱은 Go에 저장된 사실을 공유하고 작성 중인 입력이나 검토 단계는 따로 가진다.

[실행 순서](kkwari/folio.ko.md#실시간으로-확인하기) · [독립 판정 기준](../tests/client/acceptance.ko.md) · [통합 검증 절차](client/validation.ko.md) · [0.2 실측과 한계](client/kkwari-release.ko.md) · [독립 UI 작성](client/authoring.ko.md) · [설계 기준](principles.ko.md)

## 실행 경계

```mermaid
flowchart TB
  subgraph page["브라우저 문서 · 앱 하나"]
    direction TB
    ui["React · Vue · DOM"]
    c["공통 컨트롤러<br/>Reader · query · mutate"]
    ui -->|표시된 동작과 입력| c
    c -->|불변 상태와 허용 동작| ui
    subgraph worker["전용 Web Worker 하나"]
      sessions["업무별 순서 제어<br/>관찰 · 명령 결과 · 복구"]
      m["market<br/>Rust/Wasm"]
      s["social<br/>Rust/Wasm"]
      p["pulse<br/>Rust/Wasm"]
      io["클라이언트 I/O<br/>HTTP · WebSocket · SSE"]
      sessions <--> m
      sessions <--> s
      sessions <--> p
      m <--> io
      s <--> io
      p <--> io
    end
    c <-->|업무별 MessagePort| sessions
  end
  go["Go 한 프로세스<br/>정적 파일 · API · 권한 · 저장"]
  io <-->|저장과 조회 · 변경 알림 · 표본| go
```

그림은 `/room`이다. `/shared`와 `/vote`, `/host`, `/wall`은 같은 구조에서 `gallery` 하나를 연다. `/shop`, `/feed`, `/live`도 단독 경로에서 한 모듈만 연다. Wasm은 스스로 네트워크 함수를 호출하지 않는다. Rust가 허용한 요청을 Worker의 I/O 코드가 실행하고 원문을 Rust에 돌려준다. Go 실행 파일은 정적 파일을 읽고 API를 제공한다. 실행 중 별도 Node 프로세스, 서버용 Rust 엔진, 네이티브 대체 경로가 필요하지 않다.

| 소유자 | 책임 | 바뀔 때 확인할 부분 |
| --- | --- | --- |
| [시작 코드](../client/entry.mjs)와 [브라우저 연결](../client/browser.mjs) | 문서 수명, Worker 생성, 업무별 포트 연결, 종료 시 정리 | 새 UI를 붙여도 앱이 생기지 않는가 |
| [공통 컨트롤러](../runtime/controller.mjs)와 [앱 조합](../runtime/app.mjs) | 관계있는 값과 동작을 같은 객체로 전달, 읽기 범위 선택, 제출한 동작의 소유자 확인 | 모든 렌더러가 떨어진 동안도 최신 값이 유지되는가 |
| [Worker](../client/worker.mjs)와 [세션 확인](../client/session.mjs) | 서버가 준 권한 전체를 컴파일된 계약과 대조, 업무별 포트·인스턴스 소유 | 잘못된 권한 하나가 다른 업무의 연결을 먼저 열게 만들지 않는가 |
| [업무 조합](../client/engine.mjs)과 [순서 제어](../runtime/session.mjs) | 최초 읽기와 갱신, 동시 실행 범위, 순서 역전 방지, 상태를 바꾸는 동작과 관찰 분리 | 늦은 조회가 검토를 막거나 옛 금액으로 확정하게 하지 않는가 |
| [Rust 모듈](../engine/features) | 상태 전이, 계산, 노출할 값, 다음 행동, 명령별 요청과 결과 검증 | 화면 없이 같은 업무를 재현할 수 있는가 |
| [전송](../client/io.mjs), [변경·차트](../client/events.mjs), [투표](../client/duplex.mjs) | 같은 출처의 실제 통신, 시간 제한, 재접속, 오래된 연결 폐기 | 읽기 재시도와 쓰기 재제출을 구별하는가 |
| [Go](../backend/folio/client.go) | 로컬 계정, 독립적인 최종 권한·버전·재고 확인, 저장, 스트림 송신 | 화면과 상태가 맞아 보여도 실제 저장 횟수와 값이 일치하는가 |

**세션**은 문서 안에서 권한을 부여받은 한 업무의 실행 상태다. 로그인, DB 트랜잭션, 소켓 연결과 수명이 다르다. 연결이 잠깐 끊겨도 업무 인스턴스를 유지한다. 다른 문서로 이동하거나 새로고침하면 이전 Worker는 끝난다. 같은 탭에서도 `/room` 내부 메뉴 이동과 독립 주소로 새 문서를 여는 동작은 구별한다. `/room` 메뉴는 History API로 전환한다. 첫 접속 시 쿼리나 별도 엔진 지정이 필요 없다.

기본 UI에서 읽기와 쓰기를 나누는 이유는 **하나의 시계로 동기화할 수 없는 두 사실**을 보존하기 위해서다. 가령 내가 제출한 투표가 저장됐을 때 관객이 한 명이었고 직후 다른 사용자가 참여했다면 `send`가 확정한 인원은 한 명, 화면의 최신 인원은 두 명이다. 두 번째 상태가 먼저 도착하더라도 다음에 오는 첫 번째 명령의 응답이 최신 집계를 한 명으로 되돌릴 수 없다. 컴포넌트가 직접 순서를 맞출 필요가 없다. 아무도 구독하지 않아도 Worker와 컨트롤러는 변경을 반영한다. 화면의 픽셀을 바꾸려면 해당 화면이 다시 읽거나 구독해야 한다.

## 화면이 직접 업무 요청을 보내는 실수 방지

[빌드 검사](../scripts/client/boundary.mjs)는 두 진입점에서 실제로 연결되는 모듈을 따라간다. 새 화면이 Worker의 I/O 모듈을 가져오면 `UI_IMPORTS_WORKER client/io.mjs (client/entry.mjs -> client/io.mjs)`처럼 최초 위반까지의 짧은 경로가 나온다. 반대 방향은 `WORKER_IMPORTS_UI`다. [별도 복제본에서 양쪽을 실제로 고치는 검사](../scripts/client/repro.mjs)는 빌드 실패 후 직전 정적 파일과 실행 파일이 모두 유지되는지도 확인한다.

페이지에 직접 `fetch`를 작성해도 업무 요청으로 나가지 않도록 [Go의 정적 파일 응답](../backend/folio/assets.go)에서 두 실행 환경에 서로 다른 Content Security Policy를 보낸다. 화면 문서에는 `connect-src 'none'`, `form-action 'none'`을 쓰고 Worker는 지정한 파일 한 개만 허용한다. Worker 응답에서만 같은 사이트의 `/v1/`과 `/engine/` 조회, `/v1/` WebSocket, Wasm 컴파일을 허용한다. Worker는 import를 남기지 않는 단일 파일로 묶는다. 화면의 JS와 CSS·이미지는 각 정적 경로에서 계속 읽을 수 있다. 적용한 지시의 기준은 [W3C의 connect-src](https://www.w3.org/TR/CSP3/#directive-connect-src), [worker-src](https://www.w3.org/TR/CSP3/#directive-worker-src), [script-src](https://www.w3.org/TR/CSP3/#directive-script-src)다.

[브라우저 실험](../tests/client/boundary.mjs)은 임시 배포에만 잘못 만든 UI 스크립트 하나를 넣는다. API 호출과 별도 Wasm 컴파일이 거절된 뒤 정상 컨트롤러를 통한 주문 준비가 되는지 확인한다. 다른 정적 호스트에서 실행한다면 이 응답 헤더도 함께 옮겨야 한다. 이 장치는 이 앱을 만드는 사람이 잘못된 계층에서 연결하는 것을 줄인다. 임의의 클라이언트와 API 직접 접속에 대한 실제 권한 검사는 서버가 책임진다.

## UI가 지킬 규칙

- **기본 앱**에서는 [진입점](../client/entry.mjs)이 이미 Worker를 시작했다. [라이브 룸](../client/room.jsx)에 붙이는 패널은 전달받은 `controller`로 `readers(controller)`를 구독한다. 여기서 `startKkwari`를 호출하면 `DUPLICATE_OWNER`로 거부된다.
- **독립 SDK 문서**에서는 시작 코드가 `./kkwari.js`에서 가져온 `startKkwari`를 한 번 호출한다. [브라우저 키트](../examples/client-kit/README.md)의 `/room`은 주문만 열므로 `const app = await startKkwari('shop')`을 쓴다. 주문·차트·피드를 함께 열 때는 `'room'`을 고른다. 같은 문서의 화면은 `readers(app.controller)`가 건넨 값을 구독한다.

| 화면의 의도 | 호출 | 언제 끝나는가 |
| --- | --- | --- |
| 마지막으로 받은 값을 읽기 | `shop.totalKrw.getSnapshot()` | 동기. 메모리의 숫자 또는 `undefined`. Worker 메시지와 네트워크 요청은 0건 |
| 금액과 유효한 버튼을 함께 표시하기 | `shop.view.watch(render)` | 동기. 첫 프레임도 받는다. 반환된 함수로 이 표시만 해제한다 |
| 주문 이력을 한 번 읽기 | `await shop.query.orderHistory()` | 해당 조회의 응답. 공유한 장바구니와 다른 조회의 결과가 섞이지 않는다 |
| 검토 단계로 가기 | `await frame.mutate.review()` | 비동기. Worker 안에서 끝나며 실제 외부 요청은 0건 |
| 결제를 모의해 주문을 저장하기 | `await frame.mutate.order()` | 해당 제출의 회신. 저장을 확인하지 못한 경우 엔진이 제공하는 후속 확인을 사용한다 |

`frame.mutate`는 권한과 상태에 따라 바뀐다. [허용된 동작](client/typed-readers.ko.md)이 존재하는지 확인하고 그 시점의 함수를 사용한다. 아래 예제에서 `shop`은 `readers(app.controller).shop`이다.

```js
function mountCart(shop, amount, review) {
  const off = shop.view.watch(frame => {
    const run = frame?.mutate.review
    const value = frame?.row?.totalKrw
    amount.textContent = value === undefined ? '' : value.toLocaleString('ko-KR') + '원'
    review.disabled = !run
    review.onclick = run ? () => {
      // 이 단추는 제출 이후 DOM을 바꾸지 않는다. 다음 표시는 위 구독에서 처리한다.
      void run().catch(() => console.warn('검토를 시작하지 못했습니다.'))
    } : null
  })
  return () => {
    off()
    amount.textContent = ''
    review.disabled = true
    review.onclick = null
  }
}
```

- 먼저 `./kkwari ui shop totalKrw`로 필드 하나를 찾고, `./kkwari ui --compose shop.totalKrw live.revenueKrw`로 앱 하나에 여러 필드를 연결한다. `./kkwari ui --check tests/client/author-panel.mjs`처럼 작성한 화면만 검사할 수도 있다. [계약에서 만든 타입](../client/contracts.mts)은 [업무별 행과 동작](../client/readers.mts)을 제한한다. [컴파일 예시](../tests/client/types.mts)는 거부해야 하는 오용을 포함한다. 실제 소유자와 권한은 실행 중에도 검사한다.
- [주문 이력](client/typed-queries.ko.md)은 상태를 공유하지 않는 조회다. `shop.query.orderHistory(undefined, {signal})`은 호출별로 취소할 수 있다. 장바구니 자체를 다시 읽는 `mutate.read`와 미확정 쓰기를 확인하는 `mutate.status`는 각각 공유 상태를 변경한다.
- `watch`는 최초 값과 이후 값을 보낸다. `subscribe`는 변경 통지, `getSnapshot`은 현재 값이다. 같은 상태는 같은 객체로 읽힌다. `select`는 특정 업무나 필드의 변경만 구독한다. `changes`로 비동기 순회할 수도 있다. 느린 순회자는 대기 중인 최신 상태 하나만 유지한다. 전체 사건 이력이 필요한 감사 로그는 따로 기록해야 한다.
- `select`와 `watch`는 동기로 작성한다. 오래 걸리는 표시 준비는 [`watchLatest(prepare, render)`](client/controller-lifetime.ko.md)에 맡긴다. 앞선 작업이 늦게 끝나도 현재 작업의 결과만 동기 표시 함수에 전달한다. 새 값, 해제, 권한 철회와 종료 때는 `render(undefined)`로 비운다.
- [React](../adapters/react.mjs)는 `useSyncExternalStore`로, [Vue](../adapters/vue.mjs)는 `shallowRef`로 연결한다. [세 가지 렌더러](../client/shared/cards.mjs)는 같은 객체를 받아 각자 다른 작품을 그린다. 늦게 그려진 화면은 이미 폐기된 동작을 보낼 수 있으므로 화면에 표시된 정확한 동작 객체를 보낸다. 복제한 객체, 다른 업무의 동작, 만료된 동작은 거부된다.
- `send`는 **해당 제출의 결과**를 준다. 화면은 현재 구독 값으로 그린다. 결과가 아직 최신인지 꼭 알아야 하는 경우 `isCurrent(result)`를 쓴다. 동일한 제어 권한으로 집계값만 여러 번 갱신되는 경우도 있으므로 버전 문자열만 비교하면 부족하다.
- [확인 처리](../adapters/recovery.mjs)는 저장 회신과 최초 결과 조회까지 실패한 제출을 해당 업무의 후속 확인과 연결한다. 화면 피드백에 필요할 때 `await confirmed(receipt, signal)`을 사용할 수 있다. 나중에 다른 화면이 확인해도 해당 입력만 정리된다. 이 함수는 네트워크 요청을 만들지 않는다. 확인할 때는 현재 엔진이 허용한 조회를 사용한다.
- 폼 입력, 대화상자, 검색창·필터, 차트의 좌표와 포커스는 화면이 관리한다. 주문액·배송비·수량 허용, 정렬된 피드와 본인 권한, 집계와 투표율은 Rust가 만든다. 검증 규칙은 `contract.json`과 `mod.rs`에서 바꾼다. 사용자 입력을 서버가 그대로 신뢰해도 된다는 뜻은 아니다.

## 꼭 나눠야 하는 순서

| 구분 | 유효 범위 | 섞으면 발생하는 오류 |
| --- | --- | --- |
| `call` | 포트에서 제출한 명령 | 다른 명령에 도착한 값을 내 성공으로 처리 |
| `seq` | 현재 포트로 전달한 메시지 | 연결 유지 신호와 결과 통지를 새 표나 새 주문으로 집계 |
| `rows[0].sequence` 등 데이터 버전 | 같은 업무의 저장 또는 관측 범위 | 이전 응답이 최신 가격을 덮음 |
| `view.revision`과 동작 객체 | 현재 실행할 수 있는 제어 범위 | 같은 투표 자격을 유지한 채 집계만 바뀔 때 유효한 클릭이 사라짐 |
| 쓰기 참조 값 | 실제 저장 요청과 그 결과 조회 | 응답이 사라졌을 때 주문이나 글을 두 번 보냄 |

Worker와 UI는 [`relay.stream/2`](realtime-wire.ko.md) 위에서 [`relay.view/1`](../adapters/kkwari-stream.d.mts)을 전달한다. 명령 종료 프레임은 `settles`로 해당 호출을 표시한다. 결과 확인은 `at`으로 그 프레임을 가리킨다. 그 사이 새 상태가 도착해도 이전 값을 화면에 다시 쓰지 않는다. 한 업무에서 두 번째 동시 제출은 거부한다. 서로 다른 업무는 진행할 수 있다. 복합 화면은 각 업무의 마지막 값을 함께 보여 준다. 여러 서비스의 원자적 스냅샷을 보장하지 않는다. 주문 저장 직후 차트에 반영될 때까지 짧은 차이가 날 수 있다.

## 실제 전송과 장애 처리

| 흐름 | 브라우저에서 Go로 | Go에서 브라우저로 |
| --- | --- | --- |
| 권한과 시작 | `GET /v1/session` | `relay.session/1`의 계정·권한·이동 링크. 화면에는 표시용 정보만 전달 |
| 주문·피드 | `/v1/store`, `/v1/feed`와 [저장·확인 API](../adapters/folio-http.mjs) | `/v1/changes/socket` 또는 `/v1/changes/stream`으로 변경 버전. 룸에서 두 업무가 한 연결 공유 |
| 라이브 집계 | `/v1/live/stream?minutes=1` 또는 `/v1/live/socket?minutes=1`. 창은 1·5·15분 | 시간과 버전이 붙은 전체 표본. 화면에 쓰이는 지표는 [pulse](../engine/features/pulse/mod.rs)가 계산 |
| 관객 투표 | `/v1/gallery/socket`에서 양방향 전송, SSE를 고른 경우 `POST /v1/gallery/command` | 같은 소켓 또는 `/v1/gallery/stream`에서 계정별 전체 집계 |

1. **로컬 전이**는 최초 데이터를 확인한 뒤 바로 실행한다. 검토·돌아가기, 인기순 전환, 차트 정지는 외부 요청을 만들지 않는다. 전송 기록은 UI 명령, HTTP 요청, 새 연결, 애플리케이션 WS 발신을 구분한다. 정적 파일 전송, TCP 확인이나 프로토콜 제어 프레임까지 세는 도구는 아니다.
2. **변경 알림**을 먼저 받으면 [계획된 조회](../client/observation.mjs)는 명령 큐 밖에서 준비한다. Rust가 현재 허용한 빈 입력 조회인지 먼저 확인한다. 확인된 마지막 상태의 로컬 검토는 계속된다. 더 새 버전이 대기하는 동안 외부 쓰기를 거둔다. 처음 준비한 조회가 사라지면 간격을 늘려 다시 조회한다. 늦은 조회의 대상보다 최신 알림이 있다면 그 응답을 폐기한다.
3. **쓰기 응답 유실** 때 보관한 참조 값으로 결과를 조회한다. 불확실한 쓰기를 자동 반복하지 않는다. 조회마저 실패하면 엔진이 허용한 결과 확인만 노출한다. 다른 화면에서 확인해도 된다. 탭 종료 후에 결과를 다시 찾아야 한다면 서버가 보관한 주문·게시 내역을 사용한다.
4. **연결 단절** 때는 이전 연결의 콜백을 무시한다. 복구 시 권한을 다시 조회하고 전체 표본이나 최신 변경 버전에서 시작한다. 투표에서 최초 집계 전에 연결만 끊어진 경우에도 새로 허가받아 한 번 더 접속한다. 이후에는 명시적인 재시도가 필요하다. 이 예제는 전체 스냅샷과 변경 버전을 사용하므로 중간 상태를 건너뛸 수 있다. 증분만 보내는 서비스에는 별도의 누락 검사와 재생 절차가 필요하다.
5. **접근 거부**를 받으면 해당 앱의 업무·화면·초안을 폐기한다. 권한이 바뀐 계정을 이전 인스턴스에 덧붙이지 않는다. 이 시연은 고정 계정으로 포트를 나눈다. 운영용 로그인이나 즉시 권한 철회 전달을 제공하지 않는다.

## 연결도 바꿀 수 있는 범위

투표 예제 네 곳의 전송 선택기는 문서를 다시 열지 않는다. [앱 소유자](../client/browser.mjs)가 Worker에 `relay.link/1` 요청을 보내고 응답 전용 포트 하나를 받는다. 업무가 사용하는 기존 `relay.stream/2` 포트와 구독은 유지된다. [선택기](../adapters/page.mjs)는 성공을 확인한 뒤에만 주소를 갱신한다. `controller.send`가 처리하는 업무 동작에 소켓 제어 명령을 추가할 필요가 없다.

1. 제출 중이거나 다른 전환이 진행 중이면 거부한다. 먼저 권한을 다시 확인한다. 새 연결이 준비될 때까지 기존 연결로 투표 집계와 명령을 처리한다.
2. [클라이언트 전송 코드](../client/duplex.mjs)는 마지막으로 엔진이 받아들인 버전과 양쪽의 전체 집계를 대조한다. 두 데이터와 버전이 일치할 때만 기존 연결을 닫고 새 연결에 다음 동작을 보낸다. 이 구간에서 잠시 두 외부 연결이 열릴 수 있다. 현재 상태가 같은 경우 화면을 다시 그릴 필요가 없다.
3. 두 버전이 다르거나 같은 버전에서 내용이 다르면 전환을 거절한다. 기존 연결에서 받은 변경은 계속 Rust에서 처리한다. 권한을 잃은 경우에는 전체 앱을 폐기한다. 데이터가 매우 자주 바뀌면 전환을 다시 시도해야 할 수 있다.
4. 스토어·피드·차트는 해당 문서가 시작될 때 전송을 선택한다. `/room`의 주문·피드는 변경 알림용 WebSocket 하나를 같이 쓰고, 차트는 SSE 하나를 쓴다. `/room?transport=ws` 또는 `/room?transport=sse`로 해당 방식만 시험할 수 있다. 이 세 업무를 실행 중에 다른 프로토콜로 바꾸는 기능은 제공하지 않는다.

## 새 화면이나 업무를 추가할 때

1. 새 화면이면 [DOM](../adapters/screen/dom.mjs), [React](../adapters/screen/react.mjs), [Vue](../adapters/screen/vue.mjs) 중 해당 예제를 고른다. `controller.select`와 `watch` 또는 프레임워크 연결 함수로 읽고 기존 동작을 제출한다. 한 문서에서 모드를 바꾸려면 [라이브 룸](../client/room.jsx)이나 [세 화면 비교](../client/shared/app.mjs)처럼 소유자 수명과 분리한다.
2. 업무 변경이면 `./kkwari context market --case order`처럼 해당 계약과 작은 사례부터 본다. 정상·거부·외부 실패 기대값을 먼저 쓴다. `./kkwari check market --brief`에서 첫 차이를 확인한 뒤 `--case order --json`으로 좁힌다. [검증 절차](../AGENTS.md)를 따른다.
3. 새 업무라면 `./kkwari new <id>` 또는 `./kkwari new <id> --api`를 쓴다. 브라우저에 넣을 업무는 [빌드 대상](../scripts/client/wasm.mjs), [업무 시작과 갱신 경로](../client/engine.mjs), [Go API 권한](../backend/folio/client.go)에 명시한다. 새 전송은 Worker 쪽 어댑터로 추가한다. 기존 프로젝트의 모든 업무가 자동으로 웹에 공개되지는 않는다.
4. `npm run smoke:client`는 UI가 없는 상태에서 네 개의 실제 Wasm을 Go와 연결한다. `npm run build` 뒤 `node scripts/client/verify.mjs panels handoff`처럼 필요한 시험만 고른다. 전체 회귀와 속도 측정은 [후보 검증](client/validation.ko.md)의 절차를 따른다.

공개 발행 대상은 [문서 계약](publication.ko.md)이 별도 허용 목록으로 관리한다. 개인용 실시간 앱에는 `noindex`를 설정한다. 이 시연의 상품과 피드가 자동으로 검색 문서로 발행되지는 않는다.
