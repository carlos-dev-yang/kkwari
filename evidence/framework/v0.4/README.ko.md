# 꽈리 0.4.0을 빈 앱에서 검증한 기록

[English](README.md) · [설치](../../../README.ko.md) · [두 사용자로 주문하기](../../../examples/club/README.ko.md) · [설계 질문](../../../docs/research/README.ko.md) · [공개 전 점검](../../../docs/open-source/checklist.ko.md)

**다른 화면에서 같은 주문이 유효해도 닫은 화면의 승인은 만료돼야 한다.** 반대로 Go가 저장한 직후 화면을 닫았다면 이미 접수한 주문은 처리돼야 한다. 이 차이를 확인하려고 화면, 전송, 저장소에서 따로 관찰했다.

**설치 파일 구분** 한·영 안내를 갱신한 0.4.0 검토본은 150,367바이트이며 SHA-256은 `47352bcc4a5e5b93777b62d5e5bb0ac714a3c8ed59784725262f8a53666beaa6`입니다. 첫 검토본과 압축을 풀어 비교했습니다. 두 README의 실행 예제, `package.json`의 패키지 설명과 작성자, `LICENSE`의 저작권 표기가 바뀌었습니다. 실행 코드를 포함한 나머지 100개 파일은 바이트 단위로 같습니다. 아래 서비스·비용 측정은 각 기록에 명시한 설치본에서 실행했습니다.

## 무엇을 실행했나

- [설치와 실제 통신 기록](club.json)에 해당하는 npm 파일은 `kkwari-0.4.0.tgz`(149,614바이트)다. SHA-256은 `f3ac7978844935163d5bf0674705827374e52e478975d768f7d3becd2b3c21be`이다. 사용자 앱에 설치되는 도구와 예제·시험기를 분리했다.
- 저장소 밖에서 빈 npm 캐시로 설치했다. Print Club의 주문·매출·피드·투표 업무 4개, 명령 27개와 사례 34개를 검사했다. 네이티브에서 102회, 빌드에서 네이티브와 Wasm을 합쳐 204회 대조했다. 화면 계약 검사는 각각 25회, 50회였다. Go 테스트 28건과 `-race`, `vet`를 통과했다.
- 실행 시에는 브라우저와 로컬 Go 서버만 썼다. 로그인 후 문서 하나에 Worker 한 개, Wasm 한 개와 컨트롤러 한 개를 열었다. 화면은 현재 표시값과 허용 동작을 받는다. Rust가 계산과 요청 순서를 정하고 Worker가 HTTP, WebSocket, SSE를 처리한다. 서비스는 권한과 최종 상태를 다시 확인하고 저장한다. 다른 탭은 독립적인 앱이다.
- [소스 ZIP](unzip-source.json)과 [실행 전용 ZIP](unzip-runtime.json)을 각각 별도 폴더로 풀어 Chromium에서 확인했다. 다시 빌드한 소스와 실행본의 정적 자산, Wasm과 Go 지문은 원본과 같았다. 실행본은 macOS arm64용이다. 이 기록은 사진을 포함한 원래 검토본 기준이다.

## 개발 저장소 없이도 같은 주문을 처리하나

[프레임워크 소스](../../../scripts/open-source/candidate.py)와 [사진 없는 Print Club 소스](../../../scripts/open-source/club_source.py)를 각각 풀었다. 전자에서 조립한 설치 파일이 개발 저장소의 것과 바이트 단위로 일치했다. 앱에는 이 한 파일을 복사하고, 비어 있는 별도 npm 캐시에서 `install`과 `ci`를 각각 실행했다. Rust와 Go는 설치된 도구 및 의존성 캐시를 사용했다. [두 소스의 반복 검사](../../../scripts/open-source/test_club_source.py)는 Node 24.11.1과 Chromium·WebKit에서도 통과했다.

