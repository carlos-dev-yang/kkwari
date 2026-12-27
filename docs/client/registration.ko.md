# 꽈리 브라우저 앱에 업무 연결하기

이미 열린 업무의 열 하나를 그리려면 등록을 건드릴 필요가 없다. `./kkwari ui shop totalKrw`로 시작한다. 여러 업무를 한 문서에서 읽는 예제는 `./kkwari ui --compose shop.totalKrw live.revenueKrw`로 받는다.

이 예제의 `startKkwari`는 독립 문서의 시작 코드에서 한 번만 호출한다. 주문만 열면 `'shop'`, 주문·차트·피드를 함께 열면 `'room'`을 쓴다. 기본 앱에 패널을 붙일 때는 시작 코드를 복사하지 않고 앱이 전달한 컨트롤러를 쓴다. [화면 작성 안내](authoring.ko.md)에 구독 해제와 조회 취소 절차가 있다.

기본 앱의 새 주소나 브라우저에 포함할 업무를 고를 때는 [client/registration.mjs](../../client/registration.mjs) 한 곳에서 시작한다. 배포할 경로와 계정별 권한은 서버에서 별도로 승인한다.

## 등록 순서

기존 `gallery` 업무에 참여자 수를 표시하는 전광판 `display`를 추가한다고 가정한다. 기본 앱에는 이 슬롯과 주소가 아직 없다. [격리 시험](../../tests/client/registration.test.mjs)이 임시 사본에 추가하는 `board`, `news`와 [빌드 실험](../../tests/client/registration-build.mjs)의 `stock` 업무, `inventory` 슬롯은 실습용으로 남겨 둔다.

