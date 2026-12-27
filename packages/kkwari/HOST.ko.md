# 로그인한 사용자의 업무 연결하기

[English](HOST.md) · [첫 업무](README.ko.md)

kkwari 0.1.0의 호스트는 브라우저 Worker 안에서 실행됩니다. 카운터 같은 로컬 업무에는 API가 필요 없습니다. 로그인이나 데이터 공유가 필요하다면 앱의 서버에 아래 경로를 추가하세요. 로그인 화면과 저장소는 앱이 관리합니다. 별도 예제인 Print Club에서는 내 컴퓨터에서 Go 서버를 실행해 네 업무를 연결해 볼 수 있습니다.

## 연결할 업무 고르기

생성된 Cargo 설정 옆에 `engine/host.json`을 만드세요. 처음에는 업무 하나로 시작할 수 있습니다. 직접 호출하는 HTTP 업무에는 `version`, `session`, `effects`, 그리고 `scope`와 `grants`를 지정한 모듈 하나면 됩니다. 처음부터 데이터가 필요할 때 초기 조회를 추가하고 외부 변경을 받아야 할 업무만 구독합니다.

아래는 Print Club 전체 설정입니다. 업무명과 명령은 앱에서 컴파일하는 계약에 선언돼 있어야 합니다.

```json
{
  "version": 1,
  "session": "/api/session",
  "effects": "/api/effects",
  "socket": "/api/socket",
  "events": "/api/events",
  "modules": {
    "market": {"scope":"review","grants":["customer"],"open":"market.read","refresh":"market.read","follow":"ws"},
    "social": {"scope":"review","grants":["member"],"open":"social.read","refresh":"social.read","follow":"sse"},
    "pulse": {"scope":"review","grants":["observer"],"open":"pulse.read","input":{"minutes":1},"refresh":"pulse.tick","follow":"sse"},
    "gallery": {
      "scope":"review","grants":["audience","voter","curator"],
      "open":"gallery.read","refresh":"gallery.read","follow":"ws","via":"ws"
    }
  }
}
```

| 필드 | 의미 |
| --- | --- |
| `session`, `effects` | 같은 출처의 경로입니다. 슬래시로 시작하며 각 구간에 영문자, 숫자, 밑줄, 하이픈을 쓸 수 있습니다. 최대 256자이며 쿼리, 프래그먼트, 리다이렉트는 허용하지 않습니다. |
| `scope`, `grants` | 실행 범위는 `review` 또는 `propose`입니다. 빌드에서 허용할 권한의 상한을 지정합니다. 이 안에서 실제 권한을 결정하는 주체는 서버입니다. |
| `open`, `input` | `blank`에서 가능한 첫 조회와 명령 입력입니다. 입력이 비었으면 `input`을 생략할 수 있습니다. 서버로 보낼 요청은 Rust가 계산합니다. |
| `follow`, `refresh` | `ws` 또는 `sse`와 해당 전송 경로를 지정합니다. 구독하는 업무는 양의 정수 `sequence`를 노출하고 첫 조회 직후 갱신 명령을 제공해야 합니다. 갱신 명령의 입력은 비어 있어야 하며 서버 요청은 Rust가 현재 상태에서 계산할 수 있습니다. |
| `via` | 기본 명령 전송은 HTTP입니다. `follow`와 `via`를 모두 `"ws"`로 지정하면 소켓에서 명령과 회신도 주고받습니다. SSE는 알림만 전달합니다. |

`contract.json`에 권한, 명령, 외부 요청과 표시할 열을 선언합니다. 각 권한으로 볼 수 있는 열과 실행할 수 있는 동작을 `views.json`에 먼저 적으세요. 설정한 입력으로 첫 조회에 성공하고 직후에 갱신을 허용하는 예제가 필요합니다. 편집 중에는 해당 업무만 검사하고, 배포 전에는 전체를 검사하고 빌드하세요.

