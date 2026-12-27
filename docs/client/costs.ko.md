# 클라이언트 변경 비용 측정

[독립 기준](../../tests/client/costs.ko.md)과 [주문 변경 사례](../../tests/client/change-cost.ko.md)를 먼저 읽는다. 판정 코드만 고치는 경우 `node --test tests/client/cost-observations.test.mjs`로 잘못된 파일, 범위와 측정값을 먼저 확인할 수 있다. 이 시험은 브라우저와 컴파일러를 실행하지 않는다.

## 같은 후보에서 원자료 만들기

의존성을 설치하고 Cargo와 Go의 모듈 캐시, Wasm 타깃, Playwright Chromium을 준비한다. 화면 작성 도구의 호출을 관찰하려면 POSIX 셸이 필요하다. 측정 프로세스가 사용하는 Node와 npm에서 호출하는 Node의 경로를 맞춘다. 이전 기준 환경은 Node 26.8.1과 zlib 1.3.2.1-motley-8002e91이다. 압축 구현이 달라지면 같은 원본의 배포 지문도 바뀔 수 있다.

루트에서 소스와 설치 도구를 고정한 채 다음 명령을 한 번씩 순서대로 실행한다. 실패한 파일을 공식 기록으로 남기지 않도록 임시 폴더를 사용한다. stdout은 JSON이고 진행 상황은 stderr다.

```sh
set -e
unset KKWARI_EDITS RELAY_EDITS CARGO_PROFILE_DEV_INCREMENTAL
node -p 'process.version + " " + process.versions.zlib'
mkdir -p .relay
out=$(mktemp -d .relay/costs.XXXXXX)
echo "$out"
node scripts/client/bench.mjs > "$out/build.json"
node scripts/client/bench.mjs --incremental > "$out/build-incremental.json"
node scripts/client/growth.mjs > "$out/growth.json"
node scripts/client/change-cost.mjs > "$out/change.json"
node scripts/client/check-cost.mjs > "$out/check-cost.json"
```

[통합 검사](validation.ko.md)에서 같은 환경의 `npm run build` 결과와 `node tests/client/startup.mjs`의 `startup.json`도 사용한다. 시작 시험은 경로별 10회, Chromium과 WebKit 각각 세 경로다. 시작 자료의 배포 지문, 공통 장비·도구 정보와 Chromium 버전을 대조한다. 이 자료는 브라우저 기동을 별도로 재므로 아래 다섯 비용 파일에 들어가는 사본별 캐시 설정을 갖지 않는다.

## 확인하는 근거

- 다섯 파일 모두 `ok`, 측정 시작 시각 `created`, `provenance`, `machine`이 필요하다. `provenance`는 형식 `relay.cost/1`, 종류 `kind`, [현재 소스 지문](../../scripts/client/source.mjs) `source`, 실험 조건 `conditions`를 담는다. 소스 지문은 실행 전후에 확인한다. `machine`은 플랫폼·아키텍처·CPU·코어 수와 Node, zlib, rustc, Cargo, Go, npm, esbuild, TypeScript, Playwright 버전을 담는다. 검토 PC에 같은 도구를 설치할 필요는 없다.
- 매 실험은 빈 빌드 폴더의 사본에서 시작한다. 설치된 패키지와 모듈 캐시는 사용하며 Cargo와 npm은 오프라인이고 Go 프록시는 꺼진다. 두 빌드 시험은 Go 빌드 캐시도 비운다. 성장·주문 변경은 기존 Go 캐시를 사용하고 CLI 실험에는 Go 빌드가 없다. `devIncremental`은 기본 환경, 명시적 활성화, 두 설정의 대조를 구분한다. 기본 환경에서 주문 단독 검사와 계약 도구는 증분 빌드를 끄고 전체 검사는 Cargo 기본 설정을 쓴다. 모든 단계마다 캐시를 다시 비우지는 않는다.
- 제품을 만드는 네 파일은 편집 전 `product`에 Go·Wasm과 gzip을 포함한 정적 트리의 지문을 남긴다. 측정 프로세스에서도 gzip 수준 6으로 각 전송 파일을 재압축해 실제 바이트와 대조한다. 네 실험의 첫 브라우저 컴파일 수도 일치해야 한다. CLI 대조에서는 gzip 수준을 `null`로 기록한다.
- [판정기](../../scripts/client/cost-observations.mjs)는 다른 소스, 환경, 지문, 누락된 관측이나 판정 기준 위반을 발견하면 `COST_EVIDENCE`에 자료 이름과 재실행 명령을 붙인다. 이전 형식에 빠진 수치를 수기로 채우지 않는다. 이전 고정 자료는 `node scripts/client/evidence.mjs --archive`로 확인한다.

## 수치 해석

| 요약 위치 | 시간과 범위 |
| --- | --- |
| `costs.build`, `costs.incremental` | 빈 사본, 무변경, 동등한 변경과 의도한 오답을 나눈다. 웹 빌드의 `compiled`는 Cargo가 새로 만든 산출물 수다. `rebuilt`는 그중 대상 업무 모듈의 목록이다. |
| `costs.growth.source[].author` | 각 규모에서 첫 명령 `firstMs`와 직후 세 명령의 중앙값 `warmMs`를 구분한다. 같은 사본을 늘리므로 최초 규모의 첫 호출만 빈 계약 도구 캐시다. `firstCompiled`와 `warmCompiled`는 해당 호출에서 관측한 `rustc --crate-name` 횟수다. 의존성과 빌드 스크립트를 포함한다. |
| `costs.growth.packages` | 배포하는 모듈을 늘렸을 때 추가 컴파일 수, 무변경과 편집 시간, Worker 압축 바이트와 Chromium에서 실제 요청한 모듈을 비교한다. |
| `costs.changes.field`, `costs.changes.policy` | `totalFiles`는 기존 파일 수정 수, `productionFiles`는 그중 직접 수정한 제품 파일 수다. 임시 소비자의 `consumerBytes`와 타입 검사 `typeMs`는 따로 센다. `diagnosticMs`는 첫 업무 값 오류를 낸 단일 명령, `correctedMs`는 수정 후 같은 사례 한 번이다. 낡은 타입 검사 `staleTypesMs`와 선언 재생성 `regenerateMs`는 첫 단계에만 있다. `totalCommandMs`는 각 단계의 검사 명령 시간을 합한 값이다. |
| `costs.checks` | 전체 CLI에서 증분 설정별로 10개와 100개 규모를 나누고, 각각 독립적인 수정 세 번의 컴파일 시간과 전체 명령 시간 중앙값을 다시 계산한다. |

작성 도구는 일회용 사본의 실행 경로에 관찰용 스크립트를 둔다. Cargo로 전달된 계약 이름과 선택적인 첫 인수 `--sources`를 구분하고 실제 명령과 인수를 그대로 전달한다. 호출 시간에는 관찰 비용도 들어간다. 이 검사는 계약 입력 범위를 확인한다. 운영체제의 전체 파일 접근량, 사람이나 AI가 코드를 작성하는 시간, 모델 토큰 수는 측정하지 않는다.
