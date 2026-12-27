# 설치한 브라우저로 핵심 흐름만 확인하기

새 UI를 붙이거나 구독 처리, Worker와 포트의 연결을 바꿨을 때 먼저 실행한다. 매 실행은 새 DB와 임시 포트에서 동작한다. 앱을 미리 띄우지 않는다.

```sh
npm run test:client:quick
npm run test:client:quick -- chromium webkit firefox
npm run test:client:quick -- chromium installed-firefox system-wk
```

기본은 Playwright Chromium 하나다. 두 번째 명령은 `npx playwright install chromium webkit firefox`로 준비한 세 엔진을 병렬로 실행한다. 세 번째 명령은 macOS용이다. 이미 빌드한 파일이 그대로라면 `node tests/client/platform/quick.mjs installed-firefox`처럼 하나만 고를 수 있다. 지정한 브라우저가 없거나 시작에 실패하면 그대로 실패를 보고한다.

- `installed-firefox`는 `/Applications/Firefox.app`을 새 임시 프로필로 연다. 실행한 인스턴스의 루프백 WebDriver BiDi에만 연결한다. 실행 중이던 Firefox의 탭이나 사용자 설정을 읽거나 바꾸지 않는다.
- `system-wk`는 Xcode의 `xcrun swiftc`로 임시 프로그램을 만들고 시스템 WKWebView의 비영구 저장소를 쓴다. 화면에 창을 띄우지 않고 제어한다. Safari 앱과 iPhone 검증은 별개다.
- `chromium`, `webkit`, `firefox`는 프로젝트의 [Playwright 실행기](../../../scripts/browser.mjs)를 그대로 사용한다. Playwright Firefox가 시작부터 멈추는 macOS에서 임시 앱 이름을 쓰는 전체 검사는 `npm run test:client:release -- --isolated-firefox`로 실행한다. 이 우회가 설치된 Firefox의 결과를 대체하지 않는다.

## 독립적으로 판정하는 값

1. 브라우저 한 종류마다 네 문서를 연다. 각 문서의 Worker와 모듈 식별자는 화면을 교체해도 유지되어야 한다. Playwright에서는 실제 Worker 수도 확인한다.
2. 라이브 룸의 구독을 4개에서 0개로 줄인다. 같은 계정의 스토어에서 한 장을 담고 저장 파일에서 수량 1을 확인한다. Go를 정지시키고 검토와 뒤로 가기를 세 번 반복한다. 합계는 31,000원이다. 명령 6회 동안 HTTP, WebSocket 발신, 새 연결과 Go 수신 기록이 모두 0건이고 저장 파일이 그대로여야 한다.
3. Go가 다시 동작할 때 룸의 React와 Vue가 모두 31,000원을 보여야 한다. 첫 Vue 금액을 별도로 확인한다. 구독을 복구하기 위한 API 요청은 없어야 한다. 주문 후에는 31,000원 1건, 재고 83장, 차트 매출 31,000원, 빈 장바구니를 확인한다.
4. 두 관객이 참여한다. 첫 번째는 WS로 투표한다. 첫 관객의 세 UI를 모두 분리한 채 SSE로 전환한 뒤 두 번째가 POST로 투표한다. 첫 번째 제출의 회신은 1명, 최신 상태는 2명이고 React·Vue·DOM의 비율은 모두 50·50·0이다. 다시 투표해 세 쓰기의 실제 전송 방식이 WS·POST·POST이고 저장된 결과가 세 건인지 확인한다.

검증이 실패하면 `failedAt`으로 시작·장바구니·분리·로컬 동작·주문·투표 중 영향을 받은 구간을 찾는다. 실행기는 성공한 다른 프로세스의 결과도 보존한다. 복합 화면의 전체 접근성, 지연 주입, 모든 호환성 조건은 [전체 검사](../../../docs/client/release.ko.md)에서 다룬다.

## macOS에서 반복 탭 열기를 분리해서 검사하기

WebKit의 새 탭이 열리지 않을 때 어느 단계에서 멈추는지 확인한다. [Playwright #42385](https://github.com/microsoft/playwright/issues/42385)에는 디스플레이가 잠들 때 macOS의 창 애니메이션 대기가 쌓인다는 보고가 있다. 이 프로젝트는 디스플레이의 전원 상태를 바꾸지 않는다. 같은 증상인지 판단할 때는 요청과 Worker 수, 이동 시점, 빈 문서 대조를 함께 본다.

저장소 루트에서 `npm ci --ignore-scripts`, `npx playwright install webkit`을 준비한다. 다음 명령은 **각각 따로** 실행한다. 먼저 실패한 회차를 출력하고 종료한다. 새 시도에서 앞선 실패를 지우지 않는다.

```sh
node tests/client/platform/noapp.mjs plain
node tests/client/platform/noapp.mjs process
node tests/client/platform/noapp.mjs paced
node tests/client/platform/noapp.mjs pinned
```

[빈 문서 대조](noapp.mjs)는 서비스와 앱을 실행하지 않는다. `plain`은 Playwright 기본값, `process`는 해당 WebKit 프로세스에서만 macOS 창 애니메이션을 끈다. `paced`는 닫은 뒤 180ms를 기다리고 `pinned`는 먼저 한 탭을 열어 둔다. 모두 90회가 목표이며 요청·Worker·탭 충돌이 없어야 한다. `pinned`의 시도 번호에는 먼저 연 탭이 들어 있지 않다.

다음은 `npm run build`로 만든 실제 정적 파일과 Go를 사용한다. `--system-windows`는 원래 창 설정을 그대로 두므로 위 증상이 재현되는 환경에서는 오류로 끝날 수 있다. 해당 결과와 이후 검사를 별도로 기록한다.

```sh
node tests/client/navigation.mjs webkit tabs --system-windows
node tests/client/navigation.mjs webkit tabs
node tests/client/navigation.mjs webkit repeat
node tests/client/platform/system-navigation.mjs
```

- [새 탭 반복](../navigation.mjs)은 빈 문서, SVG, 스토어에 한해 macOS Playwright WebKit의 창 애니메이션을 해당 시험 프로세스에서 끈다. 이때 `noWindowAnimation`이 `true`다. [실행기](../../../scripts/browser.mjs)는 임시 실행 파일을 지우며 OS 설정, 브라우저 캐시와 화면 CSS는 수정하지 않는다. 한 탭의 새로고침과 일반 브라우저 검사는 원래 설정을 쓴다. 90회 모두 같은 브라우저, 같은 문맥에서 이동 시간 제한 8초를 유지한다. 중간에 재시작하거나 실패를 건너뛰지 않는다.
- [시스템 WKWebView](system-navigation.mjs)는 Xcode와 Swift가 필요하다. 하나의 비영속 저장소를 공유하는 새 뷰를 차례로 만들고 닫는다. 90개 뷰에서 서로 다른 앱 ID, 뷰마다 주문 모듈 한 개, 빈 장바구니, Go 조회 한 번을 확인한다. 쓰기나 스크립트 오류가 있으면 실패다. 이 대조로 Safari 전체의 호환성을 판정할 수 없다.
