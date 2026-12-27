# kkwari Studio · 같은 견적 업무를 웹과 에이전트에서 실행하기

> 이 문서는 이전 실행 경로를 기록한다. 기본 앱은 [브라우저 전용 Worker와 Go](client.ko.md)를 사용한다.

> Studio는 서버 렌더링과 브라우저 Worker의 배치를 비교하는 기존 실험 환경이다. 새 UI의 권한과 데이터 연결은 [공통 컨트롤러](controller.ko.md)를 사용한다. Studio에 실린 과거 비용과 새 [검증 기록](controller-qa.ko.md)은 소스 버전이 다르다.

**확인할 질문은 화면 교체가 업무 결정을 바꾸는가이다.** 같은 조건이면 금액, 다음 명령, 중간 상태, 외부 요청이 일치해야 한다. 화면에서 보이는 문장과 배치는 달라도 된다. 서버 렌더링, Worker, 에이전트 연결을 하나의 인쇄 견적으로 비교할 수 있다.

Studio는 로컬 업무 실험용이다. 검색에 공개할 페이지는 [별도 공개 서버](publication.ko.md)에서 제공한다. 그 서버의 같은 HTML은 사용자 에이전트에 따라 달라지지 않는다. 이 글의 수치와 설계는 이번 발행 모듈 도입 전 `studio-baseline` 당시의 기록이다. 최신 측정은 [전환 점검 결과](verification.ko.md)를 참고한다.

## 1분 안에 실행 흐름 살펴보기

