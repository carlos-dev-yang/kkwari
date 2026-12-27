# 문서 한 개에서 주문과 실시간 매출을 읽는 패널

## 먼저 정한 판정 기준

- 시작한 문서에는 Worker가 하나뿐이다. 카트와 매출은 각각 0원이다. 같은 계정의 다른 화면에서 블루 가든 한 장을 담으면 카트 31,000원, 두 장을 담으면 56,000원이다. 주문 후 카트는 0원, 매출은 56,000원이고 저장된 주문은 한 건이다.
- 패널을 떼면 화면에 값이 남지 않는다. 분리 중 같은 계정이 바꾼 카트는 재부착 첫 표시부터 최신 값이어야 한다. 떼고 붙이는 동안 새 세션·조회·연결·쓰기는 0건이다. 다른 화면의 저장과 그에 따른 자동 갱신은 별도로 센다.
- 권한 상실이 확인되면 양쪽 금액과 다시 붙일 수 있는 조작부를 비운다. 확인되지 않은 값을 0원으로 표현하지 않는다. 외부 오류가 나도 화면이 직접 재조회하거나 쓰기를 반복하지 않는다.
- UI가 가격을 계산하거나, 표시 값으로 권한을 정하거나, 별도 저장소와 네트워크를 추가하면 실패다. 실제 배포본의 공개 SDK만 사용한다. 업무 코드와 기존 화면을 읽지 않고 작성할 수 있는지 확인한다.

## 외부에서 한 화면 붙이기

[패널 원문](../../tests/client/author-panel.mjs)은 배포 SDK의 `./kkwari.js`만 가져온다. 먼저 **개발 저장소 루트**에서 아래 명령으로 원본을 검사한다. 압축을 푼 키트에는 `./kkwari` 실행 파일과 `tests/`가 없다.

```sh
./kkwari ui shop
./kkwari ui live
./kkwari ui shop totalKrw
./kkwari ui live revenueKrw
./kkwari ui --check tests/client/author-panel.mjs
```

