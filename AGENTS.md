# kkwari 작업 안내

이 저장소는 CLI와 브라우저 SDK의 원본이다. [빠른 시작](README.ko.md)과 [프레임워크 안내](docs/framework/README.ko.md)를 먼저 읽는다. 패키지 파일은 [목록](scripts/framework/files.txt)에서 고른다. 예제와 테스트는 패키지에 넣지 않는다.

- **업무 변경** — 저장소 밖의 npm 앱에 `npm run pack:framework` 결과를 설치한다. 앱에서 `./node_modules/.bin/kkwari context <id> --case <name>`으로 시작한다. 요구사항에서 성공·거부·외부 실패의 기대값을 먼저 작성한다. [앱 작업 안내](packages/kkwari/AGENTS.md)에 따라 같은 사례를 `check`한다. 생성물이나 독립 기대값을 실행 결과로 덮어쓰지 않는다.
- **CLI와 엔진** — [설치 인수 기준](packages/kkwari/test/acceptance.md)을 읽고 `npm run check`를 실행한다. 실패하면 처음 달라진 단계와 재현 명령을 남긴다. 공개 계약이 바뀌면 버전과 차이를 기록한다.
- **화면과 예제** — [구조](docs/architecture.ko.md)를 확인한다. 화면을 다시 붙여도 같은 입력과 권한에서 같은 판단이 나와야 한다. 표시와 제출 결과, 주문 전송과 응답 유실 후 조회를 구분한다. 세션·실시간 경로는 [호스트 규격](packages/kkwari/HOST.ko.md)과 [인수 기준](scripts/club/acceptance.md)을 먼저 읽는다. Print Club은 사용자가 직접 실행하는 로컬 예제다.
- **통합 확인** — `npm ci`와 Playwright Chromium을 준비한다. 문서와 브라우저 SDK는 `npm run test:framework:web`, 소개 사이트는 `npm run test:site`, Go 예제는 `npm run test:club`으로 검사한다. 전체 검사는 `npm run verify`다. 예제 서버는 테스트가 임시로 실행한다.