처음에는 [설치와 빌드](kkwari/folio.ko.md#기존-studio를-브라우저에서-확인)가 필요하다. 이후 `npm run start:host`로 로컬 서버 두 개를 띄운다. 이 과정에서 외부 업체에 접속하거나 주문을 전송하지 않는다.

1. [서버에서 계산](http://127.0.0.1:4173/studio)으로 들어간다. 데스크톱의 기본 화면은 React다. 101부와 2도의 합계가 19,060원이다.
2. 201부로 바꾸고 **견적 계산**을 누른다. 잉크가 2팩에서 3팩으로 바뀌고 판매처가 A에서 B로 바뀌면서 합계는 28,060원이 된다.
3. **Vue → JSON → React**를 선택한다. 실행 중인 엔진 하나를 세 화면이 번갈아 구독한다. **실행 기록**에는 가격표 요청이 처음 한 번, 다시 계산할 때 한 번 남는다. 계산 전에 입력하다 만 텍스트는 해당 화면에만 있다.
4. **견적 보관**을 누르면 로컬 SQLite가 인쇄 조건과 가격표 사본을 저장한다. **보관 결과 확인**은 같은 참조번호를 조회한다. 새로고침하면 새 엔진이 열린다.
5. [브라우저에서 계산](http://127.0.0.1:4173/studio?engine=worker)으로 다시 시작한다. 상단에 `Rust · Worker`가 표시된다. 개발자 도구에서 서버 모드의 `/studio/send`와 Worker 모드의 `/studio/effect`를 구별할 수 있다.

다른 터미널에서 아래 명령으로 **같은 URL의 HTTP 응답을 직접 확인**한다. `HEAD`는 세션을 만들지 않는다. 마지막 행은 에이전트가 GET으로 새 실행을 받고 이어서 계산 명령을 보내는 예제다.

```sh
for agent in Kkwari-React/1 Kkwari-Vue/1 Kkwari-Agent/1; do
  curl --silent --head --user-agent "$agent" http://127.0.0.1:4173/studio
done
npm run --silent agent -- 201 2
```

| 요청 | 최초 응답 | 다음 동작 |
| --- | --- | --- |
| 데스크톱 또는 `Kkwari-React/1` | React로 생성한 HTML 영수증 | React가 기존 문서와 첫 결과를 연결한다. |
| 모바일 또는 `Kkwari-Vue/1` | Vue로 생성한 HTML 명세표 | Vue가 같은 방식으로 기존 문서를 연결한다. |
| `Kkwari-Agent/1` 또는 JSON을 우선 요청 | `application/json` | 실행 토큰, 공개 결과, 버전 표식, 다음 명령과 입력 스키마를 기계가 직접 읽는다. |
| 두 응답 형식을 모두 거절 | HTTP 406 | 실행을 만들지 않는다. |

기존 `Relay-React/1`, `Relay-Vue/1`, `Relay-Agent/1`도 같은 응답을 받는다. 이 이름은 표시 형식만 선택하며 권한을 부여하지 않는다. 선택 코드는 [presentation.mjs](../server/presentation.mjs)에 있다. 응답은 `Vary: Accept, User-Agent`, `Cache-Control: no-store`와 `X-Relay-Renderer`를 보낸다. 상단 JSON 탭은 현재 실행의 공개 필드를 표시한다. HTTP JSON 응답에는 이어서 명령을 보내는 데 필요한 정보가 더 들어 있다. 토큰을 공유하거나 로그에 그대로 남기지 않는다.

## 실행 위치와 책임

```mermaid
flowchart TB
  B["브라우저의 React · Vue · JSON"] --> S["같은 읽기 전용 결과 구독"]
  S --> R["서버 실행 연결"]
  A["HTTP 에이전트"] --> H["Studio HTTP 호스트"]
  R -->|"/studio/send"| H
  H <-->|"명령과 외부 사건 ↔ 공개 결과와 요청"| N["Rust 네이티브 프로세스"]
  S --> W["Web Worker 내부의 press.wasm"]
  W -->|"/studio/effect"| P["서버의 API 중계"]
  H --> E["인증을 붙이는 호스트"]
  P --> E
  E -->|"POST /prices"| D["별도 가격표 프로세스"]
  D --> Q[("SQLite")]
```

| 위치 | 담당 코드 | 책임 |
| --- | --- | --- |
| HTTP 진입점 | [serve](../server/serve.mjs), [main](../server/main.mjs), [studio](../server/studio.mjs) | 두 루프백 서버를 시작한다. 요청의 출처, 응답 형식, 실행 수명, 토큰 종류를 구분한다. |
| 입력 경계 | [io](../server/io.mjs), [Rust 전송 형식](../engine/src/guard/transport.rs) | 원문 바이트에서 중복 키, 잘못된 수, 역할·모의 설정 주입을 검사한다. |
| 엔진 | [press 계약](../engine/features/press/contract.json), [핸들러](../engine/features/press/mod.rs) | 상태 전이, 견적, 권한에 따른 행동, 저장 후 확인 순서, 응답과 원래 요청의 일치 여부를 판단한다. |
| 실행 호스트 | [host](../runtime/host.mjs), [네이티브 연결](../node/cores.mjs), [Worker](../studio/worker.mjs) | 지정된 API로 요청하고, 지연과 취소를 실행하며, 응답을 엔진에 다시 전달한다. |
| 실제 로컬 백엔드 | [프로세스 시작](../server/prices-worker.mjs), [가격표와 저장](../server/catalogue.mjs) | 입력과 권한, 가격표 버전과 참조번호를 다시 확인한다. DB 트랜잭션과 중복 저장 방지를 소유한다. |
| 표현 | [서버 렌더러](../studio/server.mjs), [브라우저 조립](../studio/app.mjs), [화면 형식](../studio/format.mjs) | 프레임워크 로딩, 입력 초안, 통화 표시, 버튼, 오류 문구와 조작을 처리한다. |

**서버 모드**의 최초 GET은 새 엔진을 열고 기본 견적까지 계산한다. 응답에 담긴 HTML과 첫 결과를 [remoteSession](../runtime/remote.mjs)이 연결한다. 첫 화면 연결만으로 가격표를 다시 읽지 않는다. 후속 POST 응답은 한 줄에 한 프레임을 전송하는 NDJSON이다. 브라우저에서 JS를 끈 경우 첫 견적을 읽을 수 있고 재계산에는 JS가 필요하다.

**Worker 모드**는 [단일 업무 패키지](../scripts/pack.mjs)의 검증된 Wasm을 구동한다. 화면은 원본 가격표를 받지 않는다. 단, 이 모드를 쓰면 브라우저 네트워크에서 가격표 원문을 볼 수 있다. 원가나 계약 조건을 감춰야 하는 서비스라면 서버 모드만 배포하고 중계 경로도 열지 않는다. 서버 모드에서는 UI가 Wasm을 내려받지 않는다.

기본 실행 수명은 유휴 20분이며 호스트당 256개로 제한한다. 동시 명령은 `BUSY`, 이전 결과를 대상으로 한 명령은 `STALE_VIEW`로 거절한다. 살아 있는 실행에 화면을 다시 붙이는 일과, 닫힌 뒤의 업무 데이터를 읽는 일은 별개다. 이전 UI의 입력이나 종료한 엔진을 복원하는 저장소는 없다.

## 화면이 읽는 계약

[externalStore](../runtime/store.mjs)는 [세션](../runtime/client.mjs)의 읽기와 구독을 프레임워크에 맞춘다. 만들어진 스토어를 화면 외부에서 소유한다. `getSnapshot()`은 새 결과가 오기 전까지 같은 객체를 반환한다. 내부 객체도 동결된다. `getServerSnapshot()`은 서버가 렌더링할 때 쓴 첫 결과를 유지한다. `subscribe`는 구독 해제 함수를 반환한다.

- [React](../adapters/react.mjs)는 `useSyncExternalStore`를 사용한다. [영수증 화면](../studio/ReactQuote.jsx)은 표시 시점의 결과와 입력을 보낸다.
- [Vue](../adapters/vue.mjs)는 `shallowRef`와 `shallowReadonly`로 객체 동일성을 지킨다. 마운트 직후 구독하고 다시 읽으며, 스코프 종료 시 구독을 해제한다. [명세표](../studio/VueQuote.vue)의 입력 초안은 화면에만 남는다.
- [JSON](../studio/json.mjs)은 구독한 공개 결과를 그대로 표시한다. [독립 에이전트](../examples/agent.mjs)는 HTML 없이 HTTP로 실행하고 종료한다.

```js
// 새 화면에서 기존 실행을 사용하는 최소 예제
import { externalStore } from './runtime/store.mjs'

export function mount(element, session) {
  const store = externalStore(session)
  const render = () => {
    const shown = store.getSnapshot()
    element.textContent = JSON.stringify(shown.estimate ?? shown.phase)
  }
  const detach = store.subscribe(render)
  render()
  return detach
}
```

직접 입력을 보낼 때는 `store.dispatchForm(action, [...new FormData(form)], shown)`을 쓴다. 이미 타입이 있는 입력은 `store.dispatch(action, input, shown)`으로 보낸다. `shown`은 사용자가 보았던 객체다. 버튼 노출은 `shown.actions`를 따른다. 인쇄 부수의 최소·최댓값과 잉크 선택지는 컴파일된 `inputSchema`에서 읽는다. 변환과 최종 유효성 판단은 Rust에 맡긴다. `0201`이나 `2e3` 같은 문자열은 정규 십진수 형식 검사에서 거절한다.

새 UI를 이 예제의 탭으로 추가하려면 `mount(element, {store, fields, controls}, hydrate)`에서 구독 해제 함수를 반환한다. [app의 로더](../studio/app.mjs), [탭과 초기 렌더링](../studio/server.mjs), [빌드 진입점](../scripts/studio.mjs)에 등록한다. URL의 최초 응답으로도 쓰려면 [선택 정책](../server/presentation.mjs)과 서버 렌더러를 함께 수정한다. 화면 파일만 바꾼 경우 `npm run build:studio` 후 로컬 서버를 재시작한다. 서버가 시작 시 정적 파일과 SSR 모듈을 읽어 두기 때문이다.

## 한 업무 안에서 규칙을 조합하는 방법

`press`는 `imports: ["edition", "supply"]`를 선언한다. [컴파일러](../engine/compiler/generate.rs)가 두 모듈의 `rules.rs`를 한 번씩 등록한다. 견적 업무는 `linked::edition`과 `linked::supply`로 순수 함수를 호출한다. 다른 모듈의 상태, 명령, 서비스 권한은 가져오지 않는다.

1. `press.estimate`의 조건이 요청과 일치하는 가격표를 받는다. [인쇄 규칙](../engine/features/edition/rules.rs)이 용지 수, 인쇄 횟수와 인쇄비를 계산한다.
2. 인쇄 100회당 한 팩이 필요하다. [공급 규칙](../engine/features/supply/rules.rs)이 중복 판매처를 거절하고 재고 부족을 제외한 뒤 배송비를 한 번 더한 금액으로 정렬한다. 동가면 판매처 ID가 앞선 쪽을 고른다.
3. `press.save`에는 서버가 발급한 참조번호와 버전, 부수와 색상 수만 담긴다. DB는 요청 조건과 가격표를 저장한다. 가격이 바뀌었으면 `STALE_RESOURCE`로 거절한다.
4. DB 반영 후 응답이 유실되면 `pressSaving → pressUnknown → pressSaved` 순서로 진행할 수 있다. 엔진은 150ms 뒤 `press.status` 한 번을 요청한다. 일치하는 영수증을 못 받으면 미확정 상태에서 조회만 허용한다. 권한 거절과 가격표 변경은 해당 견적을 무효화한다.

| 인쇄 조건 | 용지와 인쇄 | 잉크 | 인쇄비 | 잉크비 | 합계 |
| --- | --- | --- | ---: | ---: | ---: |
| 101부 2도 | 61장, 122회 | A 2팩 | 15,760원 | 3,300원 | 19,060원 |
| 201부 2도 | 111장, 222회 | B 3팩 | 23,760원 | 4,300원 | 28,060원 |

기본 예시에서 A와 B의 2팩 비용은 같다. 배송비를 두 번 붙이거나 재고 판단이 달라지면 결과가 어긋난다. 기능과 별도인 [100회 경계](../tests/acceptance/press/boundary.json)와 [버전 변경](../tests/acceptance/press/expired.json) 사례가 이를 보완한다. `press` 계약은 v2에서 공개 `printRun`을 추가했다. 로딩과 실패 중에도 **마지막으로 제출한** 조건이 새 UI에 표시되도록 하기 위해서다.

이 사례는 두 기능의 규칙을 조합한다. 동시에 여러 업무를 열려면 [workspace](../runtime/workspace.mjs)의 독립 핸들을 사용한다. 별도 서비스 여러 곳에 쓰는 분산 트랜잭션이나 보상 처리까지 검증한 범위는 아니다.

## 기능을 수정하는 순서

```sh
./kkwari context press --case read
./kkwari check press --case read --brief
./kkwari check press --brief
./kkwari check --brief
npm run check
npm run verify
```

- 예상값부터 정한다. 공용 규칙 변경 시 소유자와 소비자 양쪽을 검사한다. 한 사례의 실패 위치는 `--json`으로 확인한다. `--against`로 외부 평가 사례를 붙일 수 있다.
- [개발용 빌드](../scripts/unit.mjs)는 선택한 기능마다 Cargo의 서로 다른 빌드 단위와 실행 파일을 사용한다. 공통 [컴파일러](../engine/compiler)와 의존성은 재사용한다. Cargo가 원본 변경을 감지하고 매번 사례를 실행한다. 사례만 고치면 Rust 구현의 재컴파일을 피할 수 있다.
- 전체 검사는 일반 워크스페이스를 빌드한다. 공개 명령과 필드의 충돌 등 기능 간 문제를 함께 찾는다. 릴리스는 단일 기능 패키지를 검증한 뒤 전체 계약과 비교해 Worker로 배치한다.

| 확인하려는 내용 | 실행 방법 | 검사 근거 |
| --- | --- | --- |
| 서버 선택, 중복 쓰기, DB 재연결, 권한과 수명 | `node --test tests/studio.test.mjs` | [서버 검사](../tests/studio.test.mjs) |
| 잘못된 가격과 영수증의 거절 | `node --test tests/press.test.mjs` | [독립 응답](../tests/press.test.mjs) |
| 같은 탭에서 헤더만 변경, 응답 중 UI 교체, 동시 구독 | `npm run test:studio` | [브라우저](../tests/studio-browser.mjs), [구독 수명](../tests/studio-bindings.mjs) |
| 실제 가격표 프로세스와 브라우저 최초 표시, 재계산 | `npm run bench:studio` | [브라우저 측정](../scripts/bench-studio.mjs) |
| UI만 수정, 모듈 전환, 공용 규칙 변경 | `npm run bench:build` | [대조 실험](../scripts/build-cost.mjs) |
| 1·10·100·300개 합성 모듈의 수정과 전체 검사 | `npm run scale` | [규모 실험](../scripts/scale.mjs) |

브라우저 검사는 기본적으로 Chromium에서 실행한다. WebKit까지 설치한 환경이라면 `KKWARI_BROWSERS=chromium,webkit npm run verify`로 실행한다. 기존 빌드와 호환되는 별도 Playwright가 설치돼 있다면 `KKWARI_PLAYWRIGHT_WEBKIT`에 해당 모듈 경로를 지정할 수 있다. 전체 결과는 [측정 목록](../evidence/studio/index.json)에 있다. `npm run evidence:check`는 현재 소스와 결과 파일의 해시를 함께 확인한다. 직접 측정할 때 `npm run evidence`는 `dist/evidence`를 만든다. `node docs/review.mjs dist/evidence`로 이번 결과를 다시 볼 수 있다.

## 운영 백엔드 연결 시 바꿀 부분

`npm run start:host`는 서버에서 미리 정한 단일 사용자의 `review` 범위를 사용한다. 조회만 허용하려면 별도 포트에서 `PORT=4174 KKWARI_STUDIO_SCOPE=public npm run start:host`로 실행한다. 이때 UI와 에이전트에는 `press.estimate`만 노출한다. 역할과 프로세스 간 비밀키를 요청 본문, 브라우저, UA로 지정하지 않는다.

실제 서비스 연동의 교체점은 [serve.mjs](../server/serve.mjs)가 `start(port, {studio: {url, key, scope}})`에 넘기는 서버 설정과 [serviceEffects](../runtime/host.mjs)다. 예제는 `POST /prices`에서 `{action, input}`을 받고 `{kind:"fact", api:1, data}` 또는 `{kind:"failure", code}`를 반환한다. 기존 REST API가 다르면 이 위치에서 요청과 응답을 매핑한다.

운영 전에는 인증된 사용자별 세션과 요청별 권한 재확인, CSRF 방어와 세션 수명, 사용자별 영수증 소유권, 서비스 간 장애와 부하를 해당 백엔드에서 검증해야 한다. 현재 예시는 루프백에 한정된다. 별도 가격표 프로세스와 파일 DB를 실제로 실행하지만 운영 서비스에 접속하지 않는다. 저장 대상은 조건과 가격표다. 이후에도 과거 금액을 법적·회계적 원본으로 보존해야 한다면 서버의 정책 버전과 확정 금액이 추가로 필요하다.
