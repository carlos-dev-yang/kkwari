# 0.1을 쓰던 프로젝트를 kkwari 0.2로 옮기기

이 안내는 **기존 개발 저장소와 Folio 브라우저 키트**를 옮길 때 사용한다. 별도 npm 앱을 시작한다면 [설치 안내](../framework/README.ko.md)를 따른다.

| 위치 | 명령 | 브라우저 진입점 |
| --- | --- | --- |
| npm 앱 루트 | `./node_modules/.bin/kkwari` | `dist/kkwari/index.mjs`에서 `startKkwari()`를 가져온다. [호스트 규격](../../packages/kkwari/HOST.ko.md)에 따라 세션이나 조회 경로를 설정한다. |
| 전체 개발 저장소 | `./kkwari` | Folio의 `/assets/kkwari.js`에서 `startKkwari('shop')`처럼 시연할 업무를 선택한다. |
| Folio 키트를 푼 폴더 | `./folio -site site -db store.json -port 4710` | `site/assets/order.mjs`에서 `./kkwari.js`를 읽는다. 개발 CLI는 키트에 들어 있지 않다. |

## 0.2 호환 이름

**먼저 같은 빌드의 앱·Worker·Wasm·타입을 함께 교체한다.** 그런 다음 파일별로 import를 바꾼다. 이전 이름과 새 이름을 서로 다른 빌드에서 가져오지 않는다.

| 사용처 | 0.2 기본값 | 이전 이름을 쓰면 |
| --- | --- | --- |
| 전체 저장소 명령 | `./kkwari` | `./relay`는 같은 실행기를 불러온다. 작은 소스 검토본에는 `./kkwari`만 들어간다. |
| 브라우저 | `/assets/kkwari.js`, `startKkwari` | `/assets/relay.js`와 `startRelay`는 같은 함수를 가리킨다. 한 문서에서 앱을 두 번 시작하면 `DUPLICATE_OWNER`다. |
| React, Vue | 각 어댑터의 `useKkwari` | 각 프레임워크에서 `useRelay`와 함수가 같다. React용과 Vue용은 서로 다른 함수다. |
| 오류 | `KkwariError`, `error.code` | `RelayError`는 같은 생성자다. `error.name`의 문자열은 `KkwariError`로 바뀌었다. |
| 연속 데이터 | `kkwari-stream.mjs`와 `kkwari-stream.d.mts` | 기존 경로에 재수출 파일을 둔다. 파일을 직접 복사하는 경우 새 구현 파일도 같이 넣는다. Python 예제는 `kkwari_stream.py`를 쓴다. |
| 환경 변수 | `KKWARI_` | 지원 목록의 `RELAY_`도 인식한다. 같은 설정에서 값이 충돌하면 `ENV_CONFLICT`로 중단한다. |
| 빌드와 도구 | `kkwari-engine`, `kkwari-compiler`, `kkwari-publication`, `kkwari-native`, `kkwari-catalog` | 스크립트가 빌드 파일을 직접 참조하면 수정한다. 이전 Rust 패키지명과 실행 파일은 제공하지 않는다. |
| MCP | `kkwari-engine-lab`, `kkwari-view` | 서버 이름 필터를 갱신한다. 업무 ID와 도구 이름은 유지한다. |

[브라우저 SDK 이행 예제](../client/sdk-migration.ko.md)에서 타입, 종료, 구독과 오류 처리를 확인할 수 있다. 기존 CLI 및 SDK 이름은 0.2 계열에서 남긴다. 제거 시점은 확정하지 않았다. 제거할 때는 공개 버전을 올리고 변경 내역과 대체 예제를 먼저 제공한다.

## 데이터를 그대로 두는 범위

전송 식별자와 프로필, 헤더는 상대방이 읽는 값이다. `relay.stream/2`, `relay.view/1`, `relay.query/1`, `relay.document/1`, `relay-worker/` 접두사 등을 검색·치환하지 않는다. [전송 규칙](../realtime-wire.ko.md)과 [기존 규격 검사](../../tests/wire.test.mjs)를 함께 확인한다. UI를 교체해도 서로 다른 배포 버전의 Worker를 섞어 쓸 수는 없다.

기본 저장 파일은 `.relay/client-data/store.json`과 같은 경로의 `store.json.gallery`이다. 기존 Studio는 `.relay/studio.sqlite`를 쓴다. 저장 위치를 강제로 옮기지 않는다. 별도 폴더에서 이전 자료를 확인하려면 프로세스를 먼저 종료한 뒤 두 파일을 함께 복사한다. 기존 폴더에서 같은 DB를 여는 서버 둘을 동시에 실행하지 않는다. 새 폴더에서 `npm run dev`를 실행할 때는 작업 디렉터리를 확인한다.

