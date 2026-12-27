# 꽈리 소개 사이트

[English](README.md) · [한국어 소개](ko/index.html) · [영문 소개](index.html)

소개 페이지를 브라우저에서 바로 열어 보세요. 열 페이지 모두 인터넷 연결 없이 읽을 수 있습니다. 선택 예제인 [Print Club](ko/print-club.html#run)은 내 컴퓨터에서 실행하며 데이터도 그곳에 저장합니다.

## 사람과 AI의 좌석 예약 비교하기

[화면의 버튼과 AI의 동작](ko/index.html#automation)이 검토 전후에 어떻게 달라지는지 비교하세요. [좌석 실습](ko/architecture.html#booking)에서는 4석 검토 후 5석 요청이 거절돼도 이전 4석을 잘못 확정하지 않는지 확인합니다. 실행 준비는 저장소의 `examples/booking/README.ko.md`에서 안내합니다.

## 카운터 실습하기

[설치 안내](ko/guide.html#requirements)에 따라 공개 저장소를 복제하세요. 저장소 최상위 폴더에서 `npm run pack:framework`를 실행하고 `dist/framework/kkwari-0.1.0.tgz`를 별도 앱의 `package.json` 옆에 복사하세요. npm에 배포하지 않았습니다.

- [터미널에서 카운터를 실행](ko/reference.html#tools)합니다. `run meter`와 `mcp meter`는 외부 통신이 없는 공개 업무를 서로 독립된 세션에서 실행합니다.
- [합계를 두 곳에 표시](ko/reference.html#controller)합니다. `app.flows.meter.attach()`로 버튼을 연결한 뒤 [화면 연결을 끊고 이전 동작을 실행](ko/architecture.html#detach)해 보세요. 다른 쪽에는 합계가 남아야 합니다.
- [화면의 표시 값](ko/architecture.html#reproduce)과 엔진의 결과를 비교합니다.
- [잉크 재고를 조회](ko/reference.html#reads)합니다. `engine/reads.json`에 GET 경로를 지정한 뒤 응답에서 필드를 하나 빼면 이전 값이 사라져야 합니다.

## 페이지 수정과 검사

한·영 문구는 [copy.json](copy.json), 예제 코드는 [source/examples.mjs](source/examples.mjs), 페이지 구조는 [render.mjs](render.mjs)에서 수정합니다. 언어를 바꿔도 같은 단락으로 이동하도록 양쪽의 단락 ID를 맞추세요. 저장소 최상위 폴더에서 Node.js 24 이상으로 실행합니다.

```sh
node docs/site/render.mjs
node docs/site/render.mjs --check
```

페이지와 공용 파일 세 개만 복사하려면 `node docs/site/export.mjs NEW_DIRECTORY`를 실행하세요. 기존 폴더 아래에 새로 만들 경로를 지정합니다.

Chromium에서 링크, 레이아웃, 접근성, 키보드 조작을 검사하고 별도 앱에 패키지를 설치해 실습 코드를 확인합니다.

```sh
npm ci
npx playwright install chromium
rustup target add wasm32-unknown-unknown
cargo fetch --locked
npm run test:site
```

꽈리 자체 코드와 문서, 예제에는 MIT 라이선스를 적용합니다. 이미지와 제3자 자료는 [라이선스 적용 범위](ko/architecture.html#license)를 확인하세요.
