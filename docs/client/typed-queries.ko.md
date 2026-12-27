# 주문 이력을 읽는 화면 작성

[이력 기준](../../tests/client/order-history.ko.md) · [작은 JS 화면](../../tests/client/query-screen.mjs) · [장바구니와 주문 검토](typed-readers.ko.md)

배포본에서는 문서당 한 번 `const app = await startKkwari('shop')`으로 시작한다. `'room'`에도 주문 업무가 있다. 기존 앱에 패널만 붙이면 소유자가 전달한 컨트롤러를 쓴다. 이력만 필요한 패널에는 `app.controller.query`만 넘겨도 된다.

사용자가 조회를 요청할 때 첫 구간은 `await app.controller.query.orderHistory(undefined, { signal })`로 읽는다. 이후에는 응답에 `nextCursor`가 있을 때만 다음 버튼을 표시한다. 화면에서 이미 `const { shop } = readers(app.controller)`를 쓴다면 `shop.query`가 같은 객체다.

```js
// @ts-check
/** @param {import('./kkwari.js').AppController<'shop'>['query']} query
 *  @param {AbortSignal} signal
 *  @param {string} cursor */
async function older(query, signal, cursor) {
  const page = await query.orderHistory({ cursor }, { signal })
  if (signal.aborted) return
  return { rows: page.entries, count: page.remaining, older: page.nextCursor }
}
```

- 호출마다 Promise 하나를 받는다. 패널은 다음 호출과 닫기 때 이전 호출을 취소하고, 화면에서 유효한 결과만 표시한다. [실제 팝업](../../examples/folio/order-history.jsx)과 [실패 규칙](order-history.ko.md)을 함께 본다. 통신 실패는 빈 주문 목록으로 바꾸지 않는다. 구간이 만료되면 처음부터 다시 읽도록 안내한다.
- 저장 결과를 모를 때는 기존에 허용된 `mutate.status`로 해당 요청을 확인한다. `mutate.read`는 공유 장바구니를 갱신한다. 이력 조회는 둘 다 수행하지 않는다. 주문 금액과 버튼은 계속 `shop.view`에서 함께 받는다.
- 단독 `openTask`의 주문 컨트롤러에도 같은 조회가 있다. `openApp`은 실제 주문 소유자가 `shop`으로 연결될 때만 주문 조회를 보증한다. 외부 소유자, 슬롯이 미정인 단일 화면, 일반 `Controller<AppView<'shop'>>`만으로는 보증할 수 없다. 화면 이름을 먼저 좁히고, 조회가 필요한 인수는 `AppController<'shop'>` 또는 위의 조회 타입으로 받는다.

## 어디까지 바꾸고 확인할까

화면만 추가하면 위 호출과 [타입 예시](../../tests/client/types.mts)로 시작한다. 새로 필드 이름이나 응답 인터페이스를 선언할 필요가 없다. 이력의 항목과 열람 권한을 바꿀 때는 [계약](../../engine/features/market/contract.json)과 [정상·거부](../../engine/features/market/cases/history.json), [외부 실패](../../engine/features/market/cases/history-offline.json)부터 본다.

```sh
./kkwari context market --view --case history
npm run test:types:client
node --test tests/client/{projection,query-readers,history-port}.test.mjs
npm run generate:types:client  # 계약이나 생성기를 바꿨을 때
npm run test:types
npm run build
node tests/client/query-sdk.mjs
node scripts/client/verify.mjs --brief history-query history summary kit
```

[생성기](../../scripts/client/types.mjs)는 Rust가 컴파일한 명령의 `query`로 결과 루트를 분리하고, 해당 권한에서 허용한 열에 공통 투영 규칙을 적용한다. 입력은 `inputSchema`에서 가져온다. `queryNames['market.history']`는 [실제 호출 어댑터](../../client/query.mjs)의 이름인 `orderHistory`다. [생성 파일](../../client/contracts.mts) 하나에서 타입과 노출할 메서드 이름을 얻는다. 새 조회를 도입할 때는 이 대응과 실제 소유자·Worker 연결을 함께 검토한다. 현재는 주문 포트 하나만 등록돼 있다.

## 오류를 찾은 지점과 비용

기준 `666ba9b`에 정상 호출과 금지 사례부터 추가했다. 첫 타입 검사에서 1.56초 만에 컨트롤러·Reader의 `query` 누락과 JS 행의 암묵적인 `any`가 드러났다. 포트 시험에서는 기존 컨트롤러에 있던 함수를 Reader에서 찾지 못했다.

- 첫 구현에서 조회가 없는 슬롯에도 빈 속성이 생겨 음성 검사 7개가 실패했다. 슬롯을 분리한 뒤 추가 시험에서 합집합 입력의 계정 필드와 옵션 변수의 추가 필드도 발견했다. 인수별로 모든 후보의 키를 검사하고 외부 화면과 섞은 경우 각 소유자를 따로 판정한다. 별도 목적의 `query.search`를 전달하던 어댑터도 선언된 함수가 있어야 연결되도록 고쳤다.
- 한 작업 트리에서 캐시를 쓴 생성에 0.65초, 타입 검사에 1.46초, 관련 포트·투영·Reader 시험 17개에 0.22초가 걸렸다. 병렬 빌드 부하가 높을 때는 작은 JS 예제를 수정한 후 같은 타입 검사에 11.43초가 걸렸다. [배포본 시험](../../tests/client/query-sdk.mjs)에서 임시 UI 파일에 오용 9개를 쓰기 시작한 시점부터 TypeScript 종료까지 첫 실행 1.67초, 조회 메서드만 패널에 넘긴 후 재실행 0.62초였다. 두 측정에는 압축 해제와 브라우저 실행을 포함하지 않았다. 실행 부하가 달라 두 값으로 코드 변경 효과를 판단할 수 없다.
- 기존 컨트롤러의 함수 참조를 그대로 쓴다. 화면을 열 때 추가 이력 조회는 0건, 두 계정의 세 화면에서 한 번씩 요청한 뒤 GET 3건, 저장된 주문은 기존 1건이었다. [포트 시험](../../tests/client/query-readers.test.mjs)에서 조회 성공·통신 실패·취소 중 공유 알림은 0회였다.
- 동일한 Worker와 빌드 설정에서 기준 커밋의 `contracts.mts`와 `readers.mts`만 메모리에서 교체했다. SDK 진입점과 정적 import를 파일별 gzip 6으로 압축한 합이 10,457바이트에서 10,556바이트로 늘었다. 전체 UI JS 33개 합은 145,989바이트에서 146,087바이트로 늘었다. 실제 네트워크 전송량과 AI 토큰 비용은 측정하지 않았다.

타입 검사는 전달된 값의 정적 타입만 안다. 외부 입력을 넓은 타입으로 먼저 지우면 추가 필드를 찾을 수 없다. 문자열인 커서의 실제 형식, 현재 계정의 권한과 구간 유효성은 Rust와 Go가 검사한다. UI에서 커서를 직접 조립하거나 별도의 검증 규칙을 만들지 않는다.
