# 과거 Relay 검토본 기록 · 46c1ef1

이하의 파일명, 건수와 해시는 당시 작업 폴더의 추가 입력을 사용한 이전 자료의 기록이다. 현재 생성기의 입력 또는 신뢰 기준으로 재사용하지 않는다.

### 당시 외부 검토 요청 문안

**제목**　웹·CLI·AI 도구가 함께 쓰는 Rust 업무 규칙 프레임워크 검토 제안

> 투표가 저장된 뒤 응답이 끊겼을 때, 다른 화면에서 다시 제출하면 어떻게 될까요? Relay는 웹과 명령줄, AI 도구에서 같은 Rust 규칙으로 다음 동작을 결정합니다. 첨부 자료는 원래 요청을 조회해 저장 사실을 확인하고 재제출을 막는 과정을 보여 줍니다. 두 인터페이스에서 같은 판단을 내려야 하는 업무 한 가지를 함께 검토하고 싶습니다. 정상 처리와 권한 거부, 응답 유실 중 실제 도입 전에 확인해야 할 조건을 알려 주시면 시범 적용 범위에 반영하겠습니다. 프로젝트명과 소스 공개 조건은 아직 검토 중입니다.

**Subject**　Reviewing a Rust workflow shared by web, CLI and AI clients

> What happens when a vote is saved but the reply is lost? Relay lets web, command-line and AI clients use the same Rust rules to decide what to do next. The attached overview shows how a lookup confirms the vote and prevents a second submission. Could you suggest one workflow your team uses across two interfaces and the outcomes you would expect for success, denied access and a lost reply? The project name and release terms are under review.

### 당시 검토 자료

| 파일 | 확인할 내용 |
| --- | --- |
| `relay-proposal.pdf` | 외부에 설명할 한·영 자료. 언어별 한 쪽이며 소스 공개와 라이선스의 승인 상태를 표시한다. |
| `relay-source-review.zip`, `.zip.sha256`, `.files.csv` | ZIP의 무결성과 246개 파일의 출처·개별 해시. 커밋에서 229개, 작업 폴더에서 14개를 가져왔고 3개는 생성기가 구성했다. |
| `dependencies.csv` | 루트 npm 74행, 문서 검사용 npm 16행, Cargo 외부 크레이트 11행, Go 외부 모듈 1행. 개발 도구와 플랫폼별 항목이 포함된다. |
| `media.csv` | Git이 추적하는 미디어 18개와 SHA-256. 이번 소스 검토본에는 모두 제외했다. |
| `demo-components.csv`, `demo-notices-draft.txt` | 아래의 별도 빌드 조사로 만든 내부 검토 자료. 앱에 포함된 npm 8개와 Go 외부 모듈 1개의 버전과 고지문을 담았다. |
| `relay-review-evidence.zip` | 이 검토 시점의 파일별 해시, ZIP 검사값, 의존성·미디어·앱 조사 자료와 실행 기록 `verification.json`, 두 빌드의 예제 파일 대조표 `example-files.csv`를 묶었다. 소스 ZIP은 별도다. |

빌드 조사에서는 격리한 복사본의 [브라우저 빌드](../../scripts/client/build.mjs)에서 앱과 Worker의 [esbuild 출력 메타데이터](https://esbuild.github.io/api/#metafile)를 저장했다. `inputs` 중 `bytesInOutput`이 양수인 파일을 설치 패키지별로 묶었다. 일반 빌드와 조사용 빌드의 파일 108개는 모두 SHA-256이 일치했다. React·Vue 계열 8개는 모두 MIT로 표시되며 Worker에는 이 기준에 해당하는 npm 패키지가 없었다. `go version -m dist/client/folio`에서는 [gorilla/websocket v1.5.3](https://github.com/gorilla/websocket/blob/v1.5.3/LICENSE)이 확인됐다. 바이너리 배포 시 해당 저작권·조건·면책 고지를 함께 제공해야 한다.

잠금 파일에는 개발용 `axe-core`의 MPL-2.0과 `unicode-ident`의 `(MIT OR Apache-2.0) AND Unicode-3.0` 같은 조건도 있다. [Unicode 고지 조건](https://spdx.org/licenses/Unicode-3.0.html)을 포함해 실제 배포 형태를 기준으로 검토한다. 위 목록은 전체 소프트웨어 자재 명세서(SBOM)가 아니다. Wasm, 언어 런타임과 미디어가 남아 있어 고지문 초안만으로 바이너리를 배포하지 않는다.

### 검증 기록

2026년 12월 26일에 제품 커밋 `46c1ef142202abf04540a5e34a49942828012961`과 공개 준비 파일을 조합해 검사했다. 환경은 macOS arm64, Node.js 24.11.1, Rust 1.93.0, Go 1.26.3, Python 3.14.2다. ZIP의 SHA-256은 `caab9603051619d6fd96c2801c6f8b35fe28dcd78bcf69e054257c3252f6f36c`이다.

| 검사 대상 | 재현 방법과 확인한 결과 |
| --- | --- |
| 빈 폴더에 푼 검토본 | 별도 npm 설치 없이 빠른 시작 5건, Rust 테스트 14건, 업무 85건의 네이티브 실행 255회, 화면 검사 30건을 통과했다. `npm run verify`로 Wasm 예제 6개를 빌드했다. |
| 작성 연습 | [빠른 시작](../../examples/quickstart/README.ko.md)의 재고 41개와 합계 상한 9,999에서 각각 의도한 실패를 확인했다. 수정 후 두 모듈을 포함한 89건, 네이티브 실행 267회가 통과했다. |
| 정적 웹 예제 | 375px 화면에서 Chromium·WebKit·Firefox로 인쇄 견적, 수량별 가격 비교, 투표 응답 유실 후 자동 조회를 확인했다. 전체 저장소의 `npm run test:packages`도 세 브라우저에서 통과했다. 두 빌드의 정적 예제 112개 파일은 SHA-256이 모두 일치했다. 실제 브라우저 검사는 ZIP의 `npm run verify`에 포함되지 않는다. |
| 전체 개발 저장소 | `./relay check --brief` → `npm run check` → `npm run verify`를 실행했다. Node 테스트 364건, 네이티브·Wasm 비교 510건, 브라우저·Go 검사 26개 묶음이 통과했다. `npm run test:client:kit`도 별도 통과했다. |
| 배포 자료 | 동일 입력에서 ZIP 두 개의 바이트가 일치했다. actionlint와 이슈 양식 YAML 검사를 통과했다. Gitleaks로 압축 해제 직후 파일과 검사 당시의 Git 이력을 각각 검사했고 탐지 결과는 0건이었다. |

실제 GitHub Actions 실행과 제보 수신, Linux에서의 재현, npm·Cargo 발행은 확인하지 않았다. 자동 비밀정보 검사는 개인 정보와 권리 검토를 대신할 수 없다. 이후 커밋과 검토본 파일이 달라지면 위 결과와 해시를 새로 기록한다.
