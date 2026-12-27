# ![kkwari](docs/brand/kkwari.svg)

[English](README.md) · [프레임워크 안내](docs/framework/README.ko.md) · [독립 앱 예제](examples/standalone/README.ko.md) · [React · Vue · DOM](examples/renderers/README.ko.md)

**AI와 봇이 웹에서 업무를 자동화하려면 UI는 어떻게 달라져야 할까요?**

웹 앱은 ‘초기화’ 버튼을 그리기 전에 이미 합계를 지워도 되는지 판단합니다. 그 결과를 버튼으로만 보여 주면 봇은 화면에서 버튼을 찾아 활성화됐는지 다시 확인해야 합니다.

꽈리(kkwari)는 현재 값과 그 상태에서 허용된 동작을 함께 돌려줍니다. 웹 화면은 동작을 버튼으로 보여 주고, 자동화 스크립트나 AI 에이전트는 [CLI나 MCP로 업무를 직접 호출](docs/framework/headless.ko.md)합니다. 현재 두 명령은 외부 통신이 없는 공개 업무만 지원하며 프로세스마다 새 세션을 엽니다.

브라우저에서는 Worker가 Rust 업무 모듈을 WebAssembly로 실행합니다. React, Vue, HTML로 만든 화면이 앱 하나를 공유할 수 있습니다. 권한 확인과 결과 저장은 서버가 맡습니다.

이 구조는 코드를 작성하는 AI의 작업 범위도 줄이려는 시도입니다. 업무 규칙을 한 곳에서 고치고 화면을 띄우지 않은 채 작은 사례로 결과를 검증할 수 있어야 합니다. 초기 상태와 권한, 입력과 서버 응답이 같다면 어떤 경로로 호출하든 업무 판단과 외부 요청이 같아야 합니다.

[봇과 AI로 카운터 실행하기](docs/framework/headless.ko.md) · [안내 사이트](docs/site/ko/index.html) · [서버 연결](packages/kkwari/HOST.ko.md) · [Print Club 실습](examples/club/README.ko.md) · [설계 기록](docs/site/ko/architecture.html)

[프레임워크](docs/framework/README.ko.md) · [예제](examples/README.ko.md) · [아키텍처](docs/research/architecture.ko.md) · [연구](docs/research/README.ko.md) · [검증 자료](evidence/authoring/README.ko.md)

**꽈리 0.4.0은 소스로 공개했습니다.** 아직 npm 레지스트리에 배포하지 않았습니다. 꽈리의 코드와 문서, 예제에는 [MIT 라이선스](LICENSE)를 적용합니다. [제3자 구성요소와 미디어](THIRD_PARTY.md)에는 별도 조건이 적용됩니다.

