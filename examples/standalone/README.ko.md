# 인쇄 작업대

[English](README.md)

이 예제는 **별도 npm 프로젝트**에서 실행합니다. 프레임워크를 처음 설치하면 업무와 화면이 비어 있습니다. 이 폴더에는 인쇄 수량을 보는 두 화면과 작은 재고 서버가 들어 있습니다. 두 Rust 업무는 설치한 CLI로 직접 만듭니다.

**이미 빌드한 복사본이 있다면** `index.html`, `style.css`, `app.mjs`, `server.mjs`, `package.json`, `dist/kkwari/` 폴더 전체를 함께 둡니다. Node.js 24 이상에서 `node server.mjs`를 실행하고 표시된 로컬 주소를 엽니다. 예제를 체험할 때 npm 패키지와 Rust를 설치할 필요가 없습니다.

## 빈 폴더에서 시작하기

macOS 또는 Linux에서 Node.js 24 이상, npm, rustup, stable Rust와 Cargo, 네이티브 링커를 준비합니다. 첫 빌드 때 Cargo가 의존성을 내려받을 수 있습니다. 비공개 검토용 로컬 파일 `kkwari-0.4.0.tgz`가 필요합니다. 개발 저장소 루트에서 `npm run pack:framework`를 실행하면 `dist/framework/`에 생성됩니다. 예제 폴더는 압축 파일과 별도로 준비합니다.

개발 저장소 루트에서 압축 파일의 절대 경로를 지정하고 **이 예제 폴더만** 새 위치로 복사합니다. 이미 복사본을 받았다면 `TARBALL`을 지정하고 복사본의 [package.json](package.json)이 있는 위치에서 두 번째 명령 묶음부터 실행합니다.

```sh
TARBALL="/absolute/path/to/kkwari-0.4.0.tgz"
APP="$(mktemp -d)"
cp -R examples/standalone/. "$APP/"
cd "$APP"
```

복사한 폴더에서 다음 명령을 한 번씩 실행합니다. Go, React, Vue, 번들러와 브라우저 테스트 패키지는 필요 없습니다.

```sh
npm install --save-dev "$TARBALL" --offline --no-audit
rustup target add wasm32-unknown-unknown
./node_modules/.bin/kkwari init
./node_modules/.bin/kkwari new meter
./node_modules/.bin/kkwari new stock --api
./node_modules/.bin/kkwari context meter --case add
./node_modules/.bin/kkwari check meter --brief
./node_modules/.bin/kkwari check --brief
./node_modules/.bin/kkwari build
npm start
```

터미널에 표시된 로컬 주소를 열고, 끝낼 때 Ctrl+C를 누릅니다. 서버는 시작할 때 정적 파일을 읽습니다. Rust를 수정했다면 다시 검사하고 빌드한 뒤 서버를 재시작합니다. 화면만 고쳤다면 서버만 재시작하면 됩니다.

## 앱이 열리지 않을 때

- **Print bench needs meter.add and stock.read at startup.** 이 예제는 시작할 때 두 동작이 제공되는지 한 번 확인합니다. `engine/features/`와 위의 두 `new` 명령을 대조하고 빠진 업무만 추가하세요. `new stock`에서 `--api`를 생략하면 수량 집계 업무가 하나 더 생깁니다. 기존 작업을 보존하려면 새 복사본에서 절차를 따라 하세요.
- **Could not start Print bench.** 한 번의 빌드에서 나온 모듈과 Wasm을 포함해 `dist/kkwari/` 전체를 복원하고 서버를 재시작합니다. `index.mjs`만 복사하면 이 파일이 불러올 모듈이 빠집니다.

직접 만드는 앱에서는 업무 이름을 선택할 수 있습니다. 예를 들어 `new tally`는 `tallyCount`, `tally.add`, `tally.clear`를 생성합니다. [app.mjs](app.mjs)의 시작 검사와 구독 대상, 행 필드를 함께 바꾸세요. `stock`의 이름을 바꾸면 [server.mjs](server.mjs)의 `stock.read`도 맞춥니다. 현재 빌드의 이름은 `dist/kkwari/index.d.mts`에서 확인할 수 있습니다.

## 두 업무를 함께 사용하기

| 조작 | 기대 결과 |
| --- | --- |
| 정수를 더하기 전에 `1.0000000000000001`을 입력하고 추가합니다. | Rust가 `INVALID_FORMAT`으로 거부합니다. 대시는 아직 수량을 집계하지 않았다는 뜻입니다. |
| **Sheets to add**에 24를 입력하고 Enter를 누릅니다. **Slip**을 열고 **Add one sheet**를 누릅니다. | 전표의 첫 값은 24입니다. 한 장 추가하면 어느 화면을 선택해도 25입니다. 재고 요청은 0건입니다. |
| **Counter**에서 10000을 추가한 뒤 **Clear**를 누릅니다. | 엔진이 `INVALID_INPUT`으로 추가를 거부하고 25를 유지합니다. 초기화하면 0입니다. |
| **Black ink**를 조회한 뒤 **Paper · slow**를 조회합니다. 응답을 기다리는 동안 수량을 추가하거나 화면을 바꿉니다. | 잉크 재고는 42입니다. 종이는 2초 뒤 120으로 표시됩니다. 그사이 수량을 바꿀 수 있습니다. |
| **Mislabelled box**를 조회합니다. | 서버가 형식은 맞지만 다른 품목인 잉크의 재고를 돌려줍니다. Rust가 `INVALID_RESPONSE`를 알리고 이전 재고도 표시되지 않습니다. |
| **Tape · fails once**를 선택해 조회하고 실패하면 **Retry**를 누릅니다. | 서버가 시작된 후 첫 테이프 조회에서 HTTP 503이 발생합니다. 직접 한 번 더 조회하면 8입니다. |
| 마지막으로 **Private tray · ends session**을 조회합니다. | HTTP 401을 받으면 수량과 재고, 입력값, 동작이 모두 사라집니다. 새로고침하면 새 세션으로 시작합니다. |

