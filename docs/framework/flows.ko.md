# 화면에서 한 업무 사용하기

[English](flows.md) · [앱 설치와 빌드](README.ko.md) · [로그인 업무 연결](../../packages/kkwari/HOST.ko.md)

`kkwari build`가 앱의 계약에서 `app.flows`와 타입을 생성합니다. 각 업무는 `Reader` 하나를 제공합니다. 앱을 문서에서 한 번 열고 React, Vue, DOM에 같은 Reader를 전달하세요. 어느 화면에서 실행해도 같은 컨트롤러와 Worker를 사용합니다.

## 화면에 표시한 동작 실행하기

`new meter`로 만든 카운터 화면입니다. 버튼을 그릴 때 받은 함수를 클릭 시 실행합니다. 버튼을 누르기 전에 다른 화면이 그 동작을 사용했다면 이전 함수는 `STALE_VIEW`로 거절됩니다.

```js
export function mountCounter(app, output, button) {
  const screen = app.flows.meter.attach()
  screen.watch((view) => {
    output.textContent = view?.row?.meterCount?.toString() ?? ''
    const add = view?.actions.add
    button.disabled = !add
    button.onclick = add ? () => add({ amount: 1 }).catch(error => {
      if (error.code !== 'STALE_VIEW') console.error(error)
    }) : null
  })
  return screen.detach
}
```

반환된 함수를 호출하면 이 화면의 구독과 동작이 함께 만료됩니다. `detach()`는 먼저 현재값과 초기값을 지우고, 구독자에게 `undefined`를 전달합니다. 이전에 보관한 함수는 `STALE_VIEW`로 거절합니다. 이미 접수한 쓰기는 계속 진행하며 다른 화면은 같은 앱을 사용합니다. 새로 붙일 때는 `attach()`로 새 화면을 만드세요.

앱 수명 동안 계속 쓰는 `app.flows.meter`는 별도로 유지됩니다. **공용 Reader의 구독 해제는 함수를 만료시키지 않습니다.** 화면 교체가 있다면 해당 화면에서 받는 동작을 모두 `attach()`의 반환값에서 읽으세요. React·Vue에서도 이 값을 구독 대상으로 넘길 수 있습니다.

다시 붙인 화면은 `watch` 첫 호출에서 현재값과 허용 동작을 함께 받습니다. 앱 종료나 권한 철회 후에는 모든 업무의 현재값과 초기값이 `undefined`입니다. 앱이 보관한 편집 초안도 지우세요.

| 화면에 필요한 정보 | 읽는 방법 |
| --- | --- |
| 첫 행 또는 전체 행 | `view.row`는 `view.rows[0]`입니다. 행이 없으면 `undefined`입니다. 두 경로의 행은 컨트롤러와 같은 읽기 전용 객체입니다. |
| 실행 가능한 동작 | `view.actions.add` 같은 값은 현재 허용될 때만 있는 함수입니다. `busy`가 참이면 실행할 동작이 없습니다. 함수의 `.action`은 전체 명령명이고 `.access`는 `local`, `read`, `write` 중 하나입니다. |
| 처리 상태 | `view.busy`, `view.revision`, 선택적인 `view.code`로 진행과 오류를 표시합니다. 동작을 허용할지는 엔진이 결정합니다. |
| 저장 결과 확인 | `view.recovery`는 현재 발행된 동작 중 계약의 `recover`로 선언한 빈 입력 조회가 하나일 때 그 함수입니다. 이름에 `status`가 들어가는지는 관계없습니다. |
| 다시 읽기 | `view.refresh`는 호스트가 지정한 `refresh` 동작이 실제 발행됐을 때 제공됩니다. 별도 지정이 없다면 빈 입력으로 가능한 `open` 조회를 사용합니다. 사용자가 값을 입력해야 하는 조회는 `actions`에서 선택합니다. |

