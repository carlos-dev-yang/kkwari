# Folio와 개발 저장소 실습

[English](folio.md) · [내 앱에 kkwari 설치하기](../../README.ko.md) · [예제 목록](../../examples/README.ko.md)

Folio는 여러 화면에서 장바구니와 주문을 공유하는 선택 예제입니다. 이 문서의 명령은 **전체 개발 저장소**의 최상위 폴더에서 실행하세요. 키트를 풀어 실행하는 단계만 폴더를 옮깁니다. 이곳의 `./kkwari`는 저장소의 예제용 실행기입니다. 아래 브라우저 키트는 Folio용 SDK를 사용합니다. npm 앱의 CLI와 생성한 브라우저 모듈은 별도입니다.

## 화면 없이 시작하기

macOS나 Linux에서 Node.js 24 이상, 최신 안정 버전의 Rust와 Cargo, 네이티브 링커를 준비하세요. 전체 개발 저장소 또는 소스 검토본을 푼 폴더에서 `kkwari` 파일이 있는 곳으로 이동하세요. 첫 빌드 때 Cargo가 의존성을 받을 수 있습니다. 이 단계에서는 npm 패키지나 서버가 필요 없습니다.

```sh
node examples/quickstart/verify.mjs
```

`PASS` 다섯 줄이 나오면 명령줄과 MCP 도구가 같은 견적을 계산하고, 모의 서비스에서 정상 투표·권한 거부·응답 유실을 확인한 것입니다. [빠른 시작](../../examples/quickstart/README.ko.md)에서 어떤 요청이 오갔는지 살펴보세요.

```sh
./kkwari local edition run edition.quote '{"copies":101,"inks":2}'
```

101부를 두 가지 색으로 인쇄하면 용지 61장, 인쇄 122회, **15,760원**입니다. [계산식](../../engine/features/edition/rules.rs)과 [기대값](../../engine/features/edition/cases/quote.json)을 비교해 보세요. 주문이나 API 요청은 발생하지 않습니다.