- 원본의 사진을 뺀 뒤 여섯 작품을 CSS로 표현했다. 제공 파일이 31개에서 30개로 줄었고, 자산과 Go 실행 파일의 지문은 달라졌다. 업무와 화면 동작 코드는 같았다. Wasm의 SHA-256과 빌드 ID도 같았다. 두 판본의 검사 결과는 구분해 보관한다.
- [Chromium·WebKit](companion.json)과 [Firefox](companion-firefox.json)에서 화면과 저장 결과, 응답 유실과 재접속, 권한 철회, 끊긴 로그아웃을 검사했다. [동시 접속](companion-together.json)에서 세 브라우저가 구매자·다른 사용자·투표 관리자 역할을 바꾸며 세 번 실행했다. 매번 주문 한 건과 취소 후 재고 84개를 확인했다.
- [두 브라우저의 화면 교체](companion-views.json)와 [Firefox 화면 교체](companion-views-firefox.json)는 React·Vue·DOM을 한꺼번에 분리하고 다시 붙인다. 재부착 첫 값은 56,000원, 재부착에 따른 추가 전송은 0건이었다. 앱에 React나 Vue를 설치해야 하는 기본 요구사항은 없다.

[CLI 설치 중 기존 UI가 사라진 사례](../../../docs/framework/design.ko.md)도 따로 검사했다. 원래 패키지와 비교하면 `package.json`의 피어 의존성 선언 두 개가 없어졌다. 나머지 103개 파일의 내용은 그대로였다. Node 24.11.1과 26.8.1의 실제 소비 앱에서 React 19.3.1, React DOM, Vue 3.5.48, esbuild를 먼저 설치한 뒤 프레임워크를 추가했다. 기존 잠금 항목 53개가 두 환경에서 유지됐다. 다시 설치하고 빌드해 Chromium에서 세 화면과 컨트롤러를 대조했다. [다섯 가지 의존성 조합](../../../scripts/framework/peers.test.mjs)은 별도 시험으로, 구버전 UI 라이브러리를 렌더링하지 않는다.

사진 없는 서비스에서도 지연 승인 과제의 [제출본 9개](order-companion.json)를 다시 실행했다. 판본마다 19개 항목을 통과했다. 각 실행에서 31,000원 주문을 한 건 저장했고 닫힌 화면의 승인 전송은 없었다. 작성이 끝난 코드를 다시 실행한 결과라 AI 작성 실험의 표본 수에는 더하지 않았다.

## Linux에서 만든 화면을 macOS에서 제공해도 될까

호스트 디렉터리를 연결하지 않은 Debian 13.4 arm64 가상 머신에서 시작했다. 프로젝트 파일은 `755b62a`의 소스 ZIP 두 개만 넣었다. [실행 기록](portability.json)에 두 파일의 지문을 남겼다. 다른 커밋에서 조립하면 출처 표기도 바뀐다. Linux에서 조립한 npm 설치 파일은 macOS와 바이트까지 같았다. 첫 실행에서는 Rust·Go 의존성을 내려받았다. 두 번째 폴더에서는 잠금 파일과 설치 파일을 가져와 빈 npm 캐시에 `npm ci --offline`으로 설치했다. Cargo와 Go는 이미 받은 의존성을 썼다. Linux에서 두 번 만든 화면 파일과 Go 실행 파일은 각각 일치했다.

검사용 코드는 **앱 빌드가 끝난 뒤** 별도 폴더에 넣었다. Debian에서 Go 경합 검사 28개, 의존성 대조와 `go vet`를 통과했다. Chromium·WebKit·Firefox에서 서비스와 화면 교체를 확인했다. 세 브라우저가 구매자·다른 사용자·투표 관리자를 번갈아 맡은 시험에서 매번 56,000원 한 건을 저장하고 취소 후 재고 84개를 확인했다.

Rust 1.93.0, 잠금 파일과 빌드 대상이 같아도 Wasm은 Linux 315,098바이트, macOS 315,890바이트였다. 컴파일러 내부의 원인은 규명하지 않았다. `dist/kkwari` 폴더 전체를 서로 바꿔서 각 운영체제의 Go 서버로 실행했다. 두 조합 모두 Chromium의 서비스 시나리오 11개를 통과했다.

**생성 폴더 전체를 한 단위로 교체한다.** [조합 검사](../../../scripts/club/build-pair.mjs)는 macOS 임시 폴더에서 네 가지 조합을 만든다. 같은 Go 실행 파일을 매번 새로 띄웠다. 온전한 두 빌드에서는 업무 네 개가 열렸다. Wasm만 상대편 파일로 바꾼 두 조합은 `INCOMPATIBLE`로 멈췄고 로그인 뒤 API 전송은 0건이었다. 버전 이름만으로 파일이 한 세트인지 판정할 수 없다.

