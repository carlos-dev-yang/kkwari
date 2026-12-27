# kkwari @VERSION@ · 프레임워크 소스 후보

[English](README.md) · [설치한 CLI와 SDK](packages/kkwari/README.ko.md) · [예제](examples/README.ko.md) · [설계](docs/architecture/README.ko.md) · [AI 작성 실험](docs/authoring/README.ko.md)

**사람이 화면에서 하는 일을 AI와 봇이 자동화하려면 웹 앱은 무엇을 제공해야 할까요?**

사람은 ‘초기화’ 버튼이 나타나면 카운터를 지울 수 있다는 걸 압니다. 버튼의 문구나 위치를 모르는 봇도 앱에서 같은 정보를 얻을 수 있을까요?

꽈리(kkwari)는 현재 값과 허용된 동작을 함께 돌려줍니다. 카운터에 1을 더하면 동작 목록에 `meter.clear`가 생깁니다. 화면은 이 동작을 버튼에 연결하고 봇은 응답에서 동작 이름과 입력 형식을 읽습니다.

브라우저에서는 Worker가 Rust 규칙을 실행합니다. [CLI와 MCP](docs/framework/headless.ko.md)에서는 외부 요청이 없는 공개 업무를 별도 세션에서 실행합니다. 로그인과 서버 쓰기는 브라우저 예제에서 시험할 수 있습니다.

코드를 수정하는 AI는 같은 규칙을 화면 없이 검사할 수 있습니다. [별도로 작성한 인수 사례](examples/acceptance/capacity.json)는 합계 9,999에서 2를 더하면 거부하고, 이어서 1을 더하면 10,000이 되는지 확인합니다. 이때 외부 요청은 한 건도 없어야 합니다.

@LEGAL_KO@ 이 ZIP의 원본 커밋은 `@COMMIT@`입니다. 코드를 실행하기 전에 ZIP의 해시를 신뢰할 수 있는 경로로 받은 해시와 대조하세요. 해시가 같다는 사실만으로 작성자를 확인할 수는 없습니다.

## AI 작업 비교 결과

AI가 제출한 28건은 모두 첫 검사를 통과했습니다. 미리 준비한 앱에서 정책을 바꿀 때는 꽈리가 공용 JavaScript보다 빨랐지만, 새 업무를 추가할 때는 더 오래 걸렸습니다. 앱 준비 시간을 더하면 정책 변경에 걸린 시간의 중앙값도 꽈리 30.99초, JavaScript 28.44초로 순서가 바뀌었습니다. [실험 기록](docs/authoring/README.ko.md)에서 7개 조건과 통합 시험 8건, 비교의 한계를 확인할 수 있습니다. 당시에는 어댑터를 불러오는 방식을 고치기 전의 패키지를 썼습니다.

어댑터를 수정한 버전으로 AI 에이전트가 [주문 화면을 닫은 뒤 승인이 도착하는 상황](evidence/approval/README.ko.md)을 두 가지 방식으로 구현했습니다. 과제 8건이 모두 첫 검사와 최종 검사를 통과했습니다. 그중 한 건은 첫 검사를 통과한 뒤 코드를 한 번 더 수정해 총 9개 판본을 채점했습니다. 별도 시험에서 조건 하나를 일부러 지우자 닫힌 화면에서 보낸 주문이 한 건 저장됐습니다. 두 실험이 끝난 뒤 npm 설치 문제를 고치고 패키지와 라이선스의 저작자 표기를 정리했습니다. [패키지별 해시](evidence/approval/README.ko.md)로 실험에 쓴 파일과 현재 후보를 구별할 수 있습니다.

실험 결과를 다시 계산하려면 압축을 푼 폴더에서 Node.js 24 이상으로 `node experiments/authoring/report.mjs --check`와 `node experiments/approval/report.mjs --check`를 실행하세요. 두 명령 모두 오프라인에서 별도 설치 없이 제출 코드를 데이터로만 읽습니다. 브라우저 시험은 따로 실행합니다.

## 설치 패키지 다시 만들기