함수에는 계약의 입력 객체나 `FormData`를 전달합니다. 필수 입력이 없으면 인자를 생략할 수 있습니다. Rust가 실제 입력을 검사합니다. 호출은 해당 제출의 `Promise<Receipt>`를 반환합니다. 호출 거절은 `catch`로, 업무 처리 중 오류는 `receipt.code`로 확인합니다. 이미 처리 중인 동작을 동일한 입력으로 다시 제출하면 `BUSY`입니다. 새 입력으로 바꿔 보내면 `STALE_VIEW`입니다.

## 응답을 잃은 초안 처리하기

아래 예제에서 게시 버튼은 `view.actions.publish`를, 결과 확인 버튼은 `view.recovery`를 사용합니다. 화면을 붙일 때 `AbortController`를 하나 만들고 해제할 때 `abort()`를 호출하세요. `draft.version`은 화면에서 초안을 편집할 때마다 올립니다.

```js
export async function publishDraft(app, publish, draft, signal) {
  if (signal.aborted) return
  const { version, body, sku } = draft
  const receipt = await publish({ body, sku })
  if (await app.confirmed(receipt, signal) && !signal.aborted && draft.version === version) {
    draft.clear()
  }
}
```

- 성공한 제출은 즉시 확인됩니다. 쓰기 응답과 엔진의 후속 조회를 모두 잃으면 원래 회신에 오류 코드가 남을 수 있습니다. 같은 업무가 그 쓰기의 결과 조회를 발행했다면 `app.confirmed`는 해당 조회의 성공을 기다립니다. 다른 화면에서 `view.recovery()`나 기존 `controller.send`로 결과를 확인해도 됩니다.
- `app.confirmed`가 직접 요청하는 일은 없습니다. 조회를 실행하지 않으면 대기가 계속될 수 있습니다. 확인이 끝나기 전에 화면 신호가 취소되거나 앱이 종료되면 `false`입니다. 취소한 화면의 대기만 끝나며 이미 보낸 쓰기는 계속 처리될 수 있습니다. `false`만으로 서버 저장 실패를 단정하거나 쓰기를 자동으로 재전송하지 마세요.
- 다른 업무의 성공, 화면의 값 변경, 연결 복구, 복사한 회신은 해당 제출을 확인하지 못합니다. 화면에는 항상 현재 Reader 값을 표시하세요. 회신이 여전히 현재 화면에 해당하는지는 `app.controller.isCurrent(receipt)`로 검사할 수 있습니다. 결과를 식별하고 검증하는 책임은 업무 모듈과 백엔드에 있습니다.

## 타입과 이름 규칙

생성한 `index.d.mts`에서 `Flow<'meter'>`, `Flows`, `Rows`, `Inputs`, `Receipt`를 가져올 수 있습니다. 계약과 호스트 권한 범위를 벗어난 행 및 동작은 생성 타입에서 제외됩니다. 역할에 따라 없을 수 있는 열과 모든 동작은 선택 항목입니다. 표시할 값이 늦게 준비되면 `watchLatest`를 사용하세요. `watch` 콜백은 동기식입니다.

`inventory.fetch`가 `depot` 모듈 소유라면 `app.flows.depot`에서 `view.actions.fetch`를 사용합니다. 같은 모듈에서 접미사가 겹치거나 접미사가 `then`, `toJSON`, `toString`, `valueOf`이면 `view.actions['inventory.fetch']`처럼 전체명을 사용합니다. 명령명은 권한 필터를 적용하기 전에 정합니다. 동작 맵은 프로토타입을 상속하지 않습니다.

다른 업무만 바뀌면 현재 화면 객체의 참조를 유지합니다. 같은 업무가 새 행을 보내면서 기존 동작을 그대로 유지한 경우 해당 함수 참조도 유지됩니다. `controller.getSnapshot()`과 기존 `send`를 함께 사용할 수 있습니다.

[독립 회귀 시험](../../packages/kkwari/test/flows.test.mjs) · [설치본 타입 시험](../../packages/kkwari/test/flows.mts) · [브라우저와 Rust 입력 시험](../../packages/kkwari/test/flows-browser.mjs)
