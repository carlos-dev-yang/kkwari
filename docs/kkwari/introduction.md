# kkwari(꽈리)

**AI와 봇도 웹 앱을 쓴다면 UI는 어떻게 달라져야 할까요?**

화면의 ‘초기화’ 버튼을 메뉴 안으로 옮겼습니다. 카운터를 초기화하는 봇도 그 메뉴를 찾아가도록 다시 짜야 할까요?

꽈리(kkwari)는 웹 앱이 현재 값과 지금 할 수 있는 일을 함께 알려 주도록 만든 Rust 프레임워크입니다. 화면은 허용된 동작을 버튼에 연결하고, 봇은 동작의 이름과 필요한 입력을 읽습니다. 무엇을 허용할지는 같은 규칙으로 결정합니다.

## 카운터를 쓰는 세 가지 방법

꽈리 0.4의 공개 카운터를 브라우저와 명령줄(CLI), AI 에이전트가 쓰는 MCP 도구에서 각각 열었습니다. 처음에는 더하기만 가능합니다. 3을 더하면 합계와 함께 초기화 동작인 `meter.clear`가 돌아옵니다.

이어서 9,997을 더해 합계가 10,000이 됐습니다. 한도를 넘겨 1을 더하자 세 곳 모두 `INVALID_INPUT`으로 거부하고 합계를 10,000으로 유지했습니다. 초기화한 뒤의 값도 모두 0이었습니다. 각자 새로 시작한 엔진이 같은 판단을 내리는지 확인한 시험입니다.

## npm 앱에 0.4 설치하기

Node.js 24 이상과 npm, 안정 버전 Rust, Cargo와 네이티브 링커가 필요합니다. 비공개 검토용 설치 파일 `kkwari-0.4.0.tgz`를 빈 폴더에 복사하고 그 폴더에서 실행하세요.

```sh
npm init -y
npm install --save-dev ./kkwari-0.4.0.tgz
./node_modules/.bin/kkwari init
./node_modules/.bin/kkwari new meter
./node_modules/.bin/kkwari run meter
```

첫 줄에서 `meter.add`를 찾고 `revision`을 복사합니다. 아래 `REVISION`을 그 값으로 바꿔 같은 터미널에 입력하세요.

```json
{"revision":"REVISION","action":"meter.add","input":{"amount":3}}
```

응답의 `rows[0].meterCount`가 3이고 `actions`에 `meter.clear`가 있으면 성공입니다. `Ctrl+D`로 종료합니다. MCP 클라이언트에서는 같은 앱 폴더를 작업 폴더로 지정하고 `./node_modules/.bin/kkwari`를 `mcp meter` 인자로 실행합니다.

MCP 클라이언트는 `view_get`으로 현재 값과 허용 동작을 읽습니다. `view_send`로 동작과 입력을 보낼 때는 방금 읽은 `revision`도 함께 보냅니다. 그사이 상태가 바뀌어 `STALE_VIEW`가 돌아오면 현재 값을 다시 읽고 다음에 할 일을 정합니다. CLI와 MCP는 로그인이나 외부 호출이 필요 없는 공개 로컬 업무만 실행합니다.

브라우저에서는 한 문서의 여러 화면이 Worker 하나를 공유합니다. 공개 HTTP API를 조회할 수 있고, 로그인 세션이나 서버 쓰기, WebSocket과 SSE가 필요하면 `engine/host.json`에 서버 경로와 업무별 권한 범위를 선언합니다. Print Club은 설치한 꽈리에 자체 Go 서버를 연결한 예제입니다.

## 화면을 닫은 뒤에 도착한 주문 승인

Print Club의 Worker와 Go 서버에 실험용 주문 화면 두 개를 연결했습니다. 같은 주문을 양쪽에서 보다가 승인을 요청한 쪽만 닫았습니다. 그제야 승인이 도착했습니다.

