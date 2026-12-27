# 한 기능을 만들고 연결하기

> 브라우저 제품의 기본 경로와 짧은 검증 순서는 [클라이언트 실행 구조](client.ko.md)를 먼저 본다.

## 1. 먼저 작은 사례로 확인한다

```sh
./kkwari context edition --case quote
./kkwari check edition --brief
./kkwari local edition run edition.quote '{"copies":101,"inks":2}'
```

[견적 모듈](../engine/features/edition)은 완성된 로컬 예제다. `context`는 계약과 Rust 진입 파일, 선택한 사례 한 개와 해당 기능에 있는 `rules.rs` 및 고정 응답 파일을 담은 JSON을 출력한다. `files`와 `cases`는 같은 폴더에서 더 읽을 수 있는 자료다. 예를 들어 예약 응답의 유효성 규칙은 `booking/fact.rs`에 있다. 응답 형식이나 모의 환경을 변경할 때에만 관련 파일을 더 연다.

```json
{
  "phase": "quoted",
  "actions": ["edition.quote"],
  "quote": {"copies":101,"inks":2,"sheets":61,"impressions":122,"totalKrw":15760}
}
```

지금은 이전 견적이 없어 `edition.undo`가 없다. 한 프로세스에서 두 번 견적을 구하면 실제로 취소할 수 있다.

```sh
./kkwari local edition batch <<'INPUT'
{"action":"edition.quote","input":{"copies":101,"inks":2}}
{"action":"edition.quote","input":{"copies":75,"inks":3}}
{"action":"edition.undo"}
INPUT
```

순서대로 15,760원, 19,600원, 15,760원이다. 로컬 작업에 네트워크 요청이 생기면 검사가 실패한다.

표시와 권한을 고칠 때는 `./kkwari context press --view --case read`로 작은 원문을 읽는다. `validated: false`는 컴파일하기 전의 원문임을 뜻한다. `./kkwari view press --describe --case read`는 빌드한 선언과 별도로 쓴 기대값을 함께 보여 준다. 전체 원본은 [표시 정책 인수 사례](../tests/controller)와 기능의 `views.json`에 있다. `./kkwari check press --brief`는 해당 업무와 권한 사례를, `./kkwari view press --check`는 웹 연결부·CLI·MCP의 일치 여부까지 검사한다.

`./kkwari check --brief`는 발행 자료가 있는 프로젝트에서 사례를 실행하기 전에 모든 발행 참조를 Rust로 검사한다. `./kkwari check --json`의 `publication`에 모듈·조회·버전·열·페이지가 나온다. 기능 단독 검사에서는 해당 기능과 직접 가져오는 규칙만 빌드한다. 발행 자료는 읽지 않는다. 실제 렌더링과 원천 조회는 `./kkwari docs check --brief`로 확인한다.

## 2. 새 기능을 생성한다

```sh
./kkwari new tally
./kkwari context tally
./kkwari check tally --brief
./kkwari local tally run tally.add '{"amount":4}'
```

`engine/features/tally`에 계약, 구현, 정상과 거부 사례, 화면의 기대값을 담은 `views.json`이 생긴다. 같은 이름은 덮어쓰지 않는다. 전체 빌드 뒤 `/?example=tally`로 들어가면 기본 폼도 쓸 수 있다. 생성물은 `target`과 `dist`에 둔다. 커널, CLI, MCP, 화면에 등록할 파일은 없다.

새 요구사항을 받으면 기대값과 그 이유를 먼저 남긴다. 예를 들어 누적 상한을 넘긴 명령은 `INVALID_INPUT`으로 거부하고 기존 합계를 유지해야 한다. [거부 예제](../scripts/template/cases/reject.json)에서 먼저 기대값을 고정한 다음 [핸들러](../scripts/template/mod.rs)를 고친다.