```sh
./node_modules/.bin/kkwari check market --brief
./node_modules/.bin/kkwari check --brief
./node_modules/.bin/kkwari build --brief
```

빌드 결과의 `hosted`에는 호스트에 연결한 업무가 나옵니다. 선언하지 않은 업무는 공개 범위로 남습니다. `requiresEndpoint`가 참이면 인증 업무가 같이 있어도 공개 조회 경로를 `startKkwari({endpoint: '/public/lookup'})`처럼 전달해야 합니다. 호스트 설정을 생략하면 기존 로컬·공개 조회 앱으로 동작합니다. 설정 오류가 있으면 빌드가 중단됩니다. 오류 코드, 파일과 `$.modules.pulse.refresh` 같은 경로를 확인하세요.

## 브라우저 세션 열기

1. HTTPS 또는 localhost의 같은 출처에서 화면과 생성된 `dist/kkwari/`의 브라우저 자산을 제공합니다. 디렉터리 구조와 MIME 타입을 유지하세요. 한 버전의 파일을 함께 배포합니다. 화면과 Worker가 빌드 식별자를 대조하고 Worker는 Wasm 바이트를 확인합니다. 서로 다르면 `INCOMPATIBLE`로 거부합니다. 사용자 권한은 별도로 서버에서 확인해야 합니다.
2. Worker 시작 전에 앱의 기존 로그인 절차를 완료하세요. 자격 증명을 클라이언트 소스나 URL에 넣지 마세요. 서버는 쿠키를 보호하고 모든 쓰기에서 출처, 현재 세션, 권한, 자원 버전과 금액을 확인해야 합니다.
3. Worker가 `GET /api/session`을 호출합니다. 응답에는 아래 필드만 담고 `permissions`의 키를 호스트에 선언한 업무명과 정확히 맞춥니다. 중복 권한이나 선언 범위 밖의 권한은 허용하지 않습니다. `actor`와 `id`는 영문자, 숫자, 밑줄, 하이픈으로 된 1~64자입니다. ID는 이번 실행과 서버 세션을 연결합니다. 서버는 쿠키도 독립적으로 검증합니다.

```json
{
  "protocol":"kkwari.session/1",
  "id":"sample-session-4",
  "actor":"mina",
  "permissions":{
    "market":["customer"],
    "social":["member"],
    "pulse":["observer"],
    "gallery":["audience","voter"]
  }
}
```

필수 업무의 진입 권한이 없으면 앱 전체가 종료됩니다. 한 세션에서 사용자와 권한 집합을 유지하세요. Worker가 재연결할 때 다시 확인합니다. 서버가 401·403 또는 실시간 채널에서 권한 철회를 알리면 이 앱이 가진 모든 업무를 닫습니다. 화면에 남아 있는 초안을 지우고 로그인으로 안내하세요. 새 로그인과 계정 전환은 새 문서로 시작합니다.

아래 예제는 `<output></output><button disabled>검토</button>`이 있는 페이지에서 불러올 모듈입니다. 문서 하나에서 앱은 한 번만 열 수 있습니다. 화면이 바뀔 때 앱 소유자를 유지합니다.

```js
import { startKkwari } from './kkwari/index.mjs'

const app = await startKkwari({ lang: 'ko' })
const screen = app.flows.market.attach()
screen.watch(market => {
  document.querySelector('output').value = market?.row?.totalKrw ?? ''
  const review = market?.actions.review
  const button = document.querySelector('button')
  button.disabled = !review
  button.onclick = review ? () => review().catch(console.error) : null
})
```

