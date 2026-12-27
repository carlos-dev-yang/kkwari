# Relay 컨트롤러의 필드 타입과 동기·비동기 호출 설계

**설계 제안** · [브라우저 기본 앱](../client.ko.md) · [공통 컨트롤러](../controller.ko.md) · [제품 목표](../engine-goals.ko.md)

장바구니 합계를 한 번 읽거나 계속 표시하는 화면은 **같은 필드의 `Reader`**를 사용한다. 합계는 Rust/Wasm이 수량·단가·배송 조건을 반영해 계산한다. UI는 이미 전달된 값을 동기로 읽고, 새 업무 실행이 필요할 때만 비동기 명령을 호출한다.

제안 당시 Relay에는 `select`, `getSnapshot`, `watch`, `send`가 있다. 이 문서는 업무 계약에서 필드별 `Reader`와 `query`·`mutate` 함수를 생성하는 방안을 제안한다. 아래의 `app.shop.totalKrw` 등은 제안한 사용법이다. 구현된 kkwari의 호출 방식은 [현재 화면 예제](../client.ko.md#ui가-지킬-규칙)에서 확인할 수 있다.

## 1. UI에서 호출 방식을 고르는 기준

| 필요한 일 | 제안하는 호출 | 반환과 실행 범위 |
| --- | --- | --- |
| 현재 합계를 한 번 읽기 | `app.shop.totalKrw.getSnapshot()` | `number \| undefined`를 즉시 반환한다. Worker 호출과 네트워크 요청은 없다. |
| 합계가 바뀔 때마다 표시하기 | `app.shop.totalKrw.watch(render)` | 현재 값을 전달하고 구독 해제 함수를 반환한다. 이후 선택한 값이 바뀌면 다시 알린다. |
| 공유 상태를 바꾸지 않는 일회성 조회 | `await app.shop.query.search(input)` | 항상 `Promise`를 반환한다. 상품 검색은 구분을 설명하기 위한 가상 예시다. |
| 로컬에서 주문 검토 단계로 이동하기 | `await app.shop.mutate.review()` | Worker가 Rust 상태를 변경하고 요청 결과를 돌려준다. 외부 요청은 없다. |
| 장바구니 수량 변경하기 | `await app.shop.mutate.adjust(input)` | Worker가 업무 규칙을 적용하고 서버 응답을 검증한다. 해당 요청의 결과를 돌려준다. |

```ts
const total = app.shop.totalKrw

// 한 번만 읽는 화면
const amount = total.getSnapshot()

// 계속 표시하는 화면은 watch가 첫 값도 전달한다.
const stop = total.watch(value => {
  label.textContent = value === undefined
    ? "—"
    : value.toLocaleString("ko-KR") + "원"
})

// 화면을 분리할 때 호출한다.
stop()
```

`getSnapshot()`은 컨트롤러가 마지막으로 수신한 값을 읽는다. 수량 변경 직후 Worker가 처리 중이라면 직전 금액이 보일 수 있다. 새로고침이나 계산을 시작하지 않으며, 화면이 구독을 해제해도 앱이 열려 있는 동안 컨트롤러는 갱신을 계속 받는다. 아직 행이 없거나 권한을 잃어 값이 사라지면 `undefined`를 돌려준다. 실제 합계 `0`과 구별하고, 사유를 표시할 때는 해당 업무의 상태와 오류 코드를 함께 읽는다.

## 2. 현재 타입 검사에서 놓치는 오류

[실제 UI](../../client/summary.mjs)와 [타입 검사 예제](../../tests/client/types.mts)는 `shop`의 첫 행에서 `totalKrw`를 읽는다. [현재 선언](../../adapters/relay-stream.d.mts)의 `Fields`는 임의의 문자열 키를 허용한다. 앱에 등록된 업무 이름은 검사하지만 행 안의 열 이름과 타입은 잃어버린다.

```ts
// 현재 선언에서 두 줄 모두 컴파일된다.
const total = controller.select(s => s.shop?.rows[0]?.totalKrw)
const typo  = controller.select(s => s.shop?.rows[0]?.ttoalKrw)
```

TypeScript 5.9.3의 `strict`와 `noUncheckedIndexedAccess`를 켜고 기존 선언에 문자열 키 타입과 계약 기반 행 타입을 각각 적용해 메모리에서 비교했다. [market 계약](../../engine/features/market/contract.json)의 `view.columns`에서 `customer`에게 노출하는 `storefront`의 최상위 단일 값 10개를 골라 `types.Storefront`와 연결했다. 배열과 중첩 행은 이 실험에서 제외했다.

| 검사 | 결과 |
| --- | --- |
| 기존 선언에서 `shop`을 `shopp`으로 변경 | TS2551로 거부 |
| 기존 선언에서 `totalKrw`를 `ttoalKrw`로 변경 | 정상 필드와 오타 모두 `Readonly<Value \| undefined>`로 추론 |
| 계약에서 만든 행 타입으로 `ttoalKrw` 접근 | TS2551로 거부하고 `totalKrw` 제시 |
| 같은 행에서 서버 응답에만 있는 `nextReference` 접근 | TS2339로 거부 |
| 계약 기반 합계를 `string \| undefined`에 대입 | TS2322로 거부 |
| 이름과 반환 타입을 연결한 문자열 키에 오타 또는 임의의 `string` 전달 | TS2345로 거부 |

### 문자열 키와 필드별 Reader의 선택

문자열 키는 `keyof`로 열거형처럼 제한할 수 있다. 아래는 별도로 검사한 최소 예제다.

```ts
interface Keys {
  "cart.total": number
  "cart.shortage": boolean
}

declare function read<K extends keyof Keys>(key: K): Keys[K] | undefined

const amount = read("cart.total")  // number | undefined
// @ts-expect-error 등록되지 않은 필드
read("cart.ttoal")
```

| 선택지 | 예시 | 적용 판단 |
| --- | --- | --- |
| 타입이 있는 문자열 | `read("cart.total")` | 키와 반환 타입을 강제할 수 있다. 실제 필드와 다른 이름을 쓰면 두 이름의 대응도 관리해야 한다. |
| 직접 작성한 선택 함수 | `controller.select(s => s.shop?.rows[0]?.totalKrw)` | 경로가 명시적이다. 각 화면이 행 구조를 알아야 하며 정확한 행 타입이 필요하다. |
| 생성한 선택 함수 | `controller.select(shop.totalKrw)` | 경로를 한 곳에서 관리한다. 여러 필드를 조합하는 어댑터에 적합하다. |
| 생성한 Reader | `app.shop.totalKrw` | 필드 하나로 동기 조회와 구독을 모두 제공한다. 생성기와 타입 검사가 필요하다. |

기본 UI에는 필드별 Reader를 제공하고 `select`는 여러 값을 함께 고르는 경우에 남긴다. `read`라는 동기 조회 함수를 추가하지 않아도 된다. 실제 이름인 `shop`과 `totalKrw`를 유지하면 AI가 계약에서 발견한 이름을 코드에서 그대로 사용할 수 있다.

다음 예시는 생성할 타입의 최소 형태와 회귀 검사다. 실제로는 앱의 업무 목록과 화면 계약에서 필드명을 가져온다.

```ts
import type { Reader } from "../../adapters/relay-stream.mjs"

declare const app: {
  readonly shop: {
    readonly totalKrw: Reader<number | undefined>
  }
}

const amount: number | undefined = app.shop.totalKrw.getSnapshot()
// @ts-expect-error 필드 오타
app.shop.ttoalKrw.getSnapshot()
// @ts-expect-error 고객 화면에 노출하지 않는 필드
app.shop.nextReference.getSnapshot()
// @ts-expect-error 합계는 문자열이 될 수 없다.
const wrong: string | undefined = app.shop.totalKrw.getSnapshot()
// @ts-expect-error 읽기 전용 필드에는 변경 권한이 없다.
app.shop.totalKrw.set(100)
```

## 3. 업무 계약에서 UI 타입을 만드는 과정

```mermaid
flowchart TB
    C["업무 계약 · types / output / view / commands"] --> K["계약 검사와 코드 생성"]
    K --> T["화면별 행 타입 · Reader · 명령 입력과 결과 타입"]
    K --> R["Rust 업무 타입과 검증 규칙"]
    subgraph Main["브라우저 메인 스레드"]
        U["UI"] -->|"getSnapshot · watch"| D["생성한 Reader"]
        U -->|"query · mutate"| F["생성한 명령 함수"]
        D -->|"select"| S["컨트롤러의 최신 상태"]
        F --> A["공통 send"]
    end
    T -.-> D
    T -.-> F
    subgraph Worker["Web Worker"]
        H["세션 호스트"] <--> E["Rust/Wasm · 업무 전이와 파생 상태"]
        H <--> I["외부 I/O"]
    end
    R -.-> E
    A -->|"명령"| H
    H -->|"요청별 결과"| A
    H -->|"최신 상태"| S
```

1. [업무 계약](../../engine/features/market/contract.json)의 `output.storefront`가 가리키는 `Storefront`에서 타입을 찾고, [화면 계약](../../engine/compiler/view.rs)이 허용하는 열과 연결한다. `view.omit`과 권한에 따른 제외를 반영한다. 서버 응답 전체를 UI 타입으로 내보내지 않는다.
2. 앱에 등록한 `shop`과 화면의 `totalKrw` 열을 연결해 `Reader<number | undefined>`를 만든다. 생성한 Reader는 [기존 select](../../runtime/controller.mjs)의 읽기와 구독을 공유한다. 추가 저장소나 필드별 Worker 연결은 만들지 않는다.
3. 생성한 명령 함수는 화면을 그릴 때 받은 `Offer`를 보관하고, 호출 시점에도 유효한지 확인한 뒤 [공통 send](../../runtime/controller.mjs)에 전달한다. 동작 이름을 안다는 사실만으로는 실행할 수 없다. 이미 만료된 동작을 새 동작으로 자동 교체해 다시 보내지 않는다.
4. TypeScript는 작성 시점의 오타와 타입 불일치를 잡는다. 실행 시점의 입력·상태·권한은 엔진에서 검증하고, 저장 직전의 권한과 데이터 버전은 백엔드에서 다시 확인한다.

### 조회와 변경의 분류

`access`는 현재 계약의 `local`·`read`·`write` 구분이다. UI 함수의 분류에는 **실행 후 공유 업무 상태가 달라지는지**도 필요하다.

- `market.review`와 `market.back`은 `local`이지만 [검토 단계를 변경](../../engine/features/market/mod.rs)한다. 두 동작 모두 `mutate`에 속한다.
- `market.read`는 `read`이지만 로딩 단계로 들어가 장바구니를 갱신한다. 이를 단순 조회로 자동 분류하면 호출자가 공유 상태 변화와 구독 갱신을 예측하기 어렵다. 이런 동작은 `mutate.refresh`처럼 갱신 효과가 드러나도록 노출하는 방안을 권장한다.
- `query`는 결과를 호출자에게만 반환하는 업무에 한정한다. 공유 상태를 건드리지 않는 조회에 필요한 계약과 실행 경로는 별도로 검증해야 한다. 기존 `send`는 [명령이 완료된 상태와 회신을 연결](../realtime-wire.ko.md)하므로 함수 이름만 바꾸면 이 조건을 보장할 수 없다.

제안하는 두 비동기 함수는 공통 실행 경로를 사용하고 항상 Promise를 반환한다. 데이터가 캐시에 있는지에 따라 반환형을 바꾸지 않는다. 계약 생성기는 분류가 불명확한 명령을 진단하고, 선언한 효과와 실제 상태 변화가 일치하는지 실행 시험으로 확인한다.

## 4. 파생 상태와 요청 결과의 일관성

[현재 Rust의 `project`](../../engine/features/market/mod.rs#L81)는 원본 데이터에서 수량, 상품 금액, 배송비, 최종 금액, 재고 부족 여부를 계산해 `Storefront`를 만든다. 수량 변경이 반영되면 화면은 그 결과를 읽는다. 렌더링할 때마다 가격 계산을 요청하거나 UI에서 배송비 규칙을 반복할 필요가 없다.

[무료 배송 사례](../../engine/features/market/cases/free.json)에서 블루 가든 한 장은 28,000원이고 [테스트용 배송 조건](../../engine/features/market/fixture.mjs)은 상품 금액이 1원부터 49,999원까지일 때 배송비 3,000원이다. 한 장을 더 담으면 다음 세 값이 함께 바뀐다.

| 수량 | 상품 금액 | 배송비 | 화면에 표시할 합계 |
| --- | ---: | ---: | ---: |
| 1장 | 28,000원 | 3,000원 | 31,000원 |
| 2장 | 56,000원 | 0원 | 56,000원 |

두 장의 상품 금액과 이전 배송비를 합친 59,000원이 잠깐이라도 보이면 표시 오류다. 한 화면이 상품 금액과 배송비, 합계를 함께 그릴 때는 같은 시점의 행 전체를 한 번에 구독한다. 필드마다 독립적으로 렌더링하면 갱신 도중 일부만 새 값으로 보일 수 있다. 파생 값 계산 비용이 커지면 엔진에서 변경된 입력에 의존하는 계산만 다시 수행할 수 있다. 최적화 후에도 같은 행에 담긴 금액은 같은 입력으로 계산해야 한다.

**명령의 완료 결과와 화면의 최신 값은 서로 다른 질문에 답한다.** 내 투표로 집계가 2표가 된 후 다른 사람이 투표해 3표가 되었다고 하자. 완료 통지가 늦게 오면 `await`으로 받은 결과는 2표이고 `getSnapshot()`은 3표다. 최신 화면은 3표를 유지한다.

- [요청별 결과 처리](../../adapters/realtime.mjs)는 `call`과 `at`를 대조해 해당 요청의 결과를 돌려준다. 구독자가 없어도 응답을 받는다.
- `watch`는 현재 표시할 값을 전달한다. 빠르게 지나간 중간 상태가 모두 화면에 나타난다는 보장은 없다. 다음 구독 알림을 명령의 성공 신호로 사용하지 않는다.
- 현재 `send`가 반환한 `Receipt`의 `code`와 Promise 자체의 거부를 구분한다. 쓰기 결과가 `RESULT_UNKNOWN`이면 저장 여부를 확인하기 전까지 같은 요청을 자동으로 반복하지 않는다. 다음 명령은 항상 현재 화면의 허용 동작에서 가져온다.

## 5. 도입 순서와 판정 기준

| 순서 | 변경 범위 | 통과 기준 |
| --- | --- | --- |
| 1 | 고객 화면의 행 타입과 Reader 생성 | [기존 타입 시험](../../tests/client/types.mts)에 정상 필드, 오타, 비노출 필드, 잘못된 대입을 추가한다. `@ts-expect-error`가 붙은 오류가 사라져도 검사가 실패해야 한다. |
| 2 | 생성한 Reader를 실제 화면에 연결 | 동기 조회 시 Worker 메시지와 외부 전송이 모두 0건이다. 초기 미수신, 0원, 권한 철회, 재구독 첫 값을 각각 구분한다. |
| 3 | Rust에서 파생한 값의 일관성 확인 | 배송비 경계 전후에 독립적으로 정한 상품 금액·배송비·합계가 한 행에 함께 나타난다. UI를 교체해도 결과가 같다. |
| 4 | 명령 분류와 응답 검증 | 일회성 조회는 공유 업무 상태를 바꾸지 않는다. 검토와 뒤로 가기는 Worker에서 처리하되 외부 전송은 0건이다. 지연 회신이 최신 화면을 되돌리지 않는다. |
| 5 | 생성 비용과 AI 작업량 비교 | 같은 필드 변경 과제로 수정한 파일 수, 읽은 계약 범위, 첫 오류 진단과 재검증 시간, 생성물 크기를 비교한다. |

앞서 확인한 타입 실험은 필드명과 반환 타입을 강제할 수 있음을 보여준다. [프로토콜 시험](../../tests/realtime/protocol.test.mjs)은 기존 컨트롤러가 요청 결과와 최신 상태를 구분하는지 검사한다. 필드별 Reader 생성기, 일회성 조회의 상태 격리, 전체 브라우저 연동과 AI 작업 비용 개선은 위 기준에 따라 검증할 대상이다.