| 파일 | 작성하는 내용 | 검사하는 내용 |
| --- | --- | --- |
| `contract.json` | 버전, 상태 간 허용 경로, 입력, 요청 인자, 권한, 업무 결과와 노출 규칙 | 중복 이름, 호환성, 값 범위, 쓰기 권한, 조회 관계, 필수 출력 |
| `mod.rs` | `State`, `Handler`의 `dispatch`·`view`, API가 있으면 `settle` | 생성된 Rust 열거형과 구조체, 누락된 구현, 전이와 요청 규칙 |
| `cases/*.json` | 초기 조건, 입력, 실패 조건, 예상 전이·외부 요청·결과 | 모든 문서의 타입을 먼저 검사하고 첫 불일치 위치를 보고 |
| `views.json` | 기존 사례와 단계, 작업 범위·권한, 볼 수 있는 열과 명령의 기대 목록 | 잘못된 권한, 노출 누락·초과, 입력 타입, 이전 단계에서의 거절 |
| `fixture.json` 또는 `fixture.mjs` | API가 있을 때 조회 자료 또는 상태를 가진 로컬 서비스 대역 | Rust가 고정 자료·설정·요청을 검증하고 엔진이 응답을 검사한다. |
| `tests/acceptance/<id>/*.json` | 구현 폴더 밖에서 준비한 정답 | 해당 기능의 기본 검사와 전체 검사에 자동 포함 |
| `engine/published/<id>.json` | 이미 채택한 계약의 기준본 | 버전 후퇴와 같은 버전의 표면 변경 거부 |

### 외부 조회 기능을 생성한다

```sh
./kkwari new stock --api
./kkwari context stock --case read
./kkwari check stock --brief
./kkwari local stock run stock.read '{"itemId":"ink"}'
```

마지막 명령의 `stockItem.available`은 42다. 새 폴더에 파일 여섯 개가 생긴다. `context`에는 거부 예제를 제외한 다섯 파일이 들어간다. [조회 템플릿](../scripts/template-api)은 요청의 `itemId`와 응답의 `itemId`가 같은지 직접 판단한다. 필드 타입 검사는 생성된 Rust 코드가 맡는다.

`fixture.json`은 `action`과 `input`이 일치하는 요청에 `data`를 반환하는 배열이다. 조회 전용이고 별도 초기값·통계가 없을 때 1~256개를 쓸 수 있다. 중복 요청, 알 수 없는 키, `"42"` 같은 타입 오류는 실행 전에 거부한다. 제출이나 상태 변화가 필요하면 [투표 서비스 대역](../engine/features/vote/fixture.mjs)처럼 `fixture.mjs`를 사용한다. 한 기능에 두 형식을 함께 둘 수 없다. 두 형식 모두 브라우저 패키지에서 제외된다.

상태가 있는 서비스는 `createService(options)`를 내보낸다. 반환 객체는 `handle(principal, request)`, `stats()`, `revoke(user)`를 제공한다. `fixture.clock: true`인 모듈은 `advance(ms)`로 시간 사건을 받고, `fixture.compete`에 쓰기 명령 ID를 나열한 모듈은 `compete(principal, request)`로 경합을 재현한다. 응답 유실은 [공통 라우터](../backend/router.mjs)가 서비스의 쓰기 처리 뒤에 적용한다. 모의 실패는 `{kind:"failure",code:"TRANSPORT"}`처럼 명시적으로 돌려준다. 모의 서비스가 예외를 던지면 `FIXTURE_FAILED`로 실패한다.

### 기존 규칙 조합

