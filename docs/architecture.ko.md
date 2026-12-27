# kkwari 코드 읽는 순서

[좌석 예약 예제](../examples/booking/README.ko.md)에서 시작하세요. 사용자가 좌석 두 자리를 요청하면 Rust 규칙이 수량을 검증하고 확정 동작을 허용합니다. 다섯 자리를 요청하면 거절합니다. 화면은 결과에 담긴 값과 동작을 표시합니다. 다른 화면이나 자동화 도구도 같은 규칙을 사용합니다.

## 업무에서 실행까지

1. [예약 업무](../examples/booking/seats/)의 `contract.json`에 입력·전이·공개 범위를, `mod.rs`에 판단을 둡니다. `cases/`는 순서와 결과를, `views.json`은 주어진 권한으로 볼 수 있는 값과 동작을 검증합니다.
2. [CLI](../packages/kkwari/bin.mjs)가 앱의 입력을 확인하고 [컴파일러](../engine/compiler/)가 계약을 검사해 Rust 코드를 만듭니다. [엔진](../engine/src/)이 입력을 검증하고 규칙을 실행합니다. [검사기](../node/checker.mjs)는 로컬 응답 예시를 써서 실행 결과와 기대값을 대조합니다.
3. `kkwari build`는 네이티브와 Wasm으로 같은 사례를 검사한 뒤 [브라우저 모듈과 타입](../packages/kkwari/web.mjs)을 앱의 `dist/kkwari/`에 씁니다. [SDK](../packages/kkwari/sdk/)가 Worker를 열고 [컨트롤러](../runtime/controller.mjs)가 화면에 현재 상태와 동작을 전달합니다. [React·Vue 연결](../adapters/)은 선택 사항입니다.
4. [화면을 닫으면](framework/flows.ko.md) 보관한 동작은 만료됩니다. 이미 접수한 요청의 결과는 요청별로 확인합니다. 구독으로 받는 최신 상태는 그 사이의 여러 변화를 한 번에 보여 줄 수 있습니다.

## 실행 환경

공개 로컬 업무는 브라우저, [CLI와 MCP](framework/headless.ko.md)에서 실행할 수 있습니다. 각 실행은 자체 상태로 시작합니다. 브라우저에서 외부 데이터가 필요하면 [조회 경로](framework/rest.ko.md)를 앱에서 지정합니다.

로그인이나 저장이 필요한 앱은 [호스트 규격](../packages/kkwari/HOST.ko.md)에 따라 직접 연결한 서비스가 권한과 중복 처리를 책임집니다. [Print Club](../examples/club/README.ko.md)은 이를 로컬 Go 프로세스로 확인하는 선택 예제입니다. 주문 후 응답이 사라지면 원래 요청 번호로 결과를 조회합니다. 예제의 서버와 데이터는 프레임워크에 포함되지 않습니다.
