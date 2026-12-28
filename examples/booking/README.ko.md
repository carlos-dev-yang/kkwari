# 사람과 AI가 두 자리를 확정하는 과정

[English](README.md) · [예제 목록](../README.ko.md) · [인쇄 견적](../print/README.ko.md)

사람은 웹 화면에서 좌석 수를 검토하고, AI는 MCP로 현재 값과 허용 동작, 입력 형식을 읽습니다. 두 경로 모두 [같은 Rust 규칙](seats/mod.rs)을 실행합니다. 각자 별도 세션에서 시작하며 서버에 실제 좌석을 예약하지 않습니다.

| 요청 | 웹 화면 | MCP 예제 클라이언트 |
| --- | --- | --- |
| 두 자리 검토 | **Review**를 누르면 두 패널에 `2 under review`가 표시됩니다. | `view_get`으로 동작을 확인하고 `view_send`로 `seats.review`에 수량 2를 보냅니다. |
| 두 자리 확정 | **Confirm**을 누르면 `2 confirmed`가 표시되고 버튼이 비활성화됩니다. | 검토 결과와 현재 값이 일치하면 이번 검토의 `revision`으로 `seats.confirm`을 보냅니다. 결과는 `confirmed: true`이고 남은 동작은 없습니다. |
| 네 자리 검토 후 다섯 자리로 변경 | 입력란에는 5, 두 패널에는 검토 중인 4가 남습니다. 확정할 수 없습니다. | `UNAVAILABLE`과 사유 `CAPACITY_EXCEEDED`를 받고 다시 읽습니다. 요청한 5석과 남은 4석을 구분해 보고하고 멈춥니다. |

## 별도 앱 준비하기

Node.js 24 이상, npm, 안정판 Rust, Cargo와 네이티브 링커가 필요합니다. 저장소 루트에서 시작하세요. 첫 빌드 때 Cargo가 의존성을 내려받을 수 있습니다.

```sh
npm run pack:framework
repo="$PWD"
app="$(mktemp -d)"
cd "$app" && printf '{"name":"booking","private":true}\n' > package.json
npm install --ignore-scripts --save-dev "$repo/dist/framework/kkwari-0.1.0.tgz"
./node_modules/.bin/kkwari init
cp -R "$repo/examples/booking/seats" engine/features/
./node_modules/.bin/kkwari context seats --case confirm
./node_modules/.bin/kkwari check seats --brief
cp "$repo/examples/booking/agent.mjs" "$repo/examples/tools.mjs" "$repo/examples/booking/approval.mjs" .
```

## 먼저 MCP로 실행하기

[예제 클라이언트](agent.mjs)는 모델이나 API 키 없이 AI가 사용하는 [두 MCP 도구](../tools.mjs)를 호출합니다. 각 명령은 새 프로세스를 엽니다. 한 명령에 수량을 여러 개 적으면 같은 세션에서 차례로 검토합니다. `--confirm`을 명시한 경우에만 마지막 수량을 확정합니다.

```sh
node agent.mjs 2
node agent.mjs --confirm 2
node agent.mjs --confirm 4 5
```

첫 실행은 검토에서 멈추고 두 번째는 두 자리를 확정합니다. 세 번째 실행은 의도한 거절로 종료 코드 1을 반환합니다. 마지막 줄은 아래와 같습니다.

```json
{"step":"stopped","requested":5,"row":{"capacity":4,"confirmed":false,"reason":"CAPACITY_EXCEEDED","requested":5,"retryable":false,"seatCount":4},"actions":["seats.review"],"error":"UNAVAILABLE"}
```

[정원 사례](seats/cases/capacity.json)에서 5석 요청이 거절되면 4석은 미확정으로 남고 `revision`이 바뀝니다. 남은 동작은 `seats.review`뿐입니다. `seats.confirm`을 이전 리비전으로 보내면 `STALE_VIEW`, 재조회한 리비전으로 보내면 `NOT_ALLOWED`가 반환됩니다.

0석이나 9석은 입력 검사에서 `OUT_OF_RANGE`로 거절됩니다. 이때는 리비전과 이전 동작이 그대로 남습니다. [화면과 클라이언트](approval.mjs)는 새 검토에 성공하고 요청 수량과 검토 결과, 현재 수량과 리비전이 모두 일치해야 확정합니다.

**정확히 7석이 필요한 경우와 정원만큼 받아도 되는 경우**를 비교하세요.

```sh
node agent.mjs --confirm 7
node agent.mjs --confirm --allow-capacity 7
```

첫 명령은 7석이 거절되면 멈춥니다. 두 번째 명령은 사용자가 대안을 허용했을 때만 사용하세요. 예제 클라이언트는 거절 응답과 재조회 결과의 `capacity`가 일치하면 그 수량을 한 번 새로 검토하고, 검토가 유효할 때만 확정합니다. 한도가 없거나 서로 다르면 멈춥니다.

