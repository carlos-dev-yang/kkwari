# 한 카운터에 세 화면 연결하기

[English](README.md) · [예제 목록](../README.ko.md)

React, Vue, DOM 세 화면이 **컨트롤러 하나**를 공유합니다. 예제 전용 폴더에 React, React DOM, Vue와 esbuild를 설치합니다. 실제 앱에서는 사용하는 UI 라이브러리만 설치하세요. React 연결부는 18 이상, Vue 연결부는 3.3 이상인 3.x가 필요합니다.

## 실행 방법

전체 개발 저장소 또는 개발 ZIP의 루트에서 시작합니다. macOS 또는 Linux에서 Node.js 24 이상, npm, 최신 안정판 Rust, Cargo, 네이티브 링커, rustup을 준비하세요. 정적 서버에는 Python 3을 씁니다. UI 라이브러리는 레지스트리 접속이 필요할 수 있습니다. 프레임워크는 로컬 검토본을 설치합니다. 아래 명령은 새 폴더에서 실행됩니다. 빌드는 생성된 `dist/kkwari/` 옆에 `dist/index.html`, `dist/style.css`, `dist/app.mjs`를 씁니다.

```sh
npm run pack:framework
TARBALL="$PWD/dist/framework/kkwari-0.4.0.tgz"
APP="$(mktemp -d)"
cp -R examples/renderers/. "$APP/"
cd "$APP"
mkdir vendor
cp "$TARBALL" vendor/
npm install --save-dev ./vendor/kkwari-0.4.0.tgz
npm install react@19.3.1 react-dom@19.3.1 vue@3.5.48
npm install --save-dev esbuild@0.28.2
rustup target add wasm32-unknown-unknown
./node_modules/.bin/kkwari init
./node_modules/.bin/kkwari new meter
./node_modules/.bin/kkwari check meter --brief
npm run build
python3 -m http.server 4173 --bind 127.0.0.1 --directory dist
```