macOS 또는 Linux에서 Node.js 24 이상과 npm을 준비하고 압축을 푼 폴더에서 아래 명령을 실행하세요. 패키지를 만들 때는 Git 이력, npm 의존성 설치, Rust 빌드, 네트워크가 필요 없습니다.

```sh
npm run pack:framework
```

[패키지 생성 도구](scripts/framework/pack.mjs)는 [목록](scripts/framework/files.txt)에 있는 파일을 새 npm 앱에 설치한 뒤 각 파일을 원본과 바이트 단위로 대조합니다. `dist/framework/kkwari-@VERSION@.tgz`와 도구가 만든 파일인지 확인하는 숨김 파일이 생깁니다. 다음 빌드를 위해 숨김 파일도 보관하세요. `OUTPUT_CONFLICT`가 뜨면 수정한 파일을 다른 곳으로 옮긴 뒤 다시 시도하세요.

압축을 푼 폴더는 비공개 npm 작업 공간입니다. 여기서 만든 설치 파일을 별도 앱에 설치하세요.

## 임시 앱에서 패키지 검사하기

최신 안정판 Rust와 Cargo, rustup, 네이티브 링커를 설치한 뒤 아래 명령으로 Wasm 타깃을 추가하세요. 첫 빌드 때는 Cargo가 잠금 파일에 명시된 의존성을 내려받을 수 있습니다.

```sh
rustup target add wasm32-unknown-unknown
npm run verify
```

`npm run verify`는 두 실험의 기록을 대조하고 [설치 시험](scripts/framework/verify-app.mjs)을 실행합니다. 이 시험은 npm 캐시가 빈 상태에서 새로 만든 패키지를 임시 앱에 설치하고 브라우저 없이 검사합니다.

- 한도를 넘는 수량을 입력하면 10,000개까지만 받아들이도록 임시 앱의 규칙을 바꿉니다. 기본 사례 두 개는 여전히 통과하지만 별도 인수 사례는 `$.steps[1].reject`에서 오류를 찾아야 합니다. 규칙을 복구하면 세 사례가 모두 통과해야 합니다.
- 재고 조회 실패를 모의하는 불리언 값 자리에 문자열을 넣습니다. 검증기는 사례를 한 번도 실행하지 않고 `$.steps[1].faults.malformed`를 오류 위치로 알려야 합니다.
- 재고 사례를 복구한 뒤 카운터와 공개 재고 조회의 기본 사례 네 개를 검사합니다. 네이티브 검사에서 12회, 네이티브와 Wasm을 함께 검사하는 빌드에서 24회 대조합니다.

JSON Lines와 MCP에서도 독립된 세션을 열어 각각 9,999, 2, 1을 차례로 제출합니다. 두 경로 모두 2개 추가를 거부해 9,999개를 유지한 뒤 1개를 더해 10,000개가 돼야 합니다. 별도 인수 사례를 포함한 빌드에서는 사례 다섯 개를 네이티브 Rust로 15회, 동일한 Wasm 바이너리로 15회, 총 30회 대조합니다. 모델을 호출하지 않으므로 API 키는 필요 없습니다.

Rust 의존성이 캐시에 있으면 `CARGO_NET_OFFLINE=true npm run verify`로 오프라인에서도 반복할 수 있습니다.

## 내 앱에 설치하기

압축을 푼 폴더로 돌아가세요. 아래 명령은 npm 설치에 로컬 파일만 사용합니다. 기존 npm 앱을 쓴다면 먼저 `TARBALL`과 `CASES`를 설정하고 앱 폴더로 이동하세요. 기존 `package.json`은 그대로 두고 `mkdir -p vendor`부터 실행합니다. 이미 `engine/`이 있거나 `vendor/`에 같은 이름의 설치 파일이 있다면 새 앱으로 시작하세요.