업무 규칙과 독립 시험을 구현하던 AI 에이전트들이 그 화면을 닫기 전에 받아 둔 주문 함수를 직접 호출해 봤습니다. 구독을 해제했는데도 다른 화면에서 같은 주문이 유효한 동안에는 주문을 보낼 수 있었습니다. `attach()`로 화면을 연결한 뒤 `detach()`로 해제하면 그 화면에서 받은 함수만 만료됩니다. 공용 객체에서 받은 함수는 구독을 끊은 뒤에도 유효할 수 있습니다.

이후 AI에 맡긴 승인 과제 8건에서는 모든 제출물이 늦은 승인으로 주문이 나가는 것을 막았습니다. 별도 대조 시험에서 화면이 닫혔는지 확인하는 조건을 일부러 지웠습니다. 컨트롤러를 직접 쓴 쪽은 주문 한 건이 저장됐고, 화면별로 함수를 만료시킨 쪽은 주문을 보내지 않았습니다.

## AI가 규칙을 고치는 데 걸린 시간

AI가 앱의 코드를 작성하거나 고치는 데 걸린 시간도 별도로 쟀습니다. 작성 과제 28건은 모두 첫 채점에 통과했습니다. 미리 준비한 앱에서 제본 규칙을 바꾸는 데 걸린 시간의 중앙값은 JavaScript 28.39초, 꽈리 23.80초였습니다. 앱 준비 시간까지 더하면 JavaScript 28.44초, 꽈리 30.99초로 순서가 바뀌었습니다. 포장 업무를 새로 만드는 데도 꽈리 쪽이 더 오래 걸렸습니다.

당시 기록에서 조건별 중앙값을 다시 계산하려면 `kkwari-0.4.0-source-candidate.zip`을 풀고 그 폴더에서 Node.js 24 이상으로 `node experiments/authoring/report.mjs --costs`를 실행하세요. 로그인과 실시간 갱신을 시험하려면 같은 커밋의 `kkwari-0.4.0-club-source.zip`을 옆 폴더에 풀고 예제 안내를 따르세요.

## 0.2 실습 앱 Folio의 주문 처리

개발 저장소의 Folio는 전용 호스트와 Go 서버를 씁니다. 구매자가 상품 옆의 ＋를 누르면 화면이 어떤 상품을 골랐는지 엔진에 알립니다. 엔진은 수량과 배송비를 계산하고 지금 주문할 수 있는지 판단합니다. Worker가 통신을 맡고, 서버는 주문을 저장하기 전에 권한과 재고, 금액을 다시 확인합니다.

블루 가든 한 장은 28,000원입니다. 배송비 3,000원을 더하면 **31,000원**입니다. 한 장 더 담으면 배송비가 없어져 합계는 **56,000원**이 됩니다.

## 주문 응답을 받지 못한 채 화면을 바꾼 경우

React 화면에서 보낸 주문을 서버가 저장했습니다. 탭은 열어 둔 채 화면만 모두 닫았습니다. 주문 응답이 오지 않자 엔진이 처음 보낸 주문의 결과를 자동으로 조회했습니다. 이 응답도 오지 않았습니다.

같은 문서에 Vue 요약 화면을 열면 **스토어 결과 확인** 버튼이 나타납니다. 이 버튼을 누르면 원래 주문의 결과를 한 번 더 조회합니다.

이름을 바꾸기 전 Relay 통합 기록 `d37f3a0`에 남은 로컬 시험 결과는 주문 전송 1회, 주문 결과 조회 2회, 저장 1건, Worker 교체 0회입니다. 이 방식으로 확인하려면 서버가 요청별 결과를 보관해야 합니다. 탭을 닫거나 새로고침한 뒤의 복원은 시험 범위에 들지 않습니다.

## 0.2 실습에서 화면 없이 견적 계산하기

`kkwari-introduction.zip`에는 소개 자료만 들어 있습니다. 실습하려면 `kkwari-source-review.zip`이나 전체 앱이 들어 있는 `kkwari-development-review.zip`을 풀고 `kkwari` 파일이 있는 폴더로 이동하세요.

