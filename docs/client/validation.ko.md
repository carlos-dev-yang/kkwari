# 바꾼 경계부터 확인하기

반복 중에는 처음 어긋난 입력과 판단을 찾는다. 배포 후보에서는 그 코드로 만든 한 빌드가 여러 환경에서 같은 사실을 전달하는지 확인한다. 검증 범위를 늘릴 때도 화면 표시, 명령의 회신, 실제 서버의 저장을 따로 비교한다.

## 수정할 때

| 바꾼 것 | 처음 실행할 명령 | 확인할 결과 |
| --- | --- | --- |
| 배송비·상품 수량 등 업무 규칙 | `./kkwari context market --case lost`, `./kkwari check market --case lost --brief`, `./kkwari check market --brief` | 응답이 유실돼도 처음의 주문을 다시 조회한다. 별도로 작성한 상태·요청과 처음 달라진 곳을 확인한다. |
| 허용한 열·명령·버전 | `./kkwari view market --check`, `npm run test:types` | 다른 역할의 열이 생기거나 Rust 계약과 선언이 다르면 중단한다. 변경이 맞을 때만 `npm run generate:types:client`로 타입을 다시 만든다. |
| 소유권, 구독과 종료 | `node --test tests/client/owned-lifetime.test.mjs`, `node experiments/ownership/verify.mjs` | 등록 도중 변경된 첫 값은 최신이다. 종료를 관찰한 시점에는 모든 관련 읽기와 제출이 차단된다. |
| 실제 Worker 연결과 독립적인 조회 | `npm run test:client:focused` | 브라우저 없이 타입, 컨트롤러, Wasm과 임시 Go 서버를 확인한다. UI 타이밍에 의존하지 않는다. |
| 웹 문서와 검색 표현 | `./kkwari docs check --brief`, `npm run build:tools`, `npm run test:public` | 공개된 값·링크·표현의 일치와 금지 필드를 확인한다. 검색 서비스의 색인 등록을 측정하지 않는다. |

업무 예제에 대한 기본 준비는 [첫 실행](../kkwari/folio.ko.md), 브라우저·모바일 준비는 [교차 검사](../../tests/client/platform/README.ko.md)와 [가상 기기](../../tests/mobile/README.ko.md)를 참고한다. [빠른 시작](../../examples/quickstart/README.ko.md)에는 정답을 먼저 쓰고 의도한 실패를 확인하는 실습이 있다.

## 브라우저가 필요한 변경

제품 파일을 수정한 뒤에는 먼저 `npm run build`를 실행한다. 한 번 만든 빌드로 다음 명령 중 관련된 검사를 고른다.

```sh
node scripts/client/verify.mjs --brief lifetime authority restart
node scripts/client/verify.mjs --brief sdk-compat kit
node scripts/client/verify.mjs --brief offline switch handoff
```

- 기본값은 Chromium이다. 한 엔진에서만 문제를 좁힐 때는 `KKWARI_BROWSERS=webkit`처럼 설정한다. [전체 그룹](../../scripts/client/groups.mjs)에서 필요한 이름을 선택할 수 있다.
- 등록 규칙을 고쳤다면 `npm run test:registration`으로 [새 화면과 권한](registration.ko.md)을 확인한다. 실제 일곱 계정·화면 조합을 대조하고 임시 사본에 새 업무를 추가한다. Worker가 화면의 허용 범위를 넘겨주거나 등록만으로 Go의 API 접근이 열리면 실패한다.
- Worker·전송·브라우저 공통 API·권한·번들을 바꿨으면 같은 그룹을 `node scripts/client/matrix.mjs sdk-compat authority restart`처럼 실행한다. Chromium·WebKit·Firefox의 결과를 구분한다. macOS에서 Playwright Firefox의 앱 데이터 경로를 격리하려면 `--isolated-firefox`를 쓴다.
- 표시 검사가 멈추면 `node tests/client/navigation.mjs webkit empty`로 앱 없는 탭부터 본다. `static`, `tabs`, `repeat`를 같은 기기에서 차례로 실행한다. 빈 탭에서 멈춘 것만으로 앱의 실패나 성공을 단정할 수 없다. 실제 앱에서만 실패하면 브라우저와 Go 기록의 처음 달라진 지점을 찾는다.
- `npm run verify`는 `npm run check`와 기본 브라우저 검사를 함께 실행한다. `npm run test:examples`는 CLI·실습·정적 패키지·독립 키트·주문 샘플·README를 별도 검증한다. [별도 호스트 실험](../studio.ko.md)을 바꿨을 때만 `npm run verify:host`를 추가한다.