- `app.actor`는 현재 동작을 발행한 Worker가 확인한 공개 사용자명입니다. 표시할 때 앱에서 직접 읽으세요. 종료하면 `undefined`가 됩니다.
- 구독 업무가 있으면 읽기 전용 `app.connection`을 제공합니다. `watch`, `subscribe`, `getSnapshot`으로 업무별 상태를 확인합니다. 채널이 준비되면 `online`, 끊기면 `reconnecting`, 연결된 상태에서 갱신 조회에 실패해 재시도 중이면 `delayed`입니다. 재연결과 지연 중에는 마지막 수신값임을 표시하세요. 연결만으로 주문 처리를 판단할 수 없습니다. 현재 화면의 동작으로 실행 가능 여부를 확인하고 제출한 건의 결과는 해당 회신에서 읽습니다. 종료 후에는 현재 연결 상태와 초기 상태가 모두 `undefined`가 됩니다.
- `watch`는 즉시 현재값을 주며 짧은 중간 상태를 합칠 수 있습니다. 동작을 호출하면 그 제출에 대한 회신을 받습니다. 이미 최신값이 바뀌었을 수 있으므로 화면은 구독값으로 그리고, 필요하면 `app.controller.isCurrent(receipt)`를 사용합니다. Promise 거부와 `receipt.code`를 함께 확인하세요. 화면을 뗄 때는 `screen.detach()`, 앱을 끝낼 때는 `app.close()`를 호출합니다.

## 서버 구현하기

**HTTP**에서 Worker는 호스트 요청에 `X-Kkwari-Session`을 붙여 `application/json`으로 POST합니다. 응답 형식과 JSON 타입, 허용 필드를 지켜야 합니다. 엔진이 응답을 검증한 뒤에 화면을 갱신합니다. 직접 실행한 조회와 자동 조회의 형식이 같습니다.

```json
{"action":"pulse.tick","input":{"minutes":5}}
```

성공하면 HTTP 200에 `{"kind":"fact","api":1,"data":…}` 형식으로 선언한 전체 데이터를 보냅니다. 재고 충돌은 409와 `{"kind":"failure","code":"STALE_RESOURCE"}`로 알릴 수 있습니다. 실패 상태에 성공 데이터를 담지 마세요. 응답 본문은 120 KiB 이내로 제한합니다. 요청 제한 시간은 5초입니다.

**실시간 알림**은 전송 방식마다 연결 하나를 공유합니다. WebSocket은 같은 출처의 텍스트 채널을 엽니다. 브라우저 출처와 쿠키를 확인한 뒤 첫 메시지 `{"type":"hello","id":"sample-session-4"}`를 검증합니다. SSE는 세션 헤더가 있는 GET 요청입니다. `text/event-stream`으로 매 이벤트를 즉시 보내세요. UTF-8 `data:` 줄, 주석과 빈 줄 구분을 지원합니다. 복구 기준은 접속할 때 받는 `ready`입니다.

첫 프레임은 해당 전송 방식에 묶인 업무의 현재 버전을 정확히 하나씩 알립니다. 아래는 각각 소켓과 SSE 예시입니다.

```text
{"type":"ready","revisions":{"market":1,"gallery":1}}
{"type":"change","module":"market","revision":2}
{"type":"ping"}
```

```text
data: {"type":"ready","revisions":{"social":1,"pulse":1}}

data: {"type":"change","module":"social","revision":2}

data: {"type":"ping"}

```

버전은 1부터 4,294,967,295 사이의 증가하는 정수입니다. 변경 알림이 오면 해당 업무가 다시 조회합니다. 중복되거나 더 오래된 알림은 건너뜁니다. 알림이 계속 도착하면 검증한 중간 데이터를 표시할 수 있지만 최신 상태를 따라잡기 전에는 쓰기가 제한됩니다. 모든 사건을 기록하거나 여러 업무를 한 시점에 묶어 읽는 기능은 없습니다. 유휴 시 15초가 지나기 전에 JSON ping을 보내세요. 재연결할 때 다시 인증하고 추가 변경이 없어도 현재 버전을 전달합니다. 권한을 철회할 때는 `{"type":"end","code":"FORBIDDEN"}` 또는 `EXPIRED`로 알립니다. 프레임 전체를 128 KiB보다 작게 유지하세요.