재현하려면 [소스 ZIP 두 개](../../../docs/open-source/README.md)를 각 안내에 따라 빌드한다. `APP`에 사진 없는 앱의 절대 경로를 넣는다. Playwright를 준비한 별도 개발 저장소에서 아래 명령을 실행한다. 마지막 명령은 Chromium 전용이다. `OTHER`에 같은 앱을 다른 Wasm으로 빌드한 두 번째 폴더를 지정한다.

```sh
export KKWARI_BROWSERS=chromium,webkit,firefox
node scripts/club/verify.mjs --app "$APP" --companion
node scripts/club/renderers.mjs "$APP"
node scripts/club/verify.mjs --app "$APP" --companion --together
node scripts/club/build-pair.mjs "$APP" "$OTHER/dist/kkwari"
```

## 어떤 실패를 구별할 수 있었나

| 조건 | 확인한 결과 | 판정 방법 |
| --- | --- | --- |
| React, Vue, DOM을 모두 떼고 다시 연결 | 구독 3→0→3, 보류 중 31,000원에서 재부착 첫 값 56,000원. 다시 연결하거나 옛 동작을 호출할 때 추가 전송 0건 | [화면별 대조](../../../scripts/club/renderers.mjs), [Firefox 기록](renderers-firefox.json) |
| 다른 패널이 같은 주문을 계속 표시 | 분리한 패널의 주문 동작은 `STALE_VIEW`. 전송 0건, 저장 0건. 새 패널에서 접수한 주문은 분리 후에도 31,000원 한 건 저장 | [패널 시험](../../../scripts/club/panels.mjs), [Firefox 기록](panels-firefox.json) |
| 네트워크 차단 중 주문 검토와 돌아가기 | 브라우저별 로컬 동작 12회, 업무 HTTP·WebSocket 전송 각각 0건. 거래 쓰기에는 서버가 필요 | [요청 추적](../../../scripts/club/faults.mjs) |
| 주문·투표 처리 뒤 응답 유실 | `market.order → market.status`, `gallery.cast → gallery.status`. 첫 주문 한 건 저장. 헤더 전 연결 초기화 시험에서는 같은 참조를 재사용해 한 건 저장 | [통신 기록](club.json)의 `faults`와 `resetBeforeHeaders` |
| 한 점 남은 상품에 두 명 동시 주문 | HTTP 200과 409, 저장 한 건. 재시작 후에는 이전 자격 증명을 거부하고 거래를 유지 | [Firefox 기록](firefox.json)의 `race`와 `restart` |
| 느린 소비자와 역순 차트 응답 | 저장한 피드 12건을 반영해 마지막 버전 13에 도달. 차트는 과거 응답을 무시. 중간 버전 전부를 그리지는 않음 | [연속 시험](../../../scripts/club/continuous.mjs) |
| 엔진 계산 뒤 화면에서 1을 다시 더하는 결함 주입 | 빌드는 통과. 세 브라우저에서 컨트롤러 1과 DOM 2의 차이를 검출 | [카운터 대조](counters.json) |

[세 브라우저 동시 시험](together.json)에서 구매자, 다른 사용자, 투표 관리자 역할을 세 번 바꿨다. 각 회차의 네 문서가 56,000원 주문 한 건, 취소 뒤 재고 84개, 댓글과 다음 투표 회차에 합의했다. JS 오류는 0건이었다. 이 결과는 테스트한 외부 사건 순서에 한정된다. UI에서 `detach()`를 생략하거나 직접 통신하는 코드는 엔진이 정리할 수 없다. 최신값을 구독하면 느린 화면에서 중간 상태가 합쳐질 수 있다. 개별 주문의 결과는 해당 명령의 회신으로, 모든 거래 내역은 서버의 기록으로 확인한다.

[Firefox 새 설치](club-firefox.json)의 정적 자산, Wasm, Go 지문이 Chromium·WebKit 실행본과 같았다. 로그인 업무 네 개에 공개 재고 조회를 추가한 다섯 업무 앱도 브라우저별 Worker 한 개에서 실행했다. 31,000원 주문 한 건과 취소 전후로 재고가 84→83→84가 됐다. macOS의 Firefox 전체 시험은 `node scripts/client/mac-firefox.mjs --club`이다.

