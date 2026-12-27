# kkwari(꽈리)로 첫 업무 실행하기

[English](README.md)

macOS 또는 Linux에서 압축을 푼 소스 ZIP이나 저장소의 루트로 이동합니다. Node.js 24 이상, stable Rust와 Cargo, 네이티브 링커를 준비합니다. 첫 실행 때 Cargo가 잠금 파일에 적힌 의존성을 내려받을 수 있습니다. npm 패키지, 브라우저, Go 서버, API 키나 AI 모델은 필요 없습니다.

```sh
node examples/quickstart/verify.mjs
```

**`PASS`로 시작하는 다섯 줄**을 확인합니다. [실행기](verify.mjs)는 공개 명령줄을 호출합니다. 투표 서비스는 로컬 시험용입니다. 마지막 검사는 별도 프로세스에서 MCP 서버를 열고 표준 입출력으로 통신합니다.

| 검사 | 확인할 결과 |
| --- | --- |
| [CLI 견적](../../engine/features/edition/cases/quote.json) | 101부·2도에 용지 61장, 인쇄 122회, 합계 15,760원입니다. 되돌리면 처음 견적이 복원됩니다. 외부 요청은 0건입니다. |
| [한 표 제출](../../engine/features/vote/cases/single.json) | 검토 권한으로 한 표를 저장합니다. 중복 제출을 거부하고 상태 조회도 보내지 않습니다. |
| [권한 없는 제출](../../engine/features/vote/cases/denied.json) | 제안 권한으로 후보를 선택합니다. 제출은 `NOT_ALLOWED`로 거부합니다. 제출·상태 조회 요청과 저장은 모두 0건입니다. |
| [회신 유실](cases/receipt.json) | 한 표를 저장한 뒤 회신을 잃습니다. 엔진은 `voteUnknown` 상태에서 원래 요청의 결과를 한 번 조회합니다. 재제출은 거부합니다. |
| [MCP 견적](mcp.mjs) | 방금 읽은 동작과 화면 버전으로 견적을 냅니다. 같은 버전으로 재제출하면 `STALE_VIEW`가 나오고 견적은 15,760원으로 유지됩니다. |

## 사라진 회신 따라가기

```sh
./kkwari local edition run edition.quote '{"copies":101,"inks":2}'
./kkwari context vote --case lost
./kkwari local vote replay lost --json
./kkwari check vote --against examples/quickstart/cases --brief
./kkwari view vote --check
```

`effects`를 확인합니다. [내장 사례](../../engine/features/vote/cases/lost.json)에서는 `vote.submit`이 한 번, `vote.status`가 두 번 나옵니다. 첫 조회는 모의 시계로 180ms 뒤에 자동 실행하고 두 번째 조회는 사용자가 요청합니다. [추가 사례](cases/receipt.json)에서는 사용자가 다시 제출을 시도합니다. 자동 조회 한 번만 서비스에 도달합니다. 두 사례에서 모두 처음 제출한 요청의 ID로 결과를 조회해야 합니다.

`--against`는 내장 검사에 별도 JSON 사례를 더합니다. `--case`는 내장 사례 하나를 고릅니다. 두 옵션은 따로 씁니다. 실패하면 `--brief`를 `--json`으로 바꿔 처음 달라진 경로와 재현 인수를 확인합니다. 네이티브 검사는 브라우저를 열지 않고 웹 연결부·CLI·MCP 결과를 대조합니다.

## 규칙 바꾸기

종이 한 장을 접으면 네 쪽이 됩니다. 14쪽짜리 소책자에는 **용지 4장과 빈 쪽 2개**가 필요합니다. 제본기는 48쪽까지 처리하고 49쪽은 거부합니다. 거부 후에도 앞서 계산한 결과가 남아야 합니다.

```sh
node examples/quickstart/practice.mjs
```

[연습 실행기](practice.mjs)는 임시 사본에서 이 규칙을 검사하고 더 작은 제본기로 바꿉니다. `PASS` → `EXPECTED FAILURE` → `PASS` 순으로 출력됩니다. 가운데 줄의 `$.steps[1].reject`는 기존 규칙이 41쪽을 허용해서 생긴 차이입니다. 새 규칙이 검사에 통과해야 정상 종료합니다. 실습이 끝나면 임시 사본을 지웁니다.

직접 수정하려면 별도 소스 사본을 준비합니다. [소책자 폴더](booklet/) 전체를 새 업무 폴더로 복사합니다. 같은 이름의 업무가 이미 있다면 기존 폴더를 덮어쓰지 말고 중단합니다.

```sh
mkdir engine/features/booklet && cp -R examples/quickstart/booklet/. engine/features/booklet/
./kkwari context booklet --case reject
./kkwari check booklet --brief
./kkwari local booklet run booklet.plan '{"pages":14}'
```

1. **복사한** [거부 사례](booklet/cases/reject.json)에서 48쪽과 49쪽을 40쪽과 41쪽으로 바꿉니다. 기대값은 용지 10장, 빈 쪽 0개입니다. 두 번째 단계의 `INVALID_INPUT`을 유지합니다.
2. `./kkwari check booklet --case reject --brief`를 실행합니다. 규칙을 고치기 전에 두 번째 단계에서 실패해야 합니다.
3. 복사한 [Rust 규칙](booklet/mod.rs)의 `pages > 48`을 `pages > 40`으로 바꾸고 `./kkwari check booklet --brief`를 실행합니다. 두 사례가 모두 통과해야 합니다. [입력 계약](booklet/contract.json)은 1부터 64까지의 수를 받고, 실제 제본 가능 여부는 규칙이 결정합니다. [표시 기대값](booklet/views.json)은 열 두 개와 동작 하나를 허용합니다.

## 다른 업무 만들기

```sh
./kkwari new stock --api
./kkwari context stock --case read
./kkwari check stock --brief
./kkwari local stock run stock.read '{"itemId":"ink"}'
```

정상 재고는 42개입니다. 새로 만든 `engine/features/stock/cases/read.json`에서 기대 재고를 41개로 바꾸고 `./kkwari check stock --case read --brief`를 실행합니다. `$.expect.stockItem.available`에서 차이를 확인한 뒤 42개로 되돌립니다. 다른 사례에서는 잘못된 응답을 받으면 이전 결과를 비우고 다시 조회할 수 있어야 합니다. 외부 조회가 없는 누적 계산 모듈은 `./kkwari new tally`로 시작합니다.

## 선택 실습으로 브라우저에서 견적 보기

npm과 Python 3.9 이상을 준비합니다. Rust를 rustup으로 설치했다면 첫 줄로 Wasm 타깃을 추가합니다.

```sh
rustup target add wasm32-unknown-unknown
npm run examples
```

출력에서 `python3 -m http.server`로 시작하는 줄을 경로까지 복사해 같은 폴더에서 실행합니다. [견적 화면](http://127.0.0.1:4185/quote.html)에서 **계산하기**를 누르면 [화면 코드](../quote.html)가 현재 허용된 동작을 제출하고 15,760원을 표시합니다. **부수**를 0으로 바꾸고 다시 계산하면 입력 안내가 나옵니다. 101로 복구하고 다시 계산하면 15,760원입니다. 서버는 Ctrl+C로 종료합니다.

첫 빌드가 실패하면 `node -v`, `rustc -V`, `cargo -V`, `cargo fetch --locked`를 확인합니다. 압축을 풀 때 실행 권한이 사라졌다면 `chmod +x kkwari`를 실행합니다.
