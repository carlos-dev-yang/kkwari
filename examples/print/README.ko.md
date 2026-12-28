# 인쇄 견적 실행하기

[English](README.md) · [예제](../README.ko.md) · [Rust 규칙](quote/mod.rs) · [입력과 동작](quote/contract.json)

[Print Club](../club/README.ko.md)의 Coast 인쇄물과 배송 조건을 사용한 로컬 견적입니다. 로그인, 주문 전송, 결제는 없습니다.

## MCP로 직접 견적 검토하기

[기본 도구](../../docs/framework/README.ko.md#한-번만-준비하기)를 준비한 뒤 저장소 루트에서 CLI와 MCP를 대조하고 설치한 앱을 남깁니다.

```sh
npm run demo -- quote --keep
```

좌석·제본도 함께 설치하려면 `npm run demo -- --keep`을 사용하세요. 출력된 `cd` 명령으로 앱에 들어가 수량과 예산(원)을 입력하세요. `--minimum`을 생략하면 요청 수량만 허용하고, `--confirm`을 생략하면 검토만 합니다.

```sh
node quote.mjs 5 96000 --minimum 3 --confirm
node quote.mjs 5 95999 --minimum 4 --confirm
```

첫 명령은 4장을 다시 검토하고 확정합니다. 두 번째는 최대 3장으로 최소 수량 4장에 못 미쳐 중단합니다. 종료 코드는 검토·확정 성공 시 0, 중단 시 1, 옵션·형식 오류 시 2입니다.

## 웹 화면과 대조하기

저장소 루트에서 다음 명령을 실행합니다.

```sh
npm ci
npx playwright install chromium
rustup target add wasm32-unknown-unknown
npm run demo -- quote --web --keep
```

마지막에 출력된 `cd` 명령으로 앱에 들어갑니다. [검사 결과](../../scripts/framework/print.mjs)는 `comparison.json`의 `quote`에 있습니다. 직접 사용하려면 아래 명령 중 하나를 실행하세요.

```sh
python3 -m http.server 8080 --bind 127.0.0.1 --directory dist
./node_modules/.bin/kkwari run quote
./node_modules/.bin/kkwari mcp quote
```

[웹 화면](http://127.0.0.1:8080/)의 **Review**와 [MCP](../../docs/framework/headless.ko.md)의 `quote.review`에 같은 수량과 예산을 입력합니다. 각 세션은 독립적입니다.

```json
{"quantity":3,"budgetKrw":50000}
```

| 조건 | 검증할 결과 |
| --- | --- |
| [정확히 3장](quote/cases/budget.json) | 72,000원으로 예산 초과. 이전 검토를 확정할 수 없습니다. |
| [수량 변경과 확정을 허용](quote/cases/confirm.json) | 2장은 배송비 포함 51,000원입니다. 제시된 1장을 같은 예산으로 다시 검토하고 27,000원을 확인한 뒤 **Confirm** 또는 최신 리비전의 `quote.confirm`으로 확정합니다. |
| [2장에 26,000원](quote/cases/shipping.json) | 한 장도 예산을 넘어 대안이 없습니다. |
| [2장에 26,999원](quote/cases/cutoff.json) | `maxAffordableQuantity`는 0, 배송비 포함 `minimumTotalKrw`는 27,000원입니다. 대안 금액과 재검토 안내가 없습니다. |
| [4장에 51,000원](quote/cases/pair.json) | 최소 2장까지 변경을 허용하면 최대 2장을 새로 검토해 확정합니다. |
| [3장에 50,999원](quote/cases/cutoff.json) | 최대 1장입니다. 고객의 최소 수량이 2장이면 다시 검토하거나 확정하지 않습니다. |

[Rust](quote/mod.rs)가 가능한 최대 수량을 계산합니다. [MCP 클라이언트](quote.mjs)는 고객의 변경 허용 여부와 최소 수량, 확정 동의를 확인합니다.
