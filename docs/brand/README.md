# kkwari 로고와 소개 자료

![kkwari](kkwari.svg)

**AI와 봇도 웹 앱을 쓴다면 UI는 어떻게 달라져야 할까요?** [꽈리가 던진 질문](../research/README.ko.md)을 소개할 때는 사람이 버튼을 보고 알아내는 정보를 봇이 어떻게 받는지부터 보여 주세요.

[사이트 문구 원본](../site/copy.json)에 한국어와 영어가 함께 있습니다. [수정 방법](../site/README.ko.md)과 [문구를 고른 이유](../site/writing.ko.md)를 확인하세요.

## 소개할 때 먼저 보여 줄 예제

[공개 카운터](../framework/headless.ko.md)에 3을 더하면 합계와 함께 `meter.clear`가 나타납니다. 웹에서는 초기화 버튼을 이 동작에 연결할 수 있습니다. 봇은 응답에 담긴 동작 이름과 입력 형식을 읽습니다. 둘 다 같은 Rust 규칙을 씁니다. **화면은 입력과 표시를 맡고, 엔진은 업무를 처리합니다.**

[기술 소개](../kkwari/introduction.md)에서는 브라우저와 CLI, MCP가 각자 새 카운터로 시작해 같은 입력을 어떻게 처리했는지 보여 줍니다. 한도에 도달한 뒤 1을 더하면 세 곳 모두 거부하고 이전 값을 유지합니다. CLI와 MCP에서는 로그인과 외부 호출이 필요 없는 공개 로컬 업무만 실행할 수 있습니다.

## 브라우저 시험과 AI 작성 실험

[설계 사례](../site/ko/architecture.html)는 한때 허용했던 동작을 언제까지 쓸 수 있는지 다룹니다. 주문 승인을 기다리던 화면을 닫았다면 승인이 늦게 도착해도 주문을 보내지 않아야 합니다. 이미 보낸 주문의 응답을 잃었다면 원래 요청의 결과를 조회해야 합니다. 두 상황은 브라우저와 서버를 연결해 검사합니다.

AI가 앱을 사용하는 일과 앱의 코드를 작성하는 일은 구분합니다. [작성 시간 비교](../../evidence/authoring/README.ko.md)에는 앱 준비 시간을 더하면 결과가 뒤집히는 경우도 포함하세요. [승인 실험](../../evidence/approval/README.ko.md)에서 AI가 제출한 코드는 모두 통과했습니다. 닫힌 화면에서 주문이 한 건 나간 것은 종료 확인을 일부러 뺀 별도 시험의 결과입니다. 이 실험으로 일상적인 개발의 생산성이 얼마나 달라지는지는 알 수 없습니다.

## 예제별 시연 범위

- 0.4는 [빈 앱에 설치](../../README.ko.md)하고 공개 카운터를 실행합니다. 다음으로 [Print bench](../../examples/standalone/README.ko.md)에서 두 화면이 한 업무를 공유하는 모습을 보여 줍니다. Print bench는 예제 제목이고 패키지 이름과 명령은 `kkwari`입니다.
- 개발 저장소에서는 [견적과 투표](../../examples/quickstart/README.ko.md)를 실행한 뒤 `node examples/quickstart/practice.mjs`로 제본 한도를 바꿉니다. 기존 규칙이 41쪽을 허용하면 예상대로 `EXPECTED FAILURE`가 나옵니다.
- [주문 요약](../../examples/order/README.ko.md)에서는 요약 화면을 닫았다가 다시 열어 바뀐 합계를 확인합니다. 여기서는 주문을 보내지 않습니다. 서버가 주문을 저장한 뒤 응답이 끊기는 경우는 [별도 시험](../../tests/client/handoff.mjs)에서 확인합니다.
- 설치본에는 [프레임워크 가이드](../framework/README.ko.md)를, 실험 앱에는 [Folio 안내](../kkwari/folio.ko.md)를 사용합니다. 기술 소개에 적은 주문 전송·결과 조회·저장 횟수는 [이름 변경 전 통합 기록](../client/release.ko.md) `d37f3a0`의 로컬 시험 결과입니다. 한·영 PDF는 0.4의 공개 카운터, 승인 실험과 작성 시간을 다룹니다.

## 로고의 모양과 출처

[꽈리의 꽃받침](../nature-design.ko.md) 윤곽과 열매를 곡선 두 개와 원으로 단순화했습니다. 소문자 i의 점에도 열매의 색과 모양을 썼습니다. [심벌](mark.svg)과 [이름을 넣은 로고](kkwari.svg)는 이 프로젝트를 위해 SVG 좌표로 직접 그렸습니다. 글자도 선과 원으로 그려 사진이나 외부 아이콘, 폰트 파일이 필요 없습니다. 표장 사용과 배포 권한은 별도로 검토합니다.

| 사용처 | 파일과 표기 |
| --- | --- |
| 저장소와 소개서 | [kkwari.svg](kkwari.svg)를 원래 비율로 사용합니다. 이미지 대체 텍스트는 `kkwari`입니다. |
| 작은 아이콘 | [mark.svg](mark.svg)를 씁니다. 제품명 바로 옆에 두면 대체 텍스트를 비워도 됩니다. |
| 한국어 본문 | 처음에는 **꽈리(kkwari)**로 씁니다. 설치 명령은 소문자 `kkwari`입니다. 설치본의 예제는 **Print Club**, 이전 실습 앱은 **Folio**입니다. |
| English | **The UI handles input and display. The engine runs the business logic.** Keep the name kkwari lowercase, even at the start of a sentence. |