실제 AI에 연결하려면 [MCP 설정](../../docs/framework/headless.ko.md)의 앱 경로를 지정하고 인자를 `["mcp","seats"]`로 바꾸세요. 직접 연결한 AI는 예제 클라이언트를 거치지 않습니다. 직접 호출자가 4석을 새로 검토하면 엔진은 그 4석을 확정할 수 있게 합니다. 사용자가 수량 변경과 확정을 허용했는지는 호출자가 확인해야 합니다. [동의 조건 검사](../../scripts/framework/booking-headless.mjs)를 참고하세요. 다음과 같이 요청하세요.

> 이번 회의는 정확히 두 자리를 검토하고 확정해 주세요. 검토가 성공한 뒤 현재 수량이 두 자리이고 검토 때의 리비전이 그대로일 때만 확정하세요. 거절되거나 검토가 만료되면 현재 상태를 다시 읽고 이유를 알려 주세요. 수량을 대신 정하거나 같은 요청을 반복하지 마세요.

## 웹 화면과 비교하기

같은 터미널에서 rustup과 Python 3을 사용합니다. MCP 프로세스와 웹 화면의 상태는 서로 공유되지 않습니다.

```sh
rustup target add wasm32-unknown-unknown
./node_modules/.bin/kkwari build --brief
cp "$repo/examples/booking/index.html" "$repo/examples/booking/app.mjs" approval.mjs dist/
python3 -m http.server 8080 --bind 127.0.0.1 --directory dist
```

[로컬 페이지](http://127.0.0.1:8080/)에서 **Review**와 **Confirm**을 차례로 누르세요. 새로고침하면 초기화됩니다. 이번에는 4를 검토한 뒤 5로 바꿔 다시 검토하세요. 거절 후 4를 입력해도 **Review**를 다시 누르기 전까지 **Confirm**은 비활성 상태입니다.

[화면 코드](app.mjs)는 패널마다 `app.flows.seats.attach()`를 호출합니다. 새로고침하고 두 자리를 검토한 뒤 다음 두 상황을 각각 시험하세요.

- **패널 종료** — Request에서 **Hold approval**을 누르고 **Close**로 닫은 뒤 **Deliver held approval**을 누르면 닫힌 패널의 함수가 `STALE_VIEW`로 거절됩니다. Desk에서는 여전히 두 자리를 확정할 수 있습니다. 두 패널을 닫았다 다시 열어도 확정된 수량이 유지됩니다.
- **입력 변경** — 승인을 보류하고 Request를 열어 둔 채 다른 수량을 검토하세요. 이전 승인을 전달해도 새 수량이 확정되지 않습니다.

페이지가 로드된 뒤의 동작은 오프라인에서도 실행됩니다. 다시 로드할 때는 정적 파일에 연결할 수 있어야 합니다. 실습을 마치면 Ctrl+C로 서버를 종료하세요.

## 정원을 바꾸고 두 경로 다시 확인하기

[계약](seats/contract.json)은 1~8석을 입력으로 받지만 회의실 정원은 4석입니다. 모든 명령은 임시 앱 루트에서 실행하세요. 먼저 기존 정원 사례와 구현을 읽습니다.

```sh
./node_modules/.bin/kkwari context seats --case capacity
```

임시 앱의 `engine/features/seats/cases/capacity.json`을 다음 내용으로 교체하세요. 4석 요청을 거절한 뒤에도 3석이 검토 중이어야 합니다.

```json
{
  "name": "Four seats refused, three still under review",
  "scope": "public",
  "steps": [
    { "action": "seats.review", "input": { "quantity": 3 } },
    { "action": "seats.review", "input": { "quantity": 4 } }
  ],
  "expect": {
    "phases": ["blank", "seatReview", "seatDeclined"],
    "code": "UNAVAILABLE", "reason": "CAPACITY_EXCEEDED", "retryable": false,
    "requested": 4, "capacity": 3,
    "seatCount": 3, "confirmed": false,
    "actions": ["seats.review"], "effects": []
  }
}
```

기존 규칙으로 검사하세요.

```sh
./node_modules/.bin/kkwari check seats --case capacity --brief
```

기존 규칙은 4석 확정을 허용하므로 `$.expect.actions[1]`에서 처음 달라집니다. `engine/features/seats/mod.rs`의 `const CAPACITY: u32 = 4;`를 `const CAPACITY: u32 = 3;`으로 바꾼 뒤 다시 검사하고 빌드하세요.

```sh
./node_modules/.bin/kkwari check seats --case capacity --brief
./node_modules/.bin/kkwari check --brief
./node_modules/.bin/kkwari build --brief
node agent.mjs --confirm 3 4
```

마지막 명령은 3석을 남기고 종료 코드 1로 멈춰야 합니다. 이제 `node agent.mjs --confirm --allow-capacity 7`을 실행하면 3석을 새로 검토하고 확정합니다. 위의 Python 서버를 다시 시작하고 브라우저를 새로고침해서 같은 순서로 확인하세요.
