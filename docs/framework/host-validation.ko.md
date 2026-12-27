# 설치본으로 주문부터 실시간 투표까지 실행하기

[English](host-validation.md) · [호스트 규격](../../packages/kkwari/HOST.ko.md) · [Print Club 실행](../../examples/club/README.ko.md) · [이전 설치본](validation.ko.md)

**2026년 12월 26일 · 비공개 검토본 0.3.1**

Print Club은 kkwari 개발 저장소가 없는 컴퓨터에서 빌드하고 실행할 수 있다. 앱의 npm 의존성은 `kkwari` 하나다. 앱이 자체 Rust 업무 네 개, 화면과 Go 서버를 제공한다. 실행 중에는 브라우저가 Go와 직접 통신한다. 서버에서 Node나 Rust 엔진을 따로 실행할 필요가 없다.

같은 업무를 **0.3.0**에 넣으면 화면 없는 34개 사례는 102회 모두 통과하지만, 브라우저 빌드는 `gallery`의 `$.commands`에서 `NO_PUBLIC_ENTRY`로 멈춘다. **0.3.1**은 `engine/host.json`에 선언한 권한과 시작 조건까지 검사한다. 공개 범위를 넓히지 않고 27개 명령에 대해 네이티브와 실제 Wasm에서 합계 204회 대조하고 화면 계약을 50회 확인했다. [두 설치본과 빌드 기록](../../evidence/framework/host/installation.json)

## 개발 저장소 없이 확인하기

`print-club.zip`을 빈 폴더에 풀고 `print-club` 디렉터리에서 실행한다. 같은 이름의 실행 전용 ZIP은 별도 위치에 푼다. [도구 버전과 계정별 체험 순서](../../examples/club/README.ko.md)를 먼저 확인한다.

```sh
npm ci --offline --ignore-scripts --no-audit --no-fund
npm test
npm run build
npm run server
npm start
```

소스 ZIP에는 앱 파일 87개와 잠금 파일, TGZ가 들어 있다. 설치 기록에서 입력 파일 수는 잠금 파일을 새로 만들면 87개, 동봉한 잠금 파일을 쓰면 88개다. TGZ는 양쪽에서 따로 집계했다. `--offline`은 npm 설치 단계에 해당한다. 새 기기에는 Node.js 24 이상, npm, Go 1.23 이상, Rust와 `wasm32-unknown-unknown` 대상, 네이티브 링커가 필요하다. 첫 Cargo·Go 빌드에는 의존성 다운로드가 필요할 수 있다. macOS arm64 실행본은 해당 폴더에서 `./club -addr 127.0.0.1:0 -data club.json`으로 시작한다.

터미널에 나온 주소를 두 브라우저 프로필에서 연다. 한쪽은 `mina`, 다른 쪽은 `jun`의 입장 코드로 로그인한다. `mina`가 블루 가든 두 장을 주문하면 `jun`의 매출 차트에 56,000원이 표시된다. `jun`은 `mina`의 주문 내역을 볼 수 없다. 같은 프로필의 탭은 로그인 세션을 공유한다. 각 문서는 별도 엔진을 연다.

## UI와 서비스 사이의 경계

| 담당 | 책임 | 검증한 동작 |
| --- | --- | --- |
| 화면 | 입력·표현·초안·구독 | `controller.watch`는 현재 표시를 갱신한다. `send`는 제출한 동작에 대한 결과를 돌려준다. 화면은 현재 허용된 동작을 전달한다. |
| 한 문서의 Worker | 세션 확인, 실제 HTTP·WebSocket·SSE, 재연결, 응답 순서와 중복 처리 | 네 업무를 함께 열어도 Worker와 Wasm 다운로드는 문서당 하나였다. 구독자 수가 0이 되어도 외부 사건을 처리했다. |
| Rust/Wasm | 상태 전이, 금액·배송비 계산, 응답 검사, 다음 요청과 허용 동작 결정 | 두 장으로 가격이 바뀌면 이전 검토 결과를 무효화했다. 주문 결과를 잃으면 같은 참조로 저장 여부를 조회했다. |
| 앱의 Go 서버 | 로그인·세션 쿠키, 최종 권한·재고·가격 검증, 저장과 알림 | 탭을 닫아도 주문과 글이 남는다. 서버를 다시 시작하면 이전 쿠키와 입장 코드는 401로 거절했다. |