macOS 또는 Linux에서 Node.js 24 이상, 최신 안정 버전의 Rust와 Cargo, 네이티브 링커를 준비하세요. 첫 빌드 때는 의존성을 내려받을 수 있습니다.

```sh
node examples/quickstart/verify.mjs
```

`PASS`가 다섯 줄 나옵니다. 두 가지 색으로 101부를 인쇄하는 견적은 명령줄과 로컬 MCP 도구에서 모두 15,760원입니다. 모의 투표에서는 제출이 허용될 때와 권한이 없을 때, 응답을 잃어 결과를 조회할 때의 동작을 검사합니다.

이어서 `node examples/quickstart/practice.mjs`로 소책자 제본 한도를 바꿔 보세요. 기존 규칙이 41쪽을 허용하면 `EXPECTED FAILURE`가 나옵니다. 마지막 `PASS`는 새 규칙이 40쪽까지만 허용한다는 뜻입니다.

전체 개발 저장소에서 브라우저 환경을 준비했다면 `npm run example:order`로 주문 요약을 열어 보세요. 스토어에서 한 장을 담고 요약을 닫습니다. 한 장 더 담고 요약을 다시 열면 바뀐 합계가 보입니다. 이 예제에서는 주문을 확정하지 않습니다.

‘꽈리’라는 이름은 열매를 감싼 얇은 조직이 사라진 뒤에도 남는 꽃받침의 맥에서 따왔습니다. 화면을 걷어 내고도 업무의 흐름을 따라갈 수 있다는 뜻을 담았습니다.

**자체 코드·문서·예제에는 MIT 라이선스를 적용합니다. npm에는 배포하지 않았습니다.** 현재 외부 코드 기여는 받지 않습니다.

---

## kkwari

**How should web interfaces work for AI agents and bots?**

A Reset button tells a person they can clear a counter. To automate the same task, does a bot need to know what the button says or where to find it?

kkwari is a Rust framework that lets a web app return the current value and available actions together. A web page can bind an action to a button. A bot can read the action’s name and the input it expects. The same rules decide which actions are available.

### Three ways to use a counter

In a test of kkwari 0.4, a browser, a command-line client (CLI) and an MCP tool for AI agents each opened a fresh instance of the public counter. At first, the only action was to add a number. Adding 3 returned the total and a new action, `meter.clear`.

Adding 9,997 brought each counter to 10,000. All three rejected one more with `INVALID_INPUT` and kept the total at 10,000. Resetting the counters brought them back to 0. Each engine reached those decisions independently.

### Install 0.4 in an npm app

Use Node.js 24 or later with npm, stable Rust, Cargo and a native linker. Copy the locally built file `kkwari-0.4.0.tgz` into an empty folder and run these commands there.

```sh
npm init -y
npm install --save-dev ./kkwari-0.4.0.tgz
./node_modules/.bin/kkwari init
./node_modules/.bin/kkwari new meter
./node_modules/.bin/kkwari run meter
```

Find `meter.add` and copy the `revision` from the first line. Replace `REVISION` below with that value and enter the line in the same terminal.

```json
{"revision":"REVISION","action":"meter.add","input":{"amount":3}}
```

Look for 3 in `rows[0].meterCount` and `meter.clear` in `actions`. Press `Ctrl+D` to exit. For MCP, set the client’s working directory to this app folder and run `./node_modules/.bin/kkwari` with the arguments `mcp meter`.

An MCP client calls `view_get` to read the current value and available actions. It passes the `revision` it just read to `view_send` along with the action and input. If the state changes in the meantime and the client gets `STALE_VIEW`, it reads the current value again before deciding what to do next. The CLI and MCP support only public, local workflows that require no sign-in or external calls.

In the browser, views in the same document share one Worker. Start with a read from a public HTTP API. For signed-in sessions, writes, WebSocket and SSE, declare the server routes and permissions for each workflow in `engine/host.json`. The Print Club example connects the installed package to its own Go server.