먼저 이 저장소에서 [설치 파일을 만드세요](#로컬-설치-파일-만들기).

## 내 npm 앱에 설치하기

macOS 또는 Linux에서 Node.js 24 이상, npm, 최신 안정판 Rust와 Cargo, rustup, 네이티브 링커를 준비하세요. 첫 검사 때 Cargo가 의존성을 내려받을 수 있습니다. Go, React, Vue는 필요할 때만 설치하세요.

저장소 밖의 빈 폴더에서 시작하세요. 기존 npm 앱이라면 `npm init -y`는 건너뜁니다. `/path/to/kkwari-0.4.0.tgz`를 [로컬 설치 파일](#로컬-설치-파일-만들기)의 실제 경로로 바꿔 주세요.

```sh
npm init -y
npm install --save-dev /path/to/kkwari-0.4.0.tgz
./node_modules/.bin/kkwari init
```

앱을 옮긴 뒤에도 같은 경로에서 설치하려면 검토한 파일을 앱의 `vendor/` 폴더에 넣고 `./vendor/kkwari-0.4.0.tgz`로 경로를 지정하세요.

`init`은 `engine/`에 Cargo 프로젝트를 만들고 업무 폴더인 `engine/features/`는 비워 둡니다. 기존 프로젝트 지침은 그대로 두고 패키지의 작성 지침을 `engine/AGENTS.md`에 복사합니다.

`engine/Cargo.toml`, `engine/Cargo.lock`, `engine/build.rs`는 앱에서 직접 관리합니다. `engine/`이 이미 있으면 `init`은 기존 파일을 건드리지 않고 중단합니다.

## 규칙을 만들고 검사하기

```sh
./node_modules/.bin/kkwari new meter
./node_modules/.bin/kkwari context meter --case add
./node_modules/.bin/kkwari check meter --brief
rustup target add wasm32-unknown-unknown
./node_modules/.bin/kkwari build
```

첫 `check --brief` 결과에서 `"ok":true`, `"cases":2`, `"viewChecks":1`을 확인하세요.

`engine/features/meter/`를 열어 보세요. `contract.json`에는 입력과 허용할 상태 전이를 선언하고 `mod.rs`에는 규칙을 구현합니다. `context`로 해당 코드와 선택한 사례를 함께 읽을 수 있습니다. `check`는 업무 결과를 `cases/`의 기대값과 비교하고 화면에 보이는 값과 허용된 동작을 `views.json`과 대조합니다.

`add` 사례에서는 1을 더하고 초기화한 뒤 9를 더하므로 합계가 **9**여야 합니다. 합계가 10,000일 때 1을 더하면 `INVALID_INPUT`으로 거부하고 이전 합계를 유지해야 합니다. 규칙을 바꿀 때는 이렇게 예상한 결과를 사례에 먼저 적으세요.

기본 설정에서 `build`는 공개 업무마다 추가 권한 없이 실행할 수 있는 첫 동작과 같은 조건에서 화면을 검사할 사례가 있는지 확인합니다. 로그인이 필요한 업무라면 `engine/host.json`에 범위와 가능한 역할을 선언하고 `views.json`에 역할별 기대값을 적습니다. 각 사용자에게 어떤 역할을 부여할지는 서버가 결정합니다.

[제본 실습](docs/framework/booklet.ko.md)에서는 한도를 48쪽에서 40쪽으로 낮춰 봅니다. 41쪽짜리 제본 요청을 거부한 뒤 직전 계획이 그대로 남는지 확인하세요.

## 합계를 화면에 표시하기

`build`는 네이티브 Rust와 WebAssembly를 모두 검사한 뒤 `dist/kkwari/`에 브라우저 모듈과 관련 파일을 만듭니다. 이 파일들은 한곳에 두고 아래 코드를 `dist/index.html`로 저장하세요. 다시 빌드하면 `dist/kkwari/`만 교체합니다.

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

소스와 프로젝트 설정이 노출되지 않도록 웹 서버에서 `dist/`만 제공하세요. Python 3이 있다면 앱 최상위 폴더에서 `python3 -m http.server 4173 --bind 127.0.0.1 --directory dist` 명령을 실행합니다. [카운터](http://127.0.0.1:4173/)에서 **+1**을 누르면 **초기화** 버튼이 나타납니다. 한 번 더 눌러 **2**가 되면 **초기화**를 누르세요. 합계는 0이 됩니다. **초기화** 문구를 ‘지우기’로 바꿔도 봇이 받는 동작 이름은 그대로입니다. `Ctrl+C`로 서버를 종료하세요.

앱은 문서당 한 번만 엽니다. [업무별 구독](docs/framework/flows.ko.md)으로 현재 값과 허용된 동작을 함께 받습니다. 화면에 표시한 값과 함께 받은 함수를 호출하세요. 값이 갱신되면 이전 함수는 만료될 수 있습니다. 회신은 각각의 제출 결과를 나타냅니다. 외부 스토어를 쓴다면 `app.flows.meter.getSnapshot()`과 `subscribe`를 연결하세요.

화면을 제거할 때는 `screen.detach()`를 호출해 구독을 끝내고 그 화면이 보관한 동작을 무효로 만드세요. 같은 문서 안에서 경로를 바꾸면서 화면을 제거할 때도 마찬가지입니다. 문서의 `pagehide`와 `pageshow`는 SDK가 처리합니다. `app.close()`는 앱 전체를 영구 종료할 때만 쓰세요. 다시 시작하려면 새 문서를 열어야 합니다.

## API 조회 추가하기

```sh
./node_modules/.bin/kkwari new stock --api
./node_modules/.bin/kkwari check --brief
./node_modules/.bin/kkwari build
```

이제 `check --brief`는 사례 네 개를 검사합니다. `stock` 사례에서 모의 서버가 돌려준 `ink`의 재고는 **42**개입니다. 응답 형식이 잘못되면 `INVALID_RESPONSE`가 나오고 이전 수량은 사라집니다.

**새로고침하기 전에** `dist/index.html`에서 앱을 시작하는 줄을 아래와 같이 바꾸세요. `stock`은 기본으로 POST를 사용하므로 `/`로 시작하는 같은 출처의 서버 경로가 필요합니다. 경로를 생략하면 합계만 표시하는 화면에서도 `startKkwari()`가 `INVALID_INPUT`으로 실패합니다.

```js
const app = await startKkwari({ endpoint: '/api/effect' })
```

재고를 조회하려면 [독립 앱 예제](examples/standalone/README.ko.md)처럼 `stock.read` 동작을 보내세요. 앱 서버가 이 요청을 처리하고 권한을 확인해야 합니다. 정적 파일만 제공하는 서버로는 재고를 조회할 수 없습니다.

이미 GET 요청에 JSON을 반환하는 공개 API가 있다면 [기존 API 예제](docs/framework/rest.ko.md)를 따라 `engine/reads.json`에 경로를 지정하고 다시 빌드하세요. 모든 공개 조회를 연결해 `requiresEndpoint`가 `false`가 되면 `endpoint`를 생략할 수 있습니다.

## 화면 없이 합계 계산 자동화하기

설치한 앱에서 `./node_modules/.bin/kkwari run meter`를 실행하면 첫 줄에 현재 값과 허용된 동작이 JSON으로 나옵니다. `{}`를 한 줄 보내면 다시 읽을 수 있습니다. 1을 더하려면 `{"revision":"<방금 읽은 값>","action":"meter.add","input":{"amount":1}}`에서 `<방금 읽은 값>`을 응답에 담긴 `revision`으로 바꿔 한 줄로 보내세요. 새 응답의 동작 목록에 `meter.clear`가 생겼는지 확인하세요.

[CLI와 MCP 실습](docs/framework/headless.ko.md)에서 실제 요청 형식과 다음 상태를 읽는 법을 확인할 수 있습니다. 로그인 세션과 외부 쓰기는 브라우저 예제에서 검증합니다.

[실패 기록](docs/research/failures.ko.md)에는 엔진 검사를 통과하고도 화면에 잘못된 값이 표시된 원인이 나옵니다. [AI 작업 기록](evidence/authoring/README.ko.md)에서는 코드를 수정한 시간과 독립 검사에 걸린 시간을 따로 확인할 수 있습니다.

## AI의 작업 시간

미리 준비한 앱에서 AI가 표지 규칙을 바꾸는 데 걸린 시간의 중앙값은 꽈리 23.80초, 공용 JavaScript 28.39초였습니다. 앱 준비 시간을 더하면 각각 30.99초, 28.44초로 순서가 바뀌었습니다. 새 업무를 추가할 때도 꽈리가 더 오래 걸렸습니다. 작성 과제 28건과 [주문 화면 과제 8건](evidence/approval/README.ko.md)이 모두 통과해 오류율 차이는 확인하지 못했습니다.

[실험 비용](docs/research/README.ko.md)을 다시 계산하려면 개발 저장소나 프레임워크 소스 ZIP을 푼 최상위 폴더에서 `node experiments/authoring/report.mjs --costs`를 실행하세요.

## 두 사용자로 주문해 보기

[Print Club](examples/club/README.ko.md)은 같은 npm 패키지로 만든 독립 앱입니다. Rust 업무 모듈 네 개와 작은 Go 서버를 사용합니다. 브라우저 프로필 두 개를 열고 서로 다른 구매자 계정으로 로그인하세요. 입장 코드는 서버 터미널의 `codes`에서 각 계정에 맞는 값을 사용합니다.

두 번째 창의 차트에서 **매출**을 선택하세요. 첫 번째 창에서 블루 가든 두 장을 주문하면 합계는 56,000원입니다. 두 번째 창의 실시간 매출 차트가 바뀌는지 확인하세요. 게시글을 쓰거나 투표할 때도 다른 창을 새로고침하지 않고 결과를 볼 수 있습니다.

각 화면은 현재 상태를 구독하고 그 상태에서 허용된 동작을 보냅니다. 엔진은 배송비를 계산합니다. 주문 응답을 받지 못하면 다시 주문하기 전에 처음 보낸 요청의 결과부터 조회합니다. 서버는 권한을 확인하고 주문을 저장합니다. 요청 형식과 재연결 절차는 [호스트 안내](packages/kkwari/HOST.ko.md)에서 확인하세요. 브라우저 도구를 설치한 개발 저장소에서는 `npm run test:club`으로 독립 앱을 검증할 수 있습니다.

[0.4.0 검증 기록](evidence/framework/v0.4/README.ko.md)에서 주문 화면과 Worker의 판단, Go 서버에 저장된 결과를 대조할 수 있습니다. 이전 버전의 세션 호스트는 [0.3.1 호스트 검증 결과](docs/framework/host-validation.ko.md)에서 다룹니다.

## 로컬 설치 파일 만들기

0.4 개발 저장소나 전체 개발 ZIP, 선별한 소스 후보 중 하나를 준비하세요. 최상위 폴더에서 Node.js 24 이상과 npm으로 `npm run pack:framework`를 실행합니다. `npm ci`는 생략해도 됩니다. [설치 단계](#내-npm-앱에-설치하기)에서 `dist/framework/kkwari-0.4.0.tgz`의 절대 경로를 사용하세요. 개발 저장소에서는 `npm run test:framework`로 패키지를 검사할 수 있습니다.

사진을 제외한 소스만 검토하려면 같은 커밋에서 만든 [소스 파일 두 개](docs/open-source/checklist.ko.md)를 사용하세요. `kkwari-0.4.0-source-candidate.zip`만으로 기본 앱을 만들 수 있습니다. 로그인과 실시간 주문까지 보려면 그 옆에 `kkwari-0.4.0-club-source.zip`을 풀고 예제 안내를 따르세요.

- [프레임워크 안내](docs/framework/README.ko.md) · [설계와 Crux 비교](docs/framework/design.ko.md)
- [Folio](docs/kkwari/folio.ko.md)는 0.2 실습용 앱입니다. 저장소용 CLI와 전용 Go 서버로 npm 앱과 별개로 실행합니다.
- 현재 [외부 코드 기여](CONTRIBUTING.md)는 받지 않습니다. 검토 의견은 민감한 정보를 제외하고 초대를 받은 경로로 보내 주세요. [보안](SECURITY.md)과 [행동 강령](CODE_OF_CONDUCT.md)도 확인하세요.
