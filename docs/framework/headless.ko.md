# 앱과 에이전트에서 공개 업무 실행하기

[English](headless.md) · [설치 안내](README.ko.md) · [브라우저 호스트](../../packages/kkwari/HOST.ko.md)

[좌석 예약 실습](../../examples/booking/README.ko.md)에서 화면과 MCP로 같은 요청을 처리해 보세요. 이 안내는 완성된 업무를 실행할 때 사용합니다. AI에 코드 수정을 맡긴다면 [개발 지침](README.ko.md#ai에-업무-변경-맡기기)을 먼저 확인하세요.

## AI가 요청을 확정하기 전에

1. `view_get`의 `actions`에서 필요한 동작과 입력 형식을 확인합니다. 입력 범위가 1~8이어도 회의실은 4석만 허용할 수 있습니다.
2. 새 요청을 받으면 이전 승인을 버립니다. 사용자가 확정까지 요청했고 이번 검토가 성공했다면 현재 수량과 검토 결과를 요청 수량과 대조하세요. 같은 세션에서 검토 직후의 `revision`과 현재 값이 같고 `seats.confirm`이 있을 때만 확정합니다.
3. 4석 검토 후 5석을 요청하면 `UNAVAILABLE`과 사유 `CAPACITY_EXCEEDED`가 반환됩니다. 4석은 미확정으로 남고 리비전이 바뀌며 `seats.review`만 허용됩니다. 이전 리비전의 확정은 `STALE_VIEW`, 재조회한 리비전의 확정은 `NOT_ALLOWED`로 거절됩니다.
4. 사용자가 정확한 수량을 요구했다면 거절 후 다시 읽고 멈춥니다. 사용자가 정원만큼 받아도 된다고 한 경우에만 거절 응답과 현재 상태의 `capacity`를 대조하고 그 수량을 한 번 새로 검토하세요. 한도가 없거나 서로 다르면 멈춥니다. 같은 요청을 반복하지 마세요.
5. 0석이나 9석은 `OUT_OF_RANGE`로 입력 검사에서 거절됩니다. 리비전과 확정 동작이 그대로 남아도 이전 승인을 사용하지 마세요. 입력 오류나 `STALE_VIEW`가 발생하면 다시 읽고 멈춥니다.

이 절차는 [예제 클라이언트](../../examples/booking/agent.mjs)가 적용합니다. 직접 연결한 MCP 클라이언트는 같은 확인 절차를 따로 구현해야 합니다.

## 카운터로 실행 방식 익히기

`kkwari run meter`와 `kkwari mcp meter`는 각각 브라우저 Worker에서 쓰는 업무의 네이티브 Rust 인스턴스를 새로 엽니다. 한 프로세스를 유지하면서 여러 번 호출하세요. 예를 들어 첫 수량을 더하면 이전에 없던 `meter.clear`가 나타납니다. 다음 호출에서는 이 변화를 반환된 화면에서 읽습니다. 두 명령 모두 UI, HTTP 서버, Wasm 빌드 대상 없이 쓸 수 있습니다.

## 실행할 업무 고르기

[kkwari를 설치한 npm 앱](README.ko.md)에서 시작하세요. 새 앱은 앞 두 명령을 한 번만 실행합니다. 이미 카운터가 있으면 `check`부터 시작하세요.

```sh
./node_modules/.bin/kkwari init
./node_modules/.bin/kkwari new meter
./node_modules/.bin/kkwari check meter --brief
```

두 명령 모두 업무 이름 하나만 받습니다. 해당 업무를 컴파일하고 별도로 작성한 화면 기대값까지 검사한 뒤 새 공개 세션을 엽니다. 세션이 시작되기 전에 프로젝트 잠금을 풀어 두므로 실행 중에도 다른 검사를 할 수 있습니다. 변경한 규칙을 쓰려면 새 프로세스를 여세요. 표준 입력을 닫으면 세션이 종료되고 상태가 사라집니다.

- 먼저 `engine/host.json`에 등록한 업무인지 확인합니다. 해당하면 `HEADLESS_HOSTED`로 시작을 거부합니다. 같은 앱의 다른 업무는 호스트를 사용해도 됩니다.
- 그 밖의 업무는 모든 명령이 로컬이어야 합니다. 비공개 동작이라도 API 조회나 쓰기를 선언하면 `HEADLESS_EXTERNAL`로 시작을 거부합니다. 이때 해당 업무의 모의 서비스 코드는 불러오지 않습니다.
- 선택한 업무에 공개 시작 동작과 추가 권한 없는 화면 사례가 필요합니다. 호출자가 역할, 권한, 초기 상태, 접속 주소나 모의 응답을 지정할 수 없습니다.
- 신뢰하는 프로젝트에서만 실행하세요. 두 명령 모두 앱 코드를 빌드하고 실행합니다. 첫 빌드에서 Cargo 의존성을 내려받을 수 있습니다. 에이전트에 연결하기 전에 프로젝트와 빌드 스크립트를 검토하고, 실행할 명령과 업무만 열어 두세요. `context`와 `check` 같은 개발 명령은 원문과 진단을 노출합니다.

## 표준 입력으로 JSON 보내기

`./node_modules/.bin/kkwari run meter`를 실행합니다. 초기 화면 한 줄을 읽은 뒤 JSON 객체를 한 줄씩 보냅니다. `{}`로 현재 화면을 다시 읽을 수 있습니다. 수량 3을 더하려면 현재 화면의 `revision`과 `actions`에 있는 `action` 하나를 그대로 사용하세요. `input`에는 해당 동작의 `inputSchema`를 만족하는 객체를 보내고, 입력이 없는 동작은 `{}`를 보냅니다.

```json
{"revision":"<이 프로세스가 반환한 값>","action":"meter.add","input":{"amount":3}}
```

다음을 앱의 `count.mjs`로 저장하고 `node count.mjs`를 실행하면 `3`이 출력됩니다.

```js
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'

const child = spawn('./node_modules/.bin/kkwari', ['run', 'meter'], {
  stdio: ['pipe', 'pipe', 'inherit'],
})
const closed = once(child, 'close')
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
async function read() {
  const { done, value } = await lines.next()
  if (done) throw Error('The counter stopped')
  const view = JSON.parse(value)
  if (view.error || view.code) throw Error(view.error?.code ?? view.code)
  return view
}
try {
  const view = await read()
  const { action } = view.actions.find(item => item.action === 'meter.add')
  child.stdin.write(JSON.stringify({ revision: view.revision, action, input: { amount: 3 } }) + '\n')
  console.log((await read()).rows[0].meterCount)
} finally {
  child.stdin.end()
}
const [status] = await closed
if (status !== 0) throw Error('Counter failed')
```

한 줄마다 화면 또는 `{"error":{"code":"…","path":"…"}}`를 받습니다. 진단 경로는 선택 사항이며 공개한 필드명만 표시합니다. 입력을 거부했거나 화면에 업무 오류 코드가 한 번이라도 나타나면 `run`은 입력을 모두 읽은 뒤 종료 코드 1을 돌려줍니다. 세션 중에는 계속 조회하고 입력을 바로잡을 수 있습니다.

## MCP 클라이언트 설정하기

설치한 실행 파일의 절대 경로와 앱 루트 폴더, `["mcp","meter"]` 인자를 지정합니다. `cwd`로 시작 폴더를 지정할 수 있는 클라이언트에서는 서버 하나를 다음과 같이 설정할 수 있습니다.

```json
{
  "command": "/path/to/app/node_modules/.bin/kkwari",
  "args": ["mcp", "meter"],
  "cwd": "/path/to/app"
}
```

서버는 [MCP 2025-11-25의 표준 입출력 방식](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)을 사용합니다. 클라이언트가 규격 버전, 지원 기능, 클라이언트 이름과 버전을 담은 `initialize`를 보내고 응답을 받은 뒤 `notifications/initialized`를 보냅니다. 요청마다 [새 정수나 문자열 ID](https://modelcontextprotocol.io/specification/2025-11-25/basic#requests)를 사용하세요. ID를 재사용하면 현재 revision을 보내도 거부합니다. 서버는 `ping`과 `tools/list`로 보이는 두 [도구](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)를 지원합니다. [초기화 순서](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle)도 참고하세요.

직접 시험하려면 `./node_modules/.bin/kkwari mcp meter`를 실행하고 아래 네 줄을 붙여 넣으세요. 응답이 없는 초기화 알림을 제외하고 세 줄이 돌아옵니다.

```jsonl
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"example","version":"1"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"view_get","arguments":{}}}
```

| `tools/call` 이름 | `arguments` | 결과 |
| --- | --- | --- |
| `view_get` | `{}` 또는 생략 | 현재 공개 화면 |
| `view_send` | 앞에서 본 `revision`, `action`과 `input` | 로컬 변경 후 화면 또는 거부 사유 |

`result.structuredContent`를 읽으세요. 텍스트 항목에도 같은 JSON이 들어 있습니다. 제출 거부나 업무 오류는 `isError`로 표시하고, 잘못된 RPC 요청과 알 수 없는 도구에는 규격 오류를 반환합니다. 한 프로세스에서 1초 구간마다 도구를 256회까지 호출할 수 있습니다. 초과하면 동작을 실행하지 않고 `RATE_LIMITED`를 돌려줍니다. 도구 오류는 MCP 프로세스 종료 코드에 영향을 주지 않습니다.

긴 세션에서는 1부터 순서대로 번호를 매기면 기록 공간이 늘지 않습니다. 그 외 ID는 65,536개까지 기록하며 문자열 길이 합계는 UTF-16 코드 단위 1,048,576개까지입니다. `-32003` 오류를 받으면 새 세션을 여세요.

## 결과 읽기

`rows`, `columns`와 `actions`는 브라우저와 같은 컨트롤러에서 나옵니다. 수락한 동작마다 표시되는 필드와 허용 동작이 바뀔 수 있습니다. `revision`은 해석하지 말고 해당 인스턴스에서만 쓰세요. `STALE_VIEW`를 받으면 현재 화면을 다시 읽고 행동을 새로 판단하세요. 이전 명령을 자동으로 재전송하지 않습니다. 화면 자체에 있는 업무 오류 `code`는 전이 결과일 수 있습니다. 새 revision과 허용 동작을 확인하세요.

카운터는 합계가 10,000보다 작을 때만 더하기를 제공합니다.

| 현재 합계 | 시도할 동작 | 기대값 |
| --- | --- | --- |
| 9,999 | 2 더하기 | `INVALID_INPUT`. 더할 수는 있지만 이 수량은 한도를 넘습니다. 합계와 revision은 유지됩니다. |
| 9,999 | 1 더하기 | 합계가 10,000이 되고 `meter.clear`만 남습니다. |
| 10,000 | 현재 revision으로 `meter.add`를 직접 지정해 제출 | `NOT_ALLOWED`. 현재 화면에 더하기 동작이 없습니다. |
| 10,000 | 초기화 | 합계가 0이 되고 더하기 동작이 다시 나타납니다. |

두 경로 모두 UTF-8 JSON 값 하나를 한 줄로 받습니다. 입력은 한 줄에 65,536바이트, 중첩은 32단계까지 허용합니다. Rust가 중복 키, 소수점·지수 표기, 음의 0과 안전한 정수 범위를 벗어난 수를 거부합니다. 폼 입력으로 변환하지 않고 자료형을 검사합니다. 수량 1.5처럼 거부한 숫자에도 원래 요청 ID로 도구 오류를 돌려줍니다. 잘못된 바이트, 제한을 넘은 줄, 중복으로 불명확한 ID에는 요청 ID 없이 규격 오류를 반환합니다. 시작에 실패하면 종료 코드 1로 끝나며 표준 출력은 비워 두고 표준 오류에 코드만 JSON으로 남깁니다. 개발 환경에서 `./node_modules/.bin/kkwari check meter --brief`로 세부 원인을 확인하세요.

현재 화면이 제공한 동작에 JSON을 보냈을 때 브라우저와 CLI·MCP는 공개된 입력 필드의 오류를 같은 `code`와 `path`로 알려 줍니다. 예를 들어 `amount`를 생략하면 `MISSING_FIELD`, `1.5`를 보내면 `INVALID_TYPE`, `0`이나 `10001`을 보내면 `OUT_OF_RANGE`입니다. 모두 `$.input.amount`를 가리킵니다. 동작은 실행되지 않고 기존 버전이 유지됩니다. CLI와 MCP는 공개되지 않은 이름이 든 경로를 가립니다.

## 저장소 루트에서 검증하기

```sh
npm run pack:framework
node --test packages/kkwari/test/headless.test.mjs
node packages/kkwari/test/headless-browser.mjs
```

브라우저 대조에는 [웹 검사 준비](README.ko.md#프레임워크-개발-시-검증)도 필요합니다. 외부 npm 앱에 패키지를 설치하고 브라우저 모듈을 빌드한 뒤 Chromium, JSON 줄 입력, MCP의 행·열·허용 동작을 독립 기대값과 비교합니다. 3과 9,996을 차례로 더한 뒤 위 표의 경계 사례를 확인합니다. 한도에서 더하기를 직접 지정하는 시험은 CLI와 MCP로만 진행합니다. 세션별 revision은 서로 다릅니다. 관리자 전용 동작, 권한이 필요한 열, 생략하기로 한 값은 어느 화면에도 나오면 안 됩니다.
