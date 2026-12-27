# kkwari(꽈리) 예제

[English](README.md) · [내 앱에 설치하기](../docs/framework/README.ko.md) · [Folio 실습](../docs/kkwari/folio.ko.md)

## 설치한 프레임워크로 시작하기

| 해 볼 일 | 확인할 결과 |
| --- | --- |
| [제본 규칙 바꾸기](../docs/framework/booklet.ko.md) | 새 npm 앱에서 제본 한도를 48쪽에서 40쪽으로 낮춥니다. 기존 규칙은 41쪽을 허용합니다. 수정 후에는 41쪽을 거부하고 이전 계획을 유지합니다. 브라우저나 서버 없이 검사합니다. |
| [인쇄 작업대](standalone/README.ko.md) | 재고를 조회하는 동안 두 수량 화면을 바꿔 봅니다. 조회 실패와 재시도, 401 응답 후 화면 정리를 확인합니다. 예제에 Node 서버가 있습니다. |
| [공유 카운터](renderers/README.ko.md) | React, Vue, DOM에서 각각 1을 더합니다. 세 화면을 모두 떼고 1을 더한 뒤 다시 붙이면 같은 컨트롤러를 읽는 세 화면 모두 **4**를 표시합니다. |
| [기존 공개 GET API](../docs/framework/rest.ko.md) | 기존 서버에서 재고 50장과 확보한 8장을 받아 주문 가능한 42장을 표시합니다. |
| [공개 업무를 CLI와 MCP에서 실행](../docs/framework/headless.ko.md) | 수량을 더하면 `meter.clear` 동작이 생깁니다. 각 프로세스는 독립된 로컬 업무를 엽니다. |
| [화면을 닫는 시점](../docs/framework/flows.ko.md) | 분리한 화면에 보관한 동작은 만료되고 다른 화면은 계속 같은 업무를 사용합니다. |
| [Print Club](club/README.ko.md) | 두 브라우저 프로필로 로그인합니다. 인쇄물 두 장을 56,000원에 주문하고 다른 계정의 실시간 매출을 확인한 뒤 글을 쓰고 투표합니다. 로컬 Go 서버가 변경을 저장합니다. |

전체 개발 저장소나 개발 ZIP의 루트에서 `npm run pack:framework`를 실행하면 `dist/framework/`에 설치 파일이 생깁니다. 각 안내에 따라 필요한 도구를 준비하고 별도 폴더에 앱을 만드세요. 앱에서는 **`./node_modules/.bin/kkwari`**를 사용합니다. 패키지는 CLI와 SDK를 제공합니다. `kkwari init`은 `engine/`에 빈 Rust 프로젝트를 만듭니다. 화면과 서버는 예제 폴더에 있습니다.

## Print Club 실행하기

**사진 없는 소스 예제**는 [소스 후보](../docs/open-source/checklist.ko.md) 두 개로 실행합니다. `kkwari-0.4.0-club-source.zip`에는 앱 소스와 실행 안내만 있습니다. 같은 커밋의 프레임워크 ZIP으로 직접 만든 설치 파일을 사용하세요.

