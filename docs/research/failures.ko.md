# 시험이 통과해도 놓치기 쉬운 오류 네 가지

[English](failures.md) · [설계 원칙](../principles.ko.md)

자동화 도구가 앱의 응답을 보고 다음 행동을 고르려면 그 응답이 무엇을 보장하는지 알아야 합니다.

서버가 주문을 저장한 직후 연결이 끊겼습니다. 다시 연결했을 때 최근 주문 목록에 그 주문이 없습니다. 모든 화면에 같은 목록이 보이고 엔진 시험도 통과했습니다. 이때 앱이 주문을 자동으로 다시 보내도 될까요?

이때 필요한 정보는 **처음 보낸 요청의 키로 서버에 조회한 결과**입니다. 여러 화면이 같은 값을 보여 줘도 그 값이 방금 한 주문의 결과인지는 알 수 없습니다. 나머지 세 사례에서는 구독 중 놓친 권한 철회, 잘못된 시험 입력, 엔진과 다른 화면 값을 어떻게 찾아냈는지 살펴봅니다.

## 재현 환경

아래 명령은 전체 개발 저장소(`f971e88`)의 루트에서 실행했습니다. Node.js 24 이상, Go 1.23 이상과 Rust를 설치한 뒤 `rustup target add wasm32-unknown-unknown`과 `npm ci`를 먼저 실행합니다. 첫 세 사례는 화면 없이 확인할 수 있습니다. 네 번째 사례는 [설치본 시험 환경](../framework/README.ko.md)을 준비해 실제 Chromium에서도 확인했습니다. 커밋 간 차이를 비교할 때만 Git 이력이 필요합니다.

## 1. 최근 목록에서 사라진 주문

최신 행을 읽으면 직전에 제출한 명령이 성공했는지 알 수 있다고 가정했습니다. 회신이 도착하기 전에 화면 값이 바뀌거나 저장한 주문이 최근 목록에서 밀려나면 어떻게 될까요?

```sh
node --test tests/client/completion.test.mjs
npm run build && node docs/client/controller-probe.mjs
```

- [지연 회신 시험](../../tests/client/completion.test.mjs)에서는 장바구니 합계가 56,000원으로 바뀐 뒤에야 앞선 수량 변경의 회신이 도착했습니다. 회신에는 31,000원이 적혀 있었습니다. `confirmed(receipt)`는 `true`, `isCurrent(receipt)`는 `false`였습니다. 앞선 변경은 성공했지만 그 회신으로 화면을 갱신하면 합계가 31,000원으로 되돌아갑니다.
- [Wasm과 Go를 연결한 시험](../client/controller-probe.mjs)에서는 회신으로 받은 주문 번호 31개가 Go에 저장된 번호와 순서까지 일치했습니다. 그런데 새 컨트롤러가 처음 반환한 `orders`에는 최근 30개만 있었습니다. 서버가 저장한 첫 주문은 목록에서 빠져 있었습니다.

이전 Rust 코드는 주문 결과를 확인할 때 최근 목록에서 해당 주문을 찾았습니다. 목록을 늘려도 연결이 더 오래 끊기면 같은 문제가 생깁니다. 같은 금액으로 여러 번 주문할 수도 있어 [가격만으로는 주문을 구별할 수 없습니다](../../tests/client/order-observations.test.mjs).

`33dc298`부터 [Go](../../backend/folio/market.go)는 원래 요청으로 확정한 주문을 `confirmed` 필드에 따로 보냅니다. [Rust](../../engine/features/market/mod.rs)는 주문 번호와 목록이 일관되는지, 금액과 수량이 검토한 값과 맞는지 확인합니다. `9dc7aac`에서는 [컨트롤러가 원래 제출의 완료를 확인할 때](../../adapters/recovery.mjs) 같은 업무에서 허용한 결과 조회만 연결하도록 고쳤습니다.

```sh
node scripts/build.mjs
node --test --test-name-pattern='an old confirmed order' tests/folio/go-workflows.mjs
```

[네이티브 Rust와 Go를 연결한 회귀 시험](../../tests/folio/go-workflows.mjs)에서는 첫 주문의 응답과 첫 결과 조회의 응답을 모두 끊은 뒤 다른 주문 31건을 저장했습니다. 다음 `market.status` 조회에서 첫 주문 번호가 돌아왔습니다. 주문 요청과 저장은 각각 32건으로, 첫 주문을 다시 보내지 않고 결과를 확인했습니다.

### 최신값 구독과 사건 기록

