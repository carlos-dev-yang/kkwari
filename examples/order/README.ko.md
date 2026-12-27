# 주문을 다시 보내지 않고 장바구니 화면 교체하기

[English](README.md)

전체 개발 저장소에서 실행합니다. 소스 ZIP에서는 [빠른 시작](../quickstart/README.ko.md)을 이용합니다. 이 실습은 고정 시험 계정과 임시 DB로 로컬 Folio 서버를 실행합니다. 합성 데이터만 사용하세요. 실제 결제나 배송은 없습니다.

## 화면 직접 열기

macOS 또는 Linux에서 Node.js 24 이상, stable Rust와 Cargo, 링커, Go 1.23 이상을 준비합니다. 명령은 저장소 루트에서 실행합니다. 자동 검사에는 프로젝트의 Playwright Chromium도 필요합니다.

```sh
npm ci
rustup target add wasm32-unknown-unknown
npm run build
node examples/order/demo.mjs
```

1. 출력된 로컬 주소를 열고 **새 탭에서 스토어 열기**를 누릅니다. **블루 가든**을 한 장 담습니다. 요약 화면에서 상품 금액 28,000원, 배송비 3,000원, 합계 31,000원을 확인합니다.
2. 요약에서 **금액 검토**와 **검토 닫기**를 차례로 누릅니다. 키보드로는 Tab으로 **금액 검토**에 이동한 뒤 Enter로 열고 같은 자리에서 Space로 닫습니다. 두 동작은 로컬에서 실행합니다. 이 요약 화면에는 주문 확정 버튼이 없습니다.
3. **요약 떼기**를 누릅니다. 스토어에서 한 장 더 담고 **요약 붙이기**를 누르면 56,000원이 표시됩니다. 화면이 없는 동안에도 같은 탭의 Worker가 계속 실행됩니다.
4. **금액 검토**를 다시 열고 스토어에서 한 장을 뺍니다. 합계가 31,000원으로 바뀌고 다시 검토하라는 안내가 나옵니다. 마지막 한 장도 빼면 합계는 0원이 되고 검토 버튼을 사용할 수 없습니다.
5. Ctrl+C로 서버를 종료하면 임시 데이터가 지워집니다. 탭을 닫으면 그 문서의 앱도 종료됩니다. 닫은 탭을 복원하는 기능은 검사하지 않습니다.

이름 전환 전의 빌드가 남아 `site/assets/kkwari.js`가 없거나 파일 목록에 빠져 있으면 저장소 루트에서 `npm run build`를 다시 실행하세요.

## 회신 유실 재현하기

```sh
npx playwright install chromium
node examples/order/verify.mjs
```

[검사 실행기](verify.mjs)는 새 화면의 타입을 확인하고 로컬 서버를 새로 띄워 아래 세 상황을 각각 실행합니다. Go가 요청을 처리한 뒤 실제 응답을 지연하거나 끊습니다.

| 상황 | 확인할 결과 |
| --- | --- |
| 새 [요약 화면](order.mjs) | 검토·복귀·재부착에 따른 추가 요청은 0건입니다. 요약 탭의 Worker가 유지됩니다. 화면을 떼어 둔 사이 수량이 바뀌고 저장된 주문은 0건입니다. |
| [금액 갱신 지연](../../tests/client/delayed.mjs) | 다른 탭에서 한 장을 더 담습니다. 첫 탭에서는 마지막으로 받은 31,000원을 검토하고 돌아갈 수 있습니다. 최신 금액 확인 중에는 주문을 확정할 수 없습니다. 이후 56,000원으로 바뀌며 저장은 0건입니다. |
| [주문 회신 유실](../../tests/client/handoff.mjs) | Go가 31,000원 주문 한 건을 저장합니다. 화면을 모두 떼고 주문 회신과 첫 결과 조회 응답을 끊습니다. 새로 붙인 Vue 화면에서 **스토어 결과 확인**을 누릅니다. 주문 전송 1회, 주문 결과 조회 2회, DB 저장 1건, Worker 교체 0회입니다. |

요약 검사는 폭 320px에서 키보드 조작과 글자 크기 200%를 확인합니다. 검토 중 다른 탭에서 한 장을 빼면 이전 합계 56,000원과 **최신 금액 확인 중**이 함께 보입니다. 새 응답 뒤에는 31,000원으로 바뀌고 이전 검토가 끝납니다. 페이지를 떠나거나 Go가 이 탭의 조회를 401로 거부하면 금액과 버튼 동작이 모두 지워집니다. 다른 탭은 계속 동작합니다.

내장 사례 두 개만 다시 실행하려면 `node scripts/client/verify.mjs --brief delayed handoff`를 사용합니다. 전체 인계 보고서의 조회 5회에는 별도 게시글의 조회 3회가 포함됩니다. 주문 조회는 2회입니다. 시험은 Go 요청 기록에서 주문 경로를 따로 세고 DB에서 금액과 저장 건수를 확인합니다.

## 화면 복사하기

빌드가 끝난 저장소 루트에서 아래 명령으로 [브라우저 키트](../client-kit/README.md)를 새 폴더에 풉니다. 기본 주문 화면을 [room.html](room.html), [order.mjs](order.mjs), [order.css](order.css)로 교체합니다. 4710부터 4714까지의 포트를 비워 두세요.

```sh
(
  set -e
  work=$(mktemp -d "${TMPDIR:-/tmp}/kkwari.XXXXXX")
  node scripts/client/kit.mjs "$work/kit.tar.gz"
  tar -xzf "$work/kit.tar.gz" -C "$work"
  cp examples/order/room.html "$work/kkwari/site/"
  cp examples/order/order.mjs examples/order/order.css "$work/kkwari/site/assets/"
  cd "$work/kkwari"
  pwd
  ./folio -site site -db store.json -port 4710
)
```

[복사한 요약 화면](http://127.0.0.1:4710/room)을 열고 위의 수량 변경을 반복합니다. Ctrl+C로 종료합니다. 이 키트와 `store.json`은 `pwd`가 출력한 폴더에 남습니다. [직접 실행 명령](demo.mjs)은 종료할 때 임시 사본을 지웁니다.

시작 코드가 `startKkwari('shop')`을 한 번 호출합니다. 같은 폴더의 `./kkwari.js`는 서버의 `/assets/kkwari.js`입니다. SDK·Worker·Wasm·Go는 같은 빌드를 사용합니다. 화면은 `shop.view`를 구독하고 한 시점에 받은 금액과 허용 동작을 함께 씁니다. 요약을 떼면 구독을 해제하고 표시값과 버튼 동작을 비웁니다.

## 원본에 오타를 넣어 검사하기

**개발 저장소 루트**에서 [원본 `examples/order/order.mjs`](order.mjs)의 **금액 검토** 문구를 바꿔 보세요. 이어서 합계 식의 `row?.totalKrw`를 `row?.ttoalKrw`로 바꾸고 아래 명령을 실행합니다. 키트의 `site/assets/order.mjs`는 별도 사본이므로 이 검사에 영향을 주지 않습니다.

```sh
./kkwari ui --check examples/order/order.mjs
```

타입 검사가 오타의 위치를 알려야 합니다. 원본의 문구와 필드 이름을 복구한 뒤 같은 명령을 다시 실행합니다. 원본을 고친 뒤 키트에서 확인하려면 위 복사 절차를 다시 실행하세요. 주문을 확정하는 기본 키트 화면은 개발 저장소 루트에서 `npm run test:client:kit`으로 검사합니다.
