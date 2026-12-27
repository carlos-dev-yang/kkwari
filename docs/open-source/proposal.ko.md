# kkwari(꽈리) 오픈소스 공개 제안

[한·영 소개문](../kkwari/introduction.md) · [오프라인 소개서](brief.html) · [개발 저장소](../kkwari/folio.ko.md) · [공개 준비 절차](README.md)

**AI와 봇도 웹 앱을 쓴다면 UI는 어떻게 달라져야 할까요?**

사람은 카운터에서 초기화 버튼을 보고 값을 지울 수 있다는 걸 압니다. 같은 일을 봇에 맡기면 버튼의 이름이나 위치가 바뀔 때마다 자동화 코드도 고쳐야 할까요?

[꽈리의 설계](../research/README.ko.md)는 웹 앱이 지금 보여 줄 값과 허용할 동작을 함께 돌려주는 데서 출발합니다. 웹에서는 이 동작을 버튼에 연결합니다. 봇은 동작의 이름과 입력 형식을 읽고 호출합니다. 두 경우 모두 같은 Rust 규칙으로 다음에 할 수 있는 일을 정합니다.

첫 공개 대상으로는 **앱에 설치하는 개발 도구와 그 소스, 선별한 예제와 독립 시험**을 제안합니다. 배포 권한이 있는 자체 코드·예제·문서에는 [MIT](../../LICENSE)를 적용합니다. 소스는 공개했으며 npm에는 배포하지 않았습니다.

## 브라우저와 봇에서 같은 규칙을 쓰는 방법

[공개 카운터](../framework/headless.ko.md)를 처음 열면 더하기만 허용됩니다. 3을 더하면 합계와 함께 초기화 동작인 `meter.clear`가 돌아옵니다. MCP 클라이언트는 `view_get`으로 현재 값과 동작을 읽고 `view_send`로 선택한 동작과 입력, 해당 시점의 `revision`을 보냅니다. 그사이 상태가 바뀌어 `STALE_VIEW`를 받으면 현재 값을 다시 읽고 다음에 할 일을 정합니다.

[브라우저·CLI·MCP 시험](../../packages/kkwari/test/headless-browser.mjs)에서는 각 경로에서 새 카운터를 열었습니다. 3에 9,997을 더하면 세 곳 모두 합계가 10,000이 됩니다. 한도를 넘겨 1을 더하자 모두 `INVALID_INPUT`으로 거부하고 이전 값을 유지했습니다. 초기화한 뒤의 합계도 모두 0이었습니다. 이 시험은 각자 실행한 엔진에서 값과 허용 동작, 거부 사유를 [미리 정한 기대값](../../packages/kkwari/test/headless-client.mjs)과 대조합니다.

0.4의 CLI와 MCP로 실행할 수 있는 범위는 공개된 로컬 전용 업무입니다. 로그인하거나 외부 API를 호출해야 하는 업무는 열 수 없습니다. 아래 주문 시험에서는 실제 브라우저와 Go 서버를 연결했습니다.

## 앱에 설치하는 도구와 예제

전체 개발 저장소에서 `npm run pack:framework`를 실행하면 비공개 검토용 `kkwari-0.4.0.tgz`가 만들어집니다. 앱에는 이 파일만 설치합니다. [설치 안내](../../README.ko.md)에 따라 카운터를 만든 뒤 `./node_modules/.bin/kkwari run meter`를 실행하면 JSON으로 현재 값과 허용 동작을 읽을 수 있습니다. MCP 클라이언트에는 같은 실행 파일과 두 인자 `mcp`, `meter`를 지정합니다.

[제본 실습](../framework/booklet.ko.md)에서 업무 규칙 한 줄을 바꾸고 화면 없이 검증해 볼 수 있습니다. [공유 카운터](../../examples/renderers/README.ko.md)와 [인쇄 작업대](../../examples/standalone/README.ko.md)는 따로 복사해 쓰는 예제입니다.

0.4 설치본은 로컬 업무, 공개 HTTP 조회, 인증과 실시간 연결을 지원합니다. [Print Club](../../examples/club/README.ko.md)이 이 기능을 쓰는 예제입니다.

아래에 소개하는 초기 권한·쓰기·실시간 실험은 0.2 개발 도구와 Folio에서 실행합니다. 0.2의 첫 실습에는 npm 의존성이나 서비스 계정이 필요 없습니다. Cargo가 빌드에 필요한 파일을 내려받을 수 있습니다.

## 허용된 동작이 만료되는 시점

