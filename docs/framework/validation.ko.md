# 설치 패키지의 검증 결과

[English](validation.md) · [사용 안내](README.ko.md) · [정책 변경 실습](booklet.ko.md) · [Folio 통합 검사](../client/kkwari-release.ko.md)

로그인, 서버 쓰기, WebSocket, SSE와 Print Club 독립 설치는 [0.3.1 호스트 검증](host-validation.ko.md)에 있습니다.

## 2026년 12월 26일 비공개 0.3.0 검토본

[설치와 브라우저 기록](../../evidence/framework/verification.json)은 `2ac68e1`에서 만든 패키지의 CLI·브라우저 관측 중 주요 항목을 모았다. 안내서와 시험을 추가한 뒤에도 설치 파일의 지문은 같았다. [독립 판정 기준](../../packages/kkwari/test/acceptance.md)에 업무가 따라야 할 조건을 따로 적었다.

- **설치.** macOS arm64의 Node 26.8.1과 Debian 13 arm64의 Node 24.22.3에서 114,524바이트의 같은 파일을 만들었다. 92개 파일을 풀면 392,985바이트다. SHA-256은 `c23b6e82035ae61b1c979e20290c300544656eb1afbf623242d3606c2100c4f4`다. 설치 스크립트와 필수 npm 의존성은 없다. 개발에는 Rust와 잠금 파일에 지정된 크레이트가 필요하다.
- **업무 작성.** `context meter --case add`가 제공한 원문은 네 파일 합계 1,871바이트였다. 외부 앱에서 직접 가져온 제본 업무까지 합쳐 세 업무, 여섯 사례, 대조 36회, 화면 검사 8회를 수행했다. 41쪽을 허용하던 규칙을 `$.steps[1].reject`에서 검출했다. 규칙을 고치면 실제 Wasm은 바뀌고 공개 TypeScript 선언과 통신 규격 식별자는 유지됐다. AI 모델의 비용이나 업무 완료 시간의 개선율은 별도로 측정하지 않았다.
- **화면 교체.** macOS Chromium 151, WebKit 26.5, 설치된 Firefox 162.0.2, 격리한 Playwright Firefox 153과 Debian의 Chromium 151에서 안내 예제와 React·Vue·DOM 동시 구독을 확인했다. 한 문서에서 Wasm은 한 번 내려받았다. 세 UI를 모두 떼고 구독자 0명인 상태에서 명령을 보낸 뒤 다시 붙였을 때 세 값 모두 4였다. 오래된 동작은 `STALE_VIEW`로 거절했다.
- **실제 HTTP.** 두 운영체제의 Chromium에서 인쇄 작업대와 Worker의 실패 처리를 검사했다. 종이 조회가 늦어져도 인쇄 수량을 바꿀 수 있었다. 응답의 품목이 다르면 이전 재고가 사라졌고 HTTP 503 뒤에는 사용자가 직접 재시도해야 했다. 401이면 두 업무가 모두 종료됐다. 설치본의 기본 호스트는 로컬 변경과 공개 조회를 지원한다. 서버 쓰기와 실시간 수신은 별도 Folio 검증에 속한다.
- **이동.** 두 앱을 다른 경로에 풀고 다시 설치했을 때 같은 Mac에서는 빌드 출력 전체가 일치했다. Debian에서 Mac이 만든 인쇄 작업대와 Debian이 재빌드한 앱을 모두 실행했다. 통신 규격 식별자와 검사한 동작은 같았지만 Wasm은 163,441바이트와 162,649바이트였다. 컴파일 결과가 달라진 정확한 원인은 확인하지 못했다. 배포할 때는 검증한 디렉터리를 한 묶음으로 옮긴다. 서로 다른 빌드가 만든 연결 파일과 Wasm을 섞지 않는다.

## 업무 하나를 바꿀 때 Cargo 설정에 따른 차이

전체 개발 저장소에서 Cargo 프로필을 바꾸는 환경 변수 없이 실행한다. [측정 도구](../../scripts/framework/measure.mjs)는 두 번 모두 새 폴더에 같은 패키지를 설치한다. [Cargo 대조군](../../evidence/framework/cargo.json)은 생성된 프로필 두 개만 제거한다. [새 앱](../../evidence/framework/init.json)은 `init`이 만든 설정을 유지한다.

