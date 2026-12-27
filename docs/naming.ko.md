# kkwari(꽈리) 명칭과 기술 방향

2026년 12월 26일 확정 · [업무와 화면](kkwari/README.md) · [한·영 소개문](kkwari/introduction.md) · [이름 변경표](kkwari/rename.ko.md)

**공식 표기는 소문자 kkwari, 한국어 이름은 꽈리입니다.** [앱에 설치한 0.4 CLI](framework/README.ko.md)는 `./node_modules/.bin/kkwari`로 실행합니다. npm 스크립트 안에서는 `kkwari`로 부릅니다. [Folio와 개발 저장소](kkwari/folio.ko.md)의 0.2 실행기는 `./kkwari`이며 기존 `./relay`도 이 실행기를 호출합니다.

## 버전을 확인할 위치

| 대상 | 기준 | 의미 |
| --- | --- | --- |
| 앱에 설치한 CLI와 SDK | [패키지 정의](../packages/kkwari/manifest.json)의 `version` | 설치 파일명과 npm 앱의 의존성 버전입니다. |
| 개발 저장소 | [루트 package.json](../package.json)의 `kkwari-engine-lab` | Folio 실습과 검증 도구를 묶어 관리합니다. |
| Rust 엔진과 컴파일러 | [엔진](../engine/Cargo.toml)과 [컴파일러](../engine/compiler/Cargo.toml)의 Cargo 버전 | 각 크레이트에서 선언합니다. 예를 들어 설치본 0.4.0은 엔진 0.2.0을 포함합니다. |
| 업무 계약 | 업무별 `contract.json`의 `version` | 앱이 [이전에 승인한 계약](framework/README.ko.md#업무-하나-바꾸기)과 비교할 때 사용합니다. |
| 전송 규약 | [설치본 호스트](../packages/kkwari/HOST.ko.md)의 `kkwari.session/1`, [스트림 규약](realtime-wire.ko.md)의 `relay.stream/2` 등 | 각 송신자와 수신자가 합의한 형식입니다. 제품 이름이나 패키지 버전만 바뀔 때는 유지합니다. |

## 대표 문구

> **화면은 입력과 표시를 맡고, 엔진은 업무를 처리합니다.**

장바구니에서 상품 옆의 ＋ 버튼을 누릅니다. **화면은** 어떤 상품을 더 담을지 전달하고 새 금액을 보여 줍니다. **kkwari 엔진은** 수량과 배송비를 계산하고 지금 주문할 수 있는지 판단합니다. 주문을 보낸 뒤 답이 오지 않으면 무엇을 확인할지도 정합니다. 실제로 주문을 저장했는지는 서버가 알려 줍니다.

이렇게 나누면 무료 배송 기준이 바뀔 때 화면마다 계산식을 고칠 필요가 없습니다. 화면 코드에는 입력창과 버튼을 통해 사용자의 선택을 전달하고 결과를 보여 주는 일만 남깁니다. 금액 계산과 주문 조건, 처리 순서는 엔진으로 옮깁니다. 웹 앱에서는 엔진도 브라우저 안에서 실행됩니다.

### 첫 시연에서 보여 줄 일

| 순서 | 화면에서 보이는 일 | 그 뒤에서 하는 일 |
| --- | --- | --- |
| 장바구니에 담기 | 상품 목록에서 ‘블루 가든’의 ＋ 버튼을 누르면 31,000원이 보입니다. | 엔진이 상품 가격 28,000원에 배송비 3,000원을 더합니다. |
| 수량 변경 | 다른 탭의 장바구니에서 ‘블루 가든’ 옆의 ＋ 버튼을 누릅니다. 첫 번째 탭에서는 새 금액이 나올 때까지 기존 금액을 볼 수 있지만 주문은 확정할 수 없습니다. | 새 수량이 확인되면 엔진은 두 장의 합계를 56,000원으로 다시 계산합니다. 이 금액이면 무료 배송 조건을 충족합니다. |
| 주문 결과 확인 | 별도 시연에서는 주문 응답이 오지 않고 첫 결과 조회도 실패합니다. 새 화면에 ‘스토어 결과 확인’ 버튼이 보입니다. | 주문 응답이 없으면 엔진은 원래 주문의 결과를 자동으로 조회합니다. 이 조회도 실패하면 사용자가 직접 확인할 수 있게 합니다. 서버는 처음 받은 주문을 저장했는지 알려 줍니다. |

[화면과 엔진이 맡는 일](client-complexity.ko.md)을 설명할 때는 이 예시부터 보여 줍니다. 앞의 두 단계는 [금액 갱신 지연 시험](../tests/client/delayed.mjs), 마지막 단계는 [화면 교체 시험](../tests/client/handoff.mjs)으로 재현합니다. 이어서 [구현 구조](kkwari/README.md)와 [검사 방법](../examples/README.ko.md)을 소개합니다.

### 이름의 유래

[꽈리의 꽃받침](nature-design.ko.md)에서 얇은 조직이 사라지면 처음부터 열매를 둘러싸고 있던 맥이 드러납니다. kkwari에서도 화면을 걷어 낸 상태로 의도, 판단, 요청, 저장 확인의 관계를 따라갈 수 있어야 합니다. 이 관찰은 이름을 정한 계기입니다. 정확성과 성능은 소프트웨어 시험으로 평가합니다.

### 이전 후보와의 관계

2026년 12월 25일자 작업 문서 「Relay 아키텍처 이름 검토」의 ‘후보별 실제 사용 사례’ 표에는 Pontio, Nesso, Legato, Ponte, Enlace, Trama, Relay, Weave가 차례로 실렸습니다. 이 기록은 당시 `docs/naming.ko.md`의 작업 사본에서 확인했으며 조사 커밋에는 들어 있지 않습니다. 앞선 조사는 연결·일관성·독립성을 기준으로 Pontio를 추천했습니다. 당시 작업명 Relay는 [같은 이름의 GraphQL 도구](https://relay.dev/)와 검색 맥락이 겹쳤습니다. 이전 후보 조사에는 kkwari가 포함되지 않았습니다. 이번 결정에서는 여러 화면을 연결해도 각 화면이 다른 화면의 실행 순서를 알 필요가 없다는 점을 강조합니다.

## 설계와 표현을 맞추는 기준

| 독자가 확인할 내용 | 보여 줄 증거 | 설명할 범위 |
| --- | --- | --- |
| 화면마다 무엇을 다시 계산하지 않아도 되는가 | [주문 규칙](../engine/features/market/mod.rs)이 소계·배송비·총액을 함께 구합니다. | UI의 중복 저장과 동기화를 줄입니다. 서버의 최종 금액·재고·권한 검사는 유지합니다. |
| 화면을 바꾸면 무엇이 남는가 | [세션](../runtime/session.mjs)이 응답 순서를 조율하고, [컨트롤러](../runtime/controller.mjs)는 최신 표시와 제출별 결과를 구분합니다. | 한 문서 안에서 구독을 모두 해제해도 업무가 이어지는 경우를 다룹니다. 탭을 닫으면 메모리 상태가 사라져도 됩니다. 저장한 주문은 서버가 관리합니다. |
| 무엇을 기다리는가 | [지연 시험](../tests/client/delayed.mjs)에서 마지막 확인 금액으로 검토와 복귀가 가능합니다. 새 금액을 받기 전에는 주문 확정을 막습니다. | 로컬에서 가능한 행동과 서버 확인이 필요한 행동을 구분합니다. |
| 누가 결과를 보증하는가 | [백엔드](../backend/folio/market.go)가 요청별 저장 결과를 확인합니다. | UI와 AI가 타이머, 렌더링 순서, 목록의 마지막 행으로 성공 여부를 추측하지 않습니다. |
| 규칙 변경이 어디까지 번지는가 | 계약과 작은 사례에서 시작해 첫 차이가 나타난 경로, 읽은 파일, 수정 계층, 재시도를 기록합니다. | AI가 작은 범위에서 변경할 수 있도록 설계하되 생산성·비용 개선 수치는 대조 실험 후에 제시합니다. |

하나의 화면에만 필요한 포커스·입력 초안·정렬·통화 표시는 해당 화면에서 처리할 수 있습니다. 여러 화면에서 같은 판단을 내리거나 화면이 사라진 뒤에도 요청을 추적해야 하는 팀이 첫 도입 대상입니다.

## 외부 문구와 표기

| 위치 | 권장 문구 |
| --- | --- |
| 국문 대표 문구 | **화면은 입력과 표시를 맡고, 엔진은 업무를 처리합니다.** |
| 짧은 제목 | **화면은 입력과 표시, 엔진은 업무 처리** |
| 발표 첫 문장 | 장바구니에서 ＋ 버튼을 누르면 화면은 새 금액을 보여 줍니다. kkwari 엔진은 수량과 배송비를 계산하고 지금 주문할 수 있는지 판단합니다. |
| 영문 대표 문구 | **The UI handles input and display. The engine runs the business logic.** |
| 영문 저장소 소개 | kkwari is a Rust-based client framework. Move calculations, business rules and the order of operations out of UI components and into one engine. |
| 첫 시연 제목 | **주문 화면을 바꾼 뒤 재주문 없이 결과 확인하기** |
| 영문 시연 도입 | An order is saved, but the reply is lost. Remove the React view, attach a Vue summary in the same browser document and check the original request without submitting a second order. |

- **제품명**은 문장 첫머리에서도 `kkwari`로 씁니다. 한국어로 처음 소개할 때는 `kkwari(꽈리)`로 적습니다. 외부 소개에는 저장소의 [영문](../README.md)과 [국문](../README.ko.md) 안내를 참고합니다.
- **도구와 코드**에는 역할이 필요할 때만 이름을 붙입니다. CLI 이름은 `kkwari`, 함수는 `startKkwari`, 오류 타입은 `KkwariError`, 환경 변수 접두사는 `KKWARI_`를 씁니다. 업무 이름과 허용 동작은 그대로 둡니다.
- **시각 표현**에는 열매를 감싼 맥과 화면을 제거해도 남는 연결을 활용합니다. 도식에서 ‘제출’과 ‘확인’을 글자로 나눠 표시하고 색상만으로 성공을 암시하지 않습니다. 기존 조사 사진과 외부 로고의 사용 권한은 별도로 확인합니다.
- **이전 이름**은 이행 설명, 당시 명령을 재현하는 문서, 유지하는 규약과 기록에 남깁니다. Folio는 시연 앱, Studio는 기존 도구입니다.

## 외부 이름 조회 기록

**2026년 12월 26일 당시의 조회 결과입니다.** [25개 조회 항목과 응답 상태](kkwari/registry.csv)에 요청 주소와 확인 범위를 기록했습니다.

| 대상 | 조회 결과와 다음 결정 |
| --- | --- |
| GitHub | `kkwari` 계정 조회에서 공개 레코드를 찾지 못했고 저장소 이름 검색은 0건이었습니다. 조직 계정과 저장소 소유자는 별도로 확정합니다. [계정명 정책](https://docs.github.com/en/site-policy/other-site-policies/github-username-policy) |
| npm·crates.io | 두 저장소의 `kkwari`와 확인한 세부 패키지에서 배포 레코드를 찾지 못했습니다. `@kkwari/client` 등은 제안입니다. [npm 범위](https://docs.npmjs.com/cli/v11/using-npm/scope/) 소유권과 [크레이트 이름](https://doc.rust-lang.org/cargo/reference/publishing.html)을 발행 직전에 다시 확인합니다. |
| 다른 패키지 저장소 | PyPI, RubyGems, NuGet, pub.dev, Homebrew의 기본 Formula에서 단일 이름 `kkwari`의 공개 항목을 찾지 못했습니다. |
| 도메인 | [등록 정보가 있는 kkwari.com](https://rdap.verisign.com/com/v1/domain/kkwari.com)은 공식 주소로 안내하지 않습니다. [IANA 등록 정보 서비스 목록](https://www.iana.org/assignments/rdap-dns/rdap-dns.xhtml)을 따라 조회한 `.dev`, `.org`, `.kr`은 404였고 `.io`는 미확인입니다. 공식 주소는 소유권과 운영 주체를 확인한 뒤 정합니다. |
| 상표와 시각물 | [다른 분야의 KKWARI 표기](https://www.pattern-art.com/pattern_k.html)가 있습니다. 공개 책임자는 [KIPRIS](https://www.kipris.or.kr/khome/main.do)와 [WIPO](https://www.wipo.int/en/web/global-brand-database) 등에서 영문·한글·유사 표장, 서비스 범위와 대상 국가를 확인하고 권리 검토 결과를 남깁니다. |

공개 항목을 찾지 못했더라도 이름을 등록하거나 상표를 사용할 수 있다고 단정할 수는 없습니다. 실사용 주소·계정·패키지명은 확보한 뒤에만 설치 명령이나 배지에 넣습니다.
