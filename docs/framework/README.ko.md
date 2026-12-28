# 내 앱에서 kkwari 사용하기

[English](README.md) · [첫 카운터](../../README.ko.md) · [예제](../../examples/README.ko.md) · [설계와 코드 구조](../architecture.ko.md)

[좌석 예약 예제](../../examples/booking/README.ko.md)에서 사람은 화면의 입력 폼을 사용하고 AI는 현재 값과 허용된 동작을 직접 읽습니다. 두 경로에 같은 Rust 규칙이 적용됩니다. 기존 공개 로컬 업무를 **실행**하려면 [CLI와 MCP 안내](headless.ko.md)를, 업무 규칙을 **수정**하려면 [AI에 업무 변경 맡기기](#ai에-업무-변경-맡기기)를 참고하세요.

0.1.0 설치본에는 CLI, 계약 컴파일러, Rust 엔진과 브라우저 Worker가 들어 있습니다. 업무 규칙과 UI는 앱에 작성합니다. 카운터 같은 로컬 업무는 브라우저에서 정적 파일만으로 실행됩니다. 앱의 API가 필요하면 공개 HTTP 조회를 추가하거나 [호스트 규격](../../packages/kkwari/HOST.ko.md)에 따라 로그인, 저장과 실시간 갱신을 연결하세요. [Print Club](../../examples/club/README.ko.md)에는 직접 실행해 볼 수 있는 로컬 Go 서버가 들어 있습니다.

## 한 번만 준비하기

macOS 또는 Linux에서 Node.js 24 이상, npm, 최신 안정판 Rust와 Cargo, 네이티브 링커, rustup을 준비하세요. [복제한 저장소](../../README.ko.md#소스에서-카운터-실행하기) 루트에서 `npm run pack:framework`를 실행하면 `npm ci` 없이 `dist/framework/kkwari-0.1.0.tgz`가 생깁니다. [패키지 파일 목록](../../scripts/framework/files.txt)에서 어떤 파일이 포함되는지 확인할 수 있습니다.

아래 명령은 `package.json`이 있는 별도 앱에서 실행합니다. 첫 줄은 실제 설치 파일 경로로 바꾸세요. 앱을 옮겨도 `npm ci`가 동작하려면 설치 파일을 앱의 `vendor/`에 두고 상대 경로로 설치하세요.

```sh
npm install --save-dev /path/to/kkwari-0.1.0.tgz
./node_modules/.bin/kkwari init
./node_modules/.bin/kkwari new meter
./node_modules/.bin/kkwari context meter --case add
./node_modules/.bin/kkwari check meter --brief
rustup target add wasm32-unknown-unknown
./node_modules/.bin/kkwari build --brief
```

`runs`는 사례 하나를 엔진 하나에서 재생해 대조할 때마다 1씩 셉니다. 첫 검사는 2개 사례를 네이티브에서 총 2회 대조하고 화면 계약을 1회 확인합니다. 빌드의 최종 검사는 네이티브와 Wasm을 합해 총 4회 대조하고 화면 계약을 2회 확인합니다. 첫 Rust 컴파일 때는 의존성을 내려받을 수 있습니다. 이후에는 `.kkwari/target`에 있는 빌드 결과를 재사용합니다. Wasm 대상은 `build`에 필요합니다. `dist/kkwari/`에 생성된 파일을 사용하는 완전한 HTML 예제는 [첫 카운터](../../README.ko.md#합계를-화면에-표시하기)에서 확인하세요.

## 누가 무엇을 관리하는가

| 앱의 경로 | 관리 방법 |
| --- | --- |
| `engine/Cargo.toml`, `engine/compiler/Cargo.toml`, `engine/Cargo.lock`, `engine/build.rs` | 앱이 소유하는 Cargo 작업공간입니다. 설치본의 Rust 소스를 참조합니다. 버전 관리에 포함합니다. |
| `engine/reads.json` | [기존 공개 GET API](rest.ko.md)를 연결할 때 경로와 필드의 대응을 선언합니다. 인증이 필요한 조회는 세션 호스트에 둡니다. |
| `engine/host.json` | 로그인 및 실시간 연결을 설정할 때 업무와 함께 관리합니다. 인증 정보는 넣지 않습니다. |
| `engine/features/<id>/` | 업무 코드, 계약, 독립 기대값, 시험 응답을 함께 관리합니다. |
| `engine/published/<id>.json` | 선택 사항입니다. 사람이 승인한 계약을 여기에 보관하면 컴파일러가 이후의 인터페이스 변경을 검사합니다. |
| HTML, 컴포넌트, 서버 | 프로젝트가 쓰던 곳에 둡니다. 화면은 생성된 브라우저 모듈을 불러옵니다. |
| `node_modules/`, `.kkwari/`, `engine/target/`, `dist/kkwari/` | 생성물이므로 앱의 무시 목록에 추가하세요. CLI는 기존 무시 목록을 편집하지 않습니다. |

`init`은 기존 `engine/`을 덮어쓰지 않으며 상위 Cargo 작업공간을 편집하지 않습니다. 라이브러리와 실행 대상의 이름·경로, 컴파일러 의존성, 단일 업무 검사 기능과 빌드 스크립트 호출은 유지하세요. 앱의 `engine/Cargo.toml`에서 프로필을 조정할 수 있습니다. 프로젝트 Cargo 설정도 사용할 수 있습니다. 의존성을 바꾸면 앱의 잠금 파일을 갱신하고 검토하세요. CLI는 잠금 파일을 고정해 빌드합니다. 상위 폴더로 패키지를 끌어올리는 설치, Plug'n'Play, 전역 CLI와 심볼릭 링크 배치는 이번 설치 규격에서 검증하지 않았습니다.

`engine/` 옆에 별도 Rust 프로그램을 두고 `kkwari-engine = { path = "../engine" }`을 의존성으로 추가하면 앱의 라이브러리를 직접 호출할 수 있습니다. 컴파일할 때는 npm으로 설치한 Rust 소스가 필요합니다. [네이티브 소비자 시험](../../packages/kkwari/test/cargo.test.mjs)에 실제 호출이 있습니다. Cargo 빌드는 계약 컴파일러를 실행합니다. 별도 사례와 배포할 브라우저 결과의 검증에는 `kkwari check`와 `kkwari build`를 사용하세요.

기존 Cargo 작업공간의 멤버가 이 라이브러리를 참조한다면, 상위 `[workspace]`의 `exclude` 배열에 `"engine"`을 추가합니다. 상위 파일을 자동 변경하지 않으므로 기존 제외 항목과 멤버는 유지하세요. 예를 들어 앱 루트에 `host/`와 `engine/`이 나란히 있다면 상위 작업공간은 `members = ["host"]`, `exclude = ["engine"]`입니다. `engine/`은 자체 잠금 파일을 사용하는 독립 작업공간입니다.

### 빌드 설정과 입력 변경 감지

새 작업공간은 개발용으로 `debug = 0`, `incremental = false`를, 배포용으로 `opt-level = "s"`, `strip = "symbols"`를 설정합니다. 작은 앱에서 차지하는 용량을 줄이는 설정입니다. 디버그 심벌이나 증분 컴파일이 필요하면 앱의 `engine/Cargo.toml`을 편집하세요. 큰 앱에는 실제로 자주 하는 변경을 측정한 뒤 적용하세요.

CLI는 선택한 업무, 공유 규칙, Cargo가 해석한 로컬 의존성의 파일 내용을 확인하고 결과를 채택하기 전에 한 번 더 대조합니다. 수정 시각과 파일 크기를 유지한 변경도 감지합니다. 사용자 정의 빌드 스크립트와 절차 매크로가 임의로 읽는 파일은 이 범위에서 빠질 수 있습니다. 신뢰할 수 있는 Rust 의존성을 사용하고 입력을 명시하세요.

## 업무 하나 바꾸기

[제본 실습](booklet.ko.md)에서는 새 npm 앱에 업무를 가져옵니다. 기존 48쪽 규칙을 먼저 실패시킨 뒤 40쪽으로 바꾸고 화면 없이 결과를 검증합니다.

1. `context <id> --case <name>`으로 기존 사례 하나를 읽습니다. 컴파일이 실패해도 사용할 수 있습니다. 새 사례를 추가하려면 먼저 `context <id>`로 목록을 확인하세요. 업무가 없다면 `new meter`나 조회용 `new stock --api`로 만듭니다. `files`에서 `fixture.mjs`처럼 `sources`에 본문이 없는 파일도 확인하세요. `--view`를 붙이면 계약, 선택한 사례, 화면 기대값으로 범위가 좁아집니다.
2. 요구사항에서 입력, 예상 전이, 출력, 허용 동작과 외부 요청을 도출해 `cases/*.json`에 적습니다. 구현을 고치기 전에 `check <id> --case <name>`을 실행하고 처음 차이가 난 지점이 의도한 변경과 맞는지 확인합니다. 이 사례를 다음 검사에도 사용하세요.
3. `contract.json`에는 타입, 권한, 단계, 요청, 공개할 열과 생략할 필드를 선언합니다. `mod.rs`에서 생성된 `Handler`를 구현합니다. 엔진이 입력과 전이를 검사하고 호스트가 I/O를 실행합니다. 다른 업무의 순수 규칙은 `imports`를 선언한 뒤 `rules.rs`로 공유합니다.
4. `views.json`에는 역할별로 허용할 필드와 동작을 적습니다. 공개 업무에는 추가 권한이 없는 사례가 필요합니다. 로그인 업무에서는 `engine/host.json`에서 정한 권한과 첫 조회, 입력을 검사하세요. `new stock --api`처럼 조회를 시험할 때 `fixture.json`에는 모의 서비스가 줄 데이터를 적습니다.
5. 같은 사례를 다시 검사하고 업무 전체, 앱 전체로 검사 범위를 넓힙니다. 사례 하나만 검사하면 필수 사례 요건을 확인하지 않습니다. 업무 하나만 검사하면 다른 업무와의 이름 충돌을 발견할 수 없습니다.

```sh
./node_modules/.bin/kkwari check meter --case add --brief
./node_modules/.bin/kkwari check meter --brief
./node_modules/.bin/kkwari check --brief
./node_modules/.bin/kkwari build --brief
```

업무 폴더마다 사례가 최소 두 개 필요하며, 단계의 `reject`나 최상위 `expect.code`가 있어야 합니다. [작업 지침](../../packages/kkwari/AGENTS.md)에 따라 각 명령의 수락, 출력값, 외부 요청과 쓰기 응답 유실을 다루세요. 독립 인수 시험은 JSON 시나리오가 들어 있는 폴더를 `check --against ./acceptance` 또는 `build --against ./acceptance`에 지정합니다. 업무 내부 사례에 더해 실행합니다. 독립 기대값을 실제 실행 결과로 덮어쓰지 마세요.

`new meter`로 만든 카운터는 계약 버전 1로 시작합니다. 예제를 실행할 때는 버전을 관리할 필요가 없습니다. 앱에서 공개한 계약의 변경을 추적하려면 검토한 `engine/features/meter/contract.json`을 `engine/published/meter.json`에 보관하세요. 이후 검사 대상 인터페이스가 달라질 때는 버전을 올려야 합니다. 명령 설명과 모의 설정은 비교에서 제외합니다. 기준을 변경할 때는 별도로 검토하세요.

전체 검사와 빌드에서 승인한 업무 폴더가 사라지면 `MISSING_PUBLISHED_MODULE`로 중단합니다. 업무를 의도적으로 삭제할 때는 해당 승인 파일의 삭제도 함께 검토하세요. 업무 하나만 지정한 검사는 다른 업무를 빌드하지 않습니다.

### AI에 업무 변경 맡기기

`init`을 실행한 뒤 앱의 `engine/AGENTS.md`를 AI가 먼저 읽도록 하세요. [설치본 안내](../../packages/kkwari/README.ko.md#ai가-업무-규칙을-수정할-때)에 카운터 한도를 낮추는 요청 예시가 있습니다. 거절 전후에 할 수 있는 일, 공개하지 않을 정보, 저장 여부를 확인할 기준을 알려 주세요. 처음 실패한 검사, 변경 파일, 최종 결과와 확인하지 못한 범위를 보고받으세요. 화면을 수정했다면 실제 브라우저에서 표시값과 버튼을 독립 기대값에 대조합니다.

### 업무 결과와 화면 검사

| 상황 | 확인 방법 |
| --- | --- |
| 계약 범위를 벗어난 입력 | 사례 실행 전에 검증이 중단됩니다. 공개 로컬 업무는 CLI에서, 호스트를 쓰는 업무는 브라우저에서 해당 입력을 별도로 시험하세요. |
| 상태를 유지하는 명령 거절 | 허용되지 않은 동작은 단계의 `reject`에 `NOT_ALLOWED`를, 업무 규칙을 위반한 입력은 `INVALID_INPUT`을 적습니다. 거절 후 유지되는 값과 동작을 확인합니다. |
| 새 단계로 전이하는 업무 거절 | [좌석 규칙](../../examples/booking/seats/mod.rs)은 `Ok(Change::to(Phase::SeatDeclined).error(Problem::Unavailable))`을 반환합니다. 단계의 `reject`는 생략합니다. [사례](../../examples/booking/seats/cases/capacity.json)에서 `expect.code`(`UNAVAILABLE`), `expect.phases`, 거절 사유와 `expect.actions`를 확인하고 [`views.json`](../../examples/booking/seats/views.json)에서 공개할 `fields`와 `actions`를 검증합니다. |
| 외부 서비스 실패 | 단계의 `faults.malformed` 또는 `faults.offline`을 `true`로 설정하고 `reject`는 생략합니다. `expect.code`로 오류를 확인합니다. 단계별 `expect`는 해당 시점의 전체 결과를, 최상위 `expect`는 명시한 키를 대조합니다. |
| 쓰기 응답 유실 | 쓰기 단계에 `faults.drop`을 설정합니다. `expect.requests`에서 한 번만 쓰고 같은 참조로 결과를 자동 조회하는지 확인합니다. |

`--case`와 `views.json`의 `case`에는 파일명에서 `.json`을 뺀 값을 씁니다. `cases/reject.json`의 `name`이 “invalid reply”여도 `reject`를 사용하세요. `expect.requests`를 검사할 때는 모든 요청의 `action`, `input`, `afterMs`를 순서대로 적습니다.

검사기는 첫 수락 단계부터 끝까지 실제 컨트롤러를 통해 같은 명령을 실행하고 상태 전이와 외부 요청을 대조합니다. 일반 업무 결과는 맞아도 화면에 연결할 수 없으면 `PROJECTION_MISMATCH`에서 해당 단계를 확인하세요. 공개 사례는 추가 권한 없이 실행하며 다른 범위의 구조 검사에는 해당 업무의 모든 권한을 사용합니다.

권한별 검사는 `views.json`에 별도로 작성합니다. 선택한 사례를 가리키는 항목이 없으면 `viewChecks: 0`으로 통과할 수 있습니다. 예를 들어 투표자의 목록에 어떤 열이 있어야 하는지 아래처럼 적습니다.

```json
{"case":"read","step":1,"scope":"review","grants":["audience","voter"],
 "fields":["sequence","turn","round","open","timed","remaining","total","leaders","choice","works"],
 "groups":[{"name":"works","fields":["sku","title","votes","percent","leader","canCast"]}],
 "actions":["gallery.read","gallery.cast"]}
```

[Print Club 투표 사례](../../examples/club/tests/gallery/views.json)에서 관람자는 `choice`와 `works[].canCast`를 볼 수 없습니다. `groups`를 지정하면 빈 목록에서도 그룹과 열 순서를 대조하며 각 원소의 키도 검사합니다. `groups: []`는 그룹이 없어야 한다는 뜻입니다. `groups`를 생략하면 최상위 열과 동작만 비교합니다. 일부 행에 값이 없어도 되는 열은 같은 수준의 `fields`에 포함하고 `"optional":["tag"]`처럼 명시하세요. 허용한 열 설명은 남고 값이 없는 행에서는 해당 속성만 생략됩니다.

## 컨트롤러 연결하기

문서에서 앱을 한 번 열고 교체할 화면마다 [업무별 Reader](flows.ko.md)를 연결합니다. 모두 같은 컨트롤러를 사용합니다. `new stock --api`로 생성한 조회 업무를 포함해 다시 빌드한 뒤, `<button disabled>`과 `<output>`이 있는 페이지에서 `dist/main.mjs`를 다음과 같이 작성할 수 있습니다.

```js
import { startKkwari } from './kkwari/index.mjs'

const app = await startKkwari({ endpoint: '/api/effect' })
const screen = app.flows.stock.attach()
screen.watch(stock => {
  const button = document.querySelector('button')
  const row = stock?.row
  document.querySelector('output').value = String(row?.available ?? '—')
  const read = stock?.actions.read
  button.disabled = !read
  button.onclick = read
    ? () => read({ itemId: 'ink' }).catch(console.error)
    : null
})
```

화면을 뗄 때 `screen.detach()`를 호출합니다. 이미 보관한 동작도 만료됩니다. 화면과 별도로 계속 실행할 업무는 `app.flows.stock`에서 값을 읽거나 공통 `app.controller`를 사용하세요. 아래는 이 공통 인터페이스를 직접 사용할 때의 선택지입니다.

| 필요한 것 | 인터페이스 |
| --- | --- |
| 변경할 수 없는 최신 상태 | `controller.getSnapshot()`. 종료 중에는 해당 업무가 사라질 수 있습니다. |
| 첫 값과 이후 값 표시 | `controller.watch(render)`는 즉시 첫 값을 줍니다. 콜백은 동기식이며 화면을 뗄 때 반환된 `stop()`을 호출합니다. |
| 컴포넌트에 값 하나 연결 | `controller.select(state => state.meter?.rows[0]?.meterCount)`를 한 번 만듭니다. 원하는 렌더러를 별도로 설치하고 `kkwari/react` 또는 `kkwari/vue`의 `useKkwari`에 전달합니다. Vue는 읽기 전용 ref를 반환합니다. |
| 시간이 걸리는 표시 준비 | `reader.watchLatest(prepare, render)`의 취소 신호를 사용합니다. 더 최신 작업이 있으면 이전 작업 결과는 표시하지 않습니다. |
| 비동기 반복으로 최신 상태 받기 | `reader.changes()`는 느린 구독자에게 중간 상태 일부를 생략할 수 있습니다. 모든 사건이 필요한 경우 별도 이력으로 남깁니다. |
| 제출한 한 건의 결과 | `await controller.send(offer, input)`에 표시한 시점의 동작을 넘깁니다. 회신이 올 때 이미 더 최신 상태가 있을 수 있으므로 현재 화면은 구독 값으로 표시합니다. |

공용 Reader 구독만 해제하면 동작은 여전히 유효할 수 있습니다. `app.close()`는 이 문서의 앱을 영구 종료합니다. 페이지를 떠날 때 브라우저가 이전·다음 페이지 캐시에 문서를 보존하면 원래 앱이 재개됩니다. 일반 페이지 종료에서는 닫히며 새로고침은 새 문서를 만듭니다. 탭을 닫은 뒤 클라이언트 상태를 복구하는 기능은 없습니다.

## 실제 서비스 연결하기

공개된 JSON GET이 있다면 [기존 재고 API 연결](rest.ko.md)을 따르세요. 익명·같은 출처의 고정 경로를 `engine/reads.json`에 연결합니다. 아래 POST는 별도로 매핑하지 않은 공개 읽기에 사용합니다.

`new stock --api`가 요청과 응답 계약을 생성합니다. Worker는 `endpoint`에 지정한 같은 출처의 절대 경로에 `{"action":"stock.read","input":{"itemId":"ink"}}`를 JSON으로 POST합니다. 예제 서버의 정상 응답은 `{"kind":"fact","api":1,"data":{"itemId":"ink","available":42}}`입니다. 로컬 모의 데이터는 검증에서만 사용합니다. 요청 제한은 5초이며 리다이렉트를 거부합니다. 401이나 403을 받으면 모든 업무를 종료합니다. 서버가 접근 권한과 저장할 변경 사항을 최종 검증해야 합니다.

HTTPS 또는 localhost에서 생성 폴더 전체를 같은 버전으로 제공합니다. `.mjs`에는 JavaScript 모듈 MIME 타입, Wasm에는 `application/wasm`을 사용하세요. Worker와 파일은 페이지와 같은 출처에서 제공합니다. 콘텐츠 보안 정책을 사용한다면 Worker, Wasm과 필요한 서버 연결을 허용해야 합니다. 브라우저에 전달하는 코드는 누구나 읽을 수 있으므로 비밀값을 넣지 마세요. [로컬 예제 서버](../../examples/standalone/server.mjs)는 공개할 경로와 MIME 타입을 제한합니다.

같은 패키지 버전을 써도 앱 빌드 결과는 달라질 수 있습니다. 한 번에 만든 `dist/kkwari/` 전체를 `binding.mjs`와 `engine.wasm`까지 한 경로에 보관하세요. Worker 시작 중 `INCOMPATIBLE`이 나오면 배포 경로나 캐시에 다른 빌드가 섞였는지 확인하세요. 한 벌로 복구한 뒤 문서를 새로 여세요.

## 로그인 업무 연결하기

1. 앱의 로그인 폼에서 서비스에 인증을 요청합니다. 서비스가 같은 출처의 세션 쿠키를 발급합니다. `startKkwari`에 역할이나 인증 정보를 넘기지 마세요.
2. `engine/host.json`을 추가하고 다시 빌드합니다. [호스트 규격](../../packages/kkwari/HOST.ko.md)에서 설정 파일, 세션, 외부 요청과 실시간 메시지, 실패 처리를 확인하세요. [Print Club의 Go 코드](../../examples/club/server)에서 서버 구현도 볼 수 있습니다.
3. `build --brief`의 `requiresEndpoint`를 확인합니다. `requiresEndpoint`가 참일 때만 `endpoint`를 지정하세요. 로컬 업무, 경로를 지정한 GET 조회, 호스트에 등록한 업무만 있으면 `startKkwari()`로 시작합니다. 불필요한 주소를 전달하면 `INVALID_INPUT`으로 거절됩니다. 두 종류를 섞어도 같은 컨트롤러를 씁니다.
4. `follow`를 선언했다면 `app.connection`을 구독해 연결 상태를 표시합니다. 실행 가능한 동작은 현재 화면에서, 한 번의 제출 결과는 해당 회신에서 확인합니다. 재연결 중이거나 갱신에 실패해 `delayed`가 되면 마지막으로 받은 값임을 표시하세요. 권한이 사라지면 따로 보관한 초안도 지우고 새 문서에서 다시 로그인하세요.

## 화면 없는 실행과 에이전트

`./node_modules/.bin/kkwari run meter`는 JSON 줄 입력을 받고 `./node_modules/.bin/kkwari mcp meter`는 MCP 표준 입출력을 사용합니다. 두 명령 모두 로컬 동작만 있는 공개 업무에 한정합니다. 프로세스마다 독립된 상태를 유지하며 브라우저 세션을 이어받지 않습니다. [실행 예제](headless.ko.md)에서 현재 동작과 리비전을 읽는 방법을 확인하세요. 거절 뒤에는 이전 값에 대한 동작이 남을 수 있으므로 다시 조회해 사용자 요청과 대조한 뒤 실행하세요.

MCP에 직접 연결한 클라이언트를 포함해 각 클라이언트가 대안을 선택하거나 확정하기 전에 사용자 동의를 확인해야 합니다. 공개 로컬 예제는 사용자를 인증하거나 실제 주문을 전송하지 않습니다.

## 빌드 자동화

```js
import { check, build } from 'kkwari'

const focused = await check({ feature: 'meter', case: 'add', brief: true })
const result = focused.ok ? await build({ brief: true }) : focused
if (!result.ok) {
  console.error(result.error)
  process.exitCode = 1
}
```

Node API의 `project`에 앱 경로를 지정할 수 있습니다. 같은 CLI 검사를 독립 프로세스에서 실행합니다. 검사 실패는 `ok: false`를 반환합니다. 옵션을 잘못 주거나 프로세스에 문제가 생기면 Promise가 거부될 수 있습니다. CLI 실패는 종료 코드 1과 JSON 진단을 반환합니다. 이전 성공 빌드가 남아 있을 수 있으므로 성공 여부를 확인한 뒤 배포하세요. [API 타입](../../packages/kkwari/api.d.mts)과 [독립 기대값](../../packages/kkwari/test/acceptance.md)을 함께 볼 수 있습니다.

| 진단 | 다음 확인 |
| --- | --- |
| `PROJECT_EXISTS`, `OUTPUT_CONFLICT` | 기존 파일을 보존합니다. 직접 작성한 파일은 생성 폴더 밖으로 옮깁니다. |
| `PROJECT_BUSY` | 진행 중인 작업을 확인합니다. 오래된 잠금이라면 `.kkwari/run.lock`에 적힌 PID를 확인하고 정리합니다. |
| `SOURCE_CHANGED` | 변경한 파일을 모두 저장한 뒤 같은 검사를 다시 실행합니다. |
| `CACHE_CONFLICT` | `.kkwari/target`에 Cargo가 남긴 `CACHEDIR.TAG`가 없거나 경로가 다른 파일과 겹칩니다. 표시된 경로의 내용을 확인한 뒤 다른 위치에 옮기고 다시 실행하세요. |
| `ENGINE_VERSION_MISMATCH` | `engine/Cargo.toml`과 `engine/compiler/Cargo.toml`의 패키지 버전을 설치한 CLI와 맞추세요. 앱 루트에서 `cargo update --manifest-path engine/Cargo.toml -p kkwari-engine -p kkwari-compiler`를 실행하고 다시 빌드하세요. |
| `INPUT_TRACKING_REQUIRED` | 같은 패키지로 임시 앱에서 `init`을 실행해 `engine/build.rs`를 비교합니다. 직접 추가한 단계는 유지하고 `KKWARI_APP_INPUTS` 지시문을 복원합니다. Cargo 설정이 이 변수를 덮어쓰는지도 확인합니다. |
| `AMBIENT_INPUT`, `RULE_BOUNDARY` | I/O를 호스트로 옮기고 공유 규칙을 명시합니다. 이 검사는 신뢰할 수 없는 Rust를 격리하는 장치가 아닙니다. |
| `CASE_MISMATCH`, `VIEW_MISMATCH` | 첫 차이와 독립 사례, 계약을 확인합니다. 실제 출력으로 기대값을 덮어쓰지 않습니다. |
| `NO_PUBLIC_ENTRY`, `MISSING_PUBLIC_VIEW` | 공개 업무는 시작 동작과 화면 기대값을 확인합니다. 로그인 업무는 [호스트 설정](../../packages/kkwari/HOST.ko.md)에 권한과 시작 동작을 선언하고 해당 권한에서 보일 화면을 검사합니다. |
| `STALE_VIEW`, `DUPLICATE_OWNER` | 현재 표시에서 동작을 다시 얻고 문서의 기존 소유자를 공유합니다. |

## 프레임워크 개발 시 검증

저장소 루트에서 `rustup target add wasm32-unknown-unknown`을 한 번 실행해 두세요. `npm run check`는 소스와 Rust 작업공간, 설치본을 검사합니다. Rust 검사에는 rustfmt과 Clippy가 필요합니다. 설치본과 Rust 연동만 확인하려면 `npm run test:framework`를 사용하세요.

전체 검사는 Go를 설치하고 `npm ci`와 `./node_modules/.bin/playwright install chromium`으로 브라우저 도구를 준비한 뒤 `npm run verify`로 실행합니다. `check`에 웹, 안내 사이트와 Print Club 검사를 추가합니다. 각 항목은 아래 명령으로 따로 확인할 수 있습니다.

| 명령 | 검증 범위 |
| --- | --- |
| `npm run test:framework:web` | TypeScript, 문서의 코드, React·Vue·DOM, Worker 및 로컬 API |
| `npm run test:site` | 정적 안내 사이트와 실행 예제 |
| `npm run test:framework:existing` (선택, `verify`와 별도) | 기존 앱의 잠금 파일과 세 화면. [공유 카운터](../../examples/renderers/README.ko.md)의 React·Vue·esbuild를 설치한 npm 캐시 필요 |
| `npm run test:club` | 로컬 Go 서버의 세션 변경, 주문 저장, WebSocket·SSE 재연결 |

Firefox와 WebKit을 설치한 뒤 `KKWARI_BROWSERS=chromium,firefox,webkit`을 지정하면 웹 및 Print Club 검사의 일부를 세 브라우저에서 실행할 수 있습니다.
