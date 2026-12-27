# 내 주문을 한 페이지씩 읽기

[독립 판정 기준](../../tests/client/order-history.ko.md) · [Go 범위 검사](../../backend/folio/history_test.go)

`/v1/store`와 스토어의 공유 행에는 최근 30건까지만 남는다. 마지막 주문의 회신을 잃으면 기존 `market.status`가 해당 요청 키를 확인한다. 이력은 저장된 주문별 **조회 당시 단계**를 읽는다. 한 주문을 취소해도 같은 번호에 취소 완료 한 줄만 보인다. 제작 전부터 배송까지의 변경 사건을 재생하는 기능은 제공하지 않는다.

## Go가 보증하는 범위

- 기존 인증을 거친 `GET /v1/orders`가 첫 구간이다. 다음 구간은 응답의 `nextCursor`를 그대로 `GET /v1/orders?cursor=…`에 전달한다. 계정과 크기, 시작 오프셋은 받지 않는다. 전광판·진행자·다른 출처에는 개인 주문을 제공하지 않는다.
- 첫 요청의 `cursor`는 `first`다. `remaining`은 **이번 페이지를 포함하여** 남은 건수다. `entries`에는 주문 번호 순으로 최신 것부터 최대 30건이 있다. 31건인 경우 첫 페이지에 30건, 다음 페이지에 1건이다. 더 오래된 주문이 없으면 `nextCursor` 필드가 없다.
- [구간 판정](../../backend/folio/history.go)은 저장과 같은 잠금 안에서 이루어진다. `rangeId`는 계정과 저장 순서대로 읽은 각 주문의 번호·단계에서 구한다. 그 밖의 주문 속성은 저장 후 바뀌지 않는다. 다음 커서는 이 식별자, 마지막 주문 번호, 그 뒤의 건수에 묶인다. 서버는 매번 현재 계정의 실제 페이지 경계와 일치하는지 확인한다. 다른 계정의 주문이나 장바구니 편집은 영향을 주지 않는다.
- 같은 커서는 같은 구간을 반환한다. 형식 오류는 400이다. 다른 계정의 구간, 건너뛴 경계, 내 주문 추가·취소·제작·발송으로 만료된 구간은 409 `STALE_RESOURCE`다. 이때 첫 페이지에서 다시 시작한다. 별도 시간 제한이나 서버에 보관하는 커서 목록은 없다.
- 저장 번호는 `F` 뒤에 6자리 이상으로 표기한 양의 저장 순번이다. 같은 초에 여러 건을 저장해도 순서가 정해진다. 파일에 중복·역순·미래 번호가 있으면 열지 않는다. 기존 저장 형식은 유지한다. 파일 전체를 메모리에 두는 로컬 예제에서 계정 구간을 계산하는 시간은 저장 주문 수에 비례한다. 조회가 추가로 보관하는 행은 한 페이지로 제한한다.

```sh
go -C backend/folio test -count=1 -run '^TestOrderHistory' -v
```

## 스토어에서 한 번만 조회하기

**내 주문 → 전체 주문 보기 → 이전 주문 보기** 순서로 연다. 처음 여는 최근 목록은 공유 행의 주문을 표시하므로 별도 요청이 없다. 전체 조회를 누르면 그때 저장된 단계를 읽는다. [팝업](../../examples/folio/order-history.jsx)은 한 페이지만 보관하며, 다음 구간을 요청하거나 닫으면 이전 표시를 버린다. 다른 곳에서 주문을 바꾸면 다음 구간이 만료될 수 있다. **처음부터 다시 조회**로 새 구간을 받는다. 취소 명령과 그 권한은 최근 주문 화면에 그대로 있다.

단일 스토어와 라이브 룸의 스토어는 같은 컨트롤러에서 호출한다. 다음 커서의 유무만 보고 이동한다. ID를 조립하거나 금액과 취소 가능 여부를 화면에서 계산하지 않는다.

```js
const life = new AbortController()
const options = { signal: life.signal }
const page = await controller.query.orderHistory(undefined, options)
if (page.nextCursor) {
  const earlier = await controller.query.orderHistory({ cursor: page.nextCursor }, options)
  // earlier.entries는 이 호출자만 받는다.
}
// 팝업을 닫거나 새 조회로 바꿀 때 해당 호출의 life.abort()를 실행한다.
```

## 계약과 수명

