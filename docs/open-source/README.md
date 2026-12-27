# kkwari(꽈리) 소스와 배포 자료 검토하기

[공개 제안서](proposal.ko.md) · [한·영 소개](../kkwari/introduction.md) · [한국어 빠른 시작](../../examples/quickstart/README.ko.md) · [검토본 README 원본](../../scripts/open-source/templates/README.md)

**소스 공개 범위** · GitHub에서 소스를 공개한다. 별도로 만드는 npm 패키지, 앱과 사이트, 소스 ZIP은 로컬에서 재현할 비공개 검토용 자료다. 직접 작성하고 배포할 권리가 있는 코드·예제·문서에 [MIT](../../LICENSE)를 적용한다. 제3자 및 이미지 권리, 외부 기여 조건, 보안·행동 강령의 비공개 접수 창구와 대체 담당자는 확인 중이다. 작은 소스 ZIP의 생성·검증 결과와 의존성 목록 생성 결과에는 `"release": "blocked"`가 표시된다. 전체 개발 ZIP의 메타데이터와 고지문 수집 결과에는 `"reviewOnly": true`가 표시된다. 어느 검사도 공개를 승인하지 않는다.

## 처음 열어 볼 후보

프레임워크와 로그인 예제를 따로 보관한다. 둘 다 Git 이력, 사진, 설치된 의존성, 실행 파일과 저장 데이터를 제외한다. [프레임워크 후보](../../scripts/open-source/candidate.py)만으로 새 앱을 만들 수 있다. [선택 예제](../../scripts/open-source/club_source.py)는 같은 커밋의 프레임워크에서 조립한 설치 파일로 네 업무와 Go 서비스를 실행한다.

검토할 입력을 먼저 커밋하고 개발 저장소 루트에서 실행한다. 검증은 로컬 Cargo 캐시를 사용한다. 새 장비에서는 [도구](../framework/README.ko.md)를 준비한 뒤 `npm run test:framework`로 의존성을 내려받는다.

```sh
npm run pack:framework
npm run review:candidate
(cd dist/open-source && shasum -a 256 -c kkwari-0.4.0-*.zip.sha256)
```

`dist/open-source/`의 `kkwari-0.4.0-source-candidate.zip`과 `kkwari-0.4.0-club-source.zip`에는 각각 같은 이름의 폴더가 있다. 두 파일을 한 폴더에 풀고 각 README의 소스 커밋이 같은지 확인한다. 기본 도구는 전자에서 `npm run verify`로 검사한다. 로그인 주문까지 보려면 후자의 `README.ko.md`를 따른다. 두 ZIP과 함께 생성한 검사합과 파일별 출처 목록은 별도로 보관한다.

독립 동작은 개발 저장소에서 `KKWARI_CLUB_E2E=1 KKWARI_BROWSERS=chromium,webkit python3 scripts/open-source/test_club_source.py -v`로 확인한다. Go, Chromium과 WebKit이 필요하다. 처음 설치와 빈 캐시 재설치, 34개 업무 사례, Go 경합, 실제 주문·취소와 실시간 연결을 검사한다. [공개 전 점검표](checklist.ko.md)에서 게시 여부는 별도로 판단한다.

## 어떤 자료를 검사하는가

