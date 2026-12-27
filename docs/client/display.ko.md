# 공개 집계만 표시하는 화면을 기존 앱에 추가하기

[등록 순서](registration.ko.md) · [권한과 설계 기준](../principles.ko.md) · [0.2 실측](kkwari-release.ko.md)

목표는 같은 전시에 관한 두 화면이다. 한 사용자가 `/shared`에서 한 표를 보내면 다른 사용자의 `/display`는 참여 수를 0명에서 1명으로 바꾼다. 새 화면은 관객 권한만 가진다. 개인 선택과 투표 동작에 접근하면 안 된다.

**전체 개발 ZIP을 별도 폴더에 풀어 실습한다.** 기본 앱에는 `/display`가 없다. [개발 준비](../kkwari/folio.ko.md#실시간으로-확인하기)를 끝내고 비어 있는 시연 DB로 시작한다. 기존 시연 데이터는 삭제할 필요가 없다. 아래 절차에서는 등록과 서버의 주소 허용을 따로 검증한다.

준비 단계에서 실행한 시연 서버는 Ctrl+C로 닫는다. 패치 적용에는 Git과 Python 3이 필요하다. 브라우저 검사에는 프로젝트에 맞는 Chromium을 설치한다.

```sh
npx playwright install chromium
```

## 패치로 먼저 확인하려면

새로 푼 개발 폴더 루트에서 [실습 패치](display.diff.txt)를 적용한다. Git 이력이 없는 ZIP에서도 Git 명령을 사용할 수 있다. 다른 저장소 안에 풀지 않은 새 폴더를 사용한다. 기존 화면과 검사 파일을 바꾸므로 원본 저장소와 분리한다. 패치는 아래에 설명한 화면 코드와 독립 검사 등 8개 파일을 바꾼다. 타입을 다시 생성한 뒤에도 서버에서 새 주소를 허용해야 한다.

```sh
git apply --check docs/client/display.diff.txt
git apply docs/client/display.diff.txt
npm run generate:types:client
node scripts/client/types.mjs --rust
```

실습용 Go 서버에서 일반 계정에 새 주소를 허용한다. 이 단계는 아홉 번째 파일인 서버 경로표 한 줄만 바꾼다. 수동 편집을 원하면 아래의 [주소 허용 단계](#클라이언트-등록과-주소-허용을-분리한다)를 따른다.

```sh
python3 - <<'PY'
from pathlib import Path
routes = Path('backend/folio/assets.go')
text = routes.read_text()
old = '"/vote", "/shared":'
if text.count(old) != 1:
    raise SystemExit("Check the Go route table")
routes.write_text(text.replace(old, '"/vote", "/shared", "/display":'))
PY
npm run build
KKWARI_BROWSERS=chromium node tests/client/boot.mjs
npm start
```

이제 아래의 [두 탭에서 확인](#두-탭에서-확인)으로 이동한다. 중간 단계의 거절까지 직접 보려면 패치를 적용하지 않은 사본에서 다음 절부터 따라간다. Git 설치가 없어도 수동 실습은 가능하다.

## 먼저 판정 기준을 적는다

| 독립 검사 위치 | 추가할 내용 |
| --- | --- |
| [화면별 모듈](../../tests/client/expect.mjs) | `cases`에 `display: ['gallery']`를 추가한다. |
| [페이지 대기](../../tests/client/support.mjs) | `create`의 `selector`에 `display: 'output[aria-label="현재 참여 수"]'`를 추가한다. |
| [시작할 때의 통신](../../tests/client/boot.mjs) | `apis`와 대조할 표에 `display: ['/v1/gallery/stream', '/v1/session']`을 추가한다. |
| [작업 간 독립성](../../tests/client/author-isolation.mjs) | `screens`의 슬롯과 모듈 이름을 대조하는 표에 `display: 'gallery'`를 추가한다. |

[작성 검사](../../tests/ui-author.test.mjs)의 `bindings`에 `display: ['gallery', 'audience']`를 추가한다. [계정별 검사](../../tests/client/registration-access.mjs)에 `['seoyun', 'room', 'display', 'audience']`를 추가하면 투표 가능한 계정에서 개인 선택과 쓰기 동작이 없는지 확인한다.

시작 요청에 쓰기나 별도 주문 조회가 섞이면 실패다. 허용할 동작을 구현이 출력한 목록에서 복사하면 독립 검사가 되지 않는다.

## 참여 수를 표시한다

[앱 등록 파일](../../client/registration.mjs)의 `pages` 끝에 다음 한 줄을 추가한다. `room.slots`와 기존 갤러리 권한은 그대로 둔다.

```js
  { slot: 'display', module: 'gallery', title: '참여자 수', load: () => import('./display.mjs') },
```

같은 디렉터리에 `client/display.mjs`를 만든다. 기본 페이지가 이미 문서의 Worker를 열었다. 기존 브라우저 호스트가 제공하는 계정과 연결을 사용한다. 공개 화면을 추가할 때 두 번째 `startKkwari`를 시작하지 않는다.

```js
import { openApp, openGallery } from './browser.mjs'
import { readers } from './readers.mts'
import { onLeave } from '../adapters/page.mjs'

const life = new AbortController()
onLeave(() => life.abort())
const { controller } = await openApp({
  display: (signal) => openGallery({ base: '/display', transport: 'sse', signal }),
}, { signal: life.signal })
const root = document.getElementById('app')
const main = document.createElement('main')
const value = document.createElement('output')
value.setAttribute('aria-label', '현재 참여 수')
main.append('현재 참여 ', value, '명')
root.replaceChildren(main)
const stop = readers(controller).display.total.watch((total) => {
  value.value = total === undefined ? '—' : String(total)
})
onLeave(stop)
```

합계를 계산하거나 SSE를 직접 파싱하지 않는다. 엔진이 허용한 숫자 하나를 구독한다. 값이 없으면 `—`를 출력한다. 참여 수 0은 유효한 값이다. 이 코드에서 구독은 페이지를 떠날 때 끝난다. 같은 문서에서 패널만 바꾼다면 상위 앱에서 컨트롤러를 받고 패널에서는 해당 구독만 해제한다.

## 클라이언트 등록과 주소 허용을 분리한다

```sh
npm run generate:types:client
node scripts/client/types.mjs --rust
./kkwari ui display
npm run build
```

처음 두 명령은 등록에서 선언을 새로 쓰고, Rust의 계약으로 다시 비교한다. `--rust`만 실행하면 이전 타입이 남아 있는 시점에서 실패할 수 있다. 이제 `dist/client/site/display.html`이 있어도 Go는 `/display`와 `/display.html` 모두에 404를 반환해야 한다.

[Go의 정적 경로](../../backend/folio/assets.go)에서 `/room`과 `/shared`를 허용하는 `case`에 `"/display"`를 추가한다. 기존 계정 검사를 유지한다. `/host`와 `/wall`의 전용 경로, 투표 권한, 서버 API, Rust 업무는 변경하지 않는다.

```sh
npm run build
KKWARI_BROWSERS=chromium node tests/client/boot.mjs
node tests/client/registration-access.mjs
node --test tests/client/registration.test.mjs tests/ui-author.test.mjs
node tests/client/author-isolation.mjs
npm start
```

## 두 탭에서 확인

[참여 화면](http://127.0.0.1:4610/display)을 연 다음, [다른 사용자의 투표 화면](http://127.0.0.1:4611/shared)에서 첫 표를 보낸다. 첫 탭을 새로고침할 필요가 없다. `/display.html` 직접 접근은 여전히 404여야 한다. 브라우저 검사는 Playwright용 Chromium이 필요하다.

## 확인 범위

Chromium과 WebKit에서 `/display`와 기존 주소를 합쳐 각 9개 화면의 시작을 확인했다. 등록만 했을 때는 새 주소가 404였다. 경로 승인 뒤 일반 계정에서는 200이었고 진행자·전광판 전용 계정과 `/display.html` 직접 접근은 404였다. 새 화면에서는 한 Worker가 유지되는 동안 참여 수가 0에서 1로 바뀌었다. 다른 계정의 투표는 Go에 한 번 저장됐다. 투표 가능한 계정이 이 슬롯을 열어도 원본 컨트롤러에 `choice`와 쓰기 동작은 없었다. [실습 기록](../../evidence/kkwari-review/display.json)을 참조한다.

첫 병렬 등록 검사에서는 Rust 카탈로그 프로세스가 약 72초간 응답하지 않아 해당 하위 프로세스를 종료했다. 원인을 확정하지 못했다. 같은 사본의 Node.js 26 순차·병렬 재실행과 Node.js 24 병렬 실행에서 각각 21건을 통과했고, 작업 분리 검사 38건도 통과했다. 재현 시 `node --test --test-concurrency=1 --test-timeout=60000 tests/client/registration.test.mjs tests/ui-author.test.mjs`로 구분해 볼 수 있다.

새 화면을 유지하기로 했다면 자체 회귀 검사를 추가한다. 화면과 배포 파일이 바뀌면 이 저장소에 동봉된 원래 후보의 행 수와 파일 지문은 그 새 앱을 검증하지 않는다. [검증 순서](validation.ko.md)를 따라 새 기준을 따로 만들고 이전 기록을 보존한다.
