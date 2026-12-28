# kkwari 코드 읽는 순서

[좌석 예약 예제](../examples/booking/README.ko.md)에서 시작하세요. 사람은 [화면](../examples/booking/app.mjs)의 버튼을 누르고 AI는 [MCP](../examples/booking/agent.mjs)로 동작을 선택합니다. [Rust 엔진](../engine/src/lib.rs)은 현재 보여 줄 동작을 고를 때와 제출된 동작을 받을 때 같은 `allowed` 조건을 적용합니다. 각 요청의 수량은 [좌석 규칙](../examples/booking/seats/mod.rs)에서 검사합니다.

네 자리를 검토하다 다섯 자리로 변경하면 정원을 초과해 `seatDeclined`로 전이합니다. 기존 네 자리는 미확정으로 남고 리비전이 바뀌며, 엔진은 새 검토만 허용합니다. 반면 0석과 9석은 입력 검사에서 `OUT_OF_RANGE`로 거절돼 기존 리비전과 동작이 그대로 남습니다.

두 예제 클라이언트는 [검토 결과와 현재 수량·리비전](../examples/booking/approval.mjs)을 대조합니다. 새 요청이 오면 이전 승인을 무효화하고, 새 검토가 성공해야 확정을 허용합니다. 이런 조건을 두면 화면을 다시 붙이거나 상태를 재조회해도 새 승인으로 오인하지 않습니다.

## 업무에서 실행까지

1. [예약 업무](../examples/booking/seats/)의 `contract.json`에 입력·전이·공개 범위를, `mod.rs`에 판단을 둡니다. `cases/`는 순서와 결과를, `views.json`은 주어진 권한으로 볼 수 있는 값과 동작을 검증합니다.
2. [CLI](../packages/kkwari/bin.mjs)가 앱의 입력을 확인하고 [컴파일러](../engine/compiler/)가 계약을 검사해 Rust 코드를 만듭니다. [엔진](../engine/src/)이 입력을 검증하고 규칙을 실행합니다. [검사기](../node/checker.mjs)는 로컬 응답 예시를 써서 실행 결과와 기대값을 대조합니다.
3. `kkwari build`는 네이티브와 Wasm으로 같은 사례를 검사한 뒤 [브라우저 모듈과 타입](../packages/kkwari/web.mjs)을 앱의 `dist/kkwari/`에 씁니다. [SDK](../packages/kkwari/sdk/)가 Worker를 열고 [컨트롤러](../runtime/controller.mjs)가 화면에 현재 상태와 동작을 전달합니다. [React·Vue 연결](../adapters/)은 선택 사항입니다.
4. [화면을 닫으면](framework/flows.ko.md) 보관한 동작은 만료됩니다. 이미 접수한 요청의 결과는 요청별로 확인합니다. 구독으로 받는 최신 상태는 그 사이의 여러 변화를 한 번에 보여 줄 수 있습니다.

## 실행 환경

공개 로컬 업무는 브라우저, [CLI와 MCP](framework/headless.ko.md)에서 실행할 수 있습니다. 각 실행은 자체 상태로 시작합니다. 브라우저에서 외부 데이터가 필요하면 [조회 경로](framework/rest.ko.md)를 앱에서 지정합니다.

로그인이나 저장이 필요한 앱은 [호스트 규격](../packages/kkwari/HOST.ko.md)에 따라 직접 연결한 서비스가 권한과 중복 처리를 책임집니다. [Print Club](../examples/club/README.ko.md)은 이를 로컬 Go 프로세스로 확인하는 선택 예제입니다. 주문 후 응답이 사라지면 원래 요청 번호로 결과를 조회합니다. 예제의 서버와 데이터는 프레임워크에 포함되지 않습니다.