앱이 알려 준 동작을 언제까지 쓸 수 있을까요? Print Club에 연결한 실험용 화면 두 개가 같은 주문을 보여 주다가 한쪽이 닫히면, 닫힌 화면의 주문 함수는 더 이상 쓸 수 없어야 합니다. 꽈리의 업무와 검증 도구를 구현하던 AI 에이전트들이 구독을 해제한 뒤 그 함수를 직접 호출해 봤습니다. 다른 화면에서 같은 주문이 유효한 동안에는 닫힌 화면의 함수로도 주문을 보낼 수 있었습니다. 수정한 SDK에서는 `attach()`로 화면을 연결하고 `detach()`로 해제하면 그 화면에서 받은 함수만 만료됩니다.

이후 [승인 과제 8건](../../evidence/approval/README.ko.md)에서는 한쪽 화면을 닫은 뒤에 승인이 도착해도 주문을 보내지 않는지 확인했습니다. 제출물은 모두 통과했습니다. 별도 대조 시험에서 화면이 닫혔는지 확인하는 조건을 일부러 빼자 컨트롤러를 직접 쓴 쪽에서는 로컬 서버에 주문 한 건이 저장됐습니다. 화면별로 함수를 만료시킨 쪽에서는 주문 전송이 없었습니다.

## AI의 규칙 변경과 기능 추가에 걸린 시간

AI가 웹 앱의 코드를 직접 작성하거나 고칠 때는 얼마나 걸릴까요? 이를 확인하려고 [작성 과제 28건](../../evidence/authoring/README.ko.md)을 따로 진행했습니다. 에이전트는 매번 새 문맥에서 시작했습니다. 같은 과제에는 같은 요구사항을 주고 제출한 코드를 독립적으로 채점했습니다. 모두 첫 채점에 통과했습니다.

미리 준비한 앱에서 제본 규칙을 바꾸는 데 걸린 시간의 중앙값은 JavaScript 28.39초, 꽈리 23.80초였습니다. 앱을 준비하는 시간까지 포함하면 JavaScript 28.44초, 꽈리 30.99초로 순서가 바뀌었습니다. 포장 업무를 새로 만드는 데도 꽈리 쪽이 더 오래 걸렸습니다. 두 실험만으로는 실제 개발에서 오류율이 줄어드는지 알 수 없습니다.

## 화면 없이 실행하는 세 가지 시험

| 확인할 내용 | 직접 해 볼 일 | 통과 기준 |
| --- | --- | --- |
| 로컬 계산 | [인쇄 견적](../../engine/features/edition/cases/quote.json)에 101부와 잉크 두 색을 입력합니다. | 용지 61장, 인쇄 122회, 15,760원입니다. 업무 API 요청은 없습니다. |
| 권한에 따른 거부 | [권한이 제한된 사용자](../../engine/features/vote/cases/denied.json)가 후보를 고르고 제출합니다. | 후보를 고를 수 있지만 제출은 `NOT_ALLOWED`로 거부됩니다. 서버로 보낸 제출·상태 조회 요청과 저장은 모두 0건입니다. |
| 응답을 잃은 뒤의 결과 확인 | [모의 서비스](../../examples/quickstart/cases/receipt.json)가 한 표를 기록한 직후 응답을 끊습니다. | 엔진은 같은 요청 ID로 결과를 자동 조회한 뒤 재제출을 거부합니다. 한 표만 저장됩니다. |

macOS 또는 Linux에서 Node.js 24 이상, 최신 안정 버전의 Rust와 Cargo, 네이티브 링커를 준비하고 저장소 루트에서 실행하세요. 소스 검토본에서는 동봉한 README를 따릅니다.

```sh
node examples/quickstart/verify.mjs
./kkwari local edition run edition.quote '{"copies":101,"inks":2}'
./kkwari check vote --case denied --brief
./kkwari local vote replay lost --json
```

첫 명령은 다섯 줄의 `PASS`로 끝납니다. 마지막 명령이 실행하는 [내장 사례](../../engine/features/vote/cases/lost.json)에는 위 표의 자동 조회에 이어 사용자가 직접 확인하는 단계가 한 번 더 있습니다. 결과 조회는 총 두 번입니다.