| 대상 | 포함 범위 | 확인 방법 |
| --- | --- | --- |
| `kkwari-0.4.0-source-candidate.zip` | 프레임워크 소스, 예제 세 종, AI 과제 두 연구의 판정 기록과 재집계 도구 | 원본과 같은 npm 설치 파일을 다시 만들고 별도 앱의 인수 조건, CLI·MCP를 확인한다. |
| `kkwari-0.4.0-club-source.zip` | CSS 작품 여섯 점, Print Club 업무와 UI, Go 서버 | 옆 폴더의 프레임워크 ZIP으로 설치 파일을 만들어 연결한다. |
| `kkwari-0.4.0.tgz` | 새 앱에 설치할 CLI, Rust 엔진·컴파일러, 업무 템플릿, 브라우저 SDK 소스와 선택 UI 연결부 | 로컬 파일을 개발 의존성으로 설치하고 빈 프로젝트에서 업무를 추가·검사·빌드 |
| `print-club.zip` | 독립 npm 앱, 자체 잠금 파일, 같은 설치 파일, Rust 업무 네 개, UI와 Go 서비스 | 빈 npm 캐시에서 설치하고 새로 빌드한다. 다른 프로필의 주문·투표·게시글을 저장 결과와 대조한다. |
| 실행 전용 Print Club ZIP | 검사한 Go 실행 파일, 웹 자산과 고지문 | 같은 운영체제와 CPU에서 압축을 풀고 `README.txt`의 실행 명령을 따라 한다. |
| 한·영 소개 사이트 | 소개·설계·따라 하기·참조·Print Club 10페이지와 공통 자산, 선택한 다운로드 파일 | `ko/index.html`과 `index.html`로 시작한다. 디스크에서는 파일 경로, HTTP에서는 실제 다운로드를 확인한다. |
| `kkwari-source-review.zip` | Rust 업무·컴파일러·잠금 파일, 독립 사례, CLI·MCP·웹 연결부, 모의 서비스, 빠른 시작, 정적 Wasm 예제 소스 | 새 폴더에 풀어 Rust·네이티브 검사, 빠른 시작 5건, 정적 패키지와 예제 6종의 실제 모듈 불러오기 및 Wasm 견적 실행 |
| `kkwari-development-review.zip` | 0.4 패키지 소스·설치 시험·독립 예제와 0.2 실시간 클라이언트·Go 서버·SDK 키트, 문서 발행 호스트, 저장소 운영 파일과 CI | [설치본](../framework/README.ko.md)을 조립하고 별도 앱에서 검사한다. [Folio](../client.ko.md)는 전용 Go와 함께 빌드하고 실시간 연결과 다른 탭의 저장 결과를 대조한다. |
| 공개 승인 자료 | 후보 커밋, 파일별 출처와 해시, 검사 기록, 의존성·미디어 목록과 [제3자 검토 범위](../../THIRD_PARTY.md) | 권리자·담당자가 발행 범위와 예외를 확인하고 승인 기록을 보관 |

작은 소스 검토본에는 `publication/compiler`가 Cargo 작업공간 구성원으로 들어간다. 문서 발행 서버, 전체 앱과 설치된 의존성, Git 이력, 생성물, 사진은 제외한다. 웹 사진은 생성·변환 경로를 추적했다. 사진 사용 권리와 재배포 승인은 별도로 확인한다.

## 어떤 명령부터 실행할까