[소책자 실습](../../examples/quickstart/README.ko.md#규칙-바꾸기)에서는 제본 한도를 48쪽에서 40쪽으로 바꿉니다.

```sh
node examples/quickstart/practice.mjs
```

`PASS` → `EXPECTED FAILURE` → `PASS`가 정상입니다. 가운데 줄은 기존 규칙이 41쪽을 허용한 지점을 보여 줍니다. 마지막에는 40쪽까지 허용하고 41쪽은 거부합니다. 실습은 임시 사본에서 진행합니다.

## 실시간으로 확인하기

여기부터는 전체 개발 저장소가 필요합니다. 작은 소스 검토본은 동봉된 README를 따르세요. Go 1.23 이상을 추가로 준비하고 포트 4610~4614를 비워 두세요.

```sh
npm ci
rustup target add wasm32-unknown-unknown
npm run dev
```

1. [라이브 룸](http://127.0.0.1:4610/room)과 [같은 계정의 스토어](http://127.0.0.1:4610/shop)를 각각 새 탭에서 엽니다.
2. 상품이 남아 있다면 스토어에서 장바구니를 비웁니다. 라이브 룸의 **장바구니에 담기**를 누릅니다. 28,000원에 배송비 3,000원을 더한 **31,000원**이 보입니다.
3. 스토어 탭에서 ‘블루 가든’ 옆 **＋**를 눌러 한 장 더 담으면 배송비가 0원이 됩니다. 두 화면 모두 **56,000원**으로 바뀝니다.

[주문 규칙](../../engine/features/market/mod.rs)은 브라우저 Worker 안에서 실행됩니다. Go 서버는 저장 전에 권한·재고·금액을 다시 확인합니다. 고정 계정의 데이터가 로컬에 남으니 가상 데이터만 사용하세요. 실제 결제는 없습니다. `Ctrl+C`로 종료하세요.

화면을 바꿔 보려면 이어서 `npm run example:order`를 실행합니다. [주문 예제](../../examples/order/README.ko.md)는 임시 데이터로 시작합니다. 터미널에 나온 주소를 열고 스토어에서 블루 가든을 한 장 담으세요. 요약을 떼고 한 장 더 담은 뒤 요약을 다시 붙여 보세요. **금액 검토**까지만 가능하며 주문은 저장하지 않습니다. `Ctrl+C`로 종료하면 임시 데이터가 지워집니다.

## 합계만 보여 주는 화면 만들기

```sh
./kkwari ui shop totalKrw
./kkwari check market --brief
npm run pack:client
```

첫 명령은 합계의 타입과 표시 예제를, 두 번째는 주문 사례의 검사 결과를 보여 줍니다. 마지막 명령이 출력한 압축 파일을 **새 폴더**에 풉니다. [브라우저 키트](../../examples/client-kit/README.md)는 빌드한 컴퓨터와 같은 운영체제와 CPU 종류에서 실행하세요. 압축 안의 `kkwari/site/assets/order.mjs`를 아래 코드로 교체합니다. 브라우저는 같은 폴더의 SDK를 `/assets/kkwari.js`에서 읽습니다.

```js
import { startKkwari, readers, KkwariError } from './kkwari.js'

const total = document.createElement('output')
total.setAttribute('aria-label', '장바구니 합계 (KRW)')
document.querySelector('main')?.replaceChildren('KRW ', total)
try {
  const app = await startKkwari('shop', {
    observe(event) {
      if (event.type === 'terminal') total.value = '—'
    },
  })
  const { shop } = readers(app.controller)
  const detach = shop.totalKrw.watch(value => {
    total.value = value?.toLocaleString('ko-KR') ?? '—'
  })
  window.addEventListener('pagehide', event => {
    if (!event.persisted) detach()
  })
} catch (error) {
  total.value = error instanceof KkwariError ? error.code : '—'
}
```

포트 4710~4714를 비우고 압축을 푼 곳에서 `folio`와 `site/`가 함께 있는 `kkwari` 폴더로 이동합니다.

```sh
./folio -site site -db store.json -port 4710
```

[합계 화면](http://127.0.0.1:4710/room)에서 **스토어 열기**를 누릅니다. 새 탭에서 블루 가든을 한 장씩 두 번 담으면 첫 탭의 합계가 **0 → 31,000 → 56,000원**으로 바뀝니다. 접근 권한을 잃으면 금액 대신 `—`가 보입니다. 확인을 마치면 `Ctrl+C`로 종료하세요.

버튼도 붙이려면 [같은 시점의 값과 허용 동작](../client.ko.md#ui가-지킬-규칙)을 함께 읽으세요. 기존 앱에서는 이미 실행 중인 컨트롤러를 사용합니다. 새 주소나 업무를 추가할 때만 [브라우저 등록 안내](../client/registration.ko.md)를 따르세요.

## 검증과 다음 단계

브라우저 개발 환경에 Python 3.9 이상을 추가합니다. 운영 서비스의 주소나 토큰이 없는 셸에서 저장소 루트로 돌아와 실행하세요.

```sh
rustup component add rustfmt clippy
npx playwright install chromium
npm run verify
```

- [전체 실행 안내](../walkthrough.ko.md)에서 CLI·MCP, 실시간 투표, 공개 문서, 검사별 명령을 찾을 수 있습니다.
- [화면과 엔진이 맡는 일](README.md) · [설계 원칙](../principles.ko.md) · [주문을 다시 보내지 않고 결과 확인하기](../../tests/client/handoff.mjs)
- 이전 버전을 사용했다면 [0.1에서 0.2로 옮기기](rename.ko.md)에서 이름이 바뀐 SDK와 그대로 쓰는 데이터 경로를 확인하세요.
- `npm run evidence:check`로 현재 소스와 기록을 대조합니다. [0.2 실측과 한계](../client/kkwari-release.ko.md)에서 구독 순서와 주문 저장, 브라우저별 결과를 확인하세요.
- [검토 자료와 실행 범위](../open-source/README.md) · [오픈소스 제안](../open-source/proposal.ko.md) · [보안](../../SECURITY.md) · [행동 강령](../../CODE_OF_CONDUCT.md)

### 기존 Studio를 브라우저에서 확인

인쇄 견적과 서버 렌더링 실험은 [별도 실행 순서](../walkthrough.ko.md#기존-studio를-브라우저에서-확인)를 따릅니다.