### An approval arrives after a panel closes

An action that was available a moment ago can expire. Two test panels connected to the Print Club Worker and Go server show the same order. The shopper asks for approval in one panel and closes it before the answer arrives. Can that panel still place the order?

While implementing the workflows and independent tests, AI agents tried calling an order function they had saved from the closed panel. Even after the panel unsubscribed, the function still worked as long as the order remained valid in the other panel. For panels created with `attach()`, calling `detach()` on close invalidates just that panel’s actions. Actions from a shared reader can outlive a subscription.

In eight subsequent approval tasks, every AI submission blocked the late approval. A separate test deliberately omitted the UI check for a closed panel. With direct access to the controller, one order reached the database. With actions that expired when the panel closed, the app sent no order.

### Time to change a rule

A separate study measured how long AI agents took to write or change code. All 28 submissions passed the first independent check. In an app that was ready to use, changing a booklet binding rule took a median of 28.39 seconds with JavaScript and 23.80 seconds with kkwari. Including setup reversed the result. The medians were 28.44 seconds for JavaScript and 30.99 seconds for kkwari. Adding a new packing workflow also took longer with kkwari.

To recalculate the medians from the recorded times, unpack `kkwari-0.4.0-source-candidate.zip` and run `node experiments/authoring/report.mjs --costs` in its root directory with Node.js 24 or later. To test sign-in and live updates, unpack `kkwari-0.4.0-club-source.zip` from the same commit alongside it and follow the example’s README.

### Orders in Folio, the 0.2 demo

Folio runs in the development repository with its own host and Go server. When a shopper clicks ＋ next to a print, the UI tells the engine which print to add. The engine calculates the quantity and shipping charge and decides whether the shopper can check out. A Worker handles network requests. The server checks permissions, stock and price before saving an order.

One Blue Garden print costs KRW 28,000. Shipping adds KRW 3,000 for a total of **KRW 31,000**. With two prints, shipping is free and the total is **KRW 56,000**.

### Switching views after a lost reply

A shopper submits an order in React. The server saves it. All views close, but the tab stays open. When the reply fails to arrive, the engine automatically checks the status of the original order. That reply is lost too.

A Vue summary opened in the same document offers a button to **check the original order**. Clicking it requests the status again.

The local integration test at `d37f3a0`, when the project was still called Relay, recorded one order submission, two order status checks, one saved order and no Worker replacement. This works only if the server keeps a result for each request. The test does not cover recovery after a reload or a closed tab.

### Calculate a quote without a UI in the 0.2 lab

`kkwari-introduction.zip` contains only introductory material. For the exercise, extract `kkwari-source-review.zip` or the full `kkwari-development-review.zip`. Open the directory containing the `kkwari` file.

On macOS or Linux, use Node.js 24 or later, the latest stable Rust toolchain with Cargo and a native linker. The first build may download dependencies.

```sh
node examples/quickstart/verify.mjs
```

Expect five `PASS` lines. The CLI and a local MCP tool both quote KRW 15,760 for 101 copies in two colours. A simulated vote tests an allowed submission, a permission denial and a status check after a lost reply.

Next, run `node examples/quickstart/practice.mjs` to change a booklet binding limit. The old rule accepts 41 pages, so the test prints `EXPECTED FAILURE`. The final `PASS` confirms that the new rule allows up to 40 pages.

Once the browser tools are ready in the full development repository, run `npm run example:order`. Add a print in the store tab and close the summary. Add another print and reopen the summary to see the new total. This demo does not place an order.

The name kkwari comes from the Korean word for the Chinese lantern plant. The veins of its husk remain visible after the thin tissue falls away. The name reflects a design goal. It should still be possible to follow a workflow with the UI removed.

**The MIT license covers the project’s own code, documentation and examples. No npm package has been published.** External code submissions are closed.