- [market 계약](../../engine/features/market/contract.json) **6 → 7**에서 `review` 범위의 `customer`에게 `market.history` 읽기를 추가했다. 명령의 `query: "history"`는 이 호출만의 결과 필드다. 컴파일러는 첫 단계에서 시작하고 독립적인 종료 단계에서 해당 필드만 제공하는 읽기인지 확인한다. 업무 진행을 바꾸는 새로고침·저장 결과 확인과 구분한다. 입력은 `{ cursor }` 한 필드이며 첫 호출은 `first`다. 성공하면 `history`를, 실패하면 오류 코드를 반환하고 두 단계 모두 후속 동작이 없다. 기존 `storefront`의 열과 30건 제한, 공개 문서의 허용 목록은 그대로다.
- [Rust 규칙](../../engine/features/market/history.rs)이 주문 번호·금액·순서·경계와 남은 건수의 일치를 판정한다. [열 정책](../../engine/features/market/views.json)이 허용한 `remaining`, `entries`, 선택 필드 `nextCursor`만 호출자에게 돌아간다. 각 항목은 `orderNumber`, `placedAt`, `stage`, `amountKrw`, `items`, `quantity`다. 응답의 `rangeId`와 요청 확인용 `cursor`는 반환하지 않는다. 다음 커서는 그대로 전달할 수 있는 식별자이고 인증 수단으로 쓰지 않는다.
- [Worker](../../client/query-worker.mjs)는 같은 스토어 Wasm의 [조회 진입점](../../engine/src/query.rs)을 쓴다. 요청 전에 현재 바인딩으로 빈 상태에서 명령과 효과를 검사한다. 회신 시 같은 입력으로 계획을 다시 만들고 현재 권한을 다시 검사해 결과를 투영한다. 요청 사이에 보존하는 임시 엔진은 없다. 공유 세션에는 명령 발행·진행 중 표지·구독·완료 처리가 없다. 저장 결과 미확정 상태도 그대로 유지되며, 기존 `market.status`가 요청 키로 확인한다.
- 스토어의 [첫 동기화](../../runtime/session.mjs)는 `market.read`를 끝낸 뒤 컨트롤러를 화면에 넘긴다. 개발용 사례는 빈 상태에서 이력을 직접 실행할 수 있다. 브라우저의 첫 화면부터 공유 동작에 `market.history`가 없으며 임의로 동작을 만들어 `send`해도 거부된다. 격리 조회로 일반 읽기·쓰기·로컬 동작을 실행할 수도 없다.
- 입력 오류는 HTTP 전에 `INVALID_INPUT`, 응답 형식이나 순서 오류는 `INVALID_RESPONSE`, 저장 구간 변경은 `STALE_RESOURCE`, 응답 유실은 `TRANSPORT`로 처리한다. 이전 페이지와 새 결과를 합치거나 자동으로 저장을 재시도하지 않는다.

## 여러 화면이 같은 스토어를 쓸 때

스토어 한 곳에서 [동시에 대기할 수 있는 조회는 4건](../../client/query-limits.mjs)이다. 두 화면에서 각각 조회와 교체가 겹치는 경우를 포함한다. [호출 어댑터](../../client/query.mjs)와 [Worker](../../client/query-worker.mjs)가 독립적으로 검사한다. 초과 호출은 줄을 세우지 않고 `BUSY`로 끝낸다. 문서에서 새 포트와 타이머가 생기지 않고 Worker에서 추가 GET을 시작하지 않는다. 이 상한은 이미 끝난 요청이나 주문 제출·공유 화면 갱신에는 적용하지 않는다.

- 호출 옵션은 생략하거나 실제 `AbortSignal`을 `{ signal }`로 전달한다. 빈 객체와 `{ signal: undefined }`도 허용한다. 신호를 흉내 낸 객체·알 수 없는 키·접근자는 `INVALID_INPUT`으로 거부한다. 미리 취소한 신호는 전송 없이 `CANCELLED`로 끝난다.
- 허용한 요청은 호출 번호와 전용 응답 포트를 받는다. 취소와 다음 요청은 같은 Worker 메시지 경로로 보낸다. 순서가 보장되므로 한도를 채운 상태에서 취소 직후 바로 새 호출을 시작할 수 있다. 취소 전송이 실패하면 전용 포트로 한 번 더 알린다. 취소 시 해당 GET의 신호와 포트만 정리한다. 다른 수신기가 취소 이벤트 전달을 막을 수 있어 한도 초과를 알리기 전과 결과를 넘기기 직전에도 신호 상태를 확인한다.
- HTTP는 기존 Worker의 4초 제한을 쓴다. 포트 전송 실패나 응답 유실에 대비해 양쪽 모두 6초 타이머를 두고 만료 시 `TRANSPORT`로 끝낸다. 정상 완료와 거부에도 즉시 타이머·수신기·포트를 정리한다. 문서에서는 일반 타이머와 취소 이벤트를 사용해 `AbortSignal.any`와 `AbortSignal.timeout`에 의존하지 않는다.
- 일반 종료는 `CLOSED`다. Go의 401·403은 `FORBIDDEN`으로 해당 문서 전체와 대기 중인 조회를 폐기한다. [라이브 룸](../../runtime/app.mjs)의 다른 업무가 먼저 권한 상실을 알려도 같은 사유가 스토어까지 전달된다. 이미 취소된 호출의 결과나 다른 호출자가 받은 값은 소급해 바꾸지 않는다.

