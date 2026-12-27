# 세 화면의 검증 기록을 다시 확인하기

저장소 루트에서 명령을 실행한다. [일반 시연](../folio.ko.md)과 [버튼까지 교체하는 실험](../renderer/README.ko.md)은 사용자가 값을 바꾸면서 볼 수 있다. 아래 자동 실험은 전부 별도 시험 자료를 쓴다.

## 세 모듈을 화면 없이 편집할 때의 판정 기준

모두 같은 코드로 실행하면 세 클라이언트가 똑같이 틀릴 수 있다. 실제 전달 순서가 맞는지에 더해, 잘못된 규칙을 넣었을 때 작은 예제의 독립 기대값이 오류를 검출하는지도 따로 검사한다.

| 대상 | 임시 사본에서 잘못 바꾸는 규칙 | 기대하는 최초 차이 | 옳은 값 | 잘못된 값 |
| --- | --- | --- | --- | --- |
| market/free | 두 장의 품목별 합계에 단가만 표시 | storefront.products[0].lineKrw | 56,000 | 28,000 |
| market/order | 취소된 주문에 다시 취소 허용 | storefront.orders[0].canCancel | false | true |
| pulse/read | 첫 표본의 요청만 집계 | report.requestCount | 7 | 3 |
| pulse/read | 활동 횟수에 전체 요청 수를 표시 | report.actionCount | 2 | 7 |
| social/read | 내 글과 타인의 삭제 권한을 뒤집음 | timeline.posts[0].canDelete | true | false |
| social/read | 작성자 자신의 글에 좋아요를 자동으로 표시 | timeline.posts[0].liked | false | true |

한 번에 해당 모듈의 `mod.rs` 한 곳만 바꾼다. 바꾸기 전 해당 파일, 계약, 표시 기준과 예제 하나, 필요할 때는 그 예제가 참조한 모의 응답 파일이 들어 있는 `./relay context <모듈> --case <사례>`의 실제 크기를 센다. 시나리오나 정답은 건드리지 않는다. 정상 검사 → 결함 주입 → 한 사례의 최초 차이 진단 → 원래 규칙 복원 → 해당 기능 전체 통과까지 확인한다. 화면·Go 프로세스·외부 모델 호출은 필요 없다. 이 실험은 여러 화면이 일치하더라도 답이 틀릴 수 있음을 전제로 한다.

```sh
node docs/folio-checks/authoring.mjs
```

이 측정에는 프로세스 시작과 Rust 증분 컴파일이 포함된다. 사람이 요구사항을 작성하는 시간, 모델이 판단하거나 실제 패치를 작성하는 시간은 들어가지 않는다. 건수는 수정을 시도한 횟수다. 사람이나 AI의 오류 확률로 해석할 수 없다.

## 마지막 값만 맞는 화면을 검출하는가

`node docs/folio-checks/transient.mjs`는 전용 Go에 블루 가든 한 장을 실제로 담는다. 처음과 마지막에는 저장 순번 2와 31,000원이 보여야 한다. 이 상태에서 다음 프레임 직전까지 시험 브라우저의 DOM만 바꿨다가 복원한다. 한 번은 그대로 두고, 나머지 세 번은 각각 빈 합계, 28,000원, 이전 순번 1을 넣는다. 네 경우 모두 실제 저장은 한 번이며 컨트롤러와 서버 응답은 손대지 않는다.

마지막 값만 확인하면 네 경우 모두 통과한다. 본 검사와 같은 [DOM 대조기](../../tests/folio/frame-audit.mjs)는 첫 대조군만 통과해야 한다. 첫 두 결함은 올바른 순번의 금액과 다르다고 판정하고 마지막은 표시 순번의 역행으로 구별해야 한다. 이 시험은 관찰 가능한 변경 두 시점 사이의 오류를 잡는지 확인한다. 모니터에 실제로 몇 번 그려졌는지, 한 번의 자바스크립트 호출 안에서 즉시 복원된 값까지 검출하는지는 다루지 않는다.

## 네트워크와 화면

전체 검사를 하려면 Go 1.23 이상, Node.js 24 이상, Rust stable 및 `wasm32-unknown-unknown` 타깃을 준비하고 `npm ci`와 `npm run build`를 실행한다. Chromium 설치는 `npx playwright install chromium`으로 진행한다. Firefox와 WebKit을 설치한 뒤 `RELAY_BROWSERS=chromium,firefox,webkit`을 지정하면 교체와 가독성 검사를 세 브라우저에서 할 수 있다. 기본값은 Chromium이다. 별도 버전이 필요한 환경에서는 `RELAY_PLAYWRIGHT_WEBKIT`에 이미 설치한 Playwright 패키지 디렉터리의 절대 경로를 넣는다. [실행기](../../scripts/browser.mjs)가 해당 브라우저만 별도 설치본에서 가져온다.

```sh
npx playwright install chromium firefox webkit
RELAY_BROWSERS=chromium,firefox,webkit npm run verify
npm run test:go:race
RELAY_BROWSERS=chromium,firefox,webkit node docs/renderer/check.mjs
```

