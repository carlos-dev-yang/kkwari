# 주문 검토 화면 작성과 검증

[실제 Vue 요약](../../client/summary.mjs) · [타입 예제](../../tests/client/types.mts) · [이력 조회 작성](typed-queries.ko.md) · [화면 없는 시험](../../tests/client/readers.test.mjs) · [실제 탭 시험](../../tests/client/summary.mjs)

## 한 필드와 한 화면

[방 구성](../../client/room-tasks.mts)이 연 컨트롤러를 그대로 사용한다. 화면을 붙일 때 [readers](../../client/readers.mts)를 한 번 만들고 필요한 Reader만 구독한다. 단일 업무를 열었다면 `taskReader(task.controller, 'shop')`이 아래의 `shop`에 대응한다.

```ts
import { readers } from '../../client/readers.mts'
const { shop } = readers(controller)
const amount = shop.totalKrw.getSnapshot()   // number | undefined
const sale = shop.row.getSnapshot()?.orders[0]
```

최초 행이 없거나 권한을 잃으면 합계는 `undefined`다. 빈 장바구니의 합계는 숫자 0이다. 한 필드를 읽을 때는 Worker 호출이 없다. 상품 금액·배송비·주문 버튼을 함께 그릴 때는 `shop.view` 하나를 쓴다. 세 화면이 같은 함수를 써서 표시할 값을 고를 수 있다.

```ts
import { useKkwari as useReact } from '../../adapters/react.mjs'
import { useKkwari as useVue } from '../../adapters/vue.mjs'

function review(shown: import('../../client/readers.mts').Shown<'shop'> | undefined) {
  const row = shown?.row
  return {
    subtotal: row?.subtotalKrw, shipping: row?.shippingKrw, total: row?.totalKrw,
    order: shown?.mutate.order, busy: shown?.busy, code: shown?.code,
  }
}

function useReview() {                 // React 컴포넌트에서 호출
  return review(useReact(shop.view))
}

function setupReview() {               // Vue setup에서 호출
  const current = useVue(shop.view)
  return () => review(current.value)
}

function mountReview(draw: (v: ReturnType<typeof review>) => void) {
  return shop.view.watch(shown => { draw(review(shown)) })  // DOM 해제 함수
}
```

DOM에서는 이전 핸들러도 같이 제거한다. 이벤트 객체가 명령 입력에 섞이지 않도록 인수 없이 호출한다.

```ts
const stop = mountReview(({ subtotal, shipping, total, order }) => {
  paint(subtotal, shipping, total)
  button.disabled = !order
  button.onclick = order ? () => { void order().then(onReceipt, onFailure) } : null
})
// 화면을 분리할 때
stop()
button.onclick = null
```

함수를 클릭 시점에 이름으로 다시 찾지 않는다. 예전 `order`를 호출하면 컨트롤러가 당시의 Offer를 확인한다. 금액과 순번이 같아도 검토를 닫았다가 다시 열었다면 예전 함수는 `STALE_VIEW`로 거부된다. 전송 중 복합 앱에서 사라진 동작도 `STALE_VIEW`로 거부된다. 단독 컨트롤러는 실행 중인 호출이 있으면 먼저 `BUSY`를 반환한다.

- `mutate.review`와 `mutate.back`의 `access`는 `local`이다. Worker에서 상태가 바뀌고 외부 전송은 없다.
- `mutate.read`와 `mutate.status`의 `access`는 `read`다. 새로고침과 결과 확인은 공유 상태도 바꾼다. 차트의 자동 갱신인 `pulse.tick`은 작성용 버튼 목록에서 제외했다. 현재 허용된 복구 동작을 고르는 기존 `guidance`는 그대로 사용한다.
- `mutate.adjust({ sku: 'blue', direction: 'add' })`와 `mutate.order()`의 `access`는 `write`다. 방향은 계약의 `Adjustment`가 정한 `add`, `less`, `remove`만 입력할 수 있다. 각 상품의 `canAdd`와 `canDecrease`는 Rust가 실행 시점에도 확인한다. 합계와 배송비, 기본 배송비와 무료 기준은 같은 행에서 읽는다.
- 호출은 항상 같은 컨트롤러의 `send`로 이어진다. 완료된 Promise의 `receipt.code`와 Promise 거부를 구분한다. 회신 행은 그 제출에만 해당한다. 회신에는 실행 가능한 동작이 없고 조회 오류나 `RESULT_UNKNOWN`을 성공으로 간주하거나 자동 재주문하지 않는다. 기존 `isCurrent`와 `confirmed`에는 반환된 회신을 그대로 넘긴다.

## 타입이 오는 곳