[실제 앱 설치 기록](existing-ui.json)은 `npm run test:framework:existing`으로 다시 검사한다. [검사기](../../../scripts/framework/existing-ui.mjs)는 새 앱에서 npm 캐시의 메타데이터와 패키지를 사용하며 네트워크로 다시 시도하지 않는다. 캐시가 비어 있다면 [카운터 안내](../../../examples/renderers/README.ko.md)의 React·Vue·esbuild 설치를 먼저 실행한다. 기존 승인 실험 파일로 이 검사를 실행했을 때 npm 11.6.2에서 `node_modules/vue`에 `peer: true`가 생겨 실패했다. 절대 항목 수는 npm과 기종에 따라 달라질 수 있으므로 실행할 때마다 원래 잠금 파일의 모든 항목과 비교한다.

## 느린 부분은 어디였나

macOS 27.3 arm64, Node.js 26.8.1, npm 11.19.0, Rust 1.93.0, Go 1.26.3에서 측정했다. 브라우저는 Playwright Chromium 151.0.7922.34, Firefox 153.0, WebKit 26.5다. Firefox는 macOS에서 복제한 시험 번들에 별도 앱 데이터 이름을 지정했다.

다음 표와 카운터·재고 비교는 [승인 과제에 사용한 설치 파일](../../approval/summary.json) 기준이다. 설치 파일의 SHA-256은 `0c8cfb296a10fab4415ea6c1283a0c47d856296a32e4856531997c56260808c8`이다. 피어 선언을 변경하기 전의 기록을 보존했다. 주문 앱의 Wasm과 Go 실행 파일, 브라우저 자산은 현재 검증본과 일치한다.

| [Print Club 비용](club-cost.json) | 관찰값 |
| --- | ---: |
| 새 폴더 준비부터 조립까지 1회 | 17.504초 |
| 위 시간에 포함된 첫 검사 / 빌드 | 7.550초 / 7.747초 |
| 전체에서 한 업무로 처음 전환 / 전체로 복귀 | 2.454초 / 1.823초 |
| 같은 범위로 반복한 사례 하나 / 주문 업무 / 전체 검사 중앙값 | 0.487초 / 0.598초 / 0.911초 |
| 변경 없는 빌드 / 구매 한도 수정 후 빌드 중앙값 | 1.295초 / 3.959초 |
| 1원 오류 검출 / 잘못된 빌드 거부 | 1.828초 / 2.165초 |
| 첫 조립 캐시 / 범위 전환 후 / 규칙 복구 후 | 135,909,702 / 143,821,473 / 143,821,473바이트 |

반복 측정은 항목별 3회다. AI가 주문 업무의 무료 배송 사례로 읽을 수 있는 문맥은 파일 4개, 27,757바이트였다. 일부러 넣은 오류는 `$.expect.storefront.totalKrw`에서 멈췄고 기존 빌드는 유지됐다. [시작 측정 7회](club-start.json)에서 로그인 후 네 화면을 쓰기까지 중앙값은 36.2ms였다. Wasm 315,890바이트는 로컬에서 0.4ms에 받았다. 세션 요청까지 추가로 걸린 2.9ms에는 검증, 컴파일, 초기화와 모듈 로딩이 함께 들어 있다. gzip 9단계 103,014바이트는 크기 비교용이다.

[새 앱 설정](kit-cost.json)과 [Cargo 기본 설정](kit-default-cost.json)으로 카운터와 재고를 따로 비교했다. 5회 수정 후 캐시는 각각 약 136.5MB와 296.6MB, 변경 후 빌드 중앙값은 2.541초와 2.816초였다. 반면 준비된 단일 검사 중앙값은 새 앱 설정 477ms, Cargo 기본 433ms였다. 한 장비의 작은 프로젝트에서 차례로 측정했다. 큰 프로젝트의 캐시 증가율이나 실제 망과 모바일의 지연은 알 수 없다.

### 현재 설치 파일로 다시 재면 어떤가

위에서 확인한 149,614바이트 설치 파일로 [비용을 다시 측정](current-costs.json)했다. 첫 측정은 Debian 검사와 일부 겹쳤고 두 번째는 가상 머신을 종료한 뒤 수행했다. 각 행의 첫 조립은 새 폴더에서 1회, 캐시가 준비된 검사와 빌드는 3회, 로그인 뒤 네 화면까지는 7회 중앙값이다. 두 번 모두 macOS에서 이미 내려받은 의존성을 썼다.