앞의 Wasm 시험에서 `watch`가 관찰한 합계는 0원 → 31,000원 → 56,000원이었습니다. [`changes()`](../../runtime/controller.mjs)는 아직 읽지 않은 값 중 최신 하나만 남깁니다. 이 때문에 느린 구독자는 0원 다음에 바로 56,000원을 읽었습니다. [주문 이력 조회](../client/order-history.ko.md)로 오래된 주문도 찾을 수 있지만 각 주문의 단계는 조회 시점의 값입니다. 중간 전이를 모두 재현하려면 바뀔 때마다 별도로 기록해야 합니다.

## 2. 구독 등록 중에 놓친 권한 철회

권한과 갱신 내용이 같다면 구독을 어떤 순서로 연결해도 처음 읽는 값과 권한 철회 결과가 같아야 합니다. [등록 순서 시험](../../tests/client/owned-lifetime.test.mjs)에서는 `hook.subscribe`가 등록 도중 다른 업무의 값을 바꾸거나 권한을 철회하도록 했습니다.

```sh
node --test tests/client/owned-lifetime.test.mjs
node experiments/ownership/verify.mjs
```

수정 전 동작을 확인하기 위해 `26620bd`의 별도 사본을 준비했습니다. 여기에 다음 커밋 `7bc8499`의 `tests/client/owned-lifetime.test.mjs`를 같은 경로로 복사하고 등록과 종료 사례를 실행했습니다.

| 상황 | `26620bd`에서 관찰한 결과 | `7bc8499`와 `f971e88`에서 확인한 결과 |
| --- | --- | --- |
| 구독 등록 중 장바구니 갱신 | 첫 값이 31,000원에 머묾 | 첫 값과 현재 값 모두 56,000원 |
| `shop → hook → feed` 순서로 등록 중 `feed` 권한 철회 | `openApp`이 성공함 | `FORBIDDEN`으로 앱 열기 거부 |
| 종료 콜백이 보관해 둔 `shop`을 통해 제출 | `market.adjust`가 전송 함수에 도달함 | 자식 컨트롤러의 행과 동작이 비고 전송 0건 |

문제는 값을 먼저 읽고 나중에 구독하는 사이에 갱신이 일어날 수 있다는 점이었습니다. 등록 순서를 고정해도 다른 업무가 갱신을 일으키면 같은 틈이 생깁니다. 종료할 때도 업무를 하나씩 비우고 곧바로 알리면 콜백이 아직 살아 있는 다른 업무에 접근할 수 있었습니다.

수정한 [컨트롤러](../../runtime/controller.mjs)는 각 업무의 구독 등록을 마치는 대로 값을 다시 읽습니다. 먼저 등록한 업무는 그동안에도 변경 알림을 받습니다. [앱](../../runtime/app.mjs)은 종료를 알리기 전에 함께 관리하는 모든 업무에서 읽기와 제출을 막습니다.

[등록과 종료 순서를 바꿔 가며 실행한 시험](../../experiments/ownership/verify.mjs)에서 `sends`는 0이었습니다. 이 수치는 메모리 안에서 전송을 시도한 횟수입니다. 권한 철회가 도착하기 전에 이미 보낸 요청이 저장됐는지는 서버에서 확인해야 합니다.

## 3. 응답 유실로 해석된 문자열 `"false"`

실행 경로마다 결과가 일치하면 시험 입력도 올바르게 해석했다고 볼 수 있을까요? [당시 기록](../engine-goals.ko.md)에 따르면 [응답 유실 사례](../../scenarios/lost-reply.json)의 `drop`에 문자열 `"false"`나 숫자 `1`을 넣어도 응답이 유실됐고 여섯 비교가 모두 통과했습니다. JavaScript 조건식에서는 두 값 모두 참입니다. 모든 경로가 같은 모의 설정을 잘못 해석하고 있었습니다.

가장 오래된 보관 커밋 `c486a7d`에는 이미 잘못된 값을 거부하는 시험이 있습니다. 수정 전 동작은 당시 기록으로만 확인했습니다.

```sh
node -e 'const s = require("./scenarios/lost-reply.json")
s.steps[2].faults.drop = "false"
console.log(JSON.stringify(s))' | ./kkwari local booking verify - --json
```

위 명령에서 `drop` 값만 바꾸면 `f971e88`에서 실패한 단계를 구분할 수 있습니다.

| `drop` 값 | 실행 결과 |
| --- | --- |
| 문자열 `"false"` | 실행 전에 `$.steps[2].faults.drop`에서 `INVALID_TYPE`으로 거부합니다. 기대 타입은 `boolean`, 실제 타입은 `string`입니다. `runs`와 `effects`는 모두 0이고 종료 코드는 1입니다. |
| 불리언 `false` | 실행이 시작되고 응답이 정상 도착해 `reservation.status` 조회를 건너뜁니다. 유실을 기대한 사례와 결과가 달라 종료 코드 1로 끝납니다. |
| 원래 값 `true` | `reservation.confirm`을 한 번 보낸 뒤 `reservation.status`로 확인해 통과합니다. |