개발 저장소의 문서 발행에 쓰는 `KKWARI_PUBLIC_ENDPOINT`와 `KKWARI_PUBLIC_TOKEN`은 같은 접두사로 한 쌍만 설정한다. 두 이름 체계에서 값을 모아 연결하지 않는다. `./kkwari docs check`는 격리된 로컬 서비스만 사용한다. `read`, `publish`, `serve`는 설정된 서버에 연결할 수 있으므로 시연 전에 실제 서비스 설정을 해제한다. [설정 처리](../../node/env.mjs)에서 어떤 이름을 지원하는지 확인할 수 있다.

## 확인 순서

[전체 개발 저장소의 준비 사항](folio.ko.md#실시간으로-확인하기)을 따라 Node.js, Rust, Go, Wasm 대상을 준비한다. 루트에서 `npm ci` 후 `./node_modules/.bin/playwright install chromium`을 실행한다. 아래 두 번째 명령은 이전 실행기가 여전히 같은 계약을 읽는지 확인하는 용도다.

```sh
./kkwari context edition --case quote
./relay check edition --case quote --brief
node --test tests/environment.test.mjs tests/client/sdk-compat.test.mjs
npm run test:types:client
npm run build
node scripts/client/verify.mjs --brief sdk-compat kit
```

마지막 검사는 기존 경로를 먼저 연 경우와 새 경로를 먼저 연 경우를 나눠 실행한다. 한 화면이 다른 이름으로 이미 동작 중인 화면을 다시 시작할 수 없어야 한다. 장바구니 추가는 한 번만 저장되고 종료 또는 권한 상실 뒤에는 제출을 막는다.

[직전 통합 기준](../client/release.ko.md)의 결과와 새 결과는 이름을 소급 적용하지 않고 따로 기록한다.

## 기존 주문과 투표를 이전 버전으로 다시 열어 보기

공개 저장소에는 이전 태그가 없다. 이 검사는 **이전 버전을 따로 보관한 경우**에만 실행한다. SDK를 가져오는 것과 별개로 이전 Go 실행 파일을 빌드하고 실행한다. 개발 ZIP에서는 앞 절의 SDK 검사까지 실행할 수 있다. 작은 소스 검토본에는 [빠른 시작](../../examples/quickstart/README.ko.md)과 새 이름의 실행기만 제공한다. 두 빌드에서 `build:tools`를 실행하므로 실제 서비스 주소와 토큰을 설정하지 않은 셸을 사용한다.

```sh
set -eu
work=$(mktemp -d)
echo "$work"
mkdir "$work/before" "$work/after"
git archive --format=tar --output="$work/prior.tar" relay-client-integrated-1
tar -xf "$work/prior.tar" -C "$work/before"
(
  cd "$work/before"
  npm ci --ignore-scripts
  ./relay check --json > checks.json
  npm run build:tools
  npm run build
)
./kkwari check --json > "$work/after/checks.json"
npm run build:tools
npm run build
cp "$work/before/dist/contract.json" "$work/before/contract.json"
cp dist/contract.json "$work/after/contract.json"
node scripts/open-source/compare.mjs "$work/before" "$work/after"
node tests/client/upgrade.mjs "$work/before/dist/client"
```

[계약 대조](../../scripts/open-source/compare.mjs)는 실행 파일의 버전 차이와 시간·재빌드 여부를 분리해 보고 나머지를 모두 비교한다. 업무 ID와 권한, 명령, 공개 범위, 사례별 결과와 요청이 달라지면 중단한다. 이 비교는 이행 시험 전용이다. 이후 의도적으로 바꾼 업무를 통과시키기 위해 과거 정답을 다시 만들지 않는다.

[저장 파일 왕복 검사](../../tests/client/upgrade.mjs)는 입력 경로에서 `folio` 실행 파일과 `site/`만 가져온다. 기존 계정 DB를 건드리지 않는다. 비어 있는 임시 환경에 첫 사용자가 31,000원 주문과 투표를 저장하고, 새 빌드에서 둘째 사용자가 56,000원 주문과 투표를 추가한다. 마지막으로 앞선 빌드에서 주문 두 건과 표 두 개를 읽고 추가 쓰기가 없었는지 확인한다. 앞선 앱과 SDK 키트는 주문 화면과 타입 파일이 달라 전체 사이트 지문이 서로 다르다. 재현성 검사는 같은 종류의 산출물끼리 비교한다.

현재 태그를 사용한 절차가 끝나면 출력된 임시 폴더를 확인하고 정리한다. 원래 사용하던 DB나 탭 안의 임시 상태는 이 시험의 대상에 포함되지 않는다.