<img src="mark.svg" alt="" width="18"> <img src="mark.svg" alt="" width="28"> <img src="mark.svg" alt="" width="48">

밝은 바탕의 글자는 `#202D27`, 열매는 `#BC3C1C`입니다. 어두운 바탕의 글자는 `#F7F5EC`, 열매는 `#FF8962`입니다. 두 SVG는 시스템의 밝기 설정을 따릅니다. 인쇄물이나 바탕색이 고정된 곳에서는 해당 바탕에 맞는 조합을 사용하세요. 성공, 거부, 확인 중 등의 상태는 글자로도 표시합니다.

## 소개 자료 생성과 검사

전체 개발 저장소에서 Node.js 24 이상과 Python 3.9 이상, 한글을 표시할 수 있는 시스템 글꼴을 준비하세요. 저장소 루트에서 실행합니다. 개발 의존성과 Chromium이 이미 설치돼 있으면 처음 두 명령은 건너뛰어도 됩니다.

```sh
npm ci
npx playwright install chromium
npm run test:brand
npm run review:brief
```

[원본 HTML](../open-source/brief.html)은 자바스크립트나 네트워크 없이 파일 하나로 열립니다. 페이지 상단의 링크로 언어를 바꿀 수 있습니다. 내용을 고칠 때는 [텍스트 소개](../kkwari/introduction.md)도 함께 갱신하세요. 로고는 외부 파일을 불러올 필요가 없도록 각 언어의 본문에 SVG로 넣었습니다. 로고를 바꿀 때는 두 곳을 모두 수정합니다.

[문서 검사](../../scripts/open-source/check-brand.mjs)는 링크의 대소문자, 한·영 명령, 단위와 수치, 외부 주소와 개인 경로를 확인합니다. [반례 검사](../../scripts/open-source/test-brand.mjs)는 잘못된 카운터 결과나 외부 이미지를 넣은 사본을 문서 검사가 거부하는지 확인합니다.

[생성기](../../scripts/open-source/brief.mjs)는 검사를 통과한 원본으로 소개서를 만듭니다. 네트워크와 자바스크립트를 끄고 밝은 화면과 어두운 화면에서 글자를 두 배까지 키워 봅니다. 결과 값이 여러 줄로 갈라지거나 키보드로 두 언어를 오갈 수 없으면 검사가 실패합니다. 인쇄 여백과 A4 두 쪽 분량을 확인한 뒤 다음 파일을 `dist/open-source/`에 저장합니다.

| 결과물 | 내용 |
| --- | --- |
| `kkwari-proposal.html` | 오프라인 한·영 소개서 |
| `kkwari-proposal.pdf` | 한국어와 영어 각 A4 한 쪽 |
| `kkwari-introduction.zip` | 위 두 파일, `introduction.md`, SVG 두 개와 파일별 `SHA256SUMS` |
| `kkwari-introduction.zip.sha256` | 압축 파일의 SHA-256 |

`cd dist/open-source`로 이동한 뒤 macOS에서는 `shasum -a 256 -c kkwari-introduction.zip.sha256`, Linux에서는 `sha256sum -c kkwari-introduction.zip.sha256`으로 대조합니다. 압축을 푼 폴더에서는 같은 명령의 마지막 인수를 `SHA256SUMS`로 바꿉니다.

이 절차는 로컬에서 끝납니다. 자체 코드·문서에는 MIT를 적용하며 로고와 미디어 사용 권한, 외부 게시 여부는 따로 확인합니다.

## 설치본 README 검사

`npm run test:brand`는 한·영 설치 경로와 명령, 로컬 문서 링크, 소개서의 수치와 오프라인 집계 명령을 확인합니다. `npm run test:framework:web`은 README에서 추출한 앱을 실행합니다. 설치한 도구와 빈 화면에서 시작해 React, Vue, DOM에 같은 숫자와 허용 동작이 보이는지 확인합니다. [설치와 실행 기록](../../evidence/framework/v0.4/README.ko.md)을 참고하세요.

## 0.2 실습용 README 검사

[브라우저 개발 환경](../kkwari/folio.ko.md#실시간으로-확인하기)과 위의 Playwright Chromium을 준비하고 저장소 루트에서 실행합니다. 시연 서버는 따로 켜 두지 않아도 됩니다.

```sh
npm run pack:client
node scripts/open-source/check-readme.mjs
```

[검사 코드](../../scripts/open-source/check-readme.mjs)는 명령줄 견적과 다섯 줄의 `PASS`, 라이브 룸과 스토어의 합계를 확인합니다. 새 폴더에 키트를 풀고 한·영 README에서 같은 예제를 가져와 타입을 검사합니다.

Chromium에서 **스토어 열기** 링크를 누르고 새 탭에서 수량을 바꿉니다. 처음 합계는 0원이고 한 장을 담으면 31,000원, 두 장을 담으면 56,000원이어야 합니다. 다른 탭에서 조회 요청 한 건에 잘못된 시연용 인증값을 실어 보냅니다. 서버가 401로 거부하면 그 탭에서만 이전 합계가 사라져야 합니다. 장바구니를 바꾸는 두 건 외에 다른 쓰기 요청이 나가거나 주문이 저장되면 검사가 실패합니다.

[명칭 결정](../naming.ko.md) · [공개 제안](../open-source/proposal.ko.md) · [문서 길잡이](../README.md)