| 현재 Print Club | 첫 조립 | 사례 하나 | 무변경 빌드 | 규칙 수정 뒤 빌드 | 네 화면 준비 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 가상 머신 검사와 병행 | 15.846초 | 547ms | 1.397초 | 4.397초 | 35.3ms |
| 가상 머신 종료 후 | 15.201초 | 558ms | 1.422초 | 4.064초 | 36.4ms |

두 번째 측정에서 조립 직후 캐시는 135,909,704바이트였다. 검사 범위를 바꾸자 143,821,475바이트가 됐고 규칙을 세 번 고쳤다가 복구한 뒤에도 같은 크기였다. 카운터·재고 앱의 5회 수정 뒤 캐시는 생성 설정 약 136.5MB, Cargo 기본 약 296.6MB였다. 어느 설정에서 빌드가 빨랐는지는 측정마다 달랐다. 두 번의 관찰로 가상 머신 부하나 패키지 변경이 시간 차이를 만들었다고 추정할 수 없다. 규칙 하나를 고칠 때는 작은 사례부터 확인하고 빌드 속도와 캐시 증가는 따로 측정한다.

## 어떻게 재현하나

전체 개발 트리에서 [도구 준비](../../../docs/framework/README.ko.md) 후 실행한다. `test:evidence`는 기록만 검사한다. 그 아래 명령은 실제 빌드와 브라우저를 실행한다.

```sh
npm run test:evidence
npm ci --ignore-scripts
./node_modules/.bin/playwright install chromium webkit firefox
npm run test:framework
KKWARI_BROWSERS=chromium,firefox,webkit npm run test:framework:web
KKWARI_BROWSERS=chromium,webkit npm run test:club
KKWARI_CLUB_E2E=1 KKWARI_BROWSERS=chromium,webkit python3 scripts/open-source/test_club_source.py
APP="$(mktemp -d)/app"
node scripts/club/isolated.mjs --output "$APP"
node scripts/club/ui.mjs "$APP" --disconnect
node scripts/club/startup.mjs "$APP"
node scripts/club/measure.mjs
node scripts/framework/measure.mjs
node scripts/framework/measure.mjs --cargo-defaults
```

macOS 전용 시험에서는 `node scripts/client/mac-firefox.mjs --club --app "$APP"`으로 기본 경로를, 같은 명령에 `--panels`와 `--together`를 각각 붙여 패널과 세 브라우저 동시 실행을 검사했다. `node scripts/client/mac-firefox.mjs --club-renderers "$APP"`은 화면 교체 시험이다. 다른 환경은 `KKWARI_BROWSERS=firefox node scripts/club/verify.mjs --app "$APP"`을 사용한다. [설치와 조립 절차](../../../docs/open-source/README.md)에서 ZIP 검사 방법도 확인할 수 있다.

[작성 과제 28건과 조합 8건](authoring-replay.json)을 최종 패키지로 다시 검사했다. 조합은 처음부터 수정 경로가 달랐다. 같은 문서에 동시 입력을 주는 추가 검사도 통과했다. [주문 승인 8건의 9개 판본](order-replay.json) 역시 모두 통과했다. [AI 작성 비용](../../authoring/README.ko.md)은 연구 빌드에서 잰 시간이다. [승인 실험](../../approval/README.ko.md)은 피어 선언을 바꾸기 전 단계에서 했다. 재실행은 당시에 제출한 코드의 동작을 검증한다. AI의 작성 시간을 다시 측정하지 않는다. 서버 없는 CLI·MCP와 브라우저 비교는 [공개 로컬 카운터](../../../packages/kkwari/test/headless-browser.mjs)에 한정했다.

[실습용 단가 화면](pricing-lab.json)은 별도 호스트에서 단가 변경·조회와 영수증을 확인했다. [원인과 재현 순서](../../../docs/research/failures.ko.md)에 화면 문제와 업무 검사를 구분했다.

[이전 Folio 개발 앱](folio.json)은 별도 검사다. `npm run verify`의 Chromium·WebKit 합계 210행과 Firefox 105행은 32개 묶음의 결과 행 수다. 페이지 수나 독립 실험 수로 해석할 수 없다. 공개 서비스의 인증, 운영 용량, 장기 유지보수, 실기기, 검색 색인, 외부 배포는 이 기록의 판정 범위 밖이다.