[생성기](../../scripts/client/types.mjs)가 Rust의 검증된 `--describe`에서 `output`과 `review`의 자료형을 [표시 규칙](../../engine/src/view.rs)의 열 경로와 연결한다. `view.omit`으로 뺀 값과 서버 응답은 타입에 넣지 않는다. 단일 행은 없거나 하나다. 이름을 붙인 목록은 해당 행의 읽기 전용 배열이다. 이름 없는 반복 행에서는 `rows`를 읽는다. 목록이 비었을 때 공통 열만 남는 경우도 [별도 사례](../../tests/client/projection.test.mjs)로 검사한다.

슬롯과 모듈은 [실제 등록](../../client/engine.mjs)의 `tasks`를 따른다. 필수 조회 권한은 [세션 검사](../../client/session.mjs)가 요구하는 해당 모듈의 `read` 권한이다. [경로](../../backend/folio/assets.go)와 [시연 계정](../../backend/folio/client.go)에 맞춰 투표·공유 화면의 추가 범위를 voter, 진행실은 curator, 전광판은 추가 권한 없음으로 지정했다. 추가 권한은 보장되지 않으므로 관객의 `choice`는 생략될 수 있다. 타입은 작성 범위를 제한한다. 실제 권한을 판정하는 곳은 Rust 바인딩과 Go다. 외부 발행 범위는 그대로다.

```sh
./kkwari context market --view --case free
npm run test:types:client
node --test tests/client/{projection,readers}.test.mjs
npm run generate:types:client   # 계약, 슬롯 또는 생성기를 변경했을 때
npm run test:types             # Rust 결과 대조와 배포용 범용 타입 검사
npm run smoke:client
node tests/client/summary.mjs
```

첫 타입 검사는 npm 의존성으로 실행한다. 원문·슬롯·생성기·생성 파일의 일치 여부와 실제 Vue 코드, 방 조립, 정상·거부 예시를 검사한다. 전체 타입 검사는 Rust를 다시 컴파일해 생성 파일 전체도 대조한다. 생성 명령은 `client/contracts.mts`만 쓴다. 기대값은 사람이 따로 정한다.

## 변경 비용과 한계

기준 `4dd9730`의 [진단](controller-interface-probe.mjs)은 한 번 실행할 때 0.80초가 걸렸다. 정상 합계와 중첩 열은 각각 TS2322와 TS7053이었고 오타·내부 필드·다른 업무 연결은 통과했다. 변경 후 같은 진단에서 정상 접근은 통과하고 세 오용은 각각 TS2551·TS2339·TS2769로 거부됐다. 일반 `select`에서 매번 새 객체를 만들면 여전히 재알림이 생긴다. 새 어댑터는 업무 원본 객체별로 표시 묶음을 재사용해 차트 100회 변경에서 주문 첫 알림 1회만 받는다.

- 신규 화면은 해당 계약·사례와 위 사용법으로 시작한다. 이번에는 공통 작성 경로를 마련하면서 Rust 컴파일러와 표시 규칙, 앱과 세션 등록, Go 계정과 경로, 컨트롤러·복구·Vue 연결까지 읽었다. 생성기와 선언, 어댑터 및 실제 방 조립이 추가 유지 범위다. 계약이 바뀌면 생성 파일도 함께 검토해야 한다.
- 초기 검사에서 새 인터페이스 부재를 확인하고, 구현 뒤 애플리케이션 키의 타입과 기존 Vue 콜백의 암묵적인 타입을 고쳤다. 추가 호환 시험에서 외부 소유자와 기본 앱 소유자를 섞을 때의 거부를 발견해 선언을 한 번 더 고쳤다. 메모리 안에서 실제 요약과 방 조립의 다섯 곳을 잘못 연결한 시험은 약 1.31초에 다섯 진단을 모두 냈다.
- 이 작업 트리의 단일 실측에서 캐시가 있는 생성은 0.46초, npm만 쓰는 타입 검사는 1.75초, 포트와 표시 시험은 1초 미만이었다. 실제 `MessageChannel`의 상대편을 시험 코드로 대체해 합계 100회 읽기 전송 0건을 검사했다. 실제 브라우저에서는 검토·복귀 2회와 재부착 동안 새 외부 전송 0건, 이후 56,000원 주문 한 건을 Go 기록과 대조했다.
- 동일한 esbuild 설정에서 기준 커밋의 방·요약 원문을 메모리에서 교체해 비교했다. 지연 로드되는 요약 JS의 gzip 크기는 942 → 2,323바이트, 전체 UI JS 30개를 각각 gzip 6으로 압축한 합은 140,721 → 142,163바이트였다. 후자의 합에는 다른 화면용 파일도 들어간다. 이 비교에는 주문 검토 UI의 증가분이 포함된다. 실제 전송량·AI 토큰 비용·일반적인 개발 속도는 측정하지 않았다.
