# kkwari 기능 작업

## 설치 패키지와 개발 저장소

- 앱에 설치하는 0.4 도구의 계약과 독립 기대값은 [프레임워크 안내](docs/framework/README.ko.md)와 [설치 시험](packages/kkwari/test/acceptance.md)에 있다. `packages/kkwari`에서 CLI와 SDK를 관리한다. 실제 패키지 파일은 `scripts/framework/files.txt`로 선별한다. 예제는 패키지에 포함하지 않는다.
- 설치본은 외부 npm 앱의 `./node_modules/.bin/kkwari`로 검사한다. `npm run test:framework`는 설치와 Rust 소비자를, `npm run test:framework:web`은 생성 타입·문서 코드·선택 UI·독립 예제를 검사한다. 후자는 `npm ci`와 Playwright Chromium이 필요하다. 생성된 파일과 독립 기대값을 구현 결과로 덮어쓰지 않는다.
- 설치본을 쓰는 앱에서는 `./node_modules/.bin/kkwari context <id> --case <name>`으로 시작해 같은 업무와 사례를 `check`한다. AI 실험은 [작성 기록](evidence/authoring/README.ko.md)과 [독립 판정](experiments/approval/rubric.md)을 구분한다. 기존 기록을 수정하지 말고 `npm run test:evidence`로 대조한다. 이 명령은 당시 제출한 코드를 실행하지 않는다.
- 설치본의 세션·실시간 경로를 바꾸면 [호스트 규격](packages/kkwari/HOST.ko.md)과 [인수 기준](scripts/club/acceptance.md)을 먼저 읽는다. `npm run test:club`은 저장소 밖에 설치한 앱에서 로그인, 주문, 실시간 변경, 끊김과 복구를 실제 Go 저장 결과와 대조한다. `examples/club/workflows`가 초기 원본이다. 사례와 서버 기대값은 따로 작성한다.
- 아래 절차는 0.2 개발 저장소와 Folio 예제에서 사용한다. 공유 엔진과 컨트롤러를 바꾸면 두 경로를 모두 검증한다.

## 예제 업무

기본 실행기는 `./kkwari`다. `./relay`는 기존 코드용이다. [이행 규칙](docs/kkwari/rename.ko.md)에서 변경한 이름과 유지한 전송 식별자를 구분한다.

[핵심 설계 원칙](docs/principles.ko.md)을 변경과 병합의 공통 기준으로 쓴다. 화면 수명과 관계없이 같은 입력·권한·외부 사건이 같은 판단과 요청으로 이어져야 한다. 변경을 제안할 때 없앤 일, 다른 계층으로 옮긴 일, 그 사실을 보증하는 주체를 구분한다. 문제가 생기면 독립 기대값에서 처음 벗어난 단계와 재현 명령을 남긴다.

1. `./kkwari context <id> --case <name>`으로 시작한다. 생성은 `./kkwari new <id>` 또는 조회용 `./kkwari new <id> --api`를 쓴다. `engine/features/<id>/`의 계약과 작은 사례를 먼저 읽는다.
2. 요구사항으로 정상·거부·외부 실패의 기대값을 먼저 적는다. 구현의 출력으로 정답을 자동 갱신하지 않는다. `tests/acceptance`와 `tests/fixtures`는 독립 평가 자료다.
3. `contract.json`에는 타입, 권한, 전이, 요청, 공개 범위를 선언한다. `mod.rs`에는 업무 규칙만 둔다. I/O와 환경 입력은 호스트를 통한다. 바뀐 공개 계약은 버전을 올리고 차이를 설명한다.
4. `./kkwari check <id> --brief`로 최초 차이를 찾는다. 구체적인 명령은 `--json`, 한 사례는 `--case <name>`을 사용한다. 별도 인수 자료가 있으면 `--against <dir>`을 추가한다.
5. `./kkwari check --brief` 후 `npm run check`로 통합을 확인한다. 화면이나 배포 연결이 바뀌었으면 `npm run verify`도 실행한다. `target`·`dist`는 생성물이다. 기준을 바꾼 이유와 실제 검증 범위를 남긴다.

## 열과 동작을 바꿀 때