1. [독립 검사](#새-슬롯의-독립-검사)에 허용할 계정과 거부할 계정, 표시할 열과 금지할 동작을 먼저 적는다. 투표자 계정으로 `display`를 열어도 참여자 수 `total`은 관객 권한(`audience`)으로 읽는다. 원본 컨트롤러에 개인 선택 `choice`와 투표 동작 `gallery.cast`가 없어야 한다.
2. 업무가 첫 읽기와 자동 갱신을 지원하는지 확인한다. 투표는 `./kkwari context gallery --view --case read`로 볼 수 있다. 첫 읽기는 `blank`에서 실행 가능한 `<id>.read`이며 `review` 범위와 선언된 읽기 권한이 필요하다. 자동 갱신은 첫 공유 결과 상태에서 같은 권한으로 빈 입력을 받을 수 있는 읽기여야 한다. 주문 결과를 복구하는 `market.status`와 일시정지 후의 `pulse.resume`은 쓸 수 없다.
3. 새 파일 `client/display.mjs`를 작성하고 [등록 파일](../../client/registration.mjs)의 `pages`에 아래 항목을 추가한다. 이 화면의 시작 코드에서 [기존 연결](../../client/browser.mjs)을 통해 `const owner = await openGallery({ base: '/display', transport: 'sse' })`로 업무를 연다. [`onLeave(owner.close)`](../../adapters/page.mjs)로 문서 종료 시 정리할 함수를 등록하고 패널에는 `owner.controller`를 넘긴다.

   ```js
   { slot: 'display', module: 'gallery', title: '참여자 수', load: () => import('./display.mjs') },
   ```

   `load`는 `import()`의 Promise를 반환한다. 반환을 빠뜨리면 시작 화면에 오류를 표시하고 Worker를 닫는다. 주소는 슬롯 이름을 따른다. `route`나 `grants`를 덧붙이면 등록에 실패한다.

   [Go 경로](../../backend/folio/assets.go)에서 허용할 계정을 정하기 전까지 `/display`는 404다. 승인 후에도 거부 대상 계정과 `/display.html` 직접 접근은 404인지 확인한다. [계정별 업무 권한](../../backend/folio/client.go)은 경로와 별도로 검토한다.
4. 예외 설정이 있을 때만 `sessions`를 쓴다. 예를 들어 `pulse`는 처음에 `{ minutes: 1 }`을 보내고 이후 `pulse.tick`으로 갱신한다. `streamControls`는 갱신 중에도 사용 가능한 읽기와 로컬 동작을 지정한다. `stableBy`는 자동 갱신 뒤에도 같은 동작을 유지할 수 있는 기준 열이다. 쓰기가 있는 업무에서 현재 검증한 값은 `gallery.turn`뿐이다. [Rust 상태 검증](../../engine/features/gallery/mod.rs)과 [Go의 쓰기 검사](../../backend/folio/gallery.go)가 같은 차례를 확인한다. 회차나 주문 금액이 같아도 쓰기 조건은 바뀔 수 있다.
5. 한 문서에서 함께 열어야 할 때만 `room.slots`에 넣는다. 같은 업무를 두 번 열 수 없다. 전송 방식 전환이 가능한 투표 화면은 별도로 연다. 룸 패널을 바꾼다면 [React 패널](../../client/room.jsx), [요약 화면](../../client/summary.mjs), CSS, 개요 표시와 [필수 열 검사](../../scripts/client/registration.mjs)의 `roomColumns`를 함께 본다. 현재 패널은 순서와 관계없이 `shop.products`, `live.revenueKrw`, `feed.posts`를 사용한다.

[참여 수 화면 실습](display.ko.md)에서 실제 화면 코드와 주소 허용 전후의 검증 방법을 따라 할 수 있다.

## 새 슬롯의 독립 검사

허용 범위와 기대값은 요구사항을 근거로 작성한다. 등록 파일, 생성된 타입, 실행 결과를 복사해 정답을 갱신하지 않는다.

| 확인할 내용 | 사례를 추가할 곳 |
| --- | --- |
| 슬롯과 업무 | [기본 앱 기대값](../../tests/client/expect.mjs)의 `cases`에는 `display: ['gallery']`를, [격리 검사](../../tests/client/author-isolation.mjs)의 슬롯 목록에는 `display: 'gallery'`를 적는다. |
| 공개 열과 동작 | [작성 검사](../../tests/ui-author.test.mjs)의 `bindings`에 `display: ['gallery', 'audience']`를 적고 [계정별 검사](../../tests/client/registration-access.mjs)에서 투표자 계정도 관객 범위에 머무는지 확인한다. |
| 첫 표시와 통신 | [화면 대기 조건](../../tests/client/support.mjs)의 `selector`에 첫 값이 그려졌을 때 찾을 수 있는 요소를 등록한다. [시작 검사](../../tests/client/boot.mjs)에는 허용한 계정과 예상 요청을 적는다. 위 SSE 예에서는 `/v1/gallery/stream`과 `/v1/session`이다. |
| 새 업무까지 추가할 때 | [등록 검사](../../tests/client/registration.test.mjs)의 `shipped`와 [빌드 실험](../../tests/client/registration-build.mjs)의 예상 모듈 순서를 검토한다. 기존 `gallery`를 공유하는 `display`는 Wasm을 추가하지 않는다. |

`gallery`의 추가 권한은 [화면별 허용 목록](../../scripts/client/registration.mjs)의 `galleryRoles`와 Go가 계정에 허용한 권한에 모두 속해야 한다. 기존 `vote`, `shared`는 투표자, `host`는 진행자 권한까지 허용한다. 최종 쓰기 권한은 항상 Go가 확인한다.

첫 읽기와 쓰기가 한 권한에 묶인 업무도 있다. 예를 들어 `market`의 `customer`는 주문도 할 수 있다. 읽기 전용 경계가 필요하면 업무 계약과 서버에서 권한을 분리해야 한다.

## 기본 앱에서 확인하기

등록을 바꾸면 먼저 [타입 선언](../../client/contracts.mts)을 다시 생성하고 변경 내용을 검토한다. `--rust`는 기존 선언을 Rust 계약과 비교하므로 생성 전에 실행하면 이전 선언이 낡았다는 오류가 난다. 저장소 루트에서 아래 순서로 확인한다.

```sh
npm run generate:types:client
node scripts/client/types.mjs --rust
./kkwari ui shop totalKrw
npm run test:types:client
npm run build
```

세 번째 명령은 기본 앱에서 바로 쓸 수 있다. `display`를 추가했다면 `./kkwari ui display total`은 성공하고 `./kkwari ui display choice`와 `./kkwari ui display gallery.cast`는 `UNKNOWN_MEMBER`로 거부되는지 확인한다.

`pages`에 처음 등장한 업무 순서로 Wasm을 만들며, 같은 업무에 속한 여러 주소는 하나의 패키지를 쓴다. 업무 수가 그대로여도 화면을 추가하면 슬롯·검사 사례·배포 파일 수와 [배포 지문](../../scripts/client/fingerprint.mjs)이 달라질 수 있다. 기존 측정값은 해당 빌드의 기록으로 보존하고, 변경한 빌드의 결과는 따로 기록한다.

## 어디에서 막히는가

| 첫 진단 | 확인할 곳 |
| --- | --- |
| `INVALID_SLOT`, `UNKNOWN_SETTING`, `INVALID_PAGE` | 슬롯은 소문자로 시작하는 영소문자와 숫자 1~32자다. `room`, 예제의 변수명, 예약어, `health` 같은 서버 경로는 피한다. `pages`의 속성은 `slot`, `module`, `title`, `load` 네 가지다. |
| `DUPLICATE_SLOT`, `UNKNOWN_ROOM_SLOT`, `DUPLICATE_ROOM_MODULE` | 슬롯 이름과 룸에서 선택한 업무가 겹치는지 본다. |
| `INVALID_ROOM_PANEL`, `INVALID_SLOT_GRANT` | 패널에 필요한 열과 등록한 업무, 투표 화면별 권한을 대조한다. |
| `INVALID_SCREEN` | HTML의 실제 `#app[data-screen]`, 제목, 시작 모듈 하나를 확인한다. `shared`는 [별도 서식](../../client/shared/index.html)을 쓴다. |
| `INVALID_OPEN`, `INVALID_OPEN_INPUT` | 표시된 명령과 입력을 해당 업무의 `contract.json`과 비교한다. 예를 들어 첫 1분이 범위 밖이면 타입이 여전히 `number`여도 거부된다. |
| `INVALID_REFRESH`, `INVALID_STREAM_CONTROL`, `INVALID_STABILITY_FIELD` | 읽기 권한, 공유 결과, 입력 유무, 갱신 중 허용할 동작을 대조한다. 개별 조회와 쓰기를 자동으로 실행하지 않는다. |
| `STALE_TYPES`, `STALE_GENERATOR`, `Stale client/contracts.mts` | 생성 중 등록 원본이 바뀌면 기존 선언을 유지한다. 편집을 끝내고 생성 명령을 다시 실행한다. |
| `MISMATCHED_SESSION` | Worker로 보낼 설정이 실제 Wasm을 만든 카탈로그와 일치하지 않는다. [빌드 연결부](../../scripts/client/wasm.mjs)를 확인한다. 실패한 빌드는 기존 배포 폴더를 보존한다. |
| 빌드는 됐지만 주소가 404이거나 권한이 없음 | [Go 경로](../../backend/folio/assets.go), [계정 권한](../../backend/folio/client.go), [실제 요청](../../adapters/folio-http.mjs), [변경 알림](../../client/events.mjs)을 각각 검토한다. 공개 문서의 발행 허용도 독립적으로 관리한다. |

## 확인과 변경 비용

```sh
node --test tests/client/registration.test.mjs tests/client/author-generation.test.mjs
node tests/client/registration-build.mjs
npm run build
node tests/client/registration-access.mjs
```

첫 시험은 기본 앱의 네 업무와 일곱 슬롯, 룸 구성, 잘못된 연결, 동시 편집, 새 단독 슬롯의 권한과 타입을 대조한다. 두 번째는 임시 사본에 `stock` 업무와 `inventory` 슬롯을 만든다. 기본 `--api` 서식에는 읽기 권한이 없고 `itemId`가 필수라서 그대로 등록하면 거부된다. 실험에서는 읽기 권한을 선언하고 Rust가 조회할 품목을 정한다. 새 화면과 Wasm이 생성돼도 Go는 두 주소 `/inventory`와 `/inventory.html`을 모두 404로 거부하고 세션에 `stock` 권한을 추가하지 않아야 한다. 화면 제목에 넣은 태그는 문자로 남아야 한다. 주석에만 올바른 주소가 남은 서식과 자동 갱신을 `market.order`로 바꾼 빌드는 거부하고 기존 결과를 보존해야 한다.

마지막 시험은 Chromium에서 일곱 계정·화면 조합의 원본 열과 쓰기 동작, 문서당 Worker 하나를 대조한다. 이전 SDK 경로 `/assets/relay.js`가 같은 소유자를 쓰는지도 확인한다. 두 번째 명령에 `--browser`를 붙이면 임시 사본에서 `board` 슬롯도 확인한다. Go는 `/board`를 404로 거부하며, 독립 SDK로 연 `board`에는 관객 권한만 있다.

전환 기준점 `6730fcd`에서 같은 업무의 단독 화면을 추가하려면 `client/engine.mjs`, `client/entry.mjs`, `scripts/client/build.mjs` 세 곳의 연결 정보를 수정했다. 세 파일 전체는 UTF-8로 16,291바이트였다. 새 업무라면 `scripts/client/wasm.mjs`를 포함해 네 파일 20,925바이트였다. 첫 실험(`9448eb4`)에서는 1,602바이트의 등록 원본 한 곳에 101바이트를 추가했다. 비교 범위는 브라우저 연결 정보다. 업무 자체와 화면 구현, 생성 선언, 독립 사례, 서버 승인 비용은 별도다.

측정 시점에는 이름 전환 전이라 `./relay`를 사용했다. 위 명령 예시는 전환 후 이름으로 적었다. 두 빌드에 같은 Node.js 26.8.1을 썼다. 시간은 여러 검사가 동시에 실행된 로컬 관측값이다.

| 측정 조건 | 확인한 결과 |
| --- | --- |
| [업무 증가](../../scripts/client/growth.mjs) 10 → 40 → 100개 | 상점 사례 문맥은 27,286바이트, 룸 예제는 965바이트로 같았다. 예제 생성은 매번 `market`, `pulse` 계약만 읽었다. 준비된 상태에서 3회씩 실행한 중앙값은 259 / 278 / 362ms였다. 추가 업무 때문에 다시 컴파일한 브라우저 패키지는 0개였다. |
| 같은 실험에서 배포용 패키지 4 → 12 → 32개 | Worker gzip 크기는 19,070 / 20,000 / 22,185바이트였다. Chromium에서 상점은 `market`만, 룸은 `market`, `pulse`, `social`만 요청했다. |
| [열과 정책 변경](../../scripts/client/change-cost.mjs) | 열 추가는 9개 파일 중 업무 2개, 정책 수정은 3개 파일 중 업무 1개였다. 두 경우 모두 `market`만 다시 빌드했다. 열 추가 후 낡은 타입 거부에 91ms, 생성에 381ms, 작성 예제 검사에 616ms가 걸렸다. |

기본 앱에서 Go와 Wasm 네 개의 파일 지문은 유지됐다. Worker는 gzip 기준으로 510바이트 늘었다. 각 진입점에서 정적 가져오기만 따라가면 기본 진입 JS는 3개로 같고 룸은 10개에서 11개, SDK는 5개에서 6개로 늘었다. 슬롯별 타입과 실제 열기 함수를 공유하는 JS 조각이 추가됐다. 이 수치는 브라우저 캐시나 서로 다른 진입점에서 공유한 파일을 합산한 네트워크 요청 수와 구분한다.
