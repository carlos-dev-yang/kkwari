# kkwari(꽈리) 문서 길잡이

[Framework](#framework) · [Examples](#examples) · [Architecture](#architecture) · [Research](#research) · [Evidence](#evidence)

[한국어로 시작하기](../README.ko.md) · [English quickstart](../README.md) · [그림으로 보는 안내](site/ko/index.html)

**AI와 봇도 웹 앱을 쓴다면 UI는 어떻게 달라져야 할까요?** 사람은 버튼을 보고 다음에 할 수 있는 일을 압니다. 봇은 [현재 값과 허용 동작](framework/headless.ko.md)을 직접 읽을 수 있습니다. 꽈리는 두 경우에 같은 Rust 규칙을 씁니다.

**화면은 입력과 표시를 맡고, 엔진은 업무를 처리합니다.** 브라우저에서는 같은 문서의 여러 화면이 Worker 하나를 공유합니다. CLI와 MCP는 각각 새 엔진을 열어 로그인이나 외부 호출이 필요 없는 공개 로컬 업무만 실행합니다. [설계 원칙](principles.ko.md)과 [주문 예제](kkwari/README.md)에서는 브라우저와 서버가 필요한 업무도 다룹니다.

## Framework

[npm 앱에 설치하기](framework/README.ko.md) · [Framework guide](framework/README.md) · [호스트 규격](../packages/kkwari/HOST.ko.md) · [Host protocol](../packages/kkwari/HOST.md)

설치 파일이 있으면 [npm 앱에 설치하기](framework/README.ko.md#한-번만-준비하기)부터 시작하세요. 직접 만들려면 전체 개발 저장소나 개발 ZIP을 푼 폴더의 루트에서 `npm run pack:framework`를 실행합니다. 설치한 뒤에는 앱의 `package.json`이 있는 폴더에서 **`./node_modules/.bin/kkwari`**를 사용합니다.

업무를 고칠 때는 [작성 순서](framework/README.ko.md#업무-하나-바꾸기)에 따라 해당 업무의 계약과 작은 사례부터 읽습니다. 어떤 파일이 빌드에 영향을 주고 어떤 동작을 검사하는지는 [빌드 입력과 검증](framework/README.ko.md#빌드-설정과-입력-변경-감지)과 [설치본 시험 기준](../packages/kkwari/test/acceptance.md)을 참고하세요.

## Examples

[예제 목록](../examples/README.ko.md) · [Examples in English](../examples/README.md)

### 설치한 프레임워크로 실행하는 앱

| 실습 | 확인할 내용 |
| --- | --- |
| [봇으로 공개 카운터 쓰기](framework/headless.ko.md) · [CLI and MCP](framework/headless.md) | 카운터에 3을 더하면 초기화 동작이 생깁니다. 10,000에서 1을 더하면 거부되고 값은 그대로입니다. |
| [화면 없이 업무 규칙 바꾸기](framework/booklet.ko.md) | 제본 한도를 40쪽으로 바꿉니다. 41쪽짜리 소책자를 거부해도 직전 계획이 남는지 검사합니다. |
| [조회 실패와 재시도 처리하기](../examples/standalone/README.ko.md) | Node 서버의 재고 응답을 기다리는 동안에도 수량을 입력하고 화면을 바꿉니다. |
| [React·Vue·DOM 연결하기](../examples/renderers/README.ko.md) | 세 화면을 모두 떼고 한 번 더 입력합니다. 다시 연결하면 세 화면에 같은 수량이 보여야 합니다. |
| [Print Club에서 주문과 실시간 갱신 확인하기](../examples/README.ko.md#print-club-실행하기) | 별도 프로필로 로그인하고 주문을 저장합니다. 다른 계정에서 매출은 보이지만 이 주문의 내역은 보이지 않아야 합니다. |
| [앱 서버 연결하기](../packages/kkwari/HOST.ko.md) | 세션과 권한, 요청과 회신, WebSocket과 SSE 연결을 [앱 설정](../examples/club/host.json)과 대조합니다. |

### 개발 저장소의 Folio와 CLI 실습

[0.2 실습](kkwari/folio.ko.md)은 **저장소 루트의 `./kkwari`**와 예제 업무를 씁니다. 아래 표의 첫 네 가지는 소스 검토본 `kkwari-source-review.zip`에서도 실행할 수 있습니다. UI 도구와 Go 서버는 전체 개발 저장소 또는 개발 ZIP에서 사용하세요. 0.1을 쓰던 프로젝트는 [0.2 이행 안내](kkwari/rename.ko.md)를 참고하세요.

| 해 볼 일 | 저장소 루트에서 실행 | 확인할 결과 |
| --- | --- | --- |
| [견적 계산과 투표](../examples/quickstart/README.ko.md) | `node examples/quickstart/verify.mjs` | `PASS`가 다섯 줄 나옵니다. 101부를 2도로 인쇄하는 견적은 15,760원입니다. |
| [소책자 제본 한도 바꾸기](../examples/quickstart/README.ko.md#규칙-바꾸기) | `node examples/quickstart/practice.mjs` | `PASS` → `EXPECTED FAILURE` → `PASS`. 41쪽을 허용하던 규칙을 바꿔 40쪽까지만 허용합니다. |
| [권한이 없는 투표](../engine/features/vote/cases/denied.json) | `./kkwari check vote --case denied --brief` | 후보를 고를 수 있습니다. 제출과 저장은 모두 0건입니다. |
| [주문 응답 유실](../engine/features/market/cases/lost.json) | `./kkwari check market --case lost --brief` | 주문 결과를 조회할 때 처음 보낸 주문의 요청 키를 씁니다. |
| [합계만 표시하기](client/authoring.ko.md) | `./kkwari ui shop totalKrw` | 값의 타입과 단위, 표시 예제를 읽습니다. |
| [브라우저에서 직접 확인](kkwari/folio.ko.md#실시간으로-확인하기) | 개발 환경을 준비한 뒤 `npm run dev` | 로컬 [라이브 룸](http://127.0.0.1:4610/room)과 [스토어](http://127.0.0.1:4610/shop)의 장바구니가 함께 바뀝니다. |
| [요약 화면을 떼고 다시 붙이기](../examples/order/README.ko.md) | 개발 환경을 준비한 뒤 `npm run example:order` | 블루 가든 한 장을 담은 뒤 요약을 떼고 스토어에서 한 장 더 담습니다. 다시 붙이면 합계가 56,000원입니다. |

[전체 실행 안내](walkthrough.ko.md)에는 예제별 포트와 준비 사항, CLI·MCP 사용법, 개별 시험과 이전 실험의 실행 방법이 있습니다.

## Architecture

[실행 모델](architecture.ko.md)에서 계약과 업무 결과, 화면에 전달하는 값의 관계를 확인합니다. 설치본의 연결 방식은 [컨트롤러 사용법](framework/README.ko.md#컨트롤러-연결하기)과 [로그인 업무 설정](framework/README.ko.md#로그인-업무-연결하기)을 따릅니다.

### Folio와 공통 엔진의 변경 지점

- **업무 규칙을 고칠 때** [설계 원칙](principles.ko.md)과 [작성 순서](../AGENTS.md)를 먼저 읽고 [기능별 폴더](../engine/features/)에서 계약과 작은 사례를 확인합니다. 정상 처리, 거부, 외부 실패의 기대값은 [구현과 독립적으로](../tests/acceptance/) 정합니다.
- **계산을 화면에서 엔진으로 옮길 때** [브라우저 구조](client.ko.md), [구독과 종료](client/controller-lifetime.ko.md), [표시값과 동작](client/typed-readers.ko.md), [한 번만 읽는 조회](client/typed-queries.ko.md)를 필요에 따라 참고하세요.
- **새 주소나 업무를 등록할 때** [브라우저 등록 안내](client/registration.ko.md)에 따라 [등록 파일](../client/registration.mjs)을 확인합니다. 이미 열린 업무에서 합계 하나를 읽을 때는 등록을 바꾸지 않습니다.
- **다른 화면을 연결할 때** [브라우저 키트](../examples/client-kit/README.md), [SDK 코드](../client/sdk.mjs), [컨트롤러](../runtime/controller.mjs), [전송 규약](realtime-wire.ko.md)을 봅니다. 구독자가 없는 동안 업무를 계속할지, 어떤 값을 지울지 [인수 기준](../tests/client/acceptance.ko.md)과 대조합니다.
- **공개할 데이터를 고를 때** [상품 공개 범위](client/public-product.ko.md)와 [문서 발행 정책](publication.ko.md)을 확인합니다. 개인 화면에 보이는 값을 외부에 내보내려면 별도 검토가 필요합니다.

## Research

[꽈리의 설계 과정](research/README.ko.md)에는 AI가 앱을 사용하는 경우와 앱의 코드를 고치는 경우에 각각 어떤 근거가 필요한지 정리했습니다.

- **AI가 앱을 사용할 때** [브라우저·CLI·MCP 대조 시험](../packages/kkwari/test/headless-browser.mjs)은 공개 카운터에 같은 입력을 주고 각 경로가 돌려주는 값과 허용 동작, 거부 사유를 비교합니다. 한 경로의 상태를 다른 경로에 넘기지 않습니다.
- **AI가 앱을 만들 때** 에이전트들이 업무와 검증 도구를 병렬로 구현하다가 닫힌 화면에서 받은 함수로도 주문이 나가는 문제를 찾았습니다. 수정 후에는 [승인이 늦게 도착하는 상황](../evidence/approval/README.ko.md)을 만들어 주문 전송과 서버 저장을 따로 확인했습니다. [실패 기록](research/failures.ko.md)에는 저장한 주문이 목록에서 사라진 이유와 시험이 잘못된 입력을 놓친 이유도 나옵니다.
- **도구의 효과를 따질 때** [다른 앱에서 검증할 항목](research/field-notes.md)을 참고하세요. 여러 실행 경로에서 같은 답을 얻었다는 사실만으로는 AI의 작성 시간이나 실수가 줄었는지 알 수 없습니다.

### 설계와 검토 절차

- [초기 목표와 검증 기준](engine-goals.ko.md), [화면과 엔진의 책임](client-complexity.ko.md)은 이름을 바꾸기 전의 연구 기록입니다. 현재 구조를 검토할 때는 [설계 원칙](principles.ko.md)을 함께 읽으세요.
- [설계와 Crux 비교](framework/design.ko.md)와 [주문 실험](../experiments/order/results.ko.md)에서 업무 규칙을 어디에 두고 어떤 결과를 대조했는지 확인합니다.
- [AI 작업 검토 절차](ai-refactoring.ko.md)는 변경 전후에 읽은 파일, 수정한 범위, 처음 실패한 사례와 재검사 결과를 비교하는 방법을 제안합니다.

## Evidence

[설치본 검사](framework/README.ko.md#프레임워크-개발-시-검증) · [개발 저장소 검사](walkthrough.ko.md#검증과-설계) · [브라우저 시험](../tests/client/) · [모바일 준비](../tests/mobile/README.ko.md) · [오프라인 보고서](client/report.ko.md)

| 구분 | 참고 자료 |
| --- | --- |
| 0.4.0 | [네 업무와 세 브라우저](../evidence/framework/v0.4/README.ko.md) · [기능 작성 28건](../evidence/authoring/README.ko.md) · [추가 과제 8건](../evidence/approval/README.ko.md) · [공개 전 점검표](open-source/checklist.ko.md) |
| 이전 설치본 검증 | [0.3.1 독립 설치와 세 브라우저](framework/host-validation.ko.md) · [실행 기록](../evidence/framework/host/) · [0.3.0 공개 조회](framework/validation.ko.md) |
| 이름과 이전 버전 | [꽈리라는 이름](naming.ko.md) · [이전 API에서 옮기기](kkwari/rename.ko.md) |
| kkwari 0.2 검토 | [동작과 검증 결과](client/kkwari-release.ko.md) · [Review in English](kkwari/review.en.md) · [실패 재현과 대조](../evidence/kkwari-review/README.md) |
| 이름 변경 직전 | [초기 통합 시험 결과](client/release.ko.md) |
| 현재 개발 저장소 | `./kkwari`로 [예제](../examples/README.ko.md)를 실행하고 [현재 빌드](kkwari/folio.ko.md#검증과-다음-단계)를 따로 검사합니다. |

[실험 기록 읽는 법](walkthrough.ko.md#실험-기록-읽는-법)과 [Studio](walkthrough.ko.md#기존-studio를-브라우저에서-확인), [단가 비교](walkthrough.ko.md#기반-인터페이스와-별도-단가-실험)의 실행 방법도 확인할 수 있습니다.

## 이름과 공개 범위

[이름과 버전](naming.ko.md) · [로고와 사용 예](brand/README.md) · [한·영 소개문](kkwari/introduction.md) · [소개서](open-source/brief.html) · [오픈소스 제안](open-source/proposal.ko.md)

프로젝트가 직접 작성한 코드·문서·예제에는 MIT 라이선스를 적용합니다. [제3자 구성요소](../THIRD_PARTY.md)와 [권리를 확인 중인 자산](open-source/assets.ko.md)은 별도로 관리합니다. 소스는 공개했으며 npm에는 배포하지 않았습니다.

공개할 파일을 고를 때는 [커밋 전 검사](open-source/hygiene.ko.md)와 [배포 자료별 범위](open-source/README.md)를 확인하세요. [기여 절차](../CONTRIBUTING.md)와 [보안 문제 신고](../SECURITY.md)는 저장소의 최신 안내를 따릅니다.
