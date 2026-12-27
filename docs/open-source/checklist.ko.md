# 배포 점검표

[English](checklist.md) · [처음 시작하기](../../README.ko.md) · [0.4 검증 근거](../../evidence/framework/v0.4/README.ko.md) · [산출물별 명령](README.md)

**0.4.0은 소스로 공개했다.** 다음 파일은 로컬에서 만들어 검토한다. 먼저 `kkwari-0.4.0-source-candidate.zip`을 살펴본다. 설치 도구 소스와 예제, AI 작성 기록을 담고 Git 이력, 사진, 시연 접속 정보, 컴파일 결과, 설치한 의존성은 뺐다. 전체 개발 ZIP은 유지보수 검토용으로 보관한다.

실시간 업무를 검토할 때는 같은 커밋에서 만든 `kkwari-0.4.0-club-source.zip`도 옆에 푼다. 이 예제는 사진과 미리 만든 설치 파일 없이 Go 서비스와 주문·매출·피드·투표의 소스만 제공한다. 두 ZIP의 커밋과 지문을 확인한 뒤 예제의 `README.ko.md` 순서대로 조립한다.

## 기술 검토

깨끗한 개발 저장소에서 [프레임워크 준비 도구](../framework/README.ko.md), Git, Python 3, Go 1.23 이상과 브라우저 도구를 사용한다. 실행할 소스를 먼저 검토하고 해당 커밋과 도구 버전을 기록한다.

| 범위 | 실행 | 다시 검토할 신호 |
| --- | --- | --- |
| Git에 넣을 파일 | `node scripts/open-source/hygiene.mjs`와 `git diff --cached --check` | 개인 경로, 비밀값, 로컬 데이터, 틀린 예제 명령이나 불필요한 파일이 보인다. 실제 내용과 과거 이력도 별도로 확인한다. |
| 빈 앱 설치 | 개발 저장소의 의존성을 설치하기 전에 `npm run test:framework` | 로컬 업무를 시작하고 검사하는 데 설치 훅, 개발 저장소, 예제 서비스나 UI 라이브러리가 필요하다. |
| 선별 소스 | 검토한 입력을 커밋하고 `npm run review:candidate` | 허용 목록, 라이선스, 고정한 실험 기록, 재조립한 npm 파일이나 독립 인수 결과가 다르다. ZIP 옆의 목록과 SHA-256도 확인한다. |
| 사진 없는 선택 예제 | 브라우저 준비 후 `KKWARI_CLUB_E2E=1 python3 scripts/open-source/test_club_source.py` | 두 ZIP으로 빈 앱을 만들 수 없거나 실제 Worker·Go 시험에서 다른 결과가 나온다. |
| 실제 브라우저와 서비스 | `npm ci --ignore-scripts`와 Playwright 브라우저 설치 후 `npm run test:framework:web`, `npm run test:club` | 닫힌 화면이 주문하거나, 검토 중 요청을 보내거나, 서버 저장과 업무 결과가 다르다. 출시 전에는 지원하는 엔진별로 실행한다. |
| 연구 | `npm run test:evidence`와 `node experiments/authoring/report.mjs --costs` | 첫 실패, 수정, 준비 비용이나 불리한 결과를 누락했다. 이 검사는 기록만 읽는다. [작성 과제](../../experiments/authoring/README.md)와 [주문](../../experiments/approval/README.md)은 별도로 재실행한다. |
| 양쪽 언어와 예제 | `npm run test:brand`, `node --test docs/site/test/*.test.mjs`, `node docs/site/test/browser.mjs`, `npm run test:examples` | 명령 번역이 다르거나 오프라인 링크가 끊기거나, 엔진은 통과하는데 표시가 틀린다. |
| 공통 엔진·실습 앱 | `npm run verify`와 [브라우저 교차 검사](../../evidence/framework/v0.4/README.ko.md) | 네이티브와 Wasm 결과가 달라지거나 기존 앱에서 회귀한다. 실제 확인한 환경을 명시한다. |
| 서로 다른 두 빌드 | 빌드가 다를 때 `node scripts/club/build-pair.mjs "$APP" "$OTHER/dist/kkwari"`로 [네 조합](../../evidence/framework/v0.4/README.ko.md)을 검사한다. | 온전한 빌드가 실패하거나 다른 빌드의 Wasm으로 업무가 열리거나 로그인 후 요청이 전송된다. |
| 공유할 파일의 경계 | `npm run review:checkout`, `npm run review:source`, `npm run review:components`, `python3 scripts/open-source/inventory.py --output dist/open-source` | ZIP에 무관한 파일이나 실행 상태가 섞이거나 예제·의존성·미디어 목록과 원본이 다르다. |

## 소유자가 최종 결정할 사항

- [ ] 게시할 커밋과 파일 범위를 확정한다. 저작권, 제3자 조건과 변경 내역, 간접 의존성 고지, 명칭과 로고·삽화 권한을 확인한다. [MIT](../../LICENSE)는 권한이 있는 자체 저작물에 적용한다. [제3자 자료](../../THIRD_PARTY.md)는 배포물별로 검토한다.
- [ ] 비공개 신고 경로와 대체 담당자를 확정하고 수신을 시험한다. [보안](../../SECURITY.md)과 [행동 강령](../../CODE_OF_CONDUCT.md)에 지원 버전과 응답 기준을 명시한다. 담당자와 [기여 조건](../../CONTRIBUTING.md)이 정해질 때까지 외부 코드 접수는 닫아 둔다.
- [x] 검토한 소스로 공개 저장소를 시작하고 이전 브랜치와 태그, 작업 이력은 로컬에 보관한다.
- [ ] 사이트, 실행 파일과 레지스트리 배포는 따로 승인한다. 실제 대상, 계정, 소유권, 패키지 이름, 발행 보호와 지원·철회 계획을 확인한다. 루트, 설치본과 예제의 npm 설정은 `private: true`로 유지하며 Rust 패키지 발행도 비활성화했다.

최종 결정은 커밋, 파일 목록, 체크섬, 승인자와 예외 사항을 함께 보관한다. 자동 검사 통과로 외부 전송을 승인하지 않는다. 운영 신뢰성, AI의 장기 작업 성과, 실기기와 검색 색인에는 별도 근거가 필요하다.