`node examples/quickstart/practice.mjs`로 [소책자 실습](../../examples/quickstart/README.ko.md#규칙-바꾸기)을 실행해 보세요. 규칙을 바꾸기 전에 어떤 입력을 거부할지 먼저 정합니다. 기존 규칙이 41쪽을 허용해 `EXPECTED FAILURE`가 나옵니다. 새 한도인 40쪽을 적용한 뒤 마지막 `PASS`까지 확인하세요.

## Folio에서 주문 화면을 바꾸는 시험

[전체 개발 저장소](../kkwari/folio.ko.md#실시간으로-확인하기)에서 Go 백엔드와 브라우저 앱을 실행합니다. 브라우저의 [Worker](../../client/worker.mjs)가 업무별 Rust/Wasm과 [세션](../../runtime/session.mjs)을 실행합니다. [주문 모듈](../../engine/features/market/mod.rs)이 수량과 배송비를 계산하고 다음에 허용할 동작을 정하면 [컨트롤러](../../runtime/controller.mjs)가 현재 값과 동작을 화면에 전달합니다. [서버](../../backend/folio/market.go)는 권한·금액·재고를 다시 확인하고 요청별 결과를 보관합니다.

개발 환경을 준비했다면 `npm run example:order`로 [주문 요약](../../examples/order/README.ko.md)을 열어 보세요. 블루 가든을 한 장 담으면 배송비를 포함해 31,000원입니다. 요약을 닫고 스토어에서 한 장 더 담은 뒤 요약을 다시 열면 56,000원이 보입니다. 이 화면에서는 금액만 검토합니다. `Ctrl+C`로 종료합니다.

실제 저장은 [응답을 잃은 뒤 화면을 바꾸는 시험](../../tests/client/handoff.mjs)에서 확인합니다. React 화면에서 주문을 보내면 서버가 이를 저장합니다. 탭은 열어 둔 채 모든 화면을 떼어 낸 사이에 주문 응답과 첫 자동 조회 응답을 모두 잃습니다. 같은 문서에 Vue 요약 화면을 열고 **스토어 결과 확인**을 누르면 처음 보낸 주문의 결과를 다시 조회합니다.

[이름 변경 전 Relay 통합 기록](../client/release.ko.md) `relay-client-integrated-1`(`d37f3a0`)에 남은 로컬 시험 결과는 주문 전송 1회, 주문 결과 조회 2회, 실제 저장 1건, Worker 교체 0회입니다. 새로고침이나 탭 종료 후 복원, 운영 인증과 실제 결제는 시험 범위에 들지 않습니다.

현재 소스로 요약 화면과 두 주문 시험을 확인하려면 앞의 준비 사항에 Go 1.23 이상을 추가하고 다음 명령을 실행하세요.

```sh
npm ci
rustup target add wasm32-unknown-unknown
npm run build
npx playwright install chromium
node examples/order/verify.mjs
```

도입을 검토할 때는 여러 화면이 공유하는 규칙 하나를 골라 보세요. 무료 배송 기준을 바꿨다면 어떤 파일을 고쳤는지, 허용된 동작과 요청·저장 횟수가 어떻게 달라졌는지 비교할 수 있습니다. 작은 입력 폼 하나에 적용한다면 별도 계약과 Rust 빌드를 유지하는 비용도 따져야 합니다. AI의 작업 시간과 비용을 비교할 때는 [같은 요구사항과 독립 시험](../principles.ko.md)을 사용합니다.

## 배포 자료별 구성과 공개 조건

| 제공 단위 | 포함할 내용 | 확인할 사항 |
| --- | --- | --- |
| 비공개 설치 파일 | [선별한 0.4 소스](../../scripts/framework/files.txt)로 만든 로컬 npm 파일. 개발 도구와 브라우저 런타임, 선택해서 쓰는 UI 연결부를 포함합니다. | 별도 앱에서 설치·검사·빌드를 마치고, 기본 설치에 UI와 Go 의존성이 따라오지 않는지 확인합니다. |
| [0.4 소스 후보 두 개](checklist.ko.md) | 프레임워크 소스와 AI 과제, 별도로 묶은 사진 없는 Print Club | 같은 커밋의 두 ZIP을 사용합니다. 한쪽에서 도구를 만들어 다른 쪽 앱에 설치하고 주문이 저장되는지 확인합니다. |
| 0.2 실습 소스 검토본 | 선별한 Rust 코드, CLI·MCP·웹 연결부, 모의 서비스, 업무 사례, 정적 Wasm 예제와 전용 안내 | 새 폴더에 압축을 풀고 빠른 시작과 거부 사례를 재현합니다. 정적 예제도 열어 봅니다. 파일별 출처 확인과 공개 승인이 필요합니다. |
| 전체 개발 저장소 | 위 자료와 화면·실시간 통신·Go·문서 발행 도구, 실험과 검증 자료 | 공개할 코드·이력·태그를 고릅니다. 실제 데이터와 비밀정보, 미디어 출처, 기여·제보 경로를 점검합니다. |
| 독립 브라우저 키트 | 같은 빌드의 SDK, 타입, Worker, Wasm, 정적 자산과 로컬 Go 실행 파일 | 대상 OS와 CPU를 명시합니다. [주문 화면](../../examples/client-kit/README.md)을 바꿔 타입과 실행을 검사하고 키트에 포함된 자산과 고지를 확인합니다. |
| 패키지 저장소 | 독립 프로젝트에 설치할 개발 도구와 런타임, 선택한 UI 연결부 | 패키지 이름과 소유자, 호환 정책과 발행 권한을 확인합니다. 빈 프로젝트에서 생성·빌드·실패 재현까지 마친 뒤 별도 승인을 받습니다. |

설치한 앱에서는 [0.4 설치 안내](../framework/README.ko.md)에 따라 업무와 UI를 추가합니다. 라우팅은 앱이 결정합니다. Folio의 [기술 안내](../kkwari/README.md)에서는 화면이 엔진에 입력을 전달하는 과정을 따라갈 수 있습니다. Folio의 전용 호스트에는 [브라우저 등록 안내](../client/registration.ko.md)와 [0.2 이행 안내](../kkwari/rename.ko.md)를 적용합니다.

[업무 폴더](../../engine/features/)에 계약·규칙·작은 사례를 함께 두면 규칙을 바꿀 때 어떤 입력과 요청이 영향을 받는지 한자리에서 검토할 수 있습니다. 공통 [엔진](../../engine/src/)과 [컴파일러](../../engine/compiler/), [실행 환경](../../runtime/), [연결부](../../adapters/)와 [독립 검사](../../tests/acceptance/)는 같은 버전으로 검토합니다.

서비스에서 외부에 보여 줄 데이터는 [공개 문서 정책](../../publication/compiler/src/policy.rs)이 정합니다. 소스를 공개하더라도 개인 주문 내역은 공개하지 않습니다.

## 다른 프로젝트에서 참고한 방식

2026년 12월 26일에 살펴본 공식 자료와 꽈리에 적용할 방식을 정리했습니다. 현재 명령과 실행 예제는 [개발 저장소 안내](../kkwari/folio.ko.md)를 따릅니다.

| 프로젝트와 참고 자료 | 꽈리에 적용할 방식 |
| --- | --- |
| [Crux의 Rust 코어와 호스트 분리](https://redbadger.github.io/crux/) · [예제](https://github.com/redbadger/crux#readme) | 외부 호출 없이 계산하는 예제로 시작해 호스트가 요청을 보내고 응답을 잃은 경우까지 다룹니다. |
| [XState의 사용 기준과 예제](https://github.com/statelyai/xstate/blob/main/README.md) | 여러 화면이 공유할 업무와 한 화면에 남겨 둘 입력 상태를 나눕니다. |
| TanStack Query의 [React](https://github.com/TanStack/query/blob/main/packages/react-query/package.json)와 [Vue](https://github.com/TanStack/query/blob/main/packages/vue-query/package.json) 연결부 | 여러 화면에서 공통 컨트롤러의 같은 값을 읽고, 화면을 다시 연결한 직후의 첫 값까지 검사합니다. |
| [Tauri의 시작 안내](https://github.com/tauri-apps/tauri#readme) | 첫 실행 방법과 예상 결과를 앞에 두고 [개발 지침](../../CONTRIBUTING.md)은 별도로 연결합니다. |
| [MCP TypeScript SDK의 주제별 예제](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/examples/README.md) | 실제 표준 입출력으로 견적을 계산하고 [이전 동작을 거부하는지](../../examples/quickstart/mcp.mjs) 검사합니다. |

## 공개 전 결정할 사항

- MIT에서 제외한 제3자 자료와 미디어의 **사용 권한**을 확인하고 [로고와 명칭](../naming.ko.md)을 검토합니다.
- [소스 검토본 절차](README.md)에 따라 **공개 후보**와 파일별 해시를 고정하고 새 환경에서 정상 동작과 의도한 실패를 재현합니다. [기여 안내](../../CONTRIBUTING.md), [보안 제보](../../SECURITY.md), [행동 강령](../../CODE_OF_CONDUCT.md)과 접수 담당자도 확인합니다. 비공개 신고 창구는 아직 확인 중입니다.
- **공개 승인**은 소스, Git 이력, 브라우저용 바이너리, 패키지 발행으로 나누어 결정합니다. 승인받지 않은 항목은 배포에서 제외합니다. 소개서와 로고 묶음에는 실행 가능한 프레임워크나 공개 라이선스가 들어 있지 않습니다.

[한국어 README](../../README.ko.md) · [English README](../../README.md) · [전체 문서](../README.md) · [소개 자료 작성·검사](../brand/README.md)