[공유 카운터](http://127.0.0.1:4173/)를 엽니다. 서버는 Ctrl+C로 종료합니다. 계속 편집하려면 앱 폴더를 보관하세요. 업무를 바꾸면 이 폴더에서 `npm run build`를, 화면만 바꾸면 `node build.mjs`를 실행합니다. 페이지를 새로 열면 세션도 새로 시작됩니다.

## 확인할 결과

1. React, Vue, DOM 순서로 **Add one**을 한 번씩 누릅니다. 세 화면이 처음에는 모두 긴 대시를 표시하고, 매번 함께 **1**, **2**, **3**으로 바뀝니다. Tab과 Enter로도 조작할 수 있습니다.
2. **Detach views**를 누릅니다. 세 화면을 떼고 초기화 버튼의 구독도 해제합니다.
3. 분리 상태에서 **Add one**을 누릅니다. 이 버튼은 현재 허용된 동작을 한 번 읽어 구독 없이 명령을 보냅니다.
4. **Reattach views**를 누르면 세 화면의 첫 값이 모두 **4**입니다. **Clear**를 누르면 모두 **0**입니다. 이 동작들에는 API 요청이 없습니다. Worker와 상태의 수명은 문서에 연결됩니다.

## 기존 앱에서 업무 하나 옮기기

이미 `engine/`이 있으면 `init`은 건너뛰고 없는 업무만 추가하세요. `app.flows`가 없는 이전 0.3.1 검토본에서 옮길 때는 새 압축 파일을 다른 이름으로 보관하고 `npm install --save-dev ./vendor/kkwari-0.4.0.tgz`로 설치한 뒤 잠금 파일을 검토하고 다시 빌드합니다. 이 예제의 HTML, CSS, 빌드 스크립트와 Rust 업무는 유지할 수 있습니다.

1. 페이지와 라우터, 컴포넌트 구조를 유지한 채 수량과 **Add one**처럼 값 하나와 명령 하나를 고릅니다. 초기값, 결과, 거부와 허용 동작을 해당 업무의 사례와 `views.json`에 먼저 적습니다. Rust로 규칙을 옮기고 업무 단위 검사를 통과하면 이 업무의 기존 리듀서와 중복 검증을 제거합니다.
2. [app.mjs](app.mjs)처럼 브라우저 진입점에서 앱을 한 번 열고 따로 붙이고 떼는 화면마다 `const reader = app.flows.meter.attach()`로 Reader를 만듭니다. 이 예제의 세 화면과 Clear는 언제나 함께 교체하므로 Reader를 하나만 씁니다. 단독 버튼에는 별도 Reader를 줍니다. 다른 경로의 상태 관리는 그대로 둬도 됩니다. [build.mjs](build.mjs)는 UI만 묶고 `./kkwari/index.mjs`는 외부 모듈로 남깁니다. 생성된 폴더 전체를 번들 옆에 제공하고 UI 빌드가 그 폴더를 지우지 않도록 설정하세요.
3. 입력 초안, 포커스, 표시 형식은 컴포넌트에서 관리합니다. `view?.row?.meterCount`를 표시하고 **같은 시점에 받은** `view?.actions.add`를 버튼에 연결합니다. 함수가 없으면 버튼을 비활성화합니다. 클릭하면 `add({ amount: 1 })`를 호출하고 다음 수량은 구독에서 읽습니다. 이전 클릭이 `STALE_VIEW`로 거절되면 최신 화면을 보여 주고 사용자가 다시 선택하도록 합니다.
4. 화면을 뗄 때 구독을 정리하고 `reader.detach()`를 호출합니다. 수량이 그대로여도 그 화면에서 보관한 동작은 `STALE_VIEW`로 거절됩니다. 엔진이 이미 받아들인 요청은 완료될 수 있습니다. 다른 화면이 쓰는 앱은 유지하고 돌아올 때 다시 `attach()`를 호출합니다. HTTP 조회와 재시도는 [인쇄 작업대](../standalone/README.ko.md)에서 확인하세요.

| 기존 UI | [views.mjs](views.mjs)의 구독 방식 | 분리 방법 |
| --- | --- | --- |
| React | 컴포넌트 안에서 `kkwari/react`의 `useKkwari(reader)`를 호출합니다. | 컴포넌트를 제거하면 React가 구독을 해제합니다. |
| Vue | `setup`에서 `kkwari/vue`의 `useKkwari(reader)`를 호출하고 렌더링할 때 반환된 ref의 `.value`를 읽습니다. | 범위가 끝나면 Vue가 구독을 해제합니다. |
| DOM | `const stop = reader.watch(render)`를 사용합니다. 처음에는 동기로 호출됩니다. | `stop()`을 호출하고 기존 이벤트 처리를 해제합니다. |

## 표시값 검사하기

`kkwari build`는 엔진 결과와 UI에 전달할 필드·동작을 검사합니다. 렌더러가 숫자를 잘못 표시하는 오류는 남을 수 있습니다. 서버를 켜 둔 상태에서 다른 터미널을 열고 Playwright Chromium이 설치된 **개발 저장소**에서 [브라우저 검사](test/browser.mjs)를 실행합니다.

```sh
node examples/renderers/test/browser.mjs http://127.0.0.1:4173/
```

예제 복사본 안에서 `npm install --save-dev playwright`, `./node_modules/.bin/playwright install chromium`, `node test/browser.mjs`를 순서대로 실행해도 됩니다. 검사는 새 페이지를 열고 화면을 뗀 상태에서 직접 호출과 버튼 입력을 각각 한 번 시험하므로 초기화 전 수량은 **5**입니다. 만료된 DOM 클릭과 화면을 다시 붙였을 때 처음 표시되는 숫자도 확인합니다.

`expectView(step, read, expected)`를 다른 앱에 쓸 때는 `read`가 브라우저에서 한 번에 컨트롤러의 행·허용 동작과 각 화면의 문구·버튼 상태를 읽게 합니다. 기대값은 따로 작성합니다. 화면마다 다른 표기 형식도 지정할 수 있습니다. 렌더링을 최대 3초 기다린 뒤 처음 어긋난 부분을 보고합니다.

**개발 저장소 전용** · `npm run test:framework:web`을 실행하면 임시 복사본에서 DOM 표시 숫자에만 1을 더하는 오류도 시험합니다. 엔진 빌드 결과는 그대로입니다. 브라우저 검사는 `React add` 단계의 `DOM`에서 기대값 **1**, 표시값 **2**, 컨트롤러 **1**을 보고해야 합니다. 예제 원본과 생성된 SDK는 수정하지 않습니다.
