# kkwari에서 업무와 화면을 나누는 법

새 프로젝트에서 [프레임워크를 설치하는 방법](../framework/README.ko.md)과 [설치본의 지원 범위](../framework/design.ko.md)를 먼저 확인하세요. 아래 주문·실시간 예제는 개발 저장소의 Folio에서 실행합니다.

**화면은 입력과 표시를 맡고, 엔진은 업무를 처리합니다.** 브라우저 탭 하나에서 주문 화면을 닫고 차트와 피드만 남겨도 주문 응답은 엔진이 받습니다. 같은 문서에 새 요약 화면을 붙이면 현재 합계와 지금 허용된 동작을 읽을 수 있습니다.

[처음 실행하기](../../README.ko.md) · [영문 안내](../../README.md) · [짧은 실습](../../examples/README.ko.md) · [이전 코드 이행](rename.ko.md) · [설계 원칙](../principles.ko.md)

## 블루 가든을 한 장 더 담으면

1. 화면은 지금 표시한 프레임의 `mutate.adjust`에 상품과 방향을 전달합니다. 이 동작이 없으면 버튼을 비활성화합니다. 클릭 순간에 새 권한을 조회해서 이전 버튼을 살려 쓰지 않습니다.
2. 문서의 앱이 소유한 컨트롤러와 Worker가 해당 업무로 입력을 전달합니다. [주문 모듈](../../engine/features/market/mod.rs)이 상태와 다음 요청을 결정하고, [브라우저 호스트](../../client/io.mjs)가 서버에 보냅니다.
3. Go가 수량과 버전을 확인한 후 저장합니다. 엔진이 응답을 검증하고 소계·배송비·총액을 함께 계산합니다. 이 데모의 초기 조건에서 한 장은 28,000원에 배송비 3,000원을 더한 31,000원입니다. 두 장은 배송비가 없어 56,000원입니다.
4. [주문 요약](../../examples/order/order.mjs)은 그 프레임의 네 값과 동작을 함께 표시합니다. 다른 탭에서는 자체 Worker가 변경 통지를 받아 서버의 현재 자료를 확인합니다. 같은 탭의 두 화면은 기존 업무를 공유합니다.

| 필요한 일 | 화면에서 쓰는 것 | 확인할 성질 |
| --- | --- | --- |
| 지금 합계 한 번 읽기 | `shop.totalKrw.getSnapshot()` | 동기 읽기입니다. 값이 없을 때와 0원을 구분합니다. |
| 같은 시점의 행과 버튼 표시 | `shop.view.watch(render)` | 즉시 첫 값을 받고, 떼면 반환된 해제 함수를 호출합니다. 화면은 다음 렌더링까지 일부 중간 값을 건너뛸 수 있습니다. |
| 특정 명령의 결과 확인 | 현재 프레임의 `mutate`에서 받은 함수와 그 Promise | 회신은 제출별 결과입니다. 뒤늦은 회신으로 최신 화면을 덮지 않습니다. 저장 결과 확인이 필요하면 [확인 규약](../client/controller-lifetime.ko.md)을 사용합니다. |
| 내 주문 이력 한 번 조회 | `shop.query.orderHistory()` | 호출마다 결과와 취소 수명이 독립적입니다. [조회 안내](../client/typed-queries.ko.md)에서 중복 조회와 응답 역전 사례를 확인할 수 있습니다. |

**상태 구독을 거래 내역으로 사용하지 마세요.** 한 번 그리는 동안 합계가 0원, 31,000원, 56,000원으로 바뀌면 화면은 0원 다음에 바로 56,000원을 그릴 수 있습니다. 각 주문의 성공 여부는 해당 제출의 회신과 서버 기록으로 확인합니다. 표본을 빠짐없이 보여야 하는 차트라면 필요한 표본 목록과 범위를 업무 결과에 포함합니다.

## 어디를 고칠지 정하기

| 변경 | 처음 읽을 곳 | 먼저 할 검사 |
| --- | --- | --- |
| 주문 규칙 | [시장 계약](../../engine/features/market/contract.json), [응답 유실 사례](../../engine/features/market/cases/lost.json) | `./kkwari context market --case lost` 후 독립 기대값을 쓰고 `./kkwari check market --brief` |
| 조회, 버튼, 표시 필드 | [타입과 사용법](../client/authoring.ko.md), [표시 계약](../../engine/features/market/views.json) | `./kkwari ui shop totalKrw`, `./kkwari view market --check` |
| 기존 업무에 새 화면 연결 | [주문 예제](../../examples/order/README.ko.md) | `./kkwari ui --check examples/order/order.mjs` |
| 기본 앱에 새 주소나 업무 추가 | [독립 검사와 Go 경로 승인](../client/registration.ko.md#등록-순서), [등록 파일](../../client/registration.mjs) | 등록 변경 후 `npm run generate:types:client` → `node scripts/client/types.mjs --rust` |
| 새 업무 실습 | [제본 정책](../../examples/quickstart/README.ko.md#규칙-바꾸기) | `node examples/quickstart/practice.mjs` |
| 정적 문서나 검색 노출 | [공개 허용 정책](../../publication/compiler/src/policy.rs), [공개 문서](../publication.ko.md) | `./kkwari docs check --brief` |
| 연결 순서와 세션 정리 | [컨트롤러](../../runtime/controller.mjs), [앱 소유권](../../runtime/app.mjs) | `npm run smoke:realtime`, `node experiments/ownership/verify.mjs` |

## 실행 경계

- 기본 앱에는 빌드된 `site/`와 로컬 Go 프로그램 `folio`가 필요합니다. [진입점](../../client/entry.mjs)이 Worker를 시작하므로 새 패널은 기존 컨트롤러를 받아 씁니다. 패널에서 `startKkwari`를 다시 호출하면 `DUPLICATE_OWNER`가 발생합니다.
- [독립 SDK 문서](../../examples/client-kit/README.md)에서는 시작 코드가 `startKkwari`를 한 번 호출합니다. 같은 문서의 화면은 `app.controller`를 공유합니다. [세션](../../runtime/session.mjs)이 업무별 요청과 회신을 관리하고 브라우저 Worker가 REST, WebSocket, SSE로 통신합니다.
- 탭을 닫으면 로컬 상태가 사라집니다. 계정, 재고, 주문 확정, 저장과 권한 재검사는 서버가 맡습니다. 브라우저가 보내는 수치와 권한을 최종 판정에 그대로 쓰면 안 됩니다.
- 공개 문서는 별도 발행 경로입니다. 업무의 공개 허용 필드에서 문서를 만들고 그 자료를 HTML·검색 메타데이터·기계용 표현에 사용합니다. 주문 세션의 사적인 응답을 검색 문서로 직렬화하지 않습니다. [상품 연동 시험](../../tests/client/product.mjs)은 가격 변경과 재검토를 실제 Go 응답으로 비교합니다.
- [Folio](../../examples/folio/)는 여러 업무를 함께 사용하는 예제입니다. [Studio](../studio.ko.md)와 이전 호스트 실험은 별도로 실행합니다. 기본 경로에는 서버 측 Rust나 Node 세션 호스트가 없습니다.

현재 배포 범위는 [소스 검토본 안내](../open-source/README.md)를 따릅니다.