| 필요한 자료 | 전체 저장소의 명령 | 결과 |
| --- | --- | --- |
| 내 npm 앱에서 시작하기 | `npm run pack:framework` | [기본 패키지](#기본-npm-패키지-만들기와-설치), 파일 수, 크기와 압축 파일의 지문. 개별 파일 목록은 아래 명령으로 확인한다. |
| 0.4 소스 검토와 독립 앱 | `npm run pack:framework` 후 `npm run review:candidate` | 프레임워크와 별도 로그인 예제 ZIP, 파일별 출처 CSV와 SHA-256. 두 실험의 원자료 정합성과 독립 앱을 검사한다. |
| 0.2 실습에서 작은 규칙 바꾸기 | `npm run review:source` | 허용한 소스만 담은 ZIP, 파일별 출처 CSV와 SHA-256. 새 폴더에 풀어 정적 예제와 실습까지 검사한다. |
| 앱과 API를 함께 수정하기 | `npm run review:checkout` | Git이 추적하는 개발 파일 ZIP과 원본 커밋·파일 수·내부 링크 수·SHA-256. 커밋 이력과 로컬 DB는 제외한다. |
| 빌드 없이 화면만 교체하기 | `npm run pack:client` | 빌드한 기종용 Go 실행 파일과 `site/`가 담긴 [키트](../../examples/client-kit/README.md). 개인 DB를 넣지 않는다. |
| 구현을 읽기 전에 제품을 소개하기 | `npm run review:brief` | [한·영 소개서](brief.html), PDF와 오프라인 ZIP. 글꼴 확대와 좁은 화면, 키보드 이동과 A4 인쇄 여백을 확인한다. |

저장소 기본값에서 npm 패키지는 `dist/framework/`, 소스 ZIP과 소개서 파일은 `dist/open-source/`, 브라우저 키트는 `dist/`에 생긴다. `review:source`와 `review:checkout`은 신뢰하는 로컬 Git 커밋에서만 사용한다. [버전별 변경](../../CHANGELOG.md)과 [이행 순서](../kkwari/rename.ko.md)를 함께 읽는다.

## 기본 npm 패키지 만들기와 설치

macOS 또는 Linux에서 Node.js 24 이상과 npm을 준비한다. 저장소 루트나 **전체 개발 ZIP**을 푼 루트에서 [조립기](../../scripts/framework/pack.mjs)를 실행한다. Git 이력과 `npm ci`는 필요 없다. 작은 소스 ZIP에는 조립기가 없다.

```sh
node scripts/framework/pack.mjs && archive="$PWD/dist/framework/kkwari-0.4.0.tgz"
```

조립기는 **현재 작업 폴더**의 [허용 목록](../../scripts/framework/files.txt)에 적힌 파일만 임시 폴더에 복사한다. [패키지 정의](../../packages/kkwari/manifest.json)는 조립할 때만 패키지 루트의 `package.json`이 된다. 영문과 한국어 README도 `packages/kkwari/`에서 패키지 루트로 복사한다. 나머지 경로는 유지한다. 커밋 후 수정한 내용도 반영되므로 생성 결과만으로 특정 Git 커밋과의 일치를 보증할 수 없다. 저장소 루트나 소스 하위 디렉터리에서 직접 `npm pack`을 실행하면 설치본이 만들어지지 않는다.

`npm pack`과 빈 앱에서의 시험 설치는 오프라인으로 진행하며 설치 스크립트를 실행하지 않는다. 설치한 파일의 내용과 실행 권한, CLI 연결, 추가 의존성 유무를 확인한 뒤 `dist/framework/kkwari-0.4.0.tgz`를 교체한다. 표준 출력 한 줄의 JSON에는 `file`, `bytes`, `sha256`, 파일별 경로·원본·크기·지문·권한을 담은 `inventory`가 있다. `private: true`, `license: MIT`, `"release": "blocked"`를 유지한다. 레지스트리에 게시하지 않는다.

교체할 파일이 있으면 같은 폴더의 숨김 파일 `.kkwari-0.4.0.tgz.owner`에 기록한 SHA-256과 대조한다. 기록이 없거나 내용이 바뀌면 `OUTPUT_CONFLICT`로 멈춘다. 기존 파일과 기록을 작업 폴더 밖에 보관한 뒤 다시 조립한다. 앞선 작업이 중단돼 `.kkwari-0.4.0.tgz.pending` 폴더가 남았다면 다른 조립기가 실행 중인지 먼저 확인하고 남은 폴더도 함께 보관한다. 앱에 전달할 파일은 `.tgz` 하나다. 이 교체 기록은 배포 서명이 아니다.

**새 앱에서 확인하기** · 같은 셸에서 다음 예제를 실행한다. 패키지만 받았다면 먼저 신뢰하는 경로로 받은 SHA-256과 파일 지문을 대조하고 `archive`에 해당 파일의 절대 경로를 지정한다. Rust stable과 Cargo, 네이티브 링커, `rustup target add wasm32-unknown-unknown`이 필요하다. 최초 Rust 빌드는 의존성을 내려받을 수 있다.

```sh
(
  set -eu
  app=$(mktemp -d)
  cd "$app"
  printf '앱 폴더 %s\n' "$PWD"
  printf '%s\n' '{"name":"review-app","private":true,"type":"module"}' > package.json
  npm install --save-dev --offline --ignore-scripts --no-audit --no-fund "$archive"
  ./node_modules/.bin/kkwari init
  ./node_modules/.bin/kkwari new meter
  ./node_modules/.bin/kkwari new stock --api
  ./node_modules/.bin/kkwari context meter --case add
  ./node_modules/.bin/kkwari check meter --brief
  ./node_modules/.bin/kkwari check --brief
  ./node_modules/.bin/kkwari build
)
```

기존 앱에서는 자체 `package.json`을 유지하고 앱 루트에서 설치 단계부터 진행한다. `init`은 앱이 관리하는 `engine/Cargo.toml`, `engine/Cargo.lock`, `engine/build.rs`와 빈 `engine/features/`를 만든다. 업무는 `new`를 실행할 때 추가된다. 빌드 후 화면은 `dist/kkwari/index.mjs`의 `startKkwari()`로 앱을 열고 `app.controller`를 공유하며 앱 종료 시 `app.close()`를 호출한다. 공개 HTTP 조회가 필요하면 `startKkwari({ endpoint: '/api/effect' })`처럼 경로를 지정한다. 로그인한 업무는 [호스트 규격](../../packages/kkwari/HOST.ko.md)에 따라 `engine/host.json`을 사용한다. React·Vue는 해당 연결부를 사용할 때만 앱에서 설치한다.

`node --test scripts/framework/pack.test.mjs`는 독립 시험용 패키지로 누락된 모듈, 설치 훅, 잘못된 문서 링크와 조립 실패 시 기존 파일 보존을 검사한다. 실제 CLI 동작은 위의 새 앱 절차로 확인한다.

## 독립 서비스와 사이트 검토

[Print Club](../../examples/club/README.ko.md)은 개발 저장소 없이 동작한다. 소스 ZIP을 받았다면 그 안내만 따르면 된다. 아래는 검토본을 만드는 사람을 위한 명령이다. 원본 트리에서 `npm ci --ignore-scripts`와 `./node_modules/.bin/playwright install chromium`으로 시험 도구를 준비한다. 설치 예제 자체는 Go 1.23 이상과 위에서 준비한 Rust·npm 도구를 쓴다.

```sh
set -eu
trial=$(mktemp -d)
npm run pack:framework
node scripts/club/isolated.mjs --output "$trial/app" > "$trial/install.json"
node scripts/club/verify.mjs --app "$trial/app" > "$trial/browser.json"
node scripts/club/guide.mjs "$trial/app"
python3 scripts/club/archive.py "$trial/app" "$trial/print-club.zip"
python3 scripts/club/runtime.py "$trial/app" "$trial/browser.json" "$trial/run-only.zip"
node docs/site/export.mjs "$trial/site" --package dist/framework/kkwari-0.4.0.tgz --club "$trial/print-club.zip"
printf '%s\n' "$trial"
```

실행용 ZIP은 시험한 운영체제와 CPU에서만 사용한다. 직접 실행한 `verify.mjs --app` 보고서를 사용한다. [조립 전 검사](../../scripts/club/review.py)는 보고된 브라우저별 시나리오와 재시작 결과를 확인한다. 웹 자산, Wasm, 바인딩과 Go 실행 파일의 지문도 일치해야 한다. 이 검사는 보고서 작성자의 신원을 증명하지 않는다. 고지문 수집에는 해당 도구 체인의 로컬 저작권 파일이 필요하다. 원본·실행 ZIP은 다른 폴더에 풀어야 한다. 두 ZIP 모두 입장 코드와 비밀값, 저장된 거래를 포함하지 않는지 검토한다. 사용 권한과 재배포 승인은 별도로 확인한다.

전체 연동 검사는 `npm run test:club`을 사용한다. 다른 경로·권한을 쓰는 앱, 공개와 로그인 업무를 함께 실행하는 앱, Go의 데이터 경합과 실패 회복도 확인한다. [0.4 실행 기록](../../evidence/framework/v0.4/README.ko.md)과 [0.3.1 독립 설치와 실제 브라우저 검사](../framework/host-validation.ko.md)에서 측정값과 재현 명령을 볼 수 있다. 다운로드 파일 없이 사이트만 보려면 `node docs/site/export.mjs "$trial/pages"`를 쓴다. 설치 파일이나 예제 ZIP을 포함한 사이트는 외부에 게시하지 않는다.

## 한 커밋으로 만들고 대조하기

macOS 또는 Linux에서 Git, Python 3.9 이상, `unzip`, Node.js 24 이상과 npm, stable Rust, Cargo, 네이티브 링커를 준비한다. 첫 빌드에는 잠금 파일의 의존성 다운로드가 필요할 수 있다. 신뢰하는 후보의 전체 저장소 루트에서 시작한다.

```sh
set -eu
rustup target add wasm32-unknown-unknown
candidate=$(git rev-parse --verify 'HEAD^{commit}')
review=$(mktemp -d)
python3 scripts/open-source/test_checkout.py
python3 scripts/open-source/checkout.py --ref "$candidate" --output "$review"
python3 scripts/open-source/test_preview.py
python3 scripts/open-source/preview.py --ref "$candidate" --output "$review"
python3 scripts/open-source/verify.py --ref "$candidate" --input "$review"
```

[생성기](../../scripts/open-source/preview.py)는 [파일별 허용 목록](../../scripts/open-source/files.txt), 검토용 README·도움말, 운영 지침과 빠른 시작까지 지정한 커밋의 Git 객체에서만 읽는다. 생성기 자체가 해당 커밋과 다르거나 지정 파일이 없거나 심볼릭 링크이면 중단한다. 새 사례나 모듈이 필요하면 관련 디렉터리 행에 검토한 파일명을 추가한다. 폴더 전체를 허용하지 않는다. 실행기는 소스에 없는 앱·발행 호스트 경로를 제거하고 npm은 `private: true`를 유지한다. 작은 검토본에는 `./kkwari`만 있다. 이전 이름의 검토본은 당시 커밋과 그 커밋의 생성기로 확인한다.

- `kkwari-source-review.zip`은 경로 순서, 실행 권한과 시각을 고정하고 무압축으로 저장한다.
- `kkwari-source-review.zip.sha256`은 ZIP의 SHA-256이다. 신뢰할 수 있는 경로로 받은 후보 해시와 비교한다.
- `kkwari-source-review.files.csv`에는 파일 경로, 소스 커밋, 결과 SHA-256, 바이트 수, 원본 경로 또는 생성기가 들어간다. 실행기나 안내문을 변환했으면 원본과 생성기를 함께 기록한다.

[검증기](../../scripts/open-source/verify.py)는 세 파일을 새로 만든 결과와 바이트 단위로 비교한 뒤 빈 폴더에 풀어 실행한다. `--input`을 생략하면 임시 폴더에 두 번 만든다. 누락된 상대 링크와 지원하지 않는 명령, 불완전한 검사 결과를 거부한다. [정적 검사](../../scripts/open-source/check-static.mjs)는 배포 경로와 예제 경로에서 각 진입점과 Worker 모듈을 Node로 불러오고 101부·2도 견적이 15,760원인지 확인한다. 별도 사본에서 `runtime/operation.mjs`와 정적 예제의 `edition/operation.mjs`를 각각 제거하면 해당 모듈을 찾지 못한 오류가 나야 한다. 이 절차에는 브라우저에서의 Worker 실행과 실제 서버 저장 검사가 들어가지 않는다.

[전체 개발 트리 생성기](../../scripts/open-source/checkout.py)는 파일별 대소문자와 폴더 충돌, 실행 권한, 일부 민감한 경로와 인증정보 흔적, 내부 문서 링크를 확인한다. 파일 내용과 실행 권한을 선택한 커밋과 대조한다. 외부 주소의 도달 가능성이나 모든 비밀정보의 부재까지 확인하는 검사는 아니다.

생성기는 ZIP에 담기는 미디어의 SHA-256을 [파일별 기록](media.json)과 대조한다. WebP 변환본의 경우 원본 PNG 지문은 형식만 검사하고 `cwebp` 옵션은 기록이 있는지만 확인한다. 원본 PNG의 실제 지문을 대조하거나 변환을 재현하려면 [원본 보유자의 별도 검토](assets.ko.md#재검토-방법)가 필요하다.

## 전체 앱을 새 폴더에서 실행하기

개발 ZIP만 받았다면 원본 Git 이력 없이 여기서 시작한다. macOS 또는 Linux에서 Node.js 24 이상과 npm, stable Rust와 Cargo, 네이티브 링커, Go 1.23 이상, Python 3.9 이상과 `unzip`을 준비한다. `review`에 신뢰하는 경로로 받은 ZIP과 해시 파일을 보관한 디렉터리를 지정한다. Linux에서는 `shasum -a 256` 대신 `sha256sum`을 써도 된다.

```sh
work=$(mktemp -d)
(
  set -eu
  cd "$review"
  shasum -a 256 -c kkwari-development-review.zip.sha256
  unzip -q kkwari-development-review.zip -d "$work"
  cd "$work/kkwari-development-review"
  printf '개발 폴더 %s\n' "$PWD"
  rustup target add wasm32-unknown-unknown
  rustup component add rustfmt clippy
  node examples/quickstart/verify.mjs
  npm ci --ignore-scripts
  npm run check
  npm run test:brand
  npm run evidence:check
  ./node_modules/.bin/playwright install chromium
  node scripts/client/verify.mjs --brief headless history-query boot offline switch authority sdk-compat kit
)
```

`npm run evidence:check`는 동봉된 결과가 해당 코드와 일치하는지 확인한다. 마지막 명령은 현재 기기의 Chromium과 임시 Go 서버로 직접 실행한다. 검사를 마친 뒤 같은 셸에서 `(cd "$work/kkwari-development-review" && npm start)`를 실행해 [라이브 룸](http://127.0.0.1:4610/room)을 연다. [새 화면 연결 예제](../../examples/order/README.ko.md)는 별도로 실행할 수 있다.

## 작은 소스 검토본에서 실행하기

다음 명령은 위의 `review` 디렉터리 또는 전달받은 ZIP과 해시 파일을 담은 디렉터리에서 실행한다. `npm run verify`는 압축을 해제한 소스 검토본에 정의된 명령이다.

```sh
(
  set -eu
  cd "$review"
  shasum -a 256 -c kkwari-source-review.zip.sha256
  work=$(mktemp -d)
  unzip -q kkwari-source-review.zip -d "$work"
  cd "$work/kkwari-source-review"
  rustup target add wasm32-unknown-unknown
  node examples/quickstart/verify.mjs
  npm run verify
)
```

빠른 시작에서는 견적 15,760원, 정상 투표 1건, 권한 거부 시 저장 0건, 회신 유실 후 한 번 조회하고 중복 저장 차단, MCP에서 이전 동작 거부를 확인한다. 먼저 [기대값과 작성 연습](../../examples/quickstart/README.ko.md)을 읽는다. 전체 저장소의 같은 이름 명령은 브라우저와 Go까지 검사하므로 결과를 분리해 기록한다.

검토본 검증의 최소 범위는 Rust 시험 14건, 업무 87건과 각 3회 실행, 화면 검사 32건이다. 투표 화면 검사 9건은 별도 명령으로 다시 확인하므로 합산하지 않는다. 사례를 줄여야 한다면 적용 범위와 이유를 검토한 뒤 [판정 기준](../../scripts/open-source/verify.py)을 함께 변경한다.

## 의존성·미디어와 CI 확인

### 원본 Git 저장소에서 목록 만들기

[한 커밋으로 만들고 대조하기](#한-커밋으로-만들고-대조하기)에서 설정한 `candidate`, `review` 값을 그대로 사용한다. 원본 Git 저장소 루트에서 Cargo와 Go 캐시를 준비한 뒤 [목록 생성기](../../scripts/open-source/inventory.py)를 실행한다. 생성기는 `$review`의 `kkwari-source-review.zip`, `kkwari-source-review.zip.sha256`, `kkwari-source-review.files.csv` 세 파일이 모두 해당 커밋에서 다시 만든 결과와 일치할 때만 같은 디렉터리에 두 CSV를 쓴다.

```sh
cargo fetch --locked
(cd backend/folio && go mod download)
(cd examples/club/server && go mod download)
python3 scripts/open-source/inventory.py --ref "$candidate" --output "$review"
```

### ZIP 수신자가 대조할 자료

원본 Git 저장소가 없으면 위 명령을 건너뛰고 생성자에게 `dependencies.csv`와 `media.csv`, 해당 ZIP의 출처 파일을 받는다. 두 목록의 각 행에서 `source`가 전달받은 후보 커밋과 일치하는지 확인한다. 작은 소스 ZIP은 `kkwari-source-review.files.csv`의 `source`, 개발 ZIP은 `kkwari-development-review.json`의 `source`와 대조한다.

- `dependencies.csv`에는 전체 저장소의 npm 잠금 파일 두 개, Rust 작업공간, Folio와 Print Club 각각의 Go 모듈 버전과 라이선스 정보가 들어간다. `license`가 `REVIEW`인 항목은 별도로 확인한다. 최적화한 바이너리의 실제 포함 코드와 고지는 산출물별로 조사한다.
- `media.csv`에는 Git이 추적하는 미디어의 해시와 **작은 소스 ZIP**에서의 제외 여부가 들어간다.

### 실제 앱에 사용한 자료와 고지문

고지문 수집에는 변경된 파일이 없는 원본 Git 작업 트리가 필요하다. 전달받은 개발 ZIP을 다른 Git 저장소 안에 풀어도 상위 저장소의 커밋을 출처로 사용할 수 없다. 원본 저장소 루트에서 `npm ci --ignore-scripts`를 실행하고 위의 Cargo·Go 캐시와 Wasm 타깃을 준비한다. `npm run review:components`는 앱을 다시 빌드하며 네트워크 없이 [검토용 목록](../../scripts/open-source/components.py)을 만든다. 자료는 서버가 제공하는 `site/` 바깥의 `dist/open-source/`에만 저장한다.

- `kkwari-components.json`에 소스 커밋, 실제 사이트와 Go의 지문, 각 패키지의 버전·근거·고지문 지문을 기록한다. 번들에 바이트를 남긴 npm 입력만 골라 잠금 파일과 대조한다. Go는 실행 파일의 모듈 정보와 로컬 모듈 목록을 대조한다.
- `kkwari-dependency-notices.txt`에 설치된 종속 패키지의 고지 원문을 모은다. Rust에는 빌드 도구를 포함한 Cargo 작업공간의 외부 의존성을 넓게 기록한다. 각 크레이트의 코드가 최종 Wasm 안에 얼마나 남았는지는 측정하지 않는다. Rust 표준 라이브러리 고지 파일이 없는 환경은 `missing`에 표시한다. 로컬 환경에 맞는 `rust-docs`를 준비하고 다시 확인한다.
- 배포 후보를 다시 만들면 지문도 다시 확인한다. 파일을 받을 권리, 로고와 미디어의 사용 범위, 추가로 필요한 고지·동의와 배포 여부는 담당자가 별도로 판단한다. 이 명령으로 승인 상태가 바뀌지 않는다.

### 저장소별 자동 검사

[CI](../../.github/workflows/source.yml)는 읽기 권한으로 전체 저장소의 관련 검사와 ZIP 재현을 실행한다. 업로드·게시 단계가 없다. 고정 참조는 공식 릴리스가 가리키는 커밋으로 대조했다. [actions/checkout v7.0.1](https://github.com/actions/checkout/commit/3d3c42e5aac5ba805825da76410c181273ba90b1) · [actions/setup-node v7.2.0](https://github.com/actions/setup-node/commit/8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce)

[기여 지침](../../CONTRIBUTING.md), [행동 강령](../../CODE_OF_CONDUCT.md), [보안 신고](../../SECURITY.md)를 확인한다. 아래 과거 기록과 별개로 후보 커밋, ZIP 해시, 실제 실행 환경·시간, 최초 차이, 미검증 범위와 승인 여부를 새로 남긴다. 호스팅 CI와 외부 신고 수신은 별도 확인 대상이다.

[초기 검토본 기록](relay-review.ko.md)은 `46c1ef1`을 조사한 당시 자료다. 예전 명령·경로와 관측치는 해당 작업 시점에서만 해석한다.

## 다섯 프로젝트의 라이선스 선택

2026년 12월 26일에 각 프로젝트의 원문을 확인했다. 저장소의 대표 라이선스와 개별 파일의 이용 조건이 다를 수 있다.

| 프로젝트와 근거 | 확인한 조건 | 적용할 점 |
| --- | --- | --- |
| [Crux](https://github.com/redbadger/crux/blob/master/LICENSE) | Apache-2.0 | 직접 작성한 코어와 예제에 같은 조건을 적용하면 도입 팀이 한 문서에서 이용 조건을 확인할 수 있다. |
| [XState](https://github.com/statelyai/xstate/blob/main/LICENSE) · [TanStack Query](https://github.com/TanStack/query/blob/main/LICENSE) | MIT | 짧은 허가문을 우선하는 선택지다. 복사한 코드의 저작권과 허가문을 보존한다. |
| [Tauri 워크스페이스](https://github.com/tauri-apps/tauri/blob/dev/Cargo.toml)와 [로고](https://github.com/tauri-apps/tauri#license) | Rust 워크스페이스는 Apache-2.0 또는 MIT, 로고는 CC-BY-NC-ND | 코드와 로고, 화면 이미지에 대한 이용 안내를 나눈다. |
| [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/LICENSE) | MIT에서 Apache-2.0으로 전환 중이다. 재허가 동의가 없는 기존 MIT 기여는 MIT로 유지한다. 명세 외 문서 기여에는 CC-BY-4.0을 쓴다. | 기여를 받기 전에 적용 범위를 정한다. 나중에 조건이 바뀌면 저작자별 동의와 예외를 추적할 수 있어야 한다. |

**선택한 조건은 MIT다.** 위 표는 최초 검토 당시의 참고 자료다. 자체 배포 권한이 있는 범위에 [영문 전문](../../LICENSE)을 포함하고 npm과 Rust에 MIT를 표시한다. 설치본에는 저작권·허가문이 있고 생성한 브라우저 폴더에도 동봉한다. 이 도구로 만드는 앱의 라이선스는 앱 작성자가 정한다. 패키지의 `private`과 Cargo의 `publish = false`는 유지한다.

## 외부 기여의 권리 확인

외부 기여를 열기 전에 기여할 권한과 MIT 적용 범위를 확인할 수 있는 절차를 별도로 공지한다. 서명이나 별도 계약을 도입할지는 결정하지 않았다.

현재는 기여 접수 전이며 서명을 요구하지 않는다. DCO를 채택하면 기여자에게 이름·이메일 등 공개 기록이 남는다는 점과 `git commit --signoff` 사용법을 안내한다. [GitHub의 필수 서명 설정](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/managing-repository-settings/managing-the-commit-signoff-policy-for-your-repository)은 웹에서 만든 커밋에 적용되므로 명령줄에서 올린 커밋은 변경 요청 단계에서 별도로 확인한다.

## 공개 전에 확인할 사항

- [x] **자체 코드·예제·문서에 적용할 MIT 전문과 메타데이터를 맞춘다.**
- [ ] **소속 조직과 기여자의 배포 권한을 확인한다.** 미확인 자료와 이미지, 로고, 외부 의존성을 개별 검토한다.
- [ ] **사용 권리와 계정 소유자를 확인한다.** [kkwari 조회 기록](../kkwari/registry.csv)을 바탕으로 상표와 도메인, 계정과 패키지 이름을 다시 확인한다. 소유권을 확인하기 전에는 설치 명령·조직 URL·배지를 만들지 않는다.
- [ ] **공개할 이력을 정한다.** 검토한 소스 트리에서 새 공개 이력을 시작하는 안을 권한다. 기존 개발 이력과 원래 작성자의 기여 기록은 보존한다. `live-qa` 등의 태그, `.relay/`, 생성물, 스크린샷과 녹화본을 자동으로 이전하지 않는다. 과거 이력을 공개해야 하면 포함할 모든 참조에 대해 권리와 민감 정보를 다시 확인한다.
- [ ] **비공개 연락 창구를 연다.** 보안·행동 강령 담당자와 대체 담당자를 지정한다. 공개 저장소에서 [비공개 신고](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/configure-vulnerability-reporting/configure-for-a-repository)를 켜고 외부 계정의 신고 경로와 담당자의 알림 수신을 확인한다. 검토 단계의 문구를 실제 연락처와 지원 버전으로 교체한다.
- [ ] **검사와 배포 권한을 분리한다.** [검사 워크플로](../../.github/workflows/source.yml)는 저장소 읽기 권한만 요청한다. 외부 기여의 검사에 배포 키나 운영 환경을 연결하지 않는다. 실제 호스팅 환경에서 검사 성공을 확인하고 필수 검토와 태그 보호를 설정한다. 프리뷰 승인 뒤에도 npm과 Cargo의 패키지 발행 잠금은 유지한다. [GitHub Actions 보안 지침](https://docs.github.com/en/actions/reference/security/secure-use)

배포 파일 목록, 해시, 버전 간 변경점, 알려진 제약과 담당자를 릴리스 기록에 함께 남긴다. 예기치 않은 자료나 인증정보가 발견되면 공개를 중지하고 영향 범위를 확인한다. 필요한 인증정보를 폐기·교체한 뒤 새로운 후보를 만든다.
