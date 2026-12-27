# kkwari 사이트

[English](README.md)

사람은 ‘초기화’ 버튼이 나타나면 카운터를 지울 수 있다는 걸 압니다. 봇과 AI는 어떻게 알 수 있을까요? [스크립트](ko/reference.html#bot)와 [MCP 도구](ko/reference.html#mcp)로 1을 더한 뒤 응답에서 `meter.clear`를 찾아보세요. [한국어 소개](ko/index.html)와 [영문 소개](index.html)를 비롯한 열 페이지 모두 오프라인에서 읽을 수 있습니다.

꽈리 자체 코드와 문서, 예제에는 MIT 라이선스를 적용합니다. 제3자 자료와 이미지는 별도 조건을 따릅니다. **공개 저장소에서 꽈리 0.4.0 설치 파일을 직접 만드세요.** npm에 배포하지 않았습니다. 설치 파일이나 예제 ZIP을 포함한 검토용 폴더는 비공개로 유지하세요.

| 한국어 | English | 확인할 내용 |
| --- | --- | --- |
| [개요](ko/index.html) | [Overview](index.html) | 사람이 보는 버튼과 봇이 읽는 동작, 설치 방법 |
| [설계](ko/architecture.html) | [Design](architecture.html) | 처음 던진 질문과 설계 판단, 오류 재현, AI 작성 실험의 관찰과 한계 |
| [시작하기](ko/guide.html) | [Guide](guide.html) | 빈 npm 앱에서 Rust 규칙을 검사하고 값을 표시하는 방법 |
| [API 참조](ko/reference.html) | [Reference](reference.html) | CLI, 로컬 도구, 업무별 구독, 공유 컨트롤러와 호스트 |
| [Print Club](ko/print-club.html) | [Print Club](print-club.html) | 별도 앱에서 주문, 피드, 실시간 리포트와 투표가 동작하는 방식 |

[카운터 실습](ko/guide.html#show)에는 로컬 설치 파일이 필요합니다. 0.4.0 전체 소스를 받았다면 최상위 폴더에서 `npm run pack:framework`를 실행하세요. `dist/framework/kkwari-0.4.0.tgz`를 별도 앱의 `package.json` 옆에 복사합니다. 설치 후 원하는 실습을 골라 보세요.

- [터미널에서 카운터를 실행](ko/reference.html#tools)합니다. `run meter`와 `mcp meter`는 모든 동작이 로컬에서 끝나는 공개 업무만 실행합니다. 두 세션의 값은 서로 독립적입니다.
- [합계를 두 곳에 표시](ko/reference.html#controller)합니다. `app.flows.meter.attach()`로 버튼을 연결한 뒤 [화면 연결을 끊고 이전 동작을 실행](ko/architecture.html#detach)해 보세요. 다른 쪽에는 합계가 남아야 합니다.
- [잉크 재고를 조회](ko/reference.html#reads)합니다. `engine/reads.json`에 익명 GET 경로를 지정한 뒤 응답에서 필드를 하나 빼면 이전 값이 사라져야 합니다.

## 사이트 문구 수정하기

[copy.json](copy.json) 한 파일에서 두 언어의 문구를 고칩니다. 예를 들어 한국어 첫 화면의 제목은 `index.ko.heading`, 영어 소개 문단은 `index.en.lead`입니다. 첫 제목에서 한 줄은 배열의 한 항목입니다. 각 예제의 `copy`는 복사 버튼 이름, `copied`는 성공했을 때 보여 주는 안내입니다.

| 수정할 곳 | 파일에서 찾을 키 |
| --- | --- |
| 메뉴, 복사 실패 안내, 다운로드, 예제 앱의 버튼 | `common.ko` 또는 `common.en` |
| 첫 화면과 카운터 표 | `index` |
| 설치와 실습 | `guide` |
| 스크립트, MCP, 브라우저, 서버 연결 | `reference` |
| 예제 서비스 사용법 | `print-club` |
| 설계 배경, [표시 오류 재현](ko/architecture.html#reproduce), AI 개발 실험 | `architecture` |

저장소 최상위 폴더에서 아래 명령을 차례로 실행하세요. Node.js 24 이상이면 됩니다. 별도 패키지는 필요하지 않습니다.

```sh
node docs/site/render.mjs
node docs/site/render.mjs --check
```

첫 명령이 두 언어의 HTML을 갱신하고, 두 번째 명령이 원문과 다른 페이지를 찾습니다. [한국어 소개](ko/index.html)를 다시 연 뒤 언어를 바꿔 보세요. `copy.json`과 바뀐 HTML을 함께 커밋합니다. [문구를 쓸 때 확인할 사항](writing.ko.md)에 참고 자료와 표현을 고른 이유가 있습니다.

## 비공개 검토용 폴더 만들기

Node.js 24 이상을 사용해 개발 저장소 최상위 폴더에서 실행하세요. 내보내기에는 npm 의존성 설치가 필요 없습니다. 새 폴더에 HTML 10개와 공통 파일 3개를 복사합니다.

```sh
OUT="$(mktemp -d)/site"
node docs/site/export.mjs "$OUT"
python3 -m http.server 4173 --bind 127.0.0.1 --directory "$OUT"
```

`http://127.0.0.1:4173/ko/`에서 한국어, `http://127.0.0.1:4173/`에서 영어로 확인합니다. 서버는 Ctrl+C로 종료합니다. 검색 제외 설정으로는 접근을 막을 수 없으므로 검토용 폴더를 비공개로 유지하세요.

### 파일을 함께 제공할 때

같은 검토본에서 만든 파일만 사용하세요. 아래 예시는 현재 폴더에 두 파일이 모두 있는 경우입니다. 둘 중 한 파일만 있다면 해당 옵션만 사용합니다. 설치 파일 검사에는 `tar`, 예제 검사에는 `unzip`이 필요합니다.

```sh
OUT="$(mktemp -d)/site"
node docs/site/export.mjs "$OUT" --package ./kkwari-0.4.0.tgz --club ./print-club.zip
```

- `--package`는 두 언어의 개요와 시작하기에 `downloads/kkwari-0.4.0.tgz`를 추가합니다.
- `--club`은 두 언어의 Print Club에 `downloads/print-club.zip`을 추가합니다. [소스 앱 실행 방법](ko/print-club.html#run)을 따르세요. 앱의 `vendor/kkwari-0.4.0.tgz`와 별도 설치 파일을 함께 제공하면 두 파일의 내용이 일치해야 합니다.
- 웹 서버에서는 자바스크립트가 다운로드 링크를 활성화합니다. 파일을 직접 열면 압축을 푼 사이트 폴더를 기준으로 경로가 보입니다. 자바스크립트가 꺼져 있어도 경로를 선택할 수 있습니다. 설치 파일은 앱 폴더로 복사하고 예제 ZIP은 별도 폴더에 푸세요.

## 사이트만 검사하기

개발 저장소에서 `npm ci --ignore-scripts`로 의존성을 설치하고 Playwright Chromium을 준비하세요. 시험용 압축 파일을 만들 때 `tar`, `zip`, `unzip`을 사용합니다.

```sh
node --test docs/site/test/*.test.mjs
node docs/site/test/browser.mjs
node docs/site/test/feedback.mjs
```

직접 작성한 화면 입력과 시험용 압축 파일로 코드 예시, 링크, 복사와 다운로드를 검사합니다. 여섯 가지 화면 너비와 글자 크기 100%·200%, 키보드 조작, 오프라인 및 자바스크립트를 끈 환경도 확인합니다. Chromium에서 인쇄 화면과 axe 접근성 검사를 추가로 실행합니다. 설치된 브라우저에 따라 `--webkit`, `--firefox`, `--all`을 선택할 수 있습니다. 이 검사에서는 실제 kkwari를 설치하거나 실행하지 않습니다.

macOS에서 Playwright Firefox가 시작되지 않으면 저장소의 실행기로 임시 앱 데이터 폴더를 분리해 확인할 수 있습니다.

```sh
node scripts/client/mac-firefox.mjs --site --firefox
node scripts/client/mac-firefox.mjs --site-feedback --firefox
```

## 통합 후보 검사하기

실제 비공개 설치 파일을 준비한 뒤 실행하세요. Rust의 `wasm32-unknown-unknown` 대상과 캐시된 의존성이 필요합니다. 두 번째 인수는 선택 사항이며, 같은 설치 파일을 담은 Print Club 소스 폴더를 지정합니다.

```sh
node docs/site/test/installed.mjs dist/framework/kkwari-0.4.0.tgz
```

새 임시 npm 앱에 오프라인으로 설치합니다. 본문의 `bot.mjs`를 실행하고 JSON Lines와 MCP로 값을 더합니다. 이전 상태에서 얻은 명령, 호스트에 연결한 업무, 외부 조회가 거절되는지도 확인합니다. Chromium에서는 한영 카운터, 일부러 넣은 표시 오류, 연결을 끊은 화면의 동작과 로컬 서버의 GET·POST 응답을 검사합니다. Print Club 폴더를 지정하면 설치 파일과 호스트 설정, npm 스크립트를 대조합니다. Go 서버는 실행하지 않습니다.

실행 코드는 [source/examples.mjs](source/examples.mjs), 페이지 구조는 [render.mjs](render.mjs)에서 수정하세요. 언어를 바꿔도 같은 위치에서 읽을 수 있도록 제목 식별자와 `data-example`을 유지하세요. 실제 압축 파일은 소스 트리에 넣지 않습니다. 그림의 출처와 변환 과정은 [미디어 기록](media.json)에 있습니다.