[실제 설정](../../examples/club/host.json)에서 장바구니와 투표의 변경 알림은 WebSocket, 피드와 차트는 SSE로 받는다. 주문은 HTTP로, 투표는 WebSocket으로 보낸다. 서버가 변경 순번을 알리면 엔진이 필요한 조회를 정한다. 화면이 직접 채널을 열거나 순번을 맞출 필요가 없다.

**구독은 모든 사건을 하나씩 재생하지 않는다.** 글 12개를 계속 쓰고 일부 조회를 늦춰도 도중에 새 순번이 화면에 보였고, 최종 순번 13에 도달했다. 뒤처져 있는 동안 오래된 쓰기 동작은 노출되지 않았다. 체결 이력처럼 빠짐없이 보여야 하는 사건은 서버에서 범위로 읽을 수 있게 만들고 업무가 그 이력을 제공해야 한다.

## 실패를 어떻게 구분했나

[사전 판정 기준](../../scripts/club/acceptance.md)과 [Go 저장 규칙](../../examples/club/server/acceptance.md)을 사용했다. 성공 응답을 만들어 내지 않고 실제 서버의 응답을 지연시키거나 중간에 연결을 끊었다. 브라우저 표시, 전송 요청, Go 저장 파일을 따로 확인했다.

| 조건 | 독립적으로 확인한 결과 |
| --- | --- |
| 통신 차단 후 주문 검토, 뒤로 가기, 피드 정렬을 각각 4회 실행 | 12회 로컬 전이에서 HTTP 요청 0건, WebSocket 송신 0건. 연결 유지용 수신과 구분했다. |
| 마지막 재고 한 장에 동시 주문 | HTTP 200과 409가 한 번씩 발생했다. 저장된 주문은 29,000원 한 건이었다. |
| 주문 또는 투표를 저장한 뒤 응답 본문 유실 | `market.order → market.status`, `gallery.cast → gallery.status` 순서였다. 투표 결과 조회는 HTTP를 썼다. |
| 주문 응답 헤더가 도착하기 전에 연결 종료 | 이번 실행에서 Chromium·Firefox는 같은 참조의 주문을 두 번 전송했고 WebKit은 주문 뒤 상태를 조회했다. 서버에 저장된 주문은 각각 31,000원 한 건이었다. 서버의 참조별 중복 처리가 필수다. |
| 연결은 살아 있고 두 업무의 조회만 실패 | 장바구니와 차트에만 `delayed`가 표시됐다. 끊긴 동안 `reconnecting`이 우선했고, 재연결과 화면 재부착 뒤에도 31,000원에 지연 안내가 남았다. 새 금액 56,000원을 반영하고 `online`으로 돌아왔다. 주문은 0건이었다. |
| 로그아웃 응답 지연·유실 중 같은 계정 또는 다른 계정으로 재로그인 | 네 조건 모두 이전 로그아웃 POST는 한 번이었다. 새 쿠키와 초안을 보존했고, 이전 세션 ID와 누락된 ID는 각각 403이었다. 새 계정으로 작성한 글은 한 건씩 저장됐다. |

Firefox에서 시험 도구가 응답 전달 완료를 기록했는데도 새 문서 요청이 오지 않던 사례가 있었다. 실제 Go 응답을 로컬 HTTP 연결에서 제어하고, 서버의 204와 브라우저 수신·유실을 각각 관찰하도록 시험을 교체했다. 이 방식으로 두 운영체제에서 통과했다. 기존 정지의 브라우저 내부 원인은 확정하지 않았다.

## 적용 범위를 바꿔 본 결과