Tab으로 이동하고 Enter나 Space로 버튼을 누릅니다. 서버는 `127.0.0.1`에서만 실행되며 시연용 데이터만 사용합니다. 로그인과 영구 저장은 없습니다. 새로고침하면 수량도 초기화됩니다.

## 값이 바뀌는 과정 살펴보기

1. `init`이 만든 `engine/Cargo.toml`, `engine/Cargo.lock`, `engine/build.rs`는 이 프로젝트에서 관리합니다. 두 번의 `new`로 `engine/features/` 아래에 독립된 업무 폴더가 생깁니다. 각 `mod.rs` 옆의 사례와 `contract.json`을 읽어 보세요. 재고 검사는 생성된 모의 데이터를 사용합니다.
2. [app.mjs](app.mjs)는 `./dist/kkwari/index.mjs`의 `startKkwari`로 문서마다 앱을 한 번 엽니다. 수량계나 전표를 열 때마다 `app.flows.meter.attach()`로 Reader를 만듭니다. 재고 화면은 `app.flows.stock.attach()`로 만든 별도 Reader를 유지합니다. 버튼은 `row`와 같은 시점에 받은 동작을 호출합니다. 수량은 `FormData`로 원문을 보내므로 반올림되기 전에 Rust가 소수 입력을 거부합니다. 화면을 바꾸면 `watchScreen`이 세션 종료 감시를 먼저 해제하고 `reader.detach()`를 호출합니다. 기존 화면에서 보관한 동작은 `STALE_VIEW`로 거절됩니다. 이미 시작한 수량 추가는 새 화면에서도 완료될 수 있습니다. 페이지 이동은 SDK에 맡기세요. `app.close()`는 앱을 영구 종료합니다.
3. Worker가 [server.mjs](server.mjs)에 `POST /api/effect`를 보냅니다. `{"action":"stock.read","input":{"itemId":"ink"}}`에 서버는 `{"kind":"fact","api":1,"data":{"itemId":"ink","available":42}}`로 응답합니다. 서버에서 잉크 재고 42를 바꾸고 재시작해 보세요. 브라우저에 새 값이 표시됩니다. CLI 검사에 쓰는 모의 데이터는 그대로입니다.

## 기존 폼에 연결하기

폼과 레이블, 키보드 동작은 유지합니다. [app.mjs](app.mjs)의 `show`는 수량을 구독하는 화면만 교체합니다. `bind`에 `frame.actions.add`와 현재 폼을 읽는 함수를 전달합니다. 기존 클릭 처리와 화면에서 합계를 계산하던 코드는 함께 제거합니다. 입력 원문은 유지하고 갱신할 때마다 `frame.row?.meterCount`를 표시합니다. 행이 없으면 대시가 보이고 초기화하면 0이 보입니다.

조회 중 표시는 `frame.busy`로, 제출 가능 여부는 `frame.actions.read`가 있는지로 정합니다. 재고 응답을 기다리는 동안에도 수량은 바뀔 수 있습니다. 구독 값이 `undefined`가 되면 기존 이벤트 처리와 표시값, 입력 초안을 지웁니다. React나 Vue로 단계적으로 옮기는 방법은 [공유 카운터](../renderers/README.ko.md)에서 확인하세요.

## 예제 검사하기

복사본에서 `node --test test/server.mjs`를 실행하면 Node만으로 HTTP 경계를 검사합니다. 검사는 원래 예제 데이터로 실행합니다.

브라우저 검사는 Playwright Chromium을 설치한 **개발 저장소 루트**로 돌아가 실행합니다. 복사본을 직접 받았다면 `APP`에 빌드된 복사본의 절대 경로를 지정합니다. 검사용 로컬 서버는 자동으로 시작합니다.

```sh
node examples/standalone/test/browser.mjs "$APP"
```

설치 후의 `package.json`과 빌드 결과가 있고 `node_modules/`와 `.kkwari/`가 없는 복사본이라면 명령 끝에 `--prebuilt`를 붙입니다. 시작 오류를 검사하려면 `meter`만 있는 별도 빌드로 `node examples/standalone/test/startup.mjs /path/to/meter-only/dist/kkwari`를 실행합니다. 시험은 임시 복사본을 사용해 업무 구성 오류와 빌드 파일 누락을 확인합니다.