**소켓 명령**마다 요청 ID가 일치하는 `response`를 한 번 보냅니다. 아래는 조회와 실패 예시입니다. 성공한 `response`에는 HTTP와 같은 fact 객체를 담습니다.

```text
{"type":"request","id":"00000000-0000-4000-8000-000000000001","action":"gallery.read","input":{}}
{"type":"response","id":"00000000-0000-4000-8000-000000000001","response":{"kind":"failure","code":"UNAVAILABLE"}}
```

**결과가 불확실한 쓰기**에는 논리적인 변경 한 건마다 안정적인 거래 참조를 사용합니다. 참조와 처리 결과를 한 번에 저장하세요. 동일 요청은 기존 결과를 돌려주고, 다른 입력에 참조를 재사용하면 거부하세요. 브라우저가 한 번 호출해도 연결이 끊기면 HTTP 요청이 여러 번 도착할 수 있습니다. 회신을 받지 못했을 때 별도 결과 조회가 필요한지는 업무가 결정합니다. 소켓을 쓸 수 없을 때 계약에 선언한 복구 조회를 HTTP에서 허용하세요. 처리 여부를 알아보려고 쓰기를 새로 보내지 마세요.

### 결과 조회가 쓰기 요청을 앞지를 때

Print Club에서는 `status`와 `audit`에 대한 `404 NOT_FOUND`가 **조회한 시점에 기록이 없다**는 뜻입니다. 원래 요청이 아직 도착할 수 있습니다. 이때나 응답 형식이 잘못됐을 때는 원래 참조와 초안을 유지하고 결과 확인만 허용합니다. 화면을 떼었다가 붙여도 새 참조로 다시 제출하지 않습니다.

- 원래 쓰기가 먼저 저장되면 같은 참조로 처리 결과를 돌려줍니다. 이미 저장된 결과는 서버를 다시 시작해도 유지합니다.
- 예제 서버는 첫 조회에서 기록을 찾지 못하면 유예를 시작합니다. 5초 이상 지난 뒤 다시 조회해도 기록이 없으면 서버가 쓰기와 같은 잠금 안에서 이 참조로 더 이상 저장할 수 없도록 처리합니다. **그 뒤에만** 조회에 `409 STALE_RESOURCE`를 반환합니다. 늦게 도착한 원래 쓰기도 거부합니다. 앱은 최신 데이터를 다시 읽은 뒤 사용자가 새로 제출하게 합니다. 브라우저의 타임아웃만으로 실패를 확정할 수 없습니다.
- 이 규약을 따르는 업무는 Rust에서 `Problem::write_uncertain()`으로 직접 제출 오류를, `Problem::receipt_pending()`으로 결과 조회 오류를 구분합니다. 다른 호스트가 조회의 409를 다른 뜻으로 사용한다면 먼저 응답을 변환하세요. 권한 철회는 접근을 끝내며 저장 성공을 의미하지 않습니다.

이 규격은 로그인 업무와 서비스가 주고받는 메시지를 정의합니다. 해당 업무에서 기존 API의 데이터 모양이 다르면 서버 접점에서 변환합니다. 별도 모듈의 공개 GET은 [패키지 안내](README.ko.md)에 따라 `engine/reads.json`에 선언할 수 있습니다. Worker는 공개 GET에 쿠키와 세션 헤더를 보내지 않습니다. 임의 스크립트나 플러그인 주소, 사용자 권한을 실행 인수로 넘길 수 없습니다. `kkwari check`와 함께 실제 서비스와 브라우저의 연결도 검사하세요.

관련 표준과 지침은 [HTTP 재시도](https://www.rfc-editor.org/rfc/rfc9110.html#section-9.2.2), [WebSocket](https://websockets.spec.whatwg.org/), [SSE](https://html.spec.whatwg.org/multipage/server-sent-events.html), [세션 관리](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)를 참고하세요.