- **독립 설치.** 호스트 디렉터리를 마운트하지 않은 Debian 13 arm64 가상 머신에 소스 ZIP만 옮겼다. 빈 npm 캐시와 새 Cargo·Go 의존성 저장소에서 설치·빌드했다. 두 번째 설치에는 캐시된 Rust·Go 의존성을 사용했고 첫 설치와 동일한 Go 실행 파일과 Wasm을 얻었다. macOS arm64에서도 같은 운영체제의 독립 빌드들이 일치했다.
- **실행 전용 배포.** 실행 폴더에 `club`, `web/`, `dist/kkwari/`만 복사하고 Go 프로세스의 `PATH`를 비웠다. 정적 응답 29개의 바이트를 대조했다. [macOS](../../evidence/framework/host/macos.json)와 [Debian](../../evidence/framework/host/debian.json)에서 각각 Chromium 151, Firefox 153, WebKit 26.5로 8개 흐름과 서버 재시작을 검사했다. macOS의 Playwright Firefox는 임시 앱 식별자로 실행했다.
- **운영체제 교차.** Wasm은 macOS에서 315,818바이트, Debian에서 315,026바이트였다. 통신 규격 식별자는 같았고 빌드 식별자는 달랐다. 차이의 원인은 규명하지 않았다. 완성된 웹 자산 전체를 상대 운영체제의 Go에서 제공한 Chromium 검사도 양방향으로 통과했다. 설치된 Firefox 162와 시스템 WKWebView 사이의 주문·차트·상호 투표도 확인했다. [교차 결과](../../evidence/framework/host/cross.json)
- **한 서버에 세 브라우저 동시 접속.** macOS에서 Chromium, WebKit, Firefox가 구매자, 다른 회원, 투표 진행자를 차례로 맡았다. 구매자는 같은 계정으로 탭을 하나 더 열었다. 세 조합을 두 번 실행해 매회 같은 결과를 확인했다. Go는 56,000원 주문 한 건과 취소, 댓글을 포함해 매회 13건을 기록했다. 재고는 84장으로 복구됐다. 다른 회원은 매출 차트 변화를 볼 수 있었고 주문 내역은 열람할 수 없었다. [역할별 결과](../../evidence/framework/host/together.json)
- **화면과 업무 교체.** 두 운영체제의 세 브라우저에서 React 19·Vue 3·DOM 구독을 3→0→3으로 바꿨다. 다른 탭에서 수량을 변경한 뒤 세 화면의 첫 표시가 모두 56,000원이었다. 이전 주문 세 건은 `STALE_VIEW`, 권한을 잃은 동작 세 건은 `FORBIDDEN`이었고 외부 전송은 각각 0건이었다. 새 주문 한 건만 저장됐다. 공개 재고 업무를 다섯 번째로 추가한 시험에서는 주문과 취소에 따라 재고가 84→83→84로 바뀌었다.
- **다른 서비스.** 별도 창고 앱의 경로와 권한으로 설정을 바꾸고 잘못된 설정 4개와 거절 대상 세션 12개를 검사했다. 서로 다른 빌드의 연결 정보·Worker·Wasm을 섞은 네 경우에는 `INCOMPATIBLE`로 종료하고 세션·업무 요청을 보내지 않았다. [화면·혼합 업무·추가 앱 결과](../../evidence/framework/host/consumers.json)
- **문서.** 한·영 8페이지에서 키보드, 언어 전환, 6개 너비, 글자 크기 100%와 200%, 자바스크립트가 없는 경우를 검사했다. WebKit이 디스크에 있는 압축 파일을 페이지로 열던 문제를 고쳤다. 로컬 HTML은 동봉 파일의 위치를 보여 주고 HTTP에서는 다운로드를 제공한다. [문서와 화면 점검](../../evidence/framework/host/site.json)

## 바꾼 뒤 얼마나 기다렸나

Apple M3 Pro, Node 26.8.1, Rust 1.93.0, Go 1.26.3에서 측정했다. 첫 실행은 앱의 빌드 폴더가 비어 있고 도구와 의존성 소스는 준비된 상태였다. [측정값과 각 실행 시간](../../evidence/framework/host/timings.json)

| 검사 | 측정값 |
| --- | ---: |
| 외부 앱 조립 전체, 첫 1회 | 15.47초 |
| 그중 네이티브 검사 / 이어진 브라우저 빌드 | 6.84초 / 6.71초 |
| 전체에서 장바구니 사례 하나로 처음 전환 / 전체로 복귀 | 2.47초 / 1.81초 |
| 같은 사례 하나 / 장바구니 전체 / 네 업무 전체, 각각 3회 중앙값 | 0.53초 / 0.62초 / 1.04초 |
| 변경 없는 빌드 3회 중앙값 | 1.43초 |
| 구매 한도 수정 뒤 해당 사례 / 이어진 빌드, 3회 중앙값 | 2.04초 / 4.57초 |

