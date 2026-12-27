export const help = `kkwari · 화면 없이 업무 모듈 개발하기 (0.2)

  ./kkwari new tally                         새 모듈과 정상·거부 예제 작성
  ./kkwari new stock --api                   응답 타입과 JSON 모의 데이터로 조회 기능 생성
  ./kkwari context edition                   계약과 예제, 수정할 파일을 JSON으로 출력
  ./kkwari context press --view --case read  컴파일 없이 계약·입력·표시 기대표 원문 확인
  ./kkwari check edition [--brief]            지정한 모듈을 네이티브로 빌드하고 검사
  ./kkwari check vote --against <폴더>       독립 인수 테스트를 추가해 검사
  ./kkwari check booking --case approval     예제 하나만 검사
  ./kkwari check                             모든 모듈 네이티브 검사
  ./kkwari local vote batch --scope review    현재 소스의 투표 모듈 실행
  ./kkwari pack vote                        단일 기능을 검증하고 브라우저용으로 패키징
  ./kkwari local all mcp                      전체 소스로 로컬 도구 실행
  ./kkwari ui shop [totalKrw]                  한 화면 또는 한 열의 타입과 사용법
  ./kkwari ui shop market.history             호출별 조회와 공유 상태 변경 구분
  ./kkwari ui --compose shop.totalKrw live.revenueKrw    한 앱에서 두 업무의 표시 연결
  ./kkwari ui --check <화면.mjs>               배포본과 같은 SDK 타입으로 화면 파일 검사

  ./kkwari view press                        격리된 공개 화면에서 시작, JSON 한 줄씩 입력
  ./kkwari view press --scope review --grant owner    개인 용도 모의 실행
  ./kkwari view press --mcp                  같은 컨트롤러를 도구 두 개로 연결
  ./kkwari view press --describe --case read   열·권한·동작과 한 사례의 기대표만 읽기
  ./kkwari view press --check                화면 없이 모듈 표시 계약과 권한 예제 확인

  ./kkwari docs describe [page]              문서 형식과 공개 가능한 조회 규칙 확인
  ./kkwari docs context print                공개 페이지와 연결된 읽기 규약 확인
  ./kkwari docs check [print] --brief        화면 없이 공개 문서와 원본 조회 검사
  ./kkwari docs read print --format text     html, json, text, markdown 중 하나로 읽기
  ./kkwari docs publish --origin https://relay.example  독립 정적 패키지 발행
  ./kkwari docs verify --origin http://127.0.0.1:4181  배포된 정적 응답 검증
  ./kkwari docs serve --mode hybrid          정적 본문과 최신 조회 폼 실행

  npm run dev                               브라우저 Worker와 Go 예제 시작
  npm run smoke:client                      화면 없이 실제 Wasm과 Go 확인
  npm run build:tools                       전체 도구 빌드 후 아래 명령 사용

  ./kkwari describe [명령]                   엔진 계약 또는 한 명령의 스키마
  ./kkwari tools [--module vote]             전체 또는 한 기능의 AI 도구 목록
  ./kkwari run edition.quote '{"copies":101,"inks":2}'
  ./kkwari run reservation.prepare '{"workshopId":"ws-7","quantity":1}'
  ./kkwari batch [--scope review]            표준 입력에서 한 줄에 명령 JSON 하나
  ./kkwari mcp [--module edition]            도구 전용 MCP stdio 서버
  ./kkwari scenarios                         내장 시나리오 이름
  ./kkwari verify [이름 또는 파일] [--json]    공통 결과, 전이, 외부 요청 비교
  ./kkwari replay lost-reply --trace         실행 기록 JSON 출력
  ./kkwari replay ./kkwari-trace.json         브라우저에서 내려받은 입력으로 재현

  --target native|wasm                      지정하지 않으면 비교 시 두 대상 실행
  --server http://127.0.0.1:4173            run/batch에서 로컬 실험 API 사용
  --scope public|propose|review             run/batch에서만 실험 권한 지정
`