`relay.query/1`은 이 탭의 Worker 전용이다. 기존 `relay.stream/2`, WS, SSE 전송 형식과 market v7의 입력·응답은 그대로다.

## 작은 범위에서 확인하기

[정상·입력 거부](../../engine/features/market/cases/history.json)와 [외부 실패](../../engine/features/market/cases/history-offline.json)는 개발용 사례다. 포트 시험은 호출과 수명을, 화면 없는 시험은 배포된 Wasm과 임시 Go 서버의 동작을, 브라우저 시험은 실제 화면과 저장 파일을 대조한다.

```sh
./kkwari context market --view --case history
./kkwari check market --case history --brief
./kkwari check market --case history-offline --brief
./kkwari view market --check
node --test --test-timeout=8000 tests/client/history-*.test.mjs
npm run build
node tests/client/history-query.mjs
node tests/client/history.mjs
npm run build:tools
node --test tests/isolated-query.test.mjs
```

[화면 없는 시험](../../tests/client/history-query.mjs)은 구매 전 조회 A를 지연한다. 검토와 복귀 후 실제 주문을 한 번 저장하고 명령 회신을 보류한다. 다음 조회 B는 1건을 먼저 받고, A는 나중에 0건을 받는다. 각 시점의 공유 스냅샷과 알림 횟수, 명령 결과의 유효성은 조회 전후에 동일해야 한다. 별도로 구매 회신을 잃어도 이력 조회가 미확정 쓰기를 완료시키지 못하는지 검사한다.

[상한 시험](../../tests/client/history-limits.test.mjs)은 4건을 보류하고 추가로 100건을 보낸다. 포트와 타이머 생성 수, 취소 전송 실패, 중복 호출 번호, 만료 뒤 같은 번호를 다시 쓴 경우를 검사한다. [종료 시험](../../tests/client/history-authority.test.mjs)은 탭·피드·스토어의 철회 통지가 각각 먼저 도착하는 세 가지 순서를 재현한다. [통합 Wasm 시험](../../tests/isolated-query.test.mjs)은 다른 모듈의 명령 번호도 유효한 상태에서 피드 권한으로 주문을 읽을 수 없는지 검사한다.

[반복 시험](../../tests/client/history-burst.test.mjs)은 실제 Node Worker와 포트를 쓴다. 한도를 채운 뒤 두 건을 취소하고, 두 건을 바로 교체하고, 응답을 역순으로 푸는 과정을 100회 반복한다. 대기 중인 조회는 항상 4건 이하여야 한다. 매회 추가 100건은 Worker의 읽기 함수에 도달하지 않으며 마지막 응답 뒤 소유자에 남은 취소 수신기는 0개여야 한다.

[브라우저 시험](../../tests/client/history.mjs)은 Go를 중단하고 같은 포트·임시 파일로 다시 연 다음, 끊긴 탭이 재인증하기 전에 31건 추가와 오래된 주문 취소를 저장한다. 서윤 32건과 다온 1건을 계정별로 대조한다. 같은 대상의 역순 회신, 팝업 닫기, 조회 응답 유실, 구간 만료와 재시도, 조회 도중 별도 요청에서 발생한 권한 철회도 검사한다.

라이브 룸에서는 조회를 기다리며 화면 구독을 0개로 줄인다. 다시 스토어로 이동하면 같은 Worker에서 최근 주문을 바로 표시해야 한다. 마지막으로 이전 구간을 기다리면서 팝업에서 두 장 주문을 확정한다. Go가 저장한 뒤 조회 회신을 먼저 풀어도 주문 결과가 도착할 때까지 진행 중 표시가 유지되어야 한다. 브라우저 제출 1회, Go의 POST 1회, 저장 1건과 최근 목록 첫 줄의 주문 번호·56,000원을 대조한다.

[동시 조회 시험](../../tests/client/history-room.mjs)에서는 별도 라이브 룸의 요약 화면만 시험용 호출자로 바꾼다. 실제 팝업과 Worker를 유지하고 문서에서 두 정적 신호 함수를 제거한다. 다섯 번째 요청의 안내, 취소 직후 교체, 팝업을 닫은 뒤에도 다른 세 조회의 성공, Go의 401 이후 두 조회와 남겨 둔 호출 함수의 거부를 확인한다.
