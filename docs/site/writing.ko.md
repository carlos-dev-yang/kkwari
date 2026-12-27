# 꽈리 소개 문구를 고칠 때

[한·영 문구](copy.json) · [페이지 갱신 방법](README.ko.md) · [한국어 사이트](ko/index.html) · [English](index.html)

## 처음 온 사람이 알고 싶은 것

**사람과 AI가 같은 웹 앱을 쓴다면, 앱은 화면에 그릴 값 외에 무엇을 알려 줘야 할까요?** 꽈리가 먼저 답하려는 질문입니다. 화면에서 동작을 발견하는 방법은 사람과 봇이 서로 다릅니다. 앱이 내리는 판단은 같습니다.

첫 예제에서는 화면에 ‘초기화’ 버튼을 붙일 수 있는 시점과 봇이 `meter.clear`를 받는 시점을 보여 줍니다. 1을 더하기 전과 후를 비교하면 됩니다. 버튼을 어떻게 배치할지는 화면을 만드는 쪽에서 정합니다. [직접 실행해 보기](ko/guide.html#compare)

각 도구를 설명할 때 아래 차이를 유지합니다.

| 주제 | 독자가 확인할 수 있는 사실 |
| --- | --- |
| [스크립트](ko/reference.html#bot) | `node bot.mjs`를 실행하면 첫 줄에 `1`, 둘째 줄에 `meter.add meter.clear`가 나옵니다. |
| [AI가 쓰는 도구](ko/reference.html#mcp) | MCP로 `view_get`과 `view_send`를 호출합니다. 도구가 돌려준 `actions`는 그 순간 해당 업무에서 허용된 동작입니다. |
| [실행 범위](ko/reference.html#tools) | 0.4에서 CLI와 MCP는 각자 새 세션을 엽니다. 로그인한 탭을 제어하거나 외부 API를 부르는 기능은 지원하지 않습니다. |
| [브라우저 실험](ko/architecture.html#approval) | 실험용 주문 화면에서 종료 검사를 일부러 제거했습니다. 늦은 승인과 화면 연결 해제 시점에 따른 결과를 비교했습니다. |
| [AI가 코드를 쓰는 실험](ko/architecture.html#measurement) | 과제별 시간과 수정량, 검사 결과를 기록했습니다. 이 수치로 제품의 장기 생산성이나 AI가 앱을 사용하는 비용을 추정할 수는 없습니다. |

## 안내 문구를 정한 근거

- **링크를 누르면 어디로 가는지 알려 줍니다.** ‘더 알아보기’ 대신 ‘스크립트로 1 더하기’를 쓰면 예제를 보러 가는 링크임을 알 수 있습니다. [토스의 라이팅 원칙](https://toss.tech/article/21022)과 [GOV.UK 버튼 지침](https://design-system.service.gov.uk/components/button/)을 참고했습니다.
- **코드 다음에 확인할 결과를 적습니다.** [React 한국어 안내서](https://ko.react.dev/learn)와 [Vite 시작 안내](https://vite.dev/guide/)에서 예제를 소개하는 순서를 살폈습니다. [Google 절차 작성 지침](https://developers.google.com/style/procedures)을 참고해 실행할 위치, 명령, 확인할 값을 이 순서로 적었습니다.
- **실패한 뒤 할 수 있는 조작을 안내합니다.** 자동 복사가 막혔을 때 실제로 코드가 선택됐는지에 따라 안내가 다릅니다. [KRDS 오류 안내](https://www.krds.go.kr/html/site/global/global_07.html)와 [GOV.UK 오류 문구](https://design-system.service.gov.uk/components/error-message/)를 참고했습니다.
- **도구와 동작을 구분합니다.** [MCP의 도구 명세](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)에 따라 클라이언트는 `tools/list`로 도구를 찾고 `tools/call`로 호출합니다. 꽈리의 `meter.clear`는 `view_send`에 넘길 동작 이름입니다. 이 예제는 명령줄에서 시작하는 표준 입출력 서버를 씁니다.

참고 링크는 편집용입니다. 내보낸 사이트는 인터넷 없이도 읽을 수 있습니다.