| 명령 | 통과하려면 |
| --- | --- |
| `node docs/folio-checks/feed-overlap.mjs` | 두 글의 성공 응답, 첫 글이 끝난 버전, 두 번째 글 조회 오류와 회복, 빈 입력란을 확인한다. |
| `node docs/folio-checks/fanout.mjs` | [구독 9개와 36개의 독립 판정](fanout.ko.md)에서 모든 계정의 값이 일치한다. |
| `node docs/renderer/check.mjs` | 한 탭에서 Vue와 React로 번갈아 보낸 동작이 여섯 번의 실제 쓰기로 끝나고 창마다 구독이 한 개다. |
| `node docs/folio-checks/legibility.mjs` | 1536·390px에서 실행·정지한 차트의 축 글자, 판매 표와 안내 문구의 대비와 위치를 별도로 점검한다. 자동 검사의 미판정 글자가 이 범위를 벗어나면 실패한다. |

## 수정 전과 대조하기

옛 버전은 현재 작업과 다른 디렉터리에 준비한다. 예를 들어 저장소 밖에서 `git clone --no-local <현재 저장소 경로> <비어 있는 새 경로>`로 만든 뒤 해당 사본에서 `git switch --detach <커밋>`과 `npm ci`를 실행한다. 기존 작업이나 저장 파일을 되돌릴 필요가 없다.

- 단가는 `relay-controller-v1` 사본을 준비하고 현재 루트에서 `node docs/folio-checks/price-comparison.mjs <옛 사본 경로>`를 실행한다. 두 버전이 각각 임시 SQLite에 같은 동작을 한다. 브라우저가 관찰한 입력 노드와 표시값을 비교한다.
- 글은 `cc02b46` 사본에서 전체 빌드 후 `node <현행 저장소 절대 경로>/docs/folio-checks/feed-overlap.mjs --previous`를 실행한다. 이전 결함이 재현될 때만 성공한다. 현재 버전은 `--previous` 없이 실행한다. 테스트에서 지연과 유실은 실제 Go가 응답을 보낸 다음에만 적용한다.
- 마지막 수량 경쟁과 배송 정책의 이전 실행은 `live-qa`의 `QA/folio`에 별도 보관한다. 최종 검사는 `npm run test:competition`과 `npm run test:delivery`를 사용한다.

## 보관 자료와 검토 파일

`node docs/folio-checks/check.mjs`는 Git에서 `relay-live-v1` 당시 소스를 꺼내 주 검사 37개를 확인하고, 별도 파일의 해시, 두 운영체제의 관찰값, 수정 전과 후의 진단을 대조한다. [보조 파일 목록](../../evidence/folio-extra-index.json)은 별도 실험의 스크립트와 결과를 가리킨다. [Linux 실행](../../evidence/folio-linux.json)과 [macOS 비교](../../evidence/folio-experiments.json)에는 해당 소스의 동일한 식별자가 담겨 있다. `competitionBefore.ok=false`와 `feed.before.corrected=false`는 수정 전 실패를 고의로 남긴 관찰값이다.

```sh
node docs/folio-checks/check.mjs
node docs/folio-checks/test-check.mjs
node docs/review.mjs
node docs/check-review.mjs
```

두 번째 명령은 검증 도구 자체의 회귀 시험이다. 별도 임시 사본에서 자료 누락, 숫자 변경, 중복 저장, 오류 진단 누락과 잘못된 분류, 완료 순번 오류, 독립 기대값 오류, 수정 범위 이탈, 이전 금액 표시 등 9가지를 한 번에 하나씩 넣는다. 단순 파일 수정 외에는 해시도 바꿔 의미를 검사하는지 확인한다. 원래 자료로 복원한 뒤 매번 통과해야 한다. 보관 자료가 실제로 실행됐다는 외부 인증 기능은 없다.

마지막 두 명령은 기존 실시간 호스트 검사의 원자료에서 `dist/review.html`을 만든 뒤 브라우저로 여는 검사다. 현재 검사 자료를 다시 만들려면 `npm run evidence` 뒤 `node docs/review.mjs dist/evidence`를 사용한다. 이때는 보관한 이전 실험과 새 측정치를 섞지 않는다. 재측정도 최초 빌드와 시나리오를 검증하므로 시간이 걸린다.

`live-qa` 태그의 `QA/folio/Relay-review.html`은 같은 화면에 51초 녹화와 한국어 자막 및 일곱 구간의 이동 버튼을 담은 단일 파일이다. 외부 통신 없이 검토할 수 있다. 상단에 있는 로컬 주소는 사용자가 따로 실행한 서버에 직접 연결할 때만 사용한다. 녹화 영역을 펼치거나 닫아도 주문을 발생시키지 않는다. `live-qa` 사본에서는 `RELAY_REVIEW_FILM=QA/folio/verified-film node docs/review.mjs`로 녹화를 포함한다. Linux WebKit에서 선택 항목이 어긋났던 문제의 재검증에는 `RELAY_BROWSERS=webkit node docs/check-review.mjs`를 사용한다. 한 번의 실행에서 56개 오류 진단을 224번 연속으로 전환해 본문을 검사한다.