검사 범위를 바꾸는 첫 실행과 같은 범위를 반복하는 비용을 분리했다. 임시 사본에서 10장인 구매 상한을 5장, 4장, 3장으로 낮췄다. 매번 새 사례를 먼저 적어 종전 규칙이 실패하는지 확인했다. 금액을 1원 틀리게 바꾼 별도 시험에서는 `$.expect.storefront.totalKrw`에서 거절했고, 이전 배포 파일을 보존했다. 원래 규칙으로 되돌렸을 때 출력 전체도 일치했다.

`.kkwari` 캐시는 첫 조립 뒤 135.7 MB, 검사 범위를 바꾼 뒤 143.6 MB였다. 변경 없는 빌드 3회에서 같은 크기를 유지했고 규칙 수정과 원상 복구 뒤에도 143.6 MB였다. 하드 링크는 한 번만 세었다. `context market --case free`가 제공한 소스는 파일 4개, 27,757바이트였다. 이 수치는 AI의 토큰 절감률이나 생산성 증가율을 나타내지 않는다.

로컬 Chromium의 새 브라우저 컨텍스트 7개에서 로그인 직후 새 문서 탐색 시작부터 네 화면이 모두 온라인이고 장바구니 버튼이 활성화되기까지 중앙값은 40.9ms였다. Wasm 응답 수신은 0.5ms, 수신 완료부터 세션 요청 시작까지는 3.4ms였다. 후자는 바이트 검사·컴파일·업무 준비·추가 모듈 로드를 포함한다. 네트워크 지연, 실제 그리기 완료 시간이나 운용 환경의 처리량을 추정하는 수치로 쓰면 안 된다.

## 전체 개발 저장소에서 재현하기

```sh
npm ci --ignore-scripts
./node_modules/.bin/playwright install chromium firefox webkit
npm run test:framework
KKWARI_BROWSERS=chromium,firefox,webkit npm run test:framework:web
KKWARI_BROWSERS=chromium,firefox,webkit npm run test:club
node scripts/club/measure.mjs
```

macOS에서 Playwright의 기본 Firefox가 시작되지 않으면 `KKWARI_BROWSERS=chromium,webkit npm run test:club`과 `node scripts/client/mac-firefox.mjs --club`으로 나눈다. [조립 절차](../open-source/README.md)로 만든 앱의 절대 경로를 `APP`에 지정하면 세부 검사를 선택할 수 있다.

```sh
node scripts/club/verify.mjs --app "$APP"
node scripts/club/verify.mjs --app "$APP" --together
node scripts/club/ui.mjs "$APP" --disconnect
node scripts/club/renderers.mjs "$APP"
node scripts/club/startup.mjs "$APP"
```

`--together`는 항상 브라우저 세 종류를 모두 실행한다. macOS에서 Firefox를 격리하려면 `node scripts/client/mac-firefox.mjs --club --app "$APP" --together`를 쓴다. 실행 전용 ZIP을 만들 때에는 브라우저별 전체 시나리오를 수행한 `--app` 결과를 쓴다. 조립기는 보고서의 시나리오별 결과를 인수 기준과 대조하고 웹 자산, 바인딩, Wasm, Go 실행 파일이 검증된 빌드와 일치하는지 검사한다.

`renderers.mjs`에는 설치한 앱의 `node_modules`가 필요하다. macOS의 추가 교차 시험은 Firefox와 Swift 도구가 설치된 환경에서 `node scripts/club/platform.mjs "$APP"`으로 실행한다. 이 저장소에서는 [기존 Folio 검사](../client/kkwari-release.ko.md)도 별도로 유지한다.

**적용 한계.** 이 프로토콜에는 세션·외부 요청·변경 알림의 정해진 형식이 있다. 기존 API가 다른 형식을 사용하면 서비스 경계에서 변환이 필요하다. Print Club은 로컬 입장 코드와 단일 Go 프로세스의 파일 저장소를 쓴다. 운영 인증, 실결제, 다중 서버 간 일관성, 부하 시험과 외부 배포는 이번 검증에 포함하지 않았다. [공개 승인](../open-source/README.md)은 별도 절차다.