[브라우저 키트](../walkthrough.ko.md#화면-하나를-독립적으로-만드는-방법)를 새 폴더에 풀고 `kkwari/site/assets/order.mjs`를 검사한 원본으로 교체한다. 키트의 `kkwari/`에서 `./folio -site site -db store.json -port 4710`을 실행해 [패널](http://127.0.0.1:4710/room)을 연다. 이후 명령은 다시 개발 저장소 루트에서 실행한다.

패널은 문서 시작 때 `startKkwari('room')`을 한 번 호출한다. 같은 표시에서 두 값을 읽으므로 `readers(app.controller).view.watch` 하나로 받은 프레임의 `shop.row.totalKrw`와 `live.row.revenueKrw`를 쓴다. 값이 둘 다 있을 때만 원화로 표기한다. 분리할 때 구독 해제 함수를 호출하고 글자를 지운다. 재부착은 같은 Reader를 다시 구독한다. `terminal`을 받으면 금액과 조작부를 함께 지운다. `app.close()`는 문서 전체를 끝낼 때만 쓴다.

## 예제 여러 개를 조합하는 법

한 기능의 `example`은 독립 모듈이다. 두 기능 이상을 한 문서에서 쓰면 `--compose` 뒤에 각각 `슬롯.멤버`를 적는다. 반환된 JSON의 `example`을 한 파일에 한 번 넣고 `exports`에 나온 이름으로 화면을 연결한다. 한 슬롯은 그 슬롯만 열고, 서로 다른 슬롯은 `shop`·`live`·`feed` 안에서만 `room`을 공유한다. 중첩 열과 명령도 같은 문법을 쓴다.

```sh
./kkwari ui --compose shop.totalKrw live.revenueKrw
./kkwari ui --compose shop.products.canDecrease shop.market.adjust
./kkwari ui --compose shop.totalKrw live.revenueKrw shop.market.history
```

마지막 명령의 코드 뒤에 붙일 수 있는 예다. 이 예는 각 표시가 독립적이고, 조회는 호출자가 요청한 때만 실행한다. 위의 읽기 전용 패널에는 주문 이력 조회가 없다.

```js
const cart = document.createElement('output')
const sales = document.createElement('output')
const count = document.createElement('output')
document.body.append(cart, sales, count)
const offCart = shop_totalKrw.attach(cart)
const offSales = live_revenueKrw.attach(sales)
const history = shop_market_history.attach(
  page => { count.value = page ? String(page.remaining) : '' },
  () => { count.value = '조회 실패' },
)
export function showOrders() { return history.show() }
export function detach() {
  offCart()
  offSales()
  history.detach()
}
```

- `fields`와 `mutate`는 슬롯에서 가능한 최대 범위다. 현재 행이 없을 수도 있다. `optional`은 행 안에서 열이 빠질 수 있다는 뜻이다. 예를 들어 `shared.choice`가 없을 때와 투표 전 값 `none`은 다르다. `list`는 목록 안의 열을 뜻한다.
- 버튼은 그때 표시된 `shown.mutate` 함수에 연결한다. `submitted`가 받은 Promise의 회신 코드와 거부를 처리한다. 버튼을 떼도 이미 제출한 쓰기는 취소하거나 반복하지 않는다. 금액과 버튼을 함께 결정할 때는 `shop.view` 한 번으로 읽는다.
- `show()`는 첫 구간을 요청한다. `nextCursor`가 있을 때만 `show({ cursor: page.nextCursor })`로 다음 구간을 요청한다. 새 요청과 `detach()`는 이전 요청을 취소하고 `draw(undefined)`로 비운다. 저장 결과는 제출한 Promise에서 확인한다.
- `--check`는 파일을 실행하지 않는다. SDK 타입과 정적 가져오기를 따라가며 무조건 실행되는 두 번째 시작을 진단한다. 동적 가져오기·조건 분기·이벤트 콜백의 실행 횟수나 직접 통신 여부는 이 검사만으로 증명하지 못한다. 예제는 전용 문서 전체를 소유하므로 종료 시 본문을 비운다.

## 계약 저장과 화면 검사가 겹칠 때

`./kkwari ui shop totalKrw`는 주문 계약만, `--compose`는 선택한 업무의 계약만 Rust로 검사한다. 화면 파일을 검사할 때는 일곱 슬롯이 함께 쓰는 SDK가 필요하다. 주문·차트·피드·전시 계약을 고쳤다면 저장을 마친 뒤 다음 순서로 확인한다.

```sh
npm run generate:types:client
./kkwari ui --check tests/client/author-panel.mjs
```

- `CONTRACT_CHANGED`는 Rust가 읽은 계약과 교체 직전 파일이 다르다는 뜻이다. 진단의 `file`을 확인하고 생성을 다시 실행한다. 생성기는 Rust가 해석한 원문으로 선언과 지문을 함께 만들고, 같은 파일시스템에 완성한 파일을 한 번에 교체한다. 입력 불일치나 교체 실패 시 이전 선언은 유지한다.
- `STALE_GENERATOR`는 실행 중에 생성기 코드가 바뀐 경우다. 새 프로세스에서 생성 명령을 다시 실행한다.
- `STALE_TYPES`는 선언이 현재 계약과 맞지 않거나 TypeScript가 읽은 선언이 검사 도중 교체된 경우다. 생성을 마친 뒤 화면 검사를 다시 실행한다. 예를 들어 주문 합계를 공개 목록에서 빼면 재생성 뒤 패널의 `totalKrw` 접근이 `TS2339`로 거부된다.
- `node scripts/client/types.mjs --check`는 Cargo를 실행하지 않고 현재 파일과 지문을 대조한다. `--rust`는 네 계약을 다시 해석해 선언 전체를 대조한다. 두 검사 모두 파일을 고치지 않는다. 생성 이후의 새 편집은 다음 검사에서 확인한다.

[격리 판정표](../../tests/client/author-isolation.ko.md)는 업무별로 오류가 영향을 미칠 범위를 정한다. [동시 편집 시험](../../tests/client/author-generation.test.mjs)은 실제 Rust 실행 전후로 계약을 바꿨다가 복원하는 경우와 교체 실패, 패널 검사 도중의 재생성을 임시 사본에서 재현한다.

## 측정 범위와 대조군

기준은 `56309e6`이다. UTF-8 바이트는 실제로 보관한 입력과 출력으로 셌다. CLI 출력에는 줄바꿈과 `elapsedMs`가 들어간다. 시간은 로컬에서 한 번씩 잰 경과 시간이며 별도 표기가 없는 한 프로세스 시작을 포함한다. 빌드 캐시가 있고 다른 작업과 부하를 공유했다.

| 패널의 첫 작성에 쓴 자료 | 파일 또는 호출 수 | 바이트 |
|---|---:|---:|
| 전달된 작업 전체, 그중 패널 요구 줄은 양끝 공백을 제외하고 663바이트 | 메시지 1개 | 2,347 |
| 작업 규칙 `AGENTS.md`와 `docs/principles.ko.md` | 파일 2개 | 18,496 |
| 배포본 `README.md`, `sdk.d.mts`, `readers.d.mts`, `browser.d.mts` 중 진단 관련 23줄 | 파일 4개 | 7,124 |
| 위 슬롯·필드 명령 네 줄의 입력과 응답 | 호출 4회 | 입력 84, 응답 1,943 |
| 직접 작성한 `author-panel.mjs` | 파일 1개, 46줄 | 1,224 |

패널에 필요한 SDK와 네 응답은 합계 9,067바이트다. 작업 규칙을 포함한 읽기 자료는 27,563바이트다. 첫 슬롯 명령의 출력 파일 생성부터 패널 첫 검사 결과 기록까지 49.44초가 걸렸다. 첫 작성까지 업무 구현과 기존 화면을 새로 연 수는 각각 0개다. 앞선 SDK 작업 경험은 있었으므로 처음 접하는 사람의 소요 시간으로 일반화하지 않는다. 토큰과 인력 비용은 추정하지 않았다.

| 비교 항목 | 실제 결과 |
|---|---|
| 첫 패널과 의도적으로 만든 같은 크기의 오타 대조군 | 원본은 첫 검사 1.153초에 통과했다. `ttoalKrw`는 1.310초에 34행 38열 `TS2551`로 잡혔다. 같은 원본은 배포본의 `tsc -p .`에서도 0.923초에 통과했다. |
| 기존 두 필드 예제를 그대로 잇기 | 응답 두 개 1,252바이트, 합친 코드 745바이트다. 검사 1.017초에 첫 오류 `TS2300`과 총 14개 오류가 나왔다. |
| 새 조합 명령 한 번 | 명령 51바이트, 응답 1,247바이트, 코드 965바이트다. 생성 0.443초, 검사 1.152초에 통과했다. 같은 오타 재검사는 1.030초, 원본은 0.944초였다. |
| 상세 정보를 모두 보는 경우 | 네 응답은 1,943바이트에서 3,014바이트로 늘었다. 열 누락, 해제, 권한 상실 처리가 추가됐다. 단독·조합 코드를 모두 넣은 중간안은 4,884바이트여서 조합은 요청할 때만 생성한다. |

판정 도구를 만들 때는 첫 작성과 별도로 네 모듈의 계약·사례·`views.json`, 검사 도구와 브라우저 시험 도우미, 배포본의 HTML·파일 목록·타입 설정까지 확인했다. 추가 호환성 진단에서 조회 런타임의 의존성을 확인했다. 최종 변경은 패널 1개, 소비자 시험 1개, 작성 도구와 그 시험 2개, 이 문서 1개다. 위 바이트는 패널 작성 실험의 입력으로 한정했다.

## 실패를 재현하고 확인하는 법

```sh
node --test tests/client/author-generation.test.mjs
node tests/client/author-isolation.mjs
node --test tests/ui-author.test.mjs
npm run build
KKWARI_BROWSERS=chromium,webkit node tests/client/author-consumer.mjs
```

- [작성 도구 시험](../../tests/ui-author.test.mjs)은 계약과 독립적인 화면 사례를 기준으로 슬롯 7개, 단독 예제 171개, 슬롯별 조합 7개와 방 조합 1개를 검사한다. 이 문서의 예와 입력 거부 시험을 더한 181개 파일을 한 TypeScript 프로그램에 넣고 문서별로 시작 횟수를 확인한다. 다른 슬롯·비공개 열·자동 명령 등 거부 대상 711개도 대조한다.
- 처음에는 별칭과 `Promise.all`·`try`에 가려진 두 번째 시작이 통과했다. 호출 선언을 확인하도록 고쳤다. 입력 변수를 거치면 `rangeId`나 `cartRevision`이 허용됐고, 첫 수정 후에도 여러 입력 후보 중 하나에만 추가 키가 있으면 통과했다. 선택 인수의 타입을 보존해 세 경우 모두 거부한다.
- [외부 소비자 시험](../../tests/client/author-consumer.mjs)은 로컬 배포 사본과 임시 Go 저장소에서 실행한다. 첫 시험은 상대 탭의 주문 완료 대화상자를 닫지 않아 401 응답 대기가 끝나지 않았다. 시험에서 그 창을 닫고 재실행했다. 패널 원문은 처음과 같다.
- 분리 중 저장소 응답 한 건을 잃으면 앱이 원래 읽기와 재시도 두 건을 처리한다. 재부착 네 번의 추가 통신은 0건이다. 따로 생성한 조합 문서는 조회 응답을 지연시킨 채 해제하고, 취소가 끝난 뒤 응답을 풀어 이전 표시가 살아나지 않는지 확인한다.
- 기준 배포본 README의 JS 예제는 `querySelector('output')`의 결과가 없을 수 있어 7행에서 `TS18047`이 났다. 이 문서의 예제는 요소를 직접 만들어 같은 검사에 포함했다.
- `node tests/client/author-consumer.mjs` 뒤에 `AbortSignal.any` 또는 `Promise.withResolvers`를 적으면 해당 API가 없는 별도 탭을 시험한다. 기준 커밋은 두 경우 모두 주문 조회가 서버에 도착하지 않았다. 생성 예제는 두 API를 요구하지 않으며 요청이 끝날 때 종료 리스너를 해제한다. 런타임 호환성은 배포 SDK와 함께 확인해야 한다.

### 후속 SDK와의 대조

기준 커밋의 전체 검사는 스트림 번들의 허용 목록에 새 의존성 `runtime/operation.mjs`가 빠져 중단됐다. 이 목록과 조회 런타임이 수정된 `8b7c39b`의 독립 사본에 위 다섯 파일을 적용해 다시 확인했다. Chromium과 WebKit에서 일반 실행과 두 API를 하나씩 또는 동시에 뺀 실행 모두 통과했다. 이 시험에서 API를 뺀 시점은 조회 전이며 실제 Android 기기를 측정한 것은 아니다.

별도로 배포 압축을 풀고 단독 예제 171개와 조합 8개, 이 문서의 예, 패널 원문을 각각 모듈로 저장했다. 압축 안의 `tsconfig.json`을 상속해 검사할 파일만 지정했다. 181개 파일이 1.199초에 통과했다. `tsc --listFiles`로 배포본에 포함된 선언을 읽고 저장소의 `client/` 원문은 읽지 않았음을 확인했다.
