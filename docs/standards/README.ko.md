# 공개 응답을 외부 규격으로 검사하기

이 검사는 일반 빌드와 별개다. 발행기가 만든 객체를 넘겨받지 않고 로컬 서버의 HTTP 본문을 읽는다. 검사 대상 페이지·질의·서비스 키를 외부 검사 서비스로 보내지 않는다. 기본 발행 예제에서만 실행한다.

## 준비와 실행

저장소 루트에서 [설치](../kkwari/folio.ko.md)와 `npm run build`를 마친다. 검증 도구로 Java와 libxml2의 `xmllint`가 필요하다. 기록한 실행은 Debian 13 arm64, Node.js 26.8.1, OpenJDK 21.0.13.1, libxml2 2.9.14를 사용했다.

```sh
cd docs/standards
npm ci --ignore-scripts --no-fund --no-audit
npm run references
npm run check
```

처음 두 명령인 `npm ci`와 `npm run references`는 네트워크를 사용한다. npm 의존성은 이 폴더의 잠금 파일을 따른다. [규격 파일 목록](references.json)에 지정한 출처의 세 파일은 해시가 같을 때만 `cache/`에 보관한다. 원격 문서가 바뀌면 `REFERENCE_CHANGED`가 발생한다. 표준 변경과 기대값을 검토한 뒤 핀을 변경한다. 이 프로그램에는 자동 갱신 기능이 없다. 도구와 참조 파일을 준비한 다음에는 `node check.mjs`를 네트워크 없이 다시 실행할 수 있다. [저장한 결과](../../evidence/publication/standards.json)에는 정확한 도구 버전과 참조 파일의 해시가 있다.

## 무엇을 확인하나

`check.mjs`는 준비된 발행본으로 정적 서버를 시작하고, 가상 서비스에 연결된 혼합 서버와 요청별 생성 서버를 각각 새 포트에서 시작한다. 모두 루프백만 사용하고 운영 환경 변수를 전달하지 않는다. 각 검사가 끝나면 해당 서버를 닫는다.

| 검사 | 기대하는 결과 | 한계 |
| --- | --- | --- |
| [Nu Html Checker](https://validator.github.io/validator/) | 세 서버에서 처음 받은 HTML 29개, CSS 3개, SVG 3개에서 진단 0건 | JavaScript로 나중에 붙는 실험적 속성, DOM 상호작용, 화면 읽기 프로그램 동작은 별도 검사 대상이다. |
| [사이트맵 명세](https://www.sitemaps.org/protocol.html) | `xmllint --nonet`으로 사이트맵 세 개를 XSD에 대조하고 각각 대표 URL 5개를 확인한다. | 검색 서비스에 실제로 제출하거나 그 결과를 조회하지 않는다. |
| [Schema.org 문맥](https://schema.org/docs/developers.html) | 15개 페이지의 JSON-LD를 확장해 `WebPage` 타입, 제목·설명·URL·언어·이미지·텍스트·관련 링크를 확인한다. | 어휘 확장과 필드 대조는 특수 검색 결과 자격 심사가 아니다. 본문에 표시한 금액은 [독립 소비자](../check-publication.py)가 검사한다. |
| [ARD 리소스 명세](https://agenticresourcediscovery.org/spec/) | 두 목록 주소의 응답이 동일하고 공식 `ArdManifest` 스키마 및 URI 형식 검사를 통과한다. 항목 다섯 개의 버전별 URL을 읽는다. 주소를 잘못된 값으로 바꾼 대조군은 거절해야 한다. | 모든 에이전트가 이 탐색 방식을 지원한다고 볼 수 없다. |

HTML 29개는 기본 페이지 5개와 404·410 응답을 세 가지 방식으로 받은 21개, 혼합·요청별 방식의 두 언어에서 조회 성공과 입력 오류를 받은 8개다. 검사는 상태 코드와 색인 제외 헤더도 확인한다. 별도의 [브라우저 도구 테스트](../../tests/webmcp.mjs)와 [키보드 및 폼 테스트](../../tests/publication-browser.mjs)로 실제 입력과 도구 연결을 검사한다.