**`print-club.zip`을 받았다면** 압축을 푼 앱에서 [독립 ZIP 안내](club/README.ko.md#독립-zip으로-시작하기)를 따릅니다. 설치 파일과 npm 잠금 파일이 들어 있습니다.

**전체 개발 저장소에서 시작한다면** 위 안내를 참고해 Go와 Rust Wasm 대상 등 필요한 도구를 준비합니다. 저장소 루트에서 다음 명령을 실행하면 설치 도구가 저장소 밖에 앱을 복사해 빌드합니다.

```sh
npm run pack:framework
node scripts/club/isolated.mjs
```

출력의 `location`에 표시된 폴더로 이동합니다. 서버를 켜기 전에 [장바구니 검토 사례](club/workflows/market/cases/review.json)를 검사할 수 있습니다.

```sh
./node_modules/.bin/kkwari check market --case review --brief
npm start
```

이 사례는 장바구니를 읽고 인쇄물 두 장을 담습니다. 검토와 뒤로 가기에서 **추가 요청은 0건**이고 저장한 주문도 없습니다. 규칙을 바꿀 때는 설치한 앱의 `engine/features/`를 수정하고 같은 검사를 반복하세요. 브라우저에 반영하려면 앱에서 `npm run build`를 실행하고 서버를 다시 시작합니다. 개발 저장소의 [초기 원본](club/workflows/README.md)은 새 앱을 만들 때 한 번만 복사합니다.

터미널에 표시된 로컬 주소를 엽니다. 입장 코드와 `club.json`은 비공개로 보관하세요. Ctrl+C로 종료합니다. 직접 서버를 연결하려면 [호스트 규격](../packages/kkwari/HOST.ko.md)을 참고하세요.

## 0.2 실습 실행하기

이 실습은 저장소 실행기 **`./kkwari`**를 사용합니다. 전체 개발 저장소나 작은 소스 검토본 `kkwari-source-review.zip`의 루트에서 시작합니다. macOS 또는 Linux에서 Node.js 24 이상, stable Rust와 Cargo, 네이티브 링커를 준비합니다. 첫 빌드에서 Cargo가 의존성을 내려받을 수 있습니다. 아래 두 명령에는 npm 패키지, 브라우저, 서버나 계정이 필요 없습니다.

```sh
node examples/quickstart/verify.mjs
node examples/quickstart/practice.mjs
```

- [빠른 시작 다섯 가지](quickstart/README.ko.md)에서 15,760원 견적, 정상 투표, 권한 없는 제출 거부, 회신 유실, MCP에서 만료된 동작 거부를 확인합니다.
- [소책자 실습](quickstart/README.ko.md#규칙-바꾸기)은 임시 사본에서 진행합니다. `PASS`가 나온 뒤 `$.steps[1].reject`에서 `EXPECTED FAILURE`가 발생하고 마지막에 다시 `PASS`가 나옵니다.
- [가격 비교](index.html)와 [견적 화면](quote.html)은 npm, Rust Wasm 대상과 Python 3.9 이상을 준비하고 [정적 브라우저 실습](quickstart/README.ko.md#선택-실습으로-브라우저에서-견적-보기)을 따릅니다. [견적 폼](http://127.0.0.1:4185/quote.html)에서 부수를 101, 0, 101 순으로 바꿔 봅니다.

### 전체 개발 저장소에서만 실행하는 예제

| 해 볼 일 | 저장소 루트에서 실행할 명령 |
| --- | --- |
| [Folio 열기](../docs/kkwari/folio.ko.md#실시간으로-확인하기) | 환경을 준비한 뒤 `npm run dev`로 [라이브 룸](http://127.0.0.1:4610/room), [스토어](http://127.0.0.1:4610/shop), [실시간 투표](http://127.0.0.1:4610/shared)를 엽니다. 실시간 투표 업무는 `gallery`, 앞서 실행한 작은 투표 업무는 `vote`입니다. |
| [주문 요약 떼고 붙이기](order/README.ko.md) | `npm run example:order`가 출력한 임시 주소에서 한 장을 담고 요약을 뗍니다. 스토어에서 한 장 더 담은 뒤 요약을 다시 붙이면 합계는 56,000원입니다. |
| [주문 회신 유실 검사](order/README.ko.md#회신-유실-재현하기) | 빌드와 Playwright Chromium 설치 후 `node examples/order/verify.mjs`를 실행합니다. [금액 갱신 지연](../tests/client/delayed.mjs)과 [주문 회신 유실](../tests/client/handoff.mjs)을 Go의 요청과 저장 건수로 확인합니다. |
| [브라우저 키트 화면 교체](client-kit/README.md) | `npm run pack:client`로 Go 실행 파일과 빌드한 사이트가 든 키트를 만듭니다. [화면 파일 세 개를 복사](order/README.ko.md#화면-복사하기)해 요약을 바꿔 봅니다. 원본 키트 검사는 개발 저장소에서 `npm run test:client:kit`로 실행합니다. |

이전 실험은 각각 전용 서버를 사용합니다. [단가 컨트롤러](../docs/walkthrough.ko.md#기반-인터페이스와-별도-단가-실험)는 `npm run example:controller`로 실행합니다. [Studio 클라이언트](agent.mjs)는 [Studio 호스트](../docs/walkthrough.ko.md#기존-studio를-브라우저에서-확인)를 켜고 `npm run agent -- 201 2`로 실행합니다.
