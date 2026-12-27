# ![kkwari](docs/brand/kkwari.svg)

[English](README.md) · [프레임워크 안내](docs/framework/README.ko.md) · [예제](examples/README.ko.md) · [문서 목록](docs/README.md)

**꽈리(kkwari)는 사람에게는 웹 화면을, AI에게는 직접 읽고 실행할 수 있는 도구를 제공합니다.** 두 인터페이스에 적용할 업무 규칙은 Rust로 한 번 작성합니다.

[좌석 예약 예제](examples/booking/README.ko.md)에서 “두 자리를 확정해 주세요”라는 요청을 처리해 보세요.

| 사용하는 사람과 도구 | 두 자리를 검토하고 확정하는 방법 |
| --- | --- |
| 웹 사용자 | 좌석 수를 입력하고 **Review**를 누릅니다. 두 자리가 검토 중인지 확인하고 **Confirm**을 누릅니다. |
| AI 에이전트 | MCP의 `view_get`으로 현재 값과 허용 동작, 입력 형식을 읽습니다. `view_send`로 `seats.review`를 실행하고 요청과 검토 결과가 일치할 때 `seats.confirm`을 보냅니다. |
| 자동화 스크립트 | CLI의 `run seats`로 같은 동작을 한 줄에 하나씩 JSON으로 보냅니다. |

AI는 버튼 이름이나 패널 위치를 알 필요가 없습니다. 네 자리를 검토하다 다섯 자리로 바꾸면 [정원 규칙](examples/booking/seats/mod.rs)이 변경을 거절합니다. 기존 네 자리는 여전히 검토 중입니다. 예제의 화면과 MCP 클라이언트는 새 요청에 대한 승인을 이전 네 자리에 사용하지 않습니다.

브라우저는 Worker에서 WebAssembly로 규칙을 실행합니다. 0.1.0의 CLI와 MCP는 외부 통신이 없는 공개 업무만 실행하며, 각각 별도 세션을 엽니다. 좌석 예제는 메모리에서만 동작합니다. 로그인과 주문, 실시간 갱신은 [Print Club](examples/club/README.ko.md)의 Go 서버를 직접 실행해 볼 수 있습니다.

[좌석 예제로 두 경로 비교하기](examples/booking/README.ko.md) · [AI로 업무 실행하기](docs/framework/headless.ko.md) · [AI에 구현 맡기기](docs/framework/README.ko.md#ai에-업무-변경-맡기기)

## 소스에서 카운터 실행하기

macOS 또는 Linux에서 Node.js 24 이상, npm, 최신 안정판 Rust와 Cargo, rustup, 네이티브 링커를 준비하세요. 첫 검사 때 Cargo가 의존성을 내려받을 수 있습니다.

저장소를 한 번 복제하세요. 이미 복제했다면 저장소 최상위 폴더에서 시작합니다.

```sh
git clone https://github.com/carlos-dev-yang/kkwari.git
cd kkwari
```

[CLI와 SDK](packages/kkwari/README.ko.md)를 로컬 npm 패키지로 만들고 임시 앱에 설치합니다. 예제는 저장소에만 남습니다.

```sh
npm run pack:framework
APP="$(mktemp -d)/counter"
mkdir -p "$APP/vendor"
cp dist/framework/kkwari-0.1.0.tgz "$APP/vendor/"
cd "$APP"
npm init -y
npm install --save-dev --offline --ignore-scripts --no-audit ./vendor/kkwari-0.1.0.tgz
./node_modules/.bin/kkwari init
./node_modules/.bin/kkwari new meter
./node_modules/.bin/kkwari context meter --case add
./node_modules/.bin/kkwari check meter --brief
```

결과에서 `"ok":true`, `"cases":2`, `"viewChecks":1`을 확인하세요. [add 사례](scripts/template/cases/add.json)는 1을 두 번 더해 **2**가 되는지 확인하고 초기화한 뒤 9를 더해 최종 합계 **9**를 확인합니다. 기존 앱에 설치하려면 [설치 안내](docs/framework/README.ko.md#한-번만-준비하기)를 따르세요. `engine/`이 이미 있으면 `init`은 중단됩니다.

임시 앱의 `engine/features/meter/`를 열어 보세요. `contract.json`에는 입력과 상태 전이를 선언하고 `mod.rs`에는 규칙을 구현합니다. `context`는 두 파일과 선택한 사례를 함께 보여 줍니다. `check`는 업무 결과를 `cases/`와 대조하고 화면에 보이는 필드와 동작을 `views.json`과 비교합니다.

## 화면 없이 실행하기

임시 앱에서 `./node_modules/.bin/kkwari run meter`를 실행합니다. 첫 줄의 `revision` 값을 아래 `REVISION` 자리에 넣고 실행 중인 터미널에 한 줄로 입력하세요.

```json
{"revision":"REVISION","action":"meter.add","input":{"amount":1}}
```

응답의 `rows[0].meterCount`가 **1**이고 `meter.clear` 동작이 새로 생깁니다. `{}`를 보내면 현재 상태를 읽을 수 있습니다. `Ctrl+D`로 세션을 종료하세요. [CLI와 MCP 예제](docs/framework/headless.ko.md)에서는 같은 규칙을 스크립트로 실행합니다.

## 합계를 화면에 표시하기

같은 임시 앱에서 브라우저용 모듈을 만드세요. 브라우저는 새 세션으로 시작합니다.

```sh
rustup target add wasm32-unknown-unknown
./node_modules/.bin/kkwari build
```

생성된 `dist/kkwari/` 폴더 옆에 아래 코드를 `dist/index.html`로 저장하세요.

```html
<!doctype html>
<html lang="ko">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>꽈리 카운터</title>
<button disabled>+1</button>
<output aria-label="합계">—</output>
<button id="reset" hidden>초기화</button>

<script type="module">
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
</script>
</html>
```

웹 서버에는 `dist/`만 공개하세요. Python 3이 있다면 앱 최상위 폴더에서 다음 명령을 실행합니다.

```sh
python3 -m http.server 4173 --bind 127.0.0.1 --directory dist
```

[카운터](http://127.0.0.1:4173/)에서 **+1**을 두 번 눌러 **2**가 되면 **초기화**를 눌러 0으로 되돌리세요. `Ctrl+C`로 서버를 종료합니다.

앱은 문서당 한 번 엽니다. 화면을 제거할 때 `screen.detach()`를 호출하면 그 화면이 보관한 동작만 만료되고 다른 화면은 계속 실행됩니다. [화면 연결 방법](docs/framework/flows.ko.md)과 [React·Vue·DOM으로 카운터 공유하기](examples/renderers/README.ko.md)를 참고하세요.

## 저장소 둘러보기

- [규칙을 바꾸고 검증하기](docs/framework/booklet.ko.md)에서 먼저 실패할 사례를 작성한 뒤 Rust 코드를 고쳐 보세요.
- [기존 API를 연결](docs/framework/rest.ko.md)하거나 로그인 업무에 [호스트 규격](packages/kkwari/HOST.ko.md)을 적용할 수 있습니다.
- [설계와 코드 구조](docs/architecture.ko.md)를 확인하고 저장소 루트에서 `npm run test:framework`로 [설치본을 검증](docs/framework/README.ko.md#프레임워크-개발-시-검증)할 수 있습니다.

꽈리 0.1.0은 이 저장소의 소스로 제공합니다. [MIT 라이선스](LICENSE) · [제3자 구성요소와 미디어](THIRD_PARTY.md) · [참여 안내](CONTRIBUTING.md) · [보안](SECURITY.md)