- `./kkwari context <id> --view --case <name>`은 빌드 전 원문이다. `./kkwari view <id> --describe --case <name>`은 컴파일한 열·동작과 별도로 작성한 기대값의 위치를 보여 준다.
- `output`은 업무 결과다. `view.columns`와 `view.omit`에서 가시성을 정하고 필요한 명령에 `grant`를 붙인다. `views.json` 또는 `tests/controller/<id>.json`에 허용할 열과 동작을 먼저 쓴다. `./kkwari view <id> --check`로 웹 연결부·CLI·MCP를 대조한다.
- 전체 `./kkwari check --json`의 `publication`은 모듈별 공개 조회·열·페이지를 보여 준다. 발행 범위를 바꿨다면 `./kkwari docs check --brief`로 실제 문서도 검사한다. 업무 값을 더 허용하더라도 발행 목록을 자동으로 넓히지 않는다.

## 공개 문서를 바꿀 때

1. `./kkwari docs context <페이지>`와 `./kkwari docs describe page`로 시작한다. 문서가 깨졌으면 `describe`를 먼저 쓴다. 필드는 `./kkwari docs describe <조회 명령>`에서 확인한다. 예를 들어 `press.estimate`에는 공개 허용 목록만 나온다.
2. 업무 사례는 위 절차를 유지한다. 문서의 정상 값과 금지 필드, 실패 시 HTTP 동작은 `tests/publication`에 구현보다 먼저 적는다. 출력을 정답으로 복사하지 않는다.
3. 문구와 경로는 `publication/pages`, 공통 입력과 선택 필드는 `publication/reads`에 둔다. 공개 범위 확장은 `publication/compiler/src/policy.rs`와 개인정보 검토가 필요하다. HTML, 검색 메타데이터, 특정 에이전트 처리를 업무 엔진에 넣지 않는다.
4. `./kkwari docs check <페이지> --brief`와 `./kkwari docs check --brief`로 확인한다. `check`는 격리된 로컬 서비스만 쓴다. 실서비스 키가 있는 셸에서는 `read`, `publish`, `serve`가 지정된 서버를 사용할 수 있다. 운영 배포와 외부 제출은 별도 작업이다.

## 실시간 연결을 바꿀 때

- 먼저 `tests/realtime/acceptance.ko.md`의 관련 항목과 해당 업무 사례를 읽는다. 실행 결과는 `send`로 확인하고 현재 표시는 `watch`로 검증한다. 구독 0개, 재부착 첫 값, 지연 회신, 권한 철회 중 영향을 받는 경우를 작은 검사로 만든다.
- `npm run smoke:realtime`은 UI 없는 컨트롤러 검사다. 전송 형식을 변경하면 [전송 규칙](docs/realtime-wire.ko.md), 스키마, 독립 독자와 실제 WS·SSE·Worker를 함께 확인한다. 전체 빌드 후 `npm run test:realtime`을 실행한다.

## 브라우저 기본 앱을 바꿀 때

- [구조](docs/client.ko.md)와 [독립 판정 기준](tests/client/acceptance.ko.md)을 먼저 본다. 기본 실행 폴더에는 `site/`와 `folio`만 둔다. 네트워크는 브라우저 Worker에서 처리하며 화면은 앱이 건넨 컨트롤러를 사용한다.
- `npm run smoke:client`로 실제 Wasm과 Go를 화면 없이 검사한다. 기존 빌드가 있으면 `node scripts/client/verify.mjs offline switch handoff`처럼 관련 시험을 고른다. 제품 파일을 바꿨으면 먼저 `npm run build`를 실행한다.
- UI 작업은 `./kkwari ui shop totalKrw`처럼 필요한 열이나 명령만 읽고 `./kkwari ui --check <화면.mjs>`로 연결을 검사한다. 여러 열을 합칠 때는 `./kkwari ui --compose shop.totalKrw live.revenueKrw`를 쓴다. 한 문서에서 앱을 한 번 열고 여러 화면이 컨트롤러를 함께 쓴다.
- `npm run test:client:focused`는 화면 없는 타입·구독·Wasm·Go 통합 검사다. 브라우저 공통 경계를 수정하면 `npm run test:client:matrix -- <그룹...>`으로 관련 사례부터 확인한다. 전체 후보, 모바일, 증거 검토와 재현은 [통합 절차](docs/client/validation.ko.md)를 따른다.