```sh
TARBALL="$PWD/dist/framework/kkwari-@VERSION@.tgz"
CASES="$PWD/examples/acceptance"
APP="$(mktemp -d)"
cd "$APP"
printf '%s\n' '{"name":"counter-app","private":true,"type":"module"}' > package.json
mkdir -p vendor
cp "$TARBALL" vendor/
npm install --offline --ignore-scripts --no-audit --no-fund --save-dev ./vendor/kkwari-@VERSION@.tgz
./node_modules/.bin/kkwari init
./node_modules/.bin/kkwari new meter
./node_modules/.bin/kkwari context meter --case add
./node_modules/.bin/kkwari check meter --brief
./node_modules/.bin/kkwari check meter --against "$CASES" --brief
./node_modules/.bin/kkwari new stock --api
./node_modules/.bin/kkwari check --brief
./node_modules/.bin/kkwari build --brief
```

첫 `check meter`는 기본 사례 두 개를 검사합니다. `--against`로 별도 인수 사례를 더하면 사례 세 개를 9회 대조하고 외부 요청은 0건이어야 합니다. 규칙을 바꿀 때도 기대값은 구현과 분리해 두세요.

`engine/features/`에서 사례와 계약, Rust 규칙, 화면 기대값을 수정합니다. `engine/AGENTS.md`가 있다면 AI는 이 파일에서 검사 절차를 확인할 수 있습니다. 재설치에 필요한 설치 파일과 잠금 파일도 보관하세요.

## 기존 입력 폼에 업무 연결하기

@GUIDES@

기존 폼에서 동작 하나를 고르세요. 입력창과 포커스, 작성 중인 값은 컴포넌트에 남기고 수량을 허용할지는 업무 모듈에서 판단합니다. 화면에 표시한 값과 함께 받은 동작에 원래의 `FormData`나 `amount`가 정수인 객체를 넘기세요. 화면에서 중복으로 하던 한도 검사만 지우면 앱의 나머지 부분은 그대로 쓸 수 있습니다.

화면을 나중에 제거할 수 있다면 `const screen = app.flows.meter.attach()`로 연결하고 그 화면에서 동작을 읽으세요. 화면을 제거할 때 `screen.detach()`를 호출하면 그 화면이 보관한 동작으로는 더 이상 제출할 수 없습니다.

localhost나 HTTPS에서 페이지와 `dist/kkwari/` 전체를 함께 제공합니다. [설치 안내](packages/kkwari/README.ko.md)에서 문서당 앱을 한 번 열고 컨트롤러를 공유하는 방법을 확인할 수 있습니다. 빌드 결과에서 `requiresEndpoint`가 `true`일 때만 `endpoint`에 같은 출처의 POST 경로를 지정하세요.

네이티브 클라이언트 `kkwari run meter`와 `kkwari mcp meter`는 각각 추가 권한이 없는 새 공개 세션에서 로컬 업무만 실행합니다. 로그인이 필요한 업무는 [호스트 규격](packages/kkwari/HOST.ko.md)을 참고하세요.

화면까지 실행하려면 압축을 푼 폴더로 돌아와 [인쇄 작업대](examples/standalone/README.ko.md)나 [React·Vue·DOM 카운터](examples/renderers/README.ko.md)를 새 폴더에 복사하세요. [브라우저 검사](examples/README.ko.md)도 해 보려면 복사한 앱에 Playwright를 설치합니다. 예제와 UI 라이브러리, 실험 기록과 도구는 npm 패키지에 포함되지 않습니다.

로그인과 서버 저장, 실시간 갱신을 시험하려면 이 폴더 옆에 `kkwari-@VERSION@-club-source.zip`을 푸세요. 두 README에 적힌 소스 커밋이 같은지 확인한 뒤 예제 안내를 따라 직접 만든 설치 파일을 복사하고 Go 서버를 시작하세요. 두 브라우저 세션에서 주문 결과를 확인할 수 있습니다. 이 예제에서는 원본 사진을 뺐습니다.

[검토 절차](CONTRIBUTING.md), [보안 신고](SECURITY.md), [행동 강령](CODE_OF_CONDUCT.md), [외부 의존성 검토 범위](THIRD_PARTY.md)를 확인하세요.