`drop === true`만 검사하면 잘못된 값이 들어와도 정상 응답으로 처리됩니다. [Rust 시나리오 검증기](../../engine/src/guard/scenario.rs)는 실행 전에 모의 설정 전체의 타입과 허용 조합을 검사합니다. 타입이 올바르더라도 업무 결과는 독립된 기대값과 대조해야 합니다.

1절의 `node scripts/build.mjs` 실행 후 `node --test tests/input.test.mjs`로 [입력 회귀 시험](../../tests/input.test.mjs)을 실행할 수 있습니다. 이 시험은 값이 빠진 경우와 잘못된 값이 들어온 경우를 구분하고, 불리언 `false`는 정상 응답을 기대하는 사례에서도 확인합니다.

## 4. 엔진 값 1과 화면에 표시된 2

모든 화면이 같은 엔진 값을 받더라도 표시하는 과정에서 값이 달라질 수 있습니다. 검사 도구가 이 차이를 잡아내는지 확인하기 위해 `examples/renderers`를 복사한 임시 앱의 `views.mjs`에만 의도적으로 오류를 넣었습니다.

```sh
node --test packages/kkwari/test/rendered-view.test.mjs
npm run test:framework:web
```

첫 명령은 [비교 함수](../../packages/kkwari/test/rendered-view.test.mjs)를 검사합니다. 컨트롤러와 모든 화면이 똑같이 틀린 경우에도 오류를 찾아야 합니다. 화면마다 문구는 달라도 되지만 허용되지 않은 동작의 버튼이 활성화되면 실패해야 합니다.

두 번째 명령은 설치본을 Chromium에서 실행합니다. [시험용 사본](../../scripts/framework/web.mjs)의 DOM 출력 코드에서만 값에 1을 더했습니다. Wasm 파일의 해시는 그대로였습니다. React에서 더하기 버튼을 한 번 누르자 컨트롤러의 `meterCount`는 1인데 DOM 문구는 `"2"`였습니다. [설치본 시험](../../packages/kkwari/test/renderers.mjs)은 `caught`에 `step: "React add"`, `layer: "DOM"`, 기대 문구 `"1"`, 실제 문구 `"2"`를 기록했습니다. 정확히 이 차이를 검출해야 시험이 통과합니다.

화면끼리만 비교하면 같은 오류를 놓칠 수 있습니다. `2650c08`에서 추가한 [브라우저 검사](../../examples/renderers/test/browser.mjs)는 시나리오에 컨트롤러 행과 허용 동작, 화면별 문구와 버튼 상태를 따로 명시합니다. 브라우저에서 이 값들을 한 번에 읽고, 렌더링이 늦으면 정해진 시간 안에 다시 확인합니다. 오류를 넣지 않은 화면은 원래 값을 표시했습니다. 갱신 중 잠깐 보인 문구나 픽셀 배치, 모든 접근성 문제까지 판정할 수는 없습니다.

### 단가 편집기에서 사라진 입력

별도 실습 앱에서는 실제로 입력한 단가가 사라지는 문제가 있었습니다. 새 단가를 적고 **단가 변경**을 누르면 화면이 갱신될 때마다 폼을 새로 만들어 입력값과 포커스를 잃었습니다. 조회가 끝난 것만 보고 다음 변경을 허용하면 직전에 쓴 동작을 다시 사용할 수도 있었습니다.

`0669a60`에서 [폼을 그리는 코드](../../examples/readers/actions.mjs)를 고쳐 동작별 입력란을 유지하고 요청을 처리하는 동안 버튼을 잠갔습니다. [서비스](../../server/rates.mjs)는 저장을 확인한 뒤 다음 쓰기에 쓸 새 참조를 발급합니다. 편집 중인 값과 저장을 마친 단가를 구분하기 위해서입니다.

개발 저장소에서 `npm run build:tools` 후 `npm run test:controller`를 실행합니다. [브라우저 시험](../../tests/controller-browser.mjs)은 입력 노드가 그대로인지, 처리 중에 다시 보낼 수 없는지, React와 Vue에 단가가 어떤 순서로 나타났는지 확인합니다. `eb48054`에서 추가한 [관찰 기록](../../evidence/framework/v0.4/pricing-lab.json)에서는 단가를 1,000원 → 1,100원 → 1,000원으로 바꾸고 다시 조회해도 입력이 남았습니다. 공개 견적은 28,060원으로 돌아갔고 이미 저장한 영수증에는 28,360원이 그대로 남았습니다.
