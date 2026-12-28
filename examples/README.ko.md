# 꽈리 예제

[English](README.md) · [기존 앱에 설치하기](../docs/framework/README.ko.md)

**[좌석 예약](booking/README.ko.md)에서 사람과 AI가 같은 요청을 처리하는 과정을 비교하세요.** 사람은 화면에서 두 자리를 확정하고, AI는 버튼을 찾을 필요 없이 MCP로 현재 값과 허용 동작을 읽습니다. 네 자리에서 다섯 자리로 바꾸려다 거절되면 두 예제 모두 이전 네 자리를 확정하지 않고 멈춥니다.

각 안내는 복제한 저장소에서 시작합니다. CLI는 별도 앱에 설치해 실행합니다. 예제는 npm 패키지에 포함되지 않습니다.

## 한 번에 비교하기

저장소 루트에서 [실행 환경](../docs/framework/README.ko.md#한-번만-준비하기)을 준비한 뒤 실행합니다.

```sh
npm run demo
```

[비교 스크립트](compare.mjs)가 임시 앱에 패키지를 설치하고 실제 CLI와 MCP를 호출합니다. 7석만 요청한 경우와 정원까지 허용한 경우, 52쪽 제본 거절, 배송비를 포함한 [인쇄 견적](print/README.ko.md)을 대조합니다. 대안 선택은 미리 정한 조건으로 실행하며 모델과 API 키를 사용하지 않습니다.

| 단독 설치 | CLI · MCP | Chromium 포함 |
| --- | --- | --- |
| [좌석](booking/README.ko.md) | `npm run demo -- seats` | `npm run demo -- seats --web --keep` |
| [제본](../docs/framework/booklet.ko.md) | `npm run demo -- booklet` | 전용 화면이 없어 `--web`을 지원하지 않습니다. |
| [인쇄 견적](print/README.ko.md) | `npm run demo -- quote` | `npm run demo -- quote --web --keep` |

`--keep`을 붙이면 임시 앱과 `comparison.json`의 위치를 출력하고 종료 후에도 보존합니다. [브라우저 준비](print/README.ko.md) 후 `--web --keep`으로 실행하면 출력된 `cd`와 Python 명령으로 [화면](http://127.0.0.1:8080/)을 열 수 있습니다. `npm run demo -- --web --keep`은 세 업무를 한 앱에 설치하고 좌석과 견적 화면을 검사한 뒤 견적 화면을 남깁니다.

## 백엔드 없이 실행하기

| 예제 | 확인할 결과 |
| --- | --- |
| [카운터](../README.ko.md#소스에서-카운터-실행하기) | 터미널에서 1을 더하면 초기화 동작이 생깁니다. [스크립트나 MCP 클라이언트](../docs/framework/headless.ko.md)에서도 같은 규칙을 사용합니다. |
| [제본](../docs/framework/booklet.ko.md) | 제본 한도를 48쪽에서 40쪽으로 낮춥니다. 41쪽을 거절해도 직전 계획이 유지되는지 브라우저 없이 확인합니다. |
| [좌석 예약](booking/README.ko.md) | Rust에서 정원을 한 번 바꾼 뒤 MCP와 브라우저가 같은 수량을 거절하는지 확인합니다. 패널을 닫으면 그 패널이 보관한 승인만 만료됩니다. |
| [인쇄 견적](print/README.ko.md) | 수량과 예산을 검토하고, 허용된 경우에만 배송비를 포함한 대안을 새로 검토한 뒤 확정합니다. |
| [React·Vue·DOM](renderers/README.ko.md) | 세 화면에서 1씩 더합니다. 모두 떼고 1을 더한 뒤 다시 붙이면 세 화면 모두 **4**를 표시합니다. |

## 로컬 서비스 연결하기

외부 요청과 응답까지 확인할 때 선택하세요. 각 서비스는 내 컴퓨터에서 실행합니다.

| 예제 | 서비스 | 확인할 결과 |
| --- | --- | --- |
| [용지 재고](../docs/framework/rest.ko.md) | Node, GET | 기존 카탈로그의 응답을 연결합니다. 재고 50장에서 확보한 8장을 뺀 **42**장을 주문할 수 있습니다. |
| [인쇄 작업대](standalone/README.ko.md) | Node, POST | 재고를 조회하는 중에 화면을 바꿉니다. 조회 실패와 재시도, 401 응답 후 화면 정리를 확인합니다. |
| [Print Club](club/README.ko.md) | Go, 세션과 실시간 갱신 | 서로 다른 브라우저 프로필로 로그인합니다. 한쪽에서 인쇄물 두 장을 56,000원에 주문하고 다른 쪽에서 실시간 매출을 확인합니다. 변경 사항은 로컬에 저장됩니다. |

Print Club의 [업무 네 가지](club/workflows/README.md) 중 하나만 살펴봐도 됩니다. 먼저 [커뮤니티 정렬](club/tests/social/cases/sort.json)에서 서버에 다시 요청하지 않고 순서가 바뀌는 과정을 보세요. 저장이 필요한 경우에는 [주문 응답 유실](club/tests/market/cases/lost.json)에서 원래 요청 번호로 처리 결과를 확인하는 과정을 따라가세요.

직접 운영하는 서비스에 연결하려면 [호스트 규격](../packages/kkwari/HOST.ko.md)을 참고하세요.