```sh
npm run pack:framework
node scripts/framework/measure.mjs --cargo-defaults
node scripts/framework/measure.mjs
```

|  | Cargo | kkwari init |
| --- | ---: | ---: |
| 한 업무 최초 네이티브 검사 | 7,872 ms | 6,315 ms |
| 같은 업무 무변경 검사 | 575 ms | 529 ms |
| 네이티브 검사 후 첫 전체 빌드 | 8,447 ms | 7,857 ms |
| 전체 무변경 빌드 | 782 ms | 792 ms |
| 새 사례로 이전 규칙 오류 검출 | 1,822 ms | 1,274 ms |
| 규칙 수정 후 해당 업무 검사 | 1,931 ms | 1,858 ms |
| 수정 후 전체 빌드 | 2,879 ms | 2,794 ms |
| 첫 Wasm 원본 / gzip 수준 9 | 248,253 / 95,324 B | 163,441 / 61,111 B |
| 첫 빌드 후 → 마지막 빌드 후 캐시 | 265.1 → 280.9 MiB | 129.9 → 129.9 MiB |

Apple M3 Pro, macOS arm64, Node 26.8.1, npm 11.19.0, Rust 1.93.0에서 측정했다. 도구와 의존성 소스는 있었고 프로젝트 빌드 캐시는 비어 있었다. 전체 첫 빌드는 `meter`와 `stock`을 각각 네이티브로 검사한 뒤 실행했다. 무변경은 3회 중앙값이다. 규칙 수정은 거절할 수량을 다섯 번 바꾸고 각 단계의 중앙값을 계산했다. 수정 후 빌드 한 번에 대조 30회를 수행했다. 캐시는 `.kkwari`의 파일 길이를 같은 inode당 한 번만 더했다. 작은 앱 하나를 두 설정으로 차례대로 실행했다. 용량 감소는 분명하며 프로젝트 전반의 속도 우열은 이 실험만으로 판단하지 않는다.


## 두 예제의 첫 표시와 입력

[인쇄 작업대](../../examples/standalone/README.ko.md)와 [공유 카운터](../../examples/renderers/README.ko.md)를 각각 별도 경로에 빌드한다. 전체 개발 저장소에 npm 의존성과 Playwright Chromium을 설치한 뒤 아래 [측정 도구](../../scripts/framework/startup.mjs)에 두 앱의 루트 경로를 넘긴다.

```sh
node scripts/framework/startup.mjs /path/to/print-bench /path/to/shared-counter
```

시간은 중앙값이다. Wasm 수신 시간은 리소스의 요청부터 응답까지이며 컴파일과 초기화 시간은 포함하지 않는다.

| 예제 | 전체 전송 본문 | 그중 Wasm | Wasm 수신 | 첫 표시 | 로컬 입력 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Print bench | 294,025 B | 163,441 B | 0.85 ms | 52.05 ms | 1.8 ms |
| Shared counter | 556,164 B | 149,837 B | 0.8 ms | 67.35 ms | 1.9 ms |

[개별 기록](../../evidence/framework/startup.json)은 1280 × 820 크기로 앱마다 새 Chromium 컨텍스트를 10번 열어 측정했다. 로컬 HTTP에서 압축과 캐시를 끄고 Playwright로 요청을 관찰했다. 각 앱은 GET 26건, Worker 하나와 Wasm 다운로드 한 번을 사용했다. 첫 표시는 탐색 시작부터 주요 버튼이 활성화되고 두 프레임이 지날 때까지다. 입력 시간은 클릭부터 보이는 모든 화면의 DOM이 갱신되기까지다. 추가 두 프레임까지 새 요청은 0건이었다. 실제 재고 API와 실패 사례는 `npm run test:framework:web`에서 별도로 다룬다.

공유 카운터의 UI 번들에는 React와 Vue가 모두 들어간다. 이 수치에는 브라우저 스케줄링이 포함된다. 외부망 지연, 실물 모바일 기기, 운영 부하, 외부 배포는 측정하지 않았다. WebKit 시험만으로 Safari 지원을 확정할 수 없다.
