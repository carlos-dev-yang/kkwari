# UI를 붙이지 않아도 따라오는 작업 상태

> 이 문서는 이전 실행 경로를 기록한다. 기본 앱은 [브라우저 전용 Worker와 Go](client.ko.md)를 사용한다.

**한 앱은 현재 상태를 읽는 곳을 하나만 갖는다. 한 작업은 명령 순서를 정하는 곳을 하나만 갖는다.** 이 두 범위를 따로 두면, 한 화면에서 장바구니 답을 기다리면서도 피드에 글을 올릴 수 있다. React와 Vue가 같은 투표를 함께 그려도 투표 세션은 하나다.

[실행 안내](kkwari/folio.ko.md#실시간으로-확인하기) · [전송 규칙](realtime-wire.ko.md) · [브라우저 검증 순서](client/validation.ko.md) · [독립 기대값](../tests/realtime/acceptance.ko.md)

## 직접 판정하는 3분

`npm run example:host:realtime`을 실행한다. 한 브라우저에서 아래 탭을 따로 연다. 4510~4514번 포트는 각각 서버가 지정한 세 관객과 진행자, 전광판이다. 포트는 로컬 실험에서만 신원을 대신한다. 이미 투표했던 공간에서는 진행자가 마감 후 다음 회차를 열 수 있다.

1. [서윤](http://127.0.0.1:4510/vote) 탭 하단에서 **화면 분리**를 고른다. **화면 구독 0개**와 연결 번호를 확인한다. 이때 진단 표시가 읽는 것은 전송 순번과 구독자 수뿐이다. UI가 업무 데이터를 읽지 않는다.
2. [다온](http://127.0.0.1:4511/vote?engine=worker&transport=sse) 탭에서 여름의 해안에 투표한다. 서윤 탭의 연결 번호는 그대로이고 수신 순번이 오른다. 연결 확인 메시지도 순번을 소비하므로 이것만으로 성공을 판단할 수 없다.
3. 서윤 탭에서 **Vue 목록**을 고른다. 첫 집계는 한 명이고 서윤의 선택은 비어 있어야 한다. 블루 가든에 투표하고 **DOM 간편**, **React 전시**로 바꾼다. 두 명과 내 선택이 유지된다. [서연](http://127.0.0.1:4512/vote?transport=sse)이 블루 가든에 투표하면 2표·1표·0표, 67%·33%·0%다.
4. [진행실](http://127.0.0.1:4513/host)에서 시간을 지정하거나 바로 마감한다. [전광판](http://127.0.0.1:4514/wall)에는 당선작과 집계, 관객 탭에는 본인의 선택이 표시된다. 진행자 동작을 관객에게 보내지 않는다. **전달 기록**에서 실제 상류·하류 전송과 엔진 위치를 확인한다.
5. [라이브 룸](http://127.0.0.1:4520/room)에서 숫자 집계를 멈추고 다른 탭의 [스토어](http://127.0.0.1:4520/shop?transport=ws)에서 주문한다. [다른 계정](http://127.0.0.1:4521/feed?transport=sse)이 글을 쓰면 멈춰 있는 집계와 별개로 재고와 피드가 움직인다. 집계를 재개하면 현재 구간으로 따라온다. [?transport=ws](http://127.0.0.1:4520/room?transport=ws)와 [?transport=sse](http://127.0.0.1:4520/room?transport=sse)에서도 같은 업무를 비교할 수 있다.

**화면 방식**만 바꾸면 앱과 통신이 유지된다. **전송 선택**이나 **엔진 위치**를 바꾸면 새 작업을 연다. 브라우저를 닫으면 입력 중 문구와 작업 메모리는 사라질 수 있다. 확정된 투표와 주문은 Go가 저장하므로 새 작업도 같은 사실을 읽는다. 시험 코드는 별도 임시 포트와 저장소를 쓴다.

## 누가 누구를 호출하는가

```mermaid
flowchart TB
  subgraph app["한 앱 또는 탭"]
    R[React] & V[Vue] & D[DOM] -->|화면에 있던 동작과 입력| C[컨트롤러]
    C -->|현재 값과 허용된 동작| R & V & D
    C --- A["하나의 작업 또는 openApp으로 묶은 작업들"]
  end
  A <-->|"relay.stream/2 · WebSocket 또는 SSE와 POST"| N["서버 세션 호스트"]
  A <-->|"relay.stream/2 · postMessage"| W["탭의 전용 Worker와 세션 호스트"]
  P["Python 독자"] <-->|SSE와 POST| N
  N --- E["네이티브 Rust 또는 서버 Wasm"]
  W --- F["브라우저 Wasm"]
  N <-->|인가된 요청과 응답| I["REST와 변경 알림 또는 투표 WS·SSE 어댑터"]
  W <-->|투표 WS 또는 SSE와 POST| B["서버의 계정별 중계"]
  B --- I
  I <-->|외부 작업| G["Go · 최종 권한, 동시 변경, 시계, 저장"]
```

두 갈래는 배치 선택지다. 브라우저에 서버 엔진과 Worker 엔진을 동시에 띄워 한 동작을 두 번 실행하지 않는다.

| 소유자 | 책임 | 수명과 경계 |
| --- | --- | --- |
| 앱의 시작 코드 | 한 번 열고 화면에 컨트롤러만 전달한다. 화면 교체, 종료와 재인증을 구분한다. | [투표 시작](../examples/gallery/shell.mjs) · [렌더러 수명](../examples/gallery/screens.mjs) · [세 업무 조합](../examples/folio/room.jsx) |
| UI 컨트롤러 | 현재 불변 값, 즉시 관찰, 구독 해제, 선택 구독, 제출, 대기 중 동작 잠금, 회신 구별 | [저장소](../runtime/controller.mjs) · [연결별 수신과 재연결](../adapters/realtime.mjs) · [앱 조합](../runtime/app.mjs) |
| 세션 호스트 | 서버가 정한 신원·업무·권한을 하나의 실행 인스턴스에 묶는다. 초기 읽기, 외부 신호, 명령과 후속 읽기의 순서를 정한다. | [업무별 순서](../runtime/session.mjs) · [포트와 실행](../runtime/host.mjs) · [인가된 값으로 변환](../runtime/bind.mjs) · [발행](../runtime/publisher.mjs) |
| Rust 업무 모듈 | 상태와 전이, 허용 동작, 요청 생성, 외부 응답 검증, 계산, 노출할 열을 정한다. | [투표 계약](../engine/features/gallery/contract.json) · [구현](../engine/features/gallery/mod.rs) · [검토 철회](../engine/features/market/mod.rs) |
| 서비스 어댑터 | 허용된 외부 작업을 전송한다. 서버 비밀, 실제 주소와 연결 해제 처리를 맡는다. | [투표](../examples/gallery/source.mjs) · [Worker 전용 중계](../server/gallery/port.mjs) · [주문 등 REST](../server/folio/rest.mjs) |
| Go 서비스 | 동시 변경을 직렬화하고 현재 권한과 마감·재고를 다시 확인한다. 저장이 끝나면 구독자에게 알린다. | [변경 처리](../backend/folio/gallery.go) · [WS·SSE 입출력](../backend/folio/gallery_io.go) · [다른 세 업무](../backend/folio) |

### 세션, 프로세스, 사용자

세션은 **한 주체가 특정 권한으로 업무 하나를 실행하는 동안의 문맥**이다. 로그인 계정 한 개가 여러 탭에서 주문과 집계를 열 수 있다. 같은 사용자라도 두 탭은 서로 다른 실행 메모리와 동작 참조를 가진다. 다른 탭에 전달되는 것은 저장된 변화다. 사용자 전체를 위한 단일 가변 객체가 필요하지 않다.

- **서버 실행**은 Node 서비스가 소유한 [엔진 풀](../node/cores.mjs)을 쓴다. 풀 하나가 네이티브 자식 프로세스를 공유하고 작업별 인스턴스를 구별한다. 예제의 전시 서비스와 스토어 서비스는 각각 풀을 만든다. 서버 Wasm 검사에서는 컴파일한 모듈을 재사용하고 인스턴스는 분리한다. 서버 Wasm 검사만으로 브라우저 실행을 확인할 수 없어서 아래 경로도 따로 시험한다.
- **브라우저 실행**은 투표 또는 전광판 작업을 열 때 [전용 Worker](../examples/gallery/gallery-worker.mjs) 하나를 만든다. 이 Worker가 Wasm을 실행하고 업무 요청과 발행을 처리한다. UI와의 통신은 `postMessage`다. 전송 선택은 Worker와 중계 사이에 적용된다. 페이지 종료나 연결 교체 때 이전 Worker를 종료한다. 진행실은 이 예제에서 서버 실행만 허용한다.
- **서버가 남는 이유**는 저장, 실제 사용자 식별, 권한 검증과 비밀 보관이다. 브라우저가 보낸 메시지로 권한을 늘릴 수 없어야 한다. Worker를 신뢰하지 않고 중계가 허용한 동작과 참조만 받아 Go가 최종 판정한다. 공개 집계 전용 Worker에는 쓰기 경로를 주지 않는다. 로컬 예제의 계정별 포트는 운영 인증 기능을 제공하지 않는다.
- **복합 화면**은 `openApp`으로 세 작업을 묶어 한 번에 읽는다. 각 업무는 독립 연결과 명령 한도를 가진다. 묶음은 각 작업의 최신 값이다. 한 시각의 원자적 장부가 꼭 필요한 결제 등은 백엔드가 하나의 버전으로 응답하는 업무로 다뤄야 한다.

## UI의 최소 코드

`npm run build:stream`으로 만드는 [연결 모듈](../adapters/kkwari-stream.mjs)은 React·Vue·각 업무 모듈을 포함하지 않는다. 샘플 페이지에서 제공하는 경로는 `/assets/kkwari.mjs`다. 화면 컴포넌트에는 아래 `controller`만 넘긴다.

```js
import { openStream } from '/assets/kkwari.mjs'

const owner = await openStream({ base: '/vote', transport: 'ws' })
const { controller } = owner
const stop = controller.watch(render)
function render(view) {
  const action = view.actions.find(a => a.action === 'gallery.cast')
  count.textContent = view.rows[0]?.total ?? '–'
  button.disabled = !action
  button.onclick = action ? async () => {
    try {
      const receipt = await controller.send(action, { sku: 'blue' })
      if (receipt.code) showError(receipt.code)
    } catch (error) {
      showError(error.code)
    }
  } : null
}
// 화면을 떼면 stop()을 호출한다. 앱이 끝나면 owner.close()를 호출한다.
```

위는 호출 관계만 보이는 예다. `count`, `button`과 `showError`는 UI가 제공한다. 실제 버튼에는 [관객 화면](../examples/gallery/vote.jsx)처럼 선택 여부·문구와 접근성 표시를 붙인다. 제출할 때 렌더링 시점의 동작 객체를 보낸다. 동작 이름으로 최신 객체를 새로 찾아 승인하는 패턴은 피한다.

| 필요 | 연결 | 동작 |
| --- | --- | --- |
| 첫 값부터 연속으로 표시 | `watch(render, { signal })` | 등록과 현재 값 전달을 동기로 수행한다. 등록 해제 함수를 돌려준다. |
| React | `useSyncExternalStore(c.subscribe, c.getSnapshot, c.getServerSnapshot)` | [연결 코드](../adapters/react.mjs)는 같은 상태의 참조를 유지한다. `subscribe` 자체는 최초 호출을 생략한다. [React 명세](https://react.dev/reference/react/useSyncExternalStore) |
| Vue | `const view = useKkwari(c)` | [연결 코드](../adapters/vue.mjs)는 `shallowRef`에 스냅샷을 통째로 바꾸고 마운트 때 즉시 다시 받는다. 해제 때 정리한다. [Vue 외부 상태 연동](https://vuejs.org/guide/extras/reactivity-in-depth.html#integration-with-external-state-systems) |
| 합쳐진 앱에서 한 작업만 | `const shop = app.controller.select(s => s.shop)` | 선택 객체를 한 번 만들어 구독한다. `Object.is`로 같은 값이면 재통지하지 않는다. 객체를 매번 새로 만드는 선택식은 이 효과가 사라진다. |
| 느린 비동기 독자 | `for await (const v of c.changes({ signal }))` | 최초 값과 대기 중 최신 한 건만 보관한다. 중간 변화가 전부 필요한 감사 기록은 서버에서 따로 보관한다. |
| 화면을 그리지 않는 도구 | `c.getSnapshot()`과 `c.send(offer, input)` | 지금 받은 값과 해당 명령의 결과를 각각 읽는다. [Python 예제](../examples/gallery/observe.py)도 전송 규칙을 독립 구현한다. |
| 저장 안내를 현재 값 옆에 붙일 때 | `c.isCurrent(receipt)` | [단가 화면](../examples/readers/actions.mjs)에서 저장 결과가 지금 보이는 값과 같은 때만 안내한다. 버전이나 객체의 단순 비교를 하지 않는다. |

`getServerSnapshot`은 초기 렌더링을 위한 값이다. 현재 상태를 묻는 호출에는 `getSnapshot`을 쓴다. 연결 초기화와 종료 때는 이전 초기값도 함께 무효가 된다. 구독 콜백이 예외를 던지면 다른 구독자는 계속 실행된다. 잘못된 선택식이 사라진 개인 행에 접근하면 이전 값을 유지하지 않고 `undefined`로 바꿔 진단한다. 긴 동기 렌더러는 자신의 스레드를 막을 수 있다.

## 함수 호출과 구독을 함께 두는 이유

| 후보 | 가설을 판정한 사례 | 결정 |
| --- | --- | --- |
| 함수 반환값만 그리기 | 명령을 보낸 뒤 다른 탭의 3표가 먼저 도착하고 원래 명령은 2표로 끝난다. 늦은 반환값을 그리면 화면이 뒤로 간다. | 함수는 제출 결과를 알려 준다. |
| 구독만 열고 다음 값을 성공으로 간주 | 다음 값이 타인의 활동이나 시간 변화일 수 있다. 화면 변화가 없는 거절도 있다. | 명령에는 명시적인 종료가 있다. |
| 등록자가 연결의 수명을 소유 | 렌더러 교체 중 구독이 0이 되는 구간에서 값이 누락되거나 초기 조회를 반복한다. | 앱이 연결을 소유한다. 상태 구독 해제는 전송 경로에 영향을 주지 않는다. |
| 모든 사건 재생 | 느린 독자가 수천 건을 쌓는다. 권한을 회수한 뒤 오래된 값을 재생할 위험도 있다. | 화면에는 최신 교체 가능한 상태와 진행 중 명령의 결과 후보 하나를 유지한다. |

**보장 범위**는 살아 있는 작업이 수신·검증한 최신 값이다. UI가 구독을 생략해도 이 값은 갱신된다. 이미 그려진 DOM은 그리는 코드가 있어야 바뀐다. 전달되지 않은 최신 서버 값을 즉시 안다고 간주하지 않는다. 연결 단절을 검출하면 이전 행과 동작을 지우고 새 작업에서 다시 받는다. 이미 UI가 별도로 복사하거나 화면 밖에 기록한 데이터까지 회수할 수는 없다.

## 외부 동작과 상태 전이의 경계

1. 호스트는 첫 읽기 전에 외부 알림을 연결한다. 실행 중에 도착한 더 높은 순번을 기억한다. 최초 읽기와 신호가 겹쳐도 다시 읽을 기회를 놓치지 않는다.
2. 명령은 업무별 하나씩 실행한다. 입력, 버전과 권한을 검사하고 Rust가 허가한 외부 동작을 어댑터에 맡긴다. 제출한 명령의 확정 상태를 먼저 표시하고 그동안 쌓인 알림을 따라잡는다. 다른 업무의 실행을 가로막지 않는다.
3. 투표에서는 Go가 계정별 전체 사실을 보낸다. 자동 읽기는 받은 최신 사실을 사용한다. 정지한 투표를 반복 조회하지 않는다. 같은 회차의 남은 시간·다른 관객 표가 바뀌어도 Rust가 내어준 동작 조건이 같으면 해당 버튼을 계속 쓸 수 있다.
4. 주문·피드는 Go가 `/v1/events`에서 보낸 변경 순번을 한 연결로 받는다. 필요한 계정과 업무만 REST로 읽고 검증한다. 이동 시간 구간이 있는 실시간 집계는 1초 신호도 사용한다. 일시정지는 Rust가 허용하는 읽기 자체를 바꾼다.
5. 성격이 다른 HTTP·소켓·Worker의 수명과 재전송은 호스트와 어댑터에서 다룬다. 금액, 중복 투표, 동점, 마감과 검토 철회는 Rust와 최종 저장 서버가 판정한다. UI도 서버도 별도 표시 규칙을 다시 계산할 필요가 없다.

검색에 공개할 정적 HTML과 JSON-LD 등은 [공개 문서 발행](publication.ko.md)이 공개 허용 목록으로 만든다. 여기의 개인 작업과 실시간 실험은 `noindex`다. 검색 봇을 위한 개인 세션이나 사용자 에이전트별 권한 분기는 두지 않는다.