## 후보를 고정한 뒤

변경된 파일이 없는 커밋에서 시작한다. `npm run evidence:check`는 저장소에 포함된 [관측 자료](../../evidence/client-current/index.json)를 현재 소스와 대조한다. `npm run report:client`는 그 결과를 로컬에서 읽을 HTML로 만든다. `npm run evidence:client:check -- --local`은 현재 컴퓨터의 Go 실행 파일과 `site/`의 바이트까지 비교한다. 도구·운영체제가 다르면 소스가 일치해도 이 마지막 검사는 달라질 수 있다.

[0.2 검증 기록](kkwari-release.ko.md)은 설치된 Firefox와 Playwright용 Firefox를 구분한다. macOS에서 WebKit으로 새 창을 반복해서 여는 검사는 해당 시험 프로세스의 창 애니메이션만 끈다. 원래 창 설정은 `node tests/client/navigation.mjs webkit tabs --system-windows`로 비교한다. [기기별 절차](../../tests/client/platform/README.ko.md)와 [실패한 실행 기록](../../evidence/kkwari-review/README.md)을 함께 본다.

전부 다시 측정할 때는 아래 절차로 별도 디렉터리에 기록한다. macOS, Xcode 및 각 시뮬레이터, Android SDK와 가상 기기, 로컬 Firefox·WebKit, Playwright 브라우저가 필요하다. 기기별 준비는 위 문서를 따른다. `quality.mjs`에는 `npm run verify`와 Go 경쟁 검사, 세 브라우저의 전체 검사가 포함된다. [비용 측정](costs.ko.md)은 다른 빌드와 함께 돌리지 않는다.

```sh
set -eu
unset RELAY_EDITS RELAY_REPEATS RELAY_CLIENT_KIT KKWARI_EDITS KKWARI_REPEATS KKWARI_CLIENT_KIT
unset CARGO_PROFILE_DEV_INCREMENTAL RUSTC_WRAPPER RUSTC_WORKSPACE_WRAPPER CARGO_TARGET_DIR CARGO_INCREMENTAL
mkdir -p .relay
out=$(mktemp -d .relay/candidate.XXXXXX)
echo "$out"
node scripts/client/quality.mjs --release "$out/matrix.json" > "$out/quality.json"
node scripts/client/repro.mjs > "$out/repro.json"
node scripts/mutate.mjs > "$out/mutation.json"
node tests/client/platform/quick.mjs chromium installed-firefox system-wk > "$out/quick.json"
node tests/client/platform/system-navigation.mjs > "$out/system-tabs.json"
for mode in empty static tabs repeat
do
  node tests/client/navigation.mjs webkit "$mode" > "$out/nav-$mode.json"
done
KKWARI_ANDROID='android-34;google_apis;arm64-v8a' node tests/mobile/verify.mjs android > "$out/mobile-a34.json"
KKWARI_ANDROID='android-36.1;google_apis_playstore;arm64-v8a' node tests/mobile/verify.mjs android > "$out/mobile-a36.json"
KKWARI_IOS=18-3 node tests/mobile/verify.mjs ios > "$out/mobile-i18.json"
KKWARI_IOS=27-3 node tests/mobile/verify.mjs ios > "$out/mobile-i27.json"
node scripts/client/bench.mjs > "$out/build.json"
node scripts/client/bench.mjs --incremental > "$out/build-incremental.json"
node scripts/client/growth.mjs > "$out/growth.json"
node scripts/client/change-cost.mjs > "$out/change.json"
node scripts/client/check-cost.mjs > "$out/check-cost.json"
KKWARI_BROWSERS=chromium,webkit node tests/client/startup.mjs > "$out/startup.json"
node experiments/order/verify.mjs --json > "$out/comparison.json"
node scripts/client/evidence.mjs --print-index "$out" > "$out/index.json"
node scripts/open-source/check-evidence.mjs "$out"
```

브라우저별 결과 행 수는 탭 수와 다르다. 화면 없이 실행하는 공통 그룹은 한 번만 센다. [독립 기대값](../../tests/client/acceptance.ko.md)과 [보고서의 측정 단위](report.ko.md)를 대조한다. 일부 기기를 실행하지 못하면 빠진 범위를 기록한다. 불완전한 자료나 다른 빌드의 결과를 섞어 색인을 만들지 않는다. 최초 차이, 이전 자료와의 차이, 기기·부하·권한 조건을 검토하고 나서만 관측 자료를 채택한다.
