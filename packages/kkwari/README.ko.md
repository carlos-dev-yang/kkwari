# kkwari

[English](README.md) · [인증 호스트 규격](HOST.ko.md)

꽈리에서 사람은 웹 화면을 사용하고 AI는 현재 값과 허용된 동작, 입력 형식을 직접 읽습니다. 양쪽에 같은 Rust 규칙이 적용됩니다. 카운터에 1을 더하면 사람에게는 초기화 버튼이 나타납니다. AI는 버튼의 위치나 문구를 몰라도 응답에서 `meter.clear`를 찾을 수 있습니다.

- **공개 로컬 업무를 실행**하려면 [AI에는 MCP를, 스크립트에는 JSON 줄 입력을 연결하세요](#봇이나-ai로-카운터-실행하기).
- **업무 규칙을 변경**하려면 [구현을 맡을 AI](#ai가-업무-규칙을-수정할-때)에 요구사항과 앱의 `engine/AGENTS.md`를 전달하세요.

기본 Worker에서 로컬 상태를 바꾸고 공개 데이터를 HTTP로 조회할 수 있습니다. `engine/host.json`에 인증 업무를 선언하면 같은 Worker에서 서버 쓰기, WebSocket 명령과 SSE 알림을 처리합니다. 앱은 [호스트 규격](HOST.ko.md)에 맞는 API와 로그인, 저장소를 제공합니다.

저장소 루트에서 `npm run pack:framework`로 로컬 npm 패키지를 만드세요. 설치 스크립트와 필수 npm 의존성이 없습니다. MIT 라이선스 조건은 `LICENSE`에 있습니다.

## 첫 업무 만들기

기존 npm 프로젝트에서 `npm install --save-dev /path/to/kkwari-0.1.0.tgz`를 실행합니다. Node.js 24 이상, npm, 최신 안정 Rust와 Cargo, 네이티브 링커가 필요합니다. 브라우저 빌드를 할 때 `rustup target add wasm32-unknown-unknown`을 실행하세요. 처음 빌드할 때는 Cargo에서 잠금 파일의 의존성을 가져올 수 있어야 합니다.

앱을 옮긴 뒤에도 설치하려면 패키지 파일을 앱의 `vendor/` 아래에 보관하고 `npm install --save-dev ./vendor/kkwari-0.1.0.tgz`로 설치하세요. `npm ci`는 잠금 파일에 기록된 경로와 지문을 사용합니다.

```sh
./node_modules/.bin/kkwari init
./node_modules/.bin/kkwari new meter
./node_modules/.bin/kkwari context meter --case add
./node_modules/.bin/kkwari check meter --brief
./node_modules/.bin/kkwari build
```

`init`은 앱에서 직접 관리할 Cargo 프로젝트와 빈 업무 폴더 `engine/features/`를 만듭니다. `engine/`이 이미 있으면 중단합니다. `new meter`로 첫 업무를 추가합니다.

`engine/features/meter/` 안의 `contract.json`, `mod.rs`, `cases/`, `views.json`을 함께 관리합니다. 원하는 결과를 먼저 작성해 차이를 찾으세요. 기본 두 사례를 네이티브 Rust에서 한 번씩 대조합니다. 빌드의 최종 검사에서는 네이티브와 Wasm에서 각각 대조해 총 4회가 됩니다. 종료 코드가 1이면 실패입니다. 이전 빌드를 사용하기 전에 JSON 진단을 확인하세요.

## 기존 페이지에 연결하기

웹 서버에서는 `dist/` 폴더만 제공하세요. 같은 출처에서 ES 모듈과 `application/wasm`을 지원하는 HTTPS 또는 localhost 서버를 사용합니다. 다음 HTML을 `dist/index.html`로 저장하세요.

```html
<!doctype html>
<html lang="ko">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>꽈리 카운터</title>
<button disabled>+1</button>
<output aria-label="합계">—</output>
<button id="reset" hidden>초기화</button>
<script type="module" src="./main.mjs"></script>
</html>
```

아래 코드를 `dist/main.mjs`로 저장하세요. 브라우저에서 페이지를 열고 **+1**을 누르면 값이 1로 바뀌고 **초기화** 버튼이 나타납니다.

```js
import { startKkwari } from './kkwari/index.mjs'

const app = await startKkwari()
const button = document.querySelector('button')
const output = document.querySelector('output')
const reset = document.querySelector('#reset')

const screen = app.flows.meter.attach()
screen.watch(meter => {
  const add = meter?.actions.add
  const clear = meter?.actions.clear
  output.value = meter?.row?.meterCount ?? '—'
  reset.hidden = !clear
  reset.onclick = clear ? () => clear().catch(console.error) : null
  button.disabled = !add
  button.onclick = add ? () => add({ amount: 1 }).catch(console.error) : null
})
```

앱을 문서당 한 번 엽니다. 이 화면을 제거할 때 `screen.detach()`를 호출하세요. 이 화면의 구독과 보관한 동작이 함께 만료됩니다. 다른 화면과 이미 접수한 쓰기는 계속 진행합니다. `watch`는 최신 상태를 전달하며 중간값을 합칠 수 있습니다. 호출의 회신은 한 번의 제출에만 해당합니다.

## 봇이나 AI로 카운터 실행하기

`./node_modules/.bin/kkwari run meter`를 실행하세요. 첫 줄의 `actions`에서 `meter.add`를 찾고 `revision`을 복사합니다. 아래의 `REVISION`을 복사한 값으로 바꿔 한 줄로 보내세요.

`{"revision":"REVISION","action":"meter.add","input":{"amount":1}}`

새 응답에서 `rows[0].meterCount`는 1이고, `actions`에는 `meter.clear`가 추가됩니다. 값만 다시 읽으려면 `{}`를 보내세요.

AI 에이전트를 연결하려면 MCP 클라이언트의 작업 폴더를 앱으로 정하고 `./node_modules/.bin/kkwari`를 인수 `["mcp","meter"]`로 실행합니다. 표준 입출력으로 `view_get`을 호출해 `result.structuredContent`를 읽습니다. 현재 동작을 고르고 `inputSchema`에 맞춰 위 형식의 명령을 `view_send`에 전달합니다. 이때 같은 세션에서 받은 `revision`을 사용합니다.

입력 형식이 맞아도 합계가 한도를 넘을 수 있습니다. `INVALID_INPUT`이나 `STALE_VIEW`를 받으면 현재 값을 다시 읽고 요청을 재검토하세요. 같은 요청을 자동으로 반복하거나 이전 값에 대한 확정 동작이 남아 있다는 이유로 실행하지 마세요.

두 방식 모두 외부 요청이 없는 공개 업무만 지원합니다. 프로세스마다 새 세션을 열며 로그인한 탭의 값이나 권한은 가져오지 않습니다. 신뢰하는 프로젝트에서만 실행하세요.

## AI가 업무 규칙을 수정할 때

`init`이 [작업 지침](AGENTS.md)을 `engine/AGENTS.md`에 복사합니다. 구현을 맡길 때는 거절 뒤 유지할 값과 허용할 동작까지 알려 주세요. 기본 카운터라면 다음처럼 요청할 수 있습니다.

> `engine/AGENTS.md`를 읽고 `./node_modules/.bin/kkwari context meter --case reject`에서 시작하세요. 합계 한도를 100으로 낮추고 입력 범위는 유지하세요. 99에서 2를 더하면 거절한 뒤 99와 두 동작이 남아야 합니다. 이어서 1을 더하면 100이 되고 초기화만 남아야 합니다. 기대값부터 적고 기존 규칙이 어디서 실패하는지 확인하세요. 규칙과 설명을 고친 뒤 같은 사례, 해당 업무, 앱 전체를 차례로 검사하고 빌드하세요. 확인하지 못한 항목도 알려 주세요.

## 기존 공개 API에서 조회하기

`./node_modules/.bin/kkwari new stock --api`를 실행합니다. 기존 서버가 `GET /warehouse/available.json?sku=ink` 요청에 `{"paper":{"id":"ink","qty":42}}`를 돌려준다면 다음 내용을 `engine/reads.json`에 저장하세요.

```json
{
  "version": 1,
  "routes": [{
    "module": "stock",
    "action": "stock.read",
    "path": "/warehouse/available.json",
    "query": {"itemId":"sku"},
    "reply": {"itemId":"paper.id","available":"paper.qty"}
  }]
}
```

`./node_modules/.bin/kkwari check stock --brief`로 검사하고 다시 빌드합니다. 이 앱은 계속 `startKkwari()`로 시작합니다. 현재 화면에서 받은 `stock.read` 동작에 `{ itemId: 'ink' }`를 전달하세요. Worker가 요청을 인코딩하고 지정한 응답 필드를 고릅니다. 업무에서 응답을 사용하기 전에 Rust가 원본 JSON과 응답 타입을 검사합니다. CLI 검사는 별도 시험 자료를 사용하므로 실제 서비스도 확인하세요.

추가 권한이 필요 없는 공개 조회만 연결할 수 있습니다. 같은 출처의 고정 경로를 지정하세요. Rust 요청의 모든 필드를 서로 다른 쿼리 이름에, 응답의 각 필드를 별개 JSON 객체 경로에 연결합니다. 공개 GET은 쿠키를 보내지 않고 리다이렉트를 거부합니다. URL에 비밀값을 넣지 마세요. 401이나 403을 받으면 앱을 종료합니다.

## 더 해 보기

- GET을 따로 설정하지 않았다면 조회 예제를 다시 빌드하고 `startKkwari({ endpoint: '/api/effect' })`로 시작하세요. Worker가 `{"action":"stock.read","input":{"itemId":"ink"}}`를 POST합니다. 정상 응답의 예는 `{"kind":"fact","api":1,"data":{"itemId":"ink","available":42}}`입니다. 서버가 보호할 요청을 인증하고 권한과 최종 저장 조건을 확인해야 합니다.
- 호스트에 등록하지 않은 업무는 추가 권한이 없는 공개 범위입니다. `build --brief`에 `requiresEndpoint: true`가 나오면 인증 업무가 있더라도 별도의 공개 조회 경로를 전달하세요. 클라이언트에 비밀이나 민감한 값을 넣지 마세요. 프로젝트 루트 전체를 웹에 노출하지 마세요.
- Node 빌드 스크립트에서는 `import { check, build } from 'kkwari'`를 사용합니다. `await check({ feature: 'meter' })`와 `await build()`의 결과에서 `ok`를 확인하세요. 사용법이 잘못됐거나 프로세스 오류가 나면 Promise가 거부됩니다.
- 어댑터는 선택 사항입니다. `kkwari/react`를 쓰려면 React 18 이상을, `kkwari/vue`를 쓰려면 Vue 3.3 이상(3.x)을 별도로 설치하세요. 번들러를 쓴다면 `screen`처럼 한 번 만든 구독 대상을 어댑터의 `useKkwari`에 전달하세요.

작성한 `engine/` 원본과 Cargo 및 npm 잠금 파일을 버전 관리하세요. `.kkwari/`, `engine/target/`, `dist/kkwari/`는 제외합니다. CLI는 `node_modules/kkwari`가 설치된 프로젝트 폴더에서 실행합니다. Rust 앱이 이 경로로 컴파일러와 런타임을 참조하므로 새로 복제한 뒤에는 패키지를 다시 설치하세요.
