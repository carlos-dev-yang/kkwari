# kkwari(꽈리) 브라우저 SDK로 옮기기

0.2에서는 기존 화면의 SDK와 타입을 같은 빌드로 함께 갱신한 뒤 파일별로 import를 바꿀 수 있다.
먼저 오류 처리에서 `error.name === 'RelayError'`를 찾는다. **이전 이름으로 만든 오류도
이제 `name`이 `KkwariError`다.** 같은 SDK에서 받은 오류는 `instanceof KkwariError`로
구분하고 실패 이유는 `error.code`로 판단한다.

| 소비자 | 전환 후 사용 | 기존 코드 호환용 이름 |
| --- | --- | --- |
| 문서를 시작하는 모듈 | `/assets/kkwari.js`의 `startKkwari` | `/assets/relay.js`의 `startRelay` |
| 오류 처리 | `KkwariError` | `RelayError` |
| React 또는 Vue 컴포넌트 | 해당 어댑터의 `useKkwari` | 같은 어댑터의 `useRelay` |
| 직접 스트림을 여는 별도 호스트 | `kkwari-stream.mjs` | `relay-stream.mjs` |
| Folio·Gallery 호스트의 스트림 URL | `/assets/kkwari.mjs` | `/assets/relay.mjs` |

같은 문서에서 두 이름은 각각 **같은 함수나 클래스**를 가리킨다. React와 Vue는 서로 다른
어댑터다. 이전 이름을 유지하는 이유는 한 화면을 옮기는 동안 다른 화면의 구독이나 오류 처리를
깨지 않기 위해서다. 이전 이름의 지원 종료는 제거 버전과 대체 import를 별도로 공지할 때 정한다.

## 문서에서 한 번 시작하기

다음은 `/assets/kkwari.js`와 같은 디렉터리에 두는 `order.mjs`다. 앱 시작은 컴포넌트의
마운트나 화면 전환 밖에서 한 번만 호출한다. 여러 업무를 함께 쓰면 `startKkwari('room')`으로
시작하고 같은 컨트롤러에서 각 화면이 읽을 값을 고른다.

```js
// @ts-check
import { startKkwari, readers, KkwariError } from './kkwari.js'

const amount = document.createElement('output')
document.body.append(amount)
try {
  const app = await startKkwari('shop')
  const { shop } = readers(app.controller)
  const detach = shop.totalKrw.watch((won) => {
    amount.value = won === undefined ? '' : won.toLocaleString('ko-KR') + '원'
  })
  window.addEventListener('pagehide', detach, { once: true })
} catch (error) {
  if (!(error instanceof KkwariError)) throw error
  amount.value = error.code
}
```

사용자 입력으로 계정·권한·엔진·서버 주소를 지정할 수 없다. 시작 옵션은 `transport`와
`observe`다. 두 옵션은 객체에 직접 저장한 값으로 전달한다. 예를 들어 전송 방식을 동적으로
정한다면 `{ transport: chooseTransport() }`처럼 호출 전에 계산한다. SDK는 옵션의 getter를
실행하지 않고 `INVALID_INPUT`으로 거부한다. TypeScript가 값과 getter를 구분하지 못하는
경우에도 실행 시 검사한다.

`observe`는 시작과 종료 등의 진단을 받는다. Worker 버전 확인값과 HTTP 응답 헤더 정보는
공개 진단에서 제외한다. 금액을 표시할 때는 `shop.totalKrw`를 넘긴다.

| 상황 | 화면에서 할 일 |
| --- | --- |
| React 또는 Vue에 금액 표시 | 각각 `./react.mjs` 또는 `./vue.mjs`에서 `useKkwari`를 가져온다. React에서는 `useKkwari(total)` 값을 읽고 Vue의 `setup`에서는 반환된 읽기 전용 ref의 `.value`를 읽는다. |
| 화면만 분리 | 직접 만든 구독은 `detach()`로 해제한다. 다시 붙이면 현재 값부터 받는다. 구독자가 없어도 앱은 계속 실행된다. |
| 주문 이력 조회 | 사용자가 조회할 때 `await shop.query.orderHistory()`를 호출한다. 구독을 붙이거나 해제할 때 조회를 반복하지 않는다. |
| 두 이름을 함께 쓰는 중에 제출 | 하나의 제출로 받은 영수증을 다른 모듈의 `await confirmed(receipt)`에도 전달할 수 있다. `app.controller.isCurrent(receipt)`는 현재 표시와 일치하는지 확인한다. 앱을 닫으면 이미 확인된 저장 결과는 유지되고 현재 표시 여부는 거짓이 된다. |
| 문서 안에서 다시 시작 | 시작 중이거나 이미 닫힌 경우에도 두 이름 모두 `DUPLICATE_OWNER`로 거부된다. 시작 옵션이 잘못된 `INVALID_INPUT`은 문서 소유권을 얻기 전에 반환한다. Worker 시작 실패 후 재시도에는 새 문서가 필요하다. |
| 앱 전체 종료 또는 권한 상실 | 소유자만 `await app.close()`를 호출한다. 이전과 새 Reader는 보호된 값을 비운다. 보관한 명령과 조회도 `CLOSED`, `FORBIDDEN`, `EXPIRED` 등 종료 이유로 거부된다. 이미 보낸 쓰기의 저장 여부는 [제출 결과와 복구 규칙](controller-lifetime.ko.md)으로 확인한다. |

## 같은 SDK를 제공하고 확인하기

기존 자산 경로를 유지할 때는 이전 파일에서 `export * from './kkwari.js'`로 연결한다.
같은 코드를 URL마다 복사하면 모듈이 따로 평가되어 함수의 동일성이 깨질 수 있다.
독립 스트림 모듈도 기존 JS와 선언 파일에서 `export * from './kkwari-stream.mjs'`로
연결한다. 그래야 발급받은 `Offer`의 타입까지 하나로 유지된다. 다른 문서나 별도로 번들한
복사본 사이에서는 객체 동일성을 가정하지 않는다. 전송 식별자 `relay.stream/2`와
`relay.view/1`은 기존 독자와의 통신을 위해 유지한다.

개발 트리에서 첫 명령의 경로를 압축 해제한 키트의 실제 화면 파일 경로로 바꿔 검사한다.
이후 [JS와 프레임워크](../../tests/client/sdk-compat.test.mjs),
[타입](../../tests/client/sdk-compat.mts), [독립 스트림](../../tests/realtime/sdk.test.mjs),
[실제 브라우저](../../tests/client/sdk-compat.mjs)에서 새 이름과 호환 이름을 함께 확인할 수 있다.

```sh
./kkwari ui --check ./unpacked/kkwari/site/assets/order.mjs
npm run test:types
cargo build --locked -p kkwari-engine --release --bin kkwari-native
node --test tests/client/sdk-compat.test.mjs tests/realtime/sdk.test.mjs
npm run build
node tests/client/sdk-compat.mjs
```

브라우저 검사는 서로 다른 두 URL을 각각 먼저 연다. 문서마다 Worker가 하나만 시작되고
권한 철회나 종료 후에 보관한 명령과 조회가 서버에 도달하지 않는지 확인한다.