[press 계약](../engine/features/press/contract.json)의 `imports`가 두 모듈을 선언한다. [구현](../engine/features/press/mod.rs)에서는 `linked::edition`과 `linked::supply`를 사용한다. 가져오는 코드는 각 기능의 `rules.rs`다. 다른 실행의 상태, 명령 권한, API 연결은 공유하지 않는다. 공용 규칙을 수정했다면 해당 기능, 소비하는 기능, 전체 순서로 검사한다. [실제 변경 순서](studio.ko.md#기능을-수정하는-순서)를 참고한다.

### 계약 규칙

- 모듈 이름은 소문자로 시작하는 영소문자와 숫자 32자 이내다. 공개 명령은 `namespace.command`, 명령 식별자는 `PascalCase`, 필드는 `lowerCamelCase`를 쓴다. 명령명과 최상위 결과·모의 데이터 필드명은 전체 카탈로그에서 충돌할 수 없다.
- `edges`에 `blank`에서 출발하는 전이, `commands[].from`에 명령을 받을 수 있는 단계를 선언한다. `required`는 해당 단계에서 반드시 채워야 할 업무 데이터다. `allows`는 현재 업무 상태에 따라 허용 목록을 더 좁힌다.
- 기본 타입은 `bool`, `id`, `text:N`, 정수 범위 `[최소,최대]`다. `id`는 영문자, 숫자, `_`, `-` 1~64자다. 프로토콜 1은 0 이상 9,007,199,254,740,991 이하의 정수 범위를 표현한다. 임의 정밀도 금액, 부동소수점, 임의 JSON 형태의 명령 입력은 지원하지 않는다.
- `types`로 중첩 레코드, `enums`로 열거형을 선언한다. `{"items":"Offer","max":64}`는 `Offer`가 0~64개인 배열이다. 상한은 1~256 중에서 정한다. 레코드 참조 깊이 4단계와 전개 필드 512개를 넘거나 순환하는 선언은 거부한다. 구조체 내부와 서비스 요청에서 선택 필드는 이름 뒤에 `?`를 붙인다. 명령 입력은 모두 필수다. 누락과 `null`은 구별한다. HTML은 이름·값 쌍을 `dispatchForm`으로 전달한다. 정수는 `"2"`처럼 표준 십진 문자열로 전달한다. `"02"`와 `"2.0"`은 거부한다. 체크박스는 `checked`의 불리언을 보낸다. JSON 명령의 정수는 항상 숫자 타입이다.
- `output`은 업무 결과다. `internal`은 호스트 내부용이다. `review`는 검토 범위에서만 사용할 수 있는 자료다. 현재 작업에서 보여 줄 수 있는 열을 `view.columns`에 쓰고 나머지를 `view.omit`으로 분류한다. 각 열에 필드 경로, `grant`, 단위, 한국어와 영어 표기를 적는다. `review`의 열에는 검토 범위 외에 명시적 권한이 하나 더 필요하다. `public` 권한의 열도 실제 발행에는 조회·페이지 검사가 필요하다. 원래 값의 민감도는 사람이 따로 검토한다.
- `view.grants`에 작업별 권한 이름을 선언한다. 공개 명령에는 개별 권한을 붙이지 않는다. 나머지 명령에는 `grant`가 필요하다. 사용자 ID, 역할, 요청 식별자, 읽을 열은 UI 명령 입력에서 받지 않는다. 변경에 반응하는 모듈은 `view.watch`와 Rust의 `expire`를 함께 정의한다. [인쇄 예](../engine/features/press/contract.json)는 가격 변경 시 확정 전 견적을 무효화한다.
- `local`에는 요청이 없다. `read`와 `write`에는 `request`와 `reply`가 모두 필요하다. 입력과 요청의 각 필드는 기본 타입이다. 응답과 업무 결과는 레코드와 목록을 포함할 수 있다. 쓰기는 `recover`에 같은 기능의 읽기 명령 식별자를 선언한다. 먼저 읽어야 하는 경우에만 `before`를 쓴다. 읽기 권한은 원래 쓰기 권한을 포함해야 한다.
- [투표 계약](../engine/features/vote/contract.json) 버전 5처럼 `commands[].reply`에 `types`의 레코드 이름을 쓴다. 컴파일러가 명령별 `Reply`와 검사 코드를 생성한다. [핸들러](../engine/features/vote/mod.rs)의 `settle`은 `Result<Reply, Problem>`을 받고 `matches`에서 후보·요청 ID·버전·한도 관계를 확인한다. 응답만 받지 못한 쓰기는 자동으로 재제출하지 않는다.
- [예약 계약](../engine/features/booking/contract.json) 버전 4의 `Fact`는 `Workshop`과 선택적인 `Operation`을 가진다. [`valid_for`](../engine/features/booking/fact.rs)는 동일 요청 여부, 버전, 만료와 권한의 관계를 검증한다. 레코드에 배열을 대신 넣거나 알 수 없는 필드를 넣으면 [Rust 디코더](../engine/src/codec.rs)가 거부한다.
- [가격 비교](../engine/features/supply/contract.json)는 `Page.offers`에서 단가·배송비·재고를 받고 `Comparison.choices`에 판매처·총액만 내보낸다. [규칙](../engine/features/supply/mod.rs)에는 수량 변경, 재고 필터와 정렬을 두고 [HTML](../examples/index.html)에는 금액·판매처 표시와 입력만 둔다.

기준 계약이 있을 때 설명과 모의 환경을 제외한 같은 버전의 변경은 실패한다. 버전을 높인 뒤에도 동작 호환성은 인수 테스트로 확인한다. 검토가 끝난 계약만 기준본으로 명시적으로 옮긴다. 새 기능에 기준본이 생기기 전에는 버전 비교가 없다.

명령 입력이 몇 가지 문자열만 받는다면 `enums`에 허용 값을 선언하고 입력 속성에 해당 이름을 쓴다. [수량 조절](../engine/features/market/contract.json)의 `Adjustment`가 예다. Rust의 입력 검사와 명령 타입, 폼·시나리오·스트림 검증, 화면의 입력 스키마가 같은 선언을 따른다. 상품별 수량 한도처럼 현재 값에 달린 거절은 Rust 업무 규칙에서 판정한다. [입력 시험](../tests/input.test.mjs)은 잘못된 선택지가 뒤에 있어도 시나리오 실행 전에 정확한 필드 경로와 함께 거부되는지 확인한다.

## 3. 구현과 별도로 정답을 고정한다

[인수 사례](../tests/acceptance/vote/one-left.json)에서는 한 표를 이미 사용한 회원을 가정한다. 다음 제출의 응답이 사라져도 남은 횟수는 1이고 같은 제출을 다시 받을 수 없다. 읽기만으로 횟수가 줄어서는 안 된다.

- `expect.phases`와 `expect.effects`는 순서와 횟수를 정확히 비교한다. `expect.requests`는 요청별 동작, 인자, `afterMs`까지 비교한다. `forbid`로 금지한 외부 동작도 명시할 수 있다.
- `steps[i].expect`는 그 명령이 끝난 시점의 공통 결과 전체다. `expect`의 다른 최상위 결과 필드는 지정한 항목만 비교한다. `actionHistory`는 모든 단계의 허용 행동을 비교한다.
- `steps[i].reject`에는 `NOT_ALLOWED` 또는 `INVALID_INPUT`을 쓴다. 거부 뒤 같은 스냅숏을 유지해야 한다. 잘못된 타입을 가진 입력은 문서 단계에서 거부한다. 의도적으로 깨진 서비스 응답은 `faults.malformed`를 쓴다.
- `faults`의 `drop`, `compete`, `offline`, `malformed`, `revoke`는 불리언이다. `elapseMs`는 0~86,400,000 정수다. 웹 실험은 `drop`과 `compete`만 노출한다. `initial`의 업무별 값과 집계 결과는 계약의 `fixture`가 정한다.
- `drop:true`는 쓰기 명령에서만 쓴다. 같은 단계에 `offline:true`, `malformed:true`, `revoke:true`를 섞지 않는다. 해당 업무에 없는 초기 설정이나 지원하지 않는 모의 사건은 `UNUSED_SETTING`으로 거부한다. 검사기는 실제 쓰기 요청, 같은 티켓의 전송 실패, 이어지는 자동 조회까지 확인한다. 쓰기가 실행되지 않거나 나중에 수동 조회만 한 사례는 `UNEXERCISED_RECOVERY`로 실패한다.
- 한 문서는 하나의 독립 실행이다. 기본 검사에서는 기능별로 두 개 이상의 사례, 거부 또는 실패, 각 명령의 수락을 요구한다. 각 공개 결과의 값, 외부 요청별 인자와 지연, 쓰기별 응답 유실 후 자동 조회가 각각 최소 한 사례에 있어야 한다. `--case`는 한 예제를 빠르게 고칠 때 쓰며 전체 예제 범위와 별도 인수 사례는 검사하지 않는다.
- [검토 목록](../tests/fixtures/reviewed.json)에 등록된 인수 사례는 Rust가 정규화한 입력과 기대값의 해시를 고정했다. 변경되거나 삭제되면 기본 `check`와 `pack`에서 `ORACLE_CHANGED`로 중단한다. 목록 자체의 수정까지 막는 장치는 아니다. 정책을 바꾸면 영향 범위와 바뀔 기대값을 사람이 검토하고 목록 변경을 함께 검토한다.

```sh
./kkwari check vote --case lost --brief
./kkwari local vote verify acceptance/vote/one-left --json
./kkwari check vote --json
./kkwari check --brief
```

별도 평가 폴더가 있다면 `./kkwari check vote --against /path/to/cases --brief`로 그 폴더의 JSON 사례도 실행한다. 독립 사례는 기능 자체의 필수 예제 수를 대신 채우지 않는다. 출력이 길면 `--brief`로 시작하고 세부 근거가 필요하면 `--json`을 사용한다. `./kkwari local vote replay lost --trace`로 정확한 사건 순서를 볼 수 있다.

### 오류를 재현한다

```sh
node -e 'const s=require("./scenarios/lost-reply.json"); s.steps[2].faults.drop="false"; console.log(JSON.stringify(s))' | ./kkwari verify - --json
```

종료 코드 1, 비교와 외부 요청은 각각 0회다.

```json
{"ok":false,"cases":0,"runs":0,"effects":0,"error":{"code":"INVALID_TYPE","path":"$.steps[2].faults.drop","expected":"boolean","actual":"string"}}
```

## 4. 한 기능을 다른 UI에 연결한다

새 UI는 패키지의 `openView`로 연결한다. 신뢰하는 호스트가 모듈과 업무 목적에 맞는 권한을 정한다. 아래 예제에서는 투표 후보 선택을 허용한다. 브라우저에 주는 권한 정보와 Wasm 파일은 서버가 사용자를 인증하는 수단이 될 수 없다. 이 연결은 공개 가능한 예제 데이터를 전제로 한다. [React 예제](../examples/readers/ReactFacts.jsx)는 [useSyncExternalStore](https://react.dev/reference/react/useSyncExternalStore)로 구독한다. [Vue 예제](../examples/readers/VueFacts.mjs)는 같은 결과를 [shallowRef](https://vuejs.org/api/reactivity-advanced.html#shallowref)에 담고 변경 시 교체한다. 예전 `open`과 `externalStore(session)`은 [Studio](studio.ko.md)와 신뢰 환경용 호환 경로에 남아 있다.

```sh
./kkwari pack edition
./kkwari pack vote
```

`dist/packages/<id>/current.json`에 마지막 검증의 경로가 있다. 내용 해시 폴더 전체를 정적 파일 경로에 놓는다. 기본 브라우저 연결은 Worker와 Wasm을 쓰고, 호스트는 네트워크와 인증을 연결한다. HTTPS 또는 루프백 주소에서 실행한다. `npm run examples`는 여섯 모듈을 각각 검사하고 [가격 비교](../examples/index.html)와 [인쇄 견적](../examples/quote.html)을 함께 묶는다. 출력된 명령으로 정적 서버를 시작하면 된다. `dist/examples/current.json`에도 경로와 실행 명령이 있다.

```js
import { openView } from './vote/index.mjs'

const { controller, close } = await openView({
  scope: 'propose',
  grants: ['owner'],
  perform: async ({ action, input }, signal) => {
    const response = await fetch('/client-effects', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action, input }),
      signal,
      redirect: 'error',
    })
    if (response.status === 403) return { kind: 'failure', code: 'FORBIDDEN' }
    if (!response.ok) return { kind: 'failure', code: 'TRANSPORT' }
    return new Uint8Array(await response.arrayBuffer())
  },
})
function draw() {
  render(controller.getSnapshot(), (offer, input) => controller.send(offer, input))
}
const stop = controller.subscribe(draw)
draw()
// 화면을 닫을 때 stop()을, 호스트에서 작업을 끝낼 때 await close()를 호출한다.
```

위의 `/client-effects`와 `render`는 애플리케이션이 제공하는 예시다. 기존 API 주소와 인증을 호스트에 연결하고 응답을 `{kind:"fact",api:1,data:…}` 또는 `{kind:"failure",code:…}` 형태로 맞춘다. 응답 바이트를 그대로 넘기면 중복 키와 숫자의 원래 표기를 보존한다. 이미 JavaScript 객체로 파싱하면서 사라진 정보는 복구할 수 없다. 서비스 관측 한 건은 120 KiB 이하로 제한한다. 요청이 거부되거나 응답이 너무 크면 호스트는 그 사실을 엔진에 전한다. 네트워크 타임아웃과 취소 신호 처리는 연결부의 책임이다. `httpEffects`는 고정 URL에 `{request:{action,input}}`을 보내고 기본 5초 제한과 응답 크기 검사를 적용하는 내장 예제다.

화면에는 `controller`만 전달한다. 지연된 클릭과 모달 승인은 표시 당시의 `offer` 객체를 보낸다. 새 상태의 명령을 이름으로 다시 찾아 과거 승인을 적용하면 안 된다. `stop()`은 구독만 종료한다. `close()`와 권한 철회, 데이터 변경 통지는 호스트가 담당한다. HTML 폼에서 `controller.send(offer, new FormData(form))`을 쓰면 Rust가 입력을 해석한다. 서버가 맡아야 하는 자료를 브라우저에 보낼 수 없다면 [서버 호스트](../server/views.mjs)와 [원격 연결](../adapters/remote-view.mjs)을 사용한다.

### 길이가 다른 목록을 한 번에 전달한다

[스토어 계약](../engine/features/market/contract.json)의 `view.groups`에 `storefront.products`와 `storefront.orders`를 등록한다. 각 열은 `storefront.products[].unitKrw`처럼 전체 경로와 개별 권한, 단위, 두 언어의 이름을 가진다. Rust는 한 행에 합계와 두 배열을 함께 넣는다. 목록에 허용된 열이 하나도 없으면 그 목록 이름과 길이도 내보내지 않는다. 서로 다른 두 배열을 인덱스로 짝짓지 않는다. 배열 속의 배열은 지원하지 않는다.

- `columns`의 단위가 `rows`이면 해당 열의 `columns`를 따라 자식 행을 읽는다. [두 표시 예제](../examples/readers/fields.mjs)는 목록을 펼쳤을 때만 각 행을 구성한다.
- `unixSeconds`는 0부터 253402300799까지의 범위 안에서 선언한 정수다. 시각의 표시는 UI가 맡는다. 시간에 따른 주문 상태 전이는 Go가 제공하는 외부 사건이다.
- `./kkwari view market --check`는 모듈의 공개 열과 동작을 검사한다. `npm run verify:live`는 같은 데이터를 React 목록과 Vue 표에 넣고 원본 셀과 비교한다. 실제 배치와 재현은 [Folio 실행 안내](folio.ko.md)에 있다.

## 5. 같은 컨트롤러를 CLI와 AI 도구에서 사용한다

```sh
./kkwari view press --scope review --grant owner
./kkwari view press --scope review --grant owner --mcp
```

첫 번째는 한 줄 JSON을 주고받는 로컬 대역이다. 실행 직후 받은 `revision`과 `actions` 안의 이름을 다음 명령에 쓴다. 예를 들어 `{"revision":"받은 값","action":"press.estimate","input":{"copies":201,"inks":2}}`을 한 줄로 보낸다. 기준 버전과 명령은 응답마다 새로 읽는다. 두 번째는 [MCP 연결부](../adapters/intents.mjs)로 `view_get`과 `view_send`를 사용한다. 수신한 도구 목록에 개인 자료를 보관하지 않는다. 이 예제의 인수로 지정하는 권한은 로컬 테스트용이다. 실제 사용 시 인증된 호스트가 `controllerRpc(controller)`에 이미 권한을 한정한 컨트롤러를 준다. 쓰기는 사용자 의사를 확인한 뒤 호출한다.

### 기존 실험실과의 호환

아래는 기존 명령과 추적 기록을 재현하는 예다. 원시 업무 출력에는 인터넷에 공개할 수 없는 값이 포함될 수 있다.

`./kkwari local vote tools`로 노출할 도구와 공개 결과 스키마를 확인한다. MCP 클라이언트가 실행할 명령은 저장소의 `kkwari` 경로, 인자는 `["local","vote","mcp"]`다. 표준 입출력은 한 줄에 JSON-RPC 메시지 하나를 사용한다. `initialize` → `notifications/initialized` → `tools/list` → `tools/call` 순서다.

기존 `local … mcp`의 stdio 진입점은 `propose` 범위의 도구만 제공한다. 실험실의 `review` 역할과 오프라인 여섯 경로 검사는 권한이 같을 때의 실행 비교를 위한 모의 조건이다. 화면의 AI 도구 실행 버튼은 같은 도구를 직접 호출하며 유료 모델을 호출하지 않는다.

```sh
./kkwari tools --module vote
./kkwari run workshop.read '{"workshopId":"ws-7"}' --server http://127.0.0.1:4173
printf '%s\n' '{"action":"edition.quote","input":{"copies":101,"inks":2}}' | python3 examples/captions.py
```
