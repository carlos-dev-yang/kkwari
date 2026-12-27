# kkwari 공개 문서 표준 1

**업무 화면과 공개 문서는 같은 엔진의 값을 쓴다.** 공개 문서에는 그중 발행을 승인한 값만 싣는다. 인쇄 견적에서 승인한 여덟 열은 부수, 색 수, 용지, 인쇄 횟수, 잉크 팩 수, 인쇄비, 잉크비와 합계다. 공급사 식별자와 단가, 개인에게 허용된 보관 명령은 문서에 들어가지 않는다.

이 글은 `relay.document/1`의 작성 규약, 출력, 연결과 운영 절차를 설명한다. 현재의 [컨트롤러와 발행 연동 검사](controller-qa.ko.md), 문서 표준 1을 도입했던 시점의 [전환 점검 결과](verification.ko.md)를 함께 참고한다.

## 1. 어떤 계약을 사용하나

[공통 화면 계약](controller.ko.md)의 열 이름·타입·단위·표기·필요 권한을 먼저 정한다. [발행 정책](../publication/compiler/src/policy.rs)은 그중 공개 조회로 얻을 수 있는 열에서만 선택한다. 현재 인쇄와 워크숍의 조회는 각각 `press`, `booking` 계약 4를 참조한다. 문서 규격은 1을 유지한다. `./kkwari check --json`의 `publication`에서 두 언어와 페이지가 어떤 계약에 연결되어 있는지 확인할 수 있다. 계약 버전이 어긋나거나 비공개가 된 열을 계속 요구하면 전체 검사에서 업무를 실행하기 전에 멈춘다.

| 쓰려는 기능 | 사용 계약 | 상태를 소유하는 곳 |
| --- | --- | --- |
| 웹·CLI·MCP의 공통 표시와 명령 | `relay.view/1` | 호스트가 한 작업에 연결한 컨트롤러 |
| 계산, 승인, 재시도, 업무 간 조합 | 엔진의 명령·상태·외부 요청 | 실행 중인 독립 인스턴스 |
| 발행된 안내 페이지, 공유 카드, 검색, 읽기 전용 AI | `relay.document/1`의 `page` | 발행 시 만든 불변 문서 또는 이번 요청의 결과 |
| 지금 부수와 잉크 수로 다시 견적 조회 | 같은 프로토콜의 `result` | 해당 요청 안의 임시 읽기 인스턴스 |
| 계정, 최종 권한 판단, 저장, 거래의 동시성 | 서비스별 인증·DB 계약 | 기존 백엔드 |
| 현재 탭, 포커스, 아직 입력 중인 문자열, 애니메이션 | 화면 고유 상태 | 각 렌더러 |

`page`는 공개할 데이터의 의미를 전달한다. UI의 DOM 구조, 컴포넌트 트리, CSS, 클릭 이벤트, 상태 전이 코드를 담지 않는다. 예를 들어 금액 19060과 단위 KRW는 문서의 값이다. 19,060원으로 쓸지 19,060 KRW로 쓸지, 목록이나 표에서 어디로 배치할지는 표현의 선택이다.

`result`는 사용자가 방금 조회한 값을 담는다. 발행 당시의 예시와 실시간 결과가 다를 수 있으므로 두 값을 별도 영역으로 표시한다. 검색 메타데이터가 폼 조작에 따라 바뀌지 않는다.

```mermaid
flowchart TB
    Author["페이지 문구와 공개 조회 선언"] --> C["발행용 Rust 컴파일러"]
    Policy["공통 화면 계약과 발행 가능한 조회"] --> C
    C --> H["발행 호스트"]
    H -->|"권한이 제한된 조회"| E["업무 엔진"]
    E -->|"필요한 외부 동작"| IO["API 연결부"]
    IO --> B["기존 백엔드와 DB"]
    B -->|"응답"| IO
    IO -->|"검증할 외부 사건"| E
    E -->|"공개 relay.view/1"| P["공개 조회에서 승인 열 선택"]
    P --> D["공개 문서 1과 버전"]
    D --> HTML["첫 HTML과 메타데이터"]
    D --> JSON["JSON과 읽기 전용 구독"]
    D --> Text["텍스트와 마크다운"]
    D --> Search["검색용 링크와 에이전트 자료 목록"]
    JSON --> V["React · Vue · 별도 도구"]
    Private["개인 업무 UI · CLI · MCP"] -->|"각자 다른 세션"| E
```

그림에서 엔진은 같은 구현을 의미한다. 요청들이 한 인스턴스의 사용자 상태를 공유하지 않는다. 문서를 만들 때마다 사람의 브라우저나 AI가 앞서 실행한 세션을 찾아 복구할 필요도 없다.

## 2. 직접 재현하기

Node.js 24 이상, Rust 2024 에디션을 지원하는 Cargo, npm이 필요하다. 의존성은 잠금 파일을 사용한다. 첫 실행은 네이티브 프로그램을 빌드한다. 다음 명령은 프로젝트 루트에서 실행한다.

```sh
npm ci
./kkwari docs context print
./kkwari docs describe page
./kkwari docs describe press.estimate
./kkwari docs check print --brief
./kkwari docs check --brief
./kkwari docs read print --format markdown
./kkwari docs serve --mode hybrid --port 4180
```

마지막 명령이 실행 중이면 [공개 가이드](http://127.0.0.1:4180/)를 열어 인쇄 견적과 워크숍을 따라간다. 다른 터미널에서 같은 주소의 표현을 바꿔 본다.

```sh
curl -sSi http://127.0.0.1:4180/print/
curl -sSi -H 'Accept: application/json' http://127.0.0.1:4180/print/
curl -sSi -H 'Accept: text/markdown' http://127.0.0.1:4180/print/
curl -sSi -H 'Accept: text/plain' http://127.0.0.1:4180/print/
curl -sSi -H 'Accept: application/json' -H 'Content-Type: application/json' \
  --data '{"copies":101,"inks":2}' http://127.0.0.1:4180/current
npm run example:readers
```

1. 처음 네 응답의 `Relay-Revision`을 대조한다. 같은 문서에 대한 요청이다. 본문 형식과 압축에 따른 `ETag`는 다를 수 있다.
2. 다섯 번째 응답은 조회용 `result`다. 인쇄비 15,760원과 잉크비 3,300원, 합계 19,060원을 확인한다. 서버에 저장하거나 주문하지 않는다.
3. [다른 출처에서 읽기](http://127.0.0.1:4184/)에서 React, Vue를 번갈아 선택한다. 화면 코드는 필요할 때 내려받는다. 문서 요청은 버튼으로 다시 읽을 때까지 하나다. 아래 JSON 링크로 그 버전을 열 수 있다.
4. 원문에서 스크립트를 끄고 새로고침해도 제목, 본문, 예시, 링크가 있다. 폼을 전송하면 서버가 결과 HTML을 돌려준다. 스크립트가 가능하면 결과 영역만 갱신한다.
5. 저장까지 수행하는 별도 업무 예제는 전체 빌드 후 `npm run start:host`로 [Studio](http://127.0.0.1:4173/studio)를 실행한다. 기본 저장소는 `.relay/studio.sqlite`다. 공개 서버는 기본적으로 별도 가상 가격표를 사용한다.

### 다른 언어에서 같은 값을 읽는지 확인하기

서버를 켠 상태에서 사용자 화면이나 JS 구독기가 없어도 [Python 독립 소비자](check-publication.py)를 실행할 수 있다. Python 3.9 이상과 표준 라이브러리만 쓴다. 기본 예시의 문서 다섯 개와 필드 단위를 알고 있는 검사기다.

```sh
python3 docs/check-publication.py http://127.0.0.1:4180
# 별도 정적 호스트를 실행했다면
python3 docs/check-publication.py http://127.0.0.1:4181
```

첫 진입점은 `/.well-known/ai-catalog.json`이다. 목록에서 버전을 고정한 JSON을 찾아 해시를 다시 계산한다. 문서별로 HTML의 표제와 표시된 각 값, JSON-LD의 이름과 본문을 대조하고 에이전트 12종의 원문이 같아야 통과한다. 요청 수는 한 서버에서 목록 1건과 페이지별 14건을 더해 총 71건이다. 정적 미리보기에서 대표 도메인이 `relay.example`이어도 통신은 루프백 안에서 끝난다.

실패 검사도 포함했다. 숫자의 자료형·금액·단위를 바꾸고 새 해시를 붙인 JSON 6종과, HTML의 표시 값 또는 JSON-LD만 잘못 바꾼 2종을 **메모리 복사본에서만** 만든다. 오류별로 기대한 이유로 거절해야 한다. 이 검사는 범용 스키마를 통과할 수 있는 값도 업무상 미리 정한 정답과 비교한다. 실시간 견적을 호출하거나 테스트 데이터를 서버에 기록하지 않는다.

## 3. 한 값이 여러 표현에 도달하는 과정

**예시 입력은 한 곳에 있다.** [estimates.json](../publication/reads/estimates.json)에 두 개의 정수 입력과 필드 순서가 있다. [한국어](../publication/pages/print.json)와 [영어](../publication/pages/print-en.json) 페이지가 같은 조회를 가리킨다. 원래의 엔진 계약 버전이 바뀌면 승인한 읽기 계약도 재검토해야 한다.

| 순서 | 파일 | 한 번만 책임지는 일 |
| --- | --- | --- |
| 작성 | [site.json](../publication/site.json), [pages](../publication/pages), [reads](../publication/reads) | 제목, 문구, 링크, 번역 관계, 조회 입력과 발행할 필드 선언 |
| 사전 검사 | [compiler](../publication/compiler/src/main.rs), [policy](../publication/compiler/src/policy.rs) | 원본 바이트를 Rust로 파싱하고 계약·권한·경로·참조·허용 목록의 교집합 검사 |
| 외부 연결 | [서버](../server/public.mjs), [호스트](../runtime/host.mjs) | 실제 URL과 서버 자격 증명, 요청 제한, 응답 바이트 전달 |
| 실행 | [읽기 연결부](../publication/source.mjs), [견적 업무](../engine/features/press/mod.rs) | 독립적인 읽기 세션에서 인쇄비와 공급 비용을 조합하고 허용 필드만 전달 |
| 의미 표준 | [문서 생성](../publication/document.mjs), [JSON Schema](../publication/document-v1.schema.json), [값 검사](../publication/wire.mjs) | 언어, 제목, 요약, 단위, 값, 링크, 정해진 시간대와 버전 |
| 표현 | [HTML](../publication/render/html.mjs), [공통 표기](../publication/render/format.mjs), [발견용 자료](../publication/render/discovery.mjs) | 같은 값을 화면과 검색·프로그램용 표현으로 변환 |
| 발행 | [site](../publication/site.mjs), [검사](../publication/audit.mjs), [발행기](../publication/publish.mjs) | 표현 대조, 파일 검증, 완성된 발행본 선택 |
| 응답 | [HTTP](../publication/http.mjs), [배포 확인](../publication/probe.mjs) | 허용한 주소만 서비스하고 실제 응답과 발행본 대조 |

인증한 작업에서 허용한 열이 인터넷에 공개할 열보다 많을 수 있다. 예컨대 세션에는 공급 업체 식별자가 있어도 `press.estimate`에서 게시하도록 허용한 8개에는 없다. 워크숍은 이름·시작·종료·장소만 허용한다. 공간의 잔여 좌석이나 개인 작업 식별자는 HTML, 기계용 응답, 색인 어디에도 넣지 않는다.

**공개 범위를 넓히는 책임은 정책 작성자에게 있다.** 글쓴이가 임의 API 주소나 데이터 경로, 계산식, HTML 조각을 지정할 수 없다. 새 명령은 엔진에 공개 읽기 권한이 있어도 [발행용 허용 목록](../publication/compiler/src/policy.rs)에 추가해야 한다. 공개 데이터의 의미와 단위, 검증할 응답 단계, 일관성을 비교할 버전 범위를 검토한다. 현재 발행 바인딩은 한 요청으로 끝나는 두 공개 읽기를 지원한다. 여러 외부 사건이 필요한 새 조회는 응답 순서에 대한 별도 검사와 바인딩이 필요하다.

### 문서 1의 의미

- `protocol`은 `relay.document/1`이다. `kind`는 `page` 또는 `result`다. `url`과 `lang`은 주소와 언어를 정한다. `demo`는 예제 데이터 사용 여부를 나타낸다.
- `title`, `summary`, `paragraphs`, `links`, `translations`, `image`에 본문과 연결 정보를 넣는다. 편집 문구와 서버가 반환한 제목을 구분한다. 워크숍 제목은 실제 조회 결과를 사용한다.
- `columns`의 각 항목은 `name`, `label`, `unit`을 가진다. `rows`에는 선택된 열의 키만 둔다. 개수와 금액은 안전한 범위의 정수다. 시각은 UTC 또는 오프셋을 포함하며 화면은 한국 시간을 쓴다. 자료형을 바꾸거나 문자열 숫자를 허용하려면 계약을 변경해야 한다.
- `revision`은 이 필드를 넣기 전의 JSON 표현을 UTF-8로 인코딩한 SHA-256 값이다. 발행기는 `JSON.stringify` 순서로 작성하고 최종 JSON 파일에 LF 한 바이트를 덧붙인다. 다른 언어로 검증할 때 원래의 키 순서와 이스케이프 방식을 보존한다. 키를 정렬해 다시 직렬화한 결과에는 같은 값이 보장되지 않는다. 이 식별자는 인증 서명이 아니다.
- 문서 해시는 언어·주소·문구·이미지·표현할 값에 의존한다. 번역본끼리는 `rows`를 대조한다. 가격표 DB 버전, 문서 해시, 정적 발행본 ID, HTTP 엔티티 태그를 구분한다. CSS만 바뀌면 문서 해시가 유지되면서 발행본은 달라질 수 있다.

원본 콘텐츠와 번역의 사실성은 별도 검토가 필요하다. 자유 서술 문구에 예전 가격을 직접 적거나 허용된 제목에 개인정보를 넣으면 필드 검사만으로 의도를 알아낼 수 없다. 시시각각 달라지는 수치는 `rows`에서 가져오고 사람이 승인하는 원문에 같은 값을 다시 적지 않는다.

### 서로 다른 발행기와 UI 사이에서 확인할 사항

해시 검사는 본문이 해당 버전과 일치하는지를 판정한다. 다른 발행기가 `"totalKrw":"19060"`을 보내며 그 잘못된 데이터로 해시를 새로 계산할 수도 있다. 이 경우를 막기 위해 발행 호스트와 읽기 어댑터는 같은 [검사 코드](../publication/wire.mjs)를 사용한다.

1. 공개 범위와 입력의 의미는 Rust의 승인 정책과 업무 타입이 정한다. 브라우저에는 승인하기 전의 데이터와 자격 증명을 보내지 않는다.
2. 문서는 스키마에서 정한 키와 허용 어휘를 따른다. 열 이름은 중복될 수 없다. 각 행에는 그 열의 값만 하나씩 있어야 한다. 금액과 수량은 음수가 아닌 안전한 정수다. 문자열인 금액을 변환하지 않는다. 시각은 실제로 존재하는 날짜와 명시적인 시간대가 필요하다. 이처럼 행과 열을 연결하는 조건은 JSON Schema만 검사해서는 확인되지 않는다.
3. 열린 폼은 결과의 **값을 뺀 나머지 부분**을 확인한다. 발행 시 `result`에서 `rows`와 `revision`을 제외한 항목을 같은 JSON 규칙으로 해시해 폼의 `data-current`에 넣는다. 새 금액이 와도 필드명, 단위와 설명 등이 일치하면 표시한다. 그 사이 계약의 표기가 바뀌었다면 새로고침을 안내하고 현재 화면에 다른 형식의 값을 섞지 않는다. 스크립트를 끄면 제출 때마다 서버가 완전한 결과 HTML을 생성한다.
4. 문서 1에서 이미 정의한 제약을 받는 쪽에서도 검사하도록 보강했다. 정상 문서의 키·타입·표현 바이트와 프로그램 인터페이스는 그대로다. 전체가 다른 진짜 발행본으로 바뀐 경우에도 특정 버전이 꼭 필요하다면 `revision`을 지정한다. 공개할 수 있는 필드인지에 대한 판정은 신뢰한 원천의 정책에 의존한다.

## 4. 발행 시점과 서빙 방식 선택

| 방식 | 원문 GET | 최신 조회 | API가 중단되면 |
| --- | --- | --- | --- |
| `static` | 미리 만든 HTML과 대체 파일 | 없음 | 기존 발행본은 계속 보인다. 재발행 시 실패하면 현재 선택을 보존한다. |
| `hybrid`, 기본 | 프로세스 시작 때 한 번 만든 문서 | `POST /current` 또는 `POST /en/current` | 실행 중인 서버는 원문을 유지하고 새 견적은 503을 돌려준다. 최초 기동에는 API가 필요하다. |
| `request` | 해당 경로가 쓰는 조회만 요청마다 실행 | 위와 동일 | 정보가 필요한 경로는 503을 반환한다. 외부 조회가 없는 편집 문서는 읽을 수 있다. |

**권장 기본값은 안내·가격 예시를 미리 발행하고, 지금의 견적만 별도 조회하는 방식이다.** 영업시간이나 가격표가 바뀌면 발행을 다시 수행한다. 유효한 가격을 첫 문서부터 제공해야 한다면 해당 서비스의 가용성과 API 부하를 검토하고 요청별 방식을 사용한다. 기본 서버의 모드는 프로세스 단위다. 신규 주문의 최종 금액은 반드시 거래 백엔드에서 재확인한다.

발행 범위 하나에서 같은 명령과 같은 입력은 한 번만 실행한다. 한국어·영어 견적 두 페이지가 예시 두 건을 공유하므로 견적 2회, 워크숍 1회로 다섯 페이지가 만들어진다. 워크숍 제목을 보여 주는 한국어 홈은 해당 조회에 의존한다. `./kkwari docs check home-en --brief`는 조회가 없다. `request`의 견적 본문은 요청마다 2회, 자료 목록은 3회 조회한다. 실제 **클라이언트 요청 수**와 **발행기가 다시 호출한 API 수**는 단위가 다르다.

한 발행 안에서 같은 가격표의 버전이 갈리면 `MIXED_REVISIONS`로 중단한다. 다른 서비스·서로 다른 워크숍 사이에 분산 DB 트랜잭션을 제공하지 않는다. 그런 일관성이 필요하면 백엔드에서 동일 기준 시점으로 읽는 API를 제공해야 한다. 요청별로 생성한 문서는 읽을 때마다 달라질 수 있다. 각 표현의 `?v=<revision>` 주소를 따라가면 버전 불일치를 409로 감지한다. 과거 내용을 장기 보관하는 링크는 아니다.

### 정적 발행과 롤백

```sh
./kkwari docs publish --origin https://relay.example --out dist/public
npm run serve:static
```

다른 터미널에서 실행한다.

```sh
./kkwari docs verify --origin http://127.0.0.1:4181 --out dist/public
```

[발행기](../publication/publish.mjs)는 임시 디렉터리에 모든 파일을 쓴 뒤 파일별 해시를 확인한다. `release.json`의 SHA-256 값이 디렉터리 이름이다. `current` 파일의 교체는 같은 파일 시스템에서 이름을 바꾸는 한 단계다. 사전 검사 오류, 읽기 실패, 부분 복사는 올바른 기존 버전을 자동으로 대체하지 않는다.

```text
dist/public/
  current
  releases/<release-id>/
    release.json
    site/                 브라우저가 읽을 파일만
    publication/          Node 전용 HTTP 처리와 검증기
    server/accept.mjs     요청 형식과 압축 협상
```

- **자체 호스트**에서는 `releases/<release-id>`를 이름 그대로 복사하고 그 안에서 `node publication/portable.mjs`를 실행한다. Node.js 이외의 패키지, Rust, Wasm, DB, 서비스 키가 필요 없다. 고정 디렉터리에서 기동한 서버는 그 발행본만 제공한다.
- **교체형 호스트**에서는 `node publication/portable.mjs dist/public`을 사용한다. 새 발행 후 이 프로세스에 `SIGHUP`을 보내면 모든 파일을 읽고 검증한 뒤 요청 처리기를 바꾼다. 같은 대표 주소·동일 샘플 구분·동일 서버 코드에서만 바꾼다. 직전 버전의 해시 주소를 쓰는 에셋은 한 번의 전환 동안 유지한다. 실패하면 메모리의 기존 버전을 유지한다. 재기동 전에 잘못된 포인터도 원래 값으로 복구해야 한다.
- **롤백**은 보존한 정상 발행본 ID를 임시 파일에 기록하고 해당 파일을 `current`로 원자적으로 바꾼 다음 같은 신호를 보낸다. 운영에서는 승인된 ID, 보존 기간과 전환 권한을 배포 시스템에서 관리한다. 해시 목록과 파일을 동시에 바꿀 수 있는 공격자에 대한 서명 검증은 별개다.
- **CDN·기존 웹서버**에는 `site/`만 올린다. 공개되지 않아야 할 발행 메타데이터, 서버 코드, 가격표 DB, 프로젝트 경로를 웹 루트에 넣지 않는다. 정적 파일만 복사하면 아래의 협상, 헤더, 이동, 삭제, 버전 보호가 자동으로 생기지 않는다. 완전한 예제 동작이 필요하면 동봉한 HTTP 처리기를 사용하거나 가장자리 서버에 동등한 처리를 구현한다.
- `verify`는 로컬 발행본과 **정적 원본 서버**를 대조한다. 대상은 명시한 대표 주소 또는 루프백이다. 쿠키와 서비스 키를 전달하지 않고, 위치 이동을 따라가지 않으며, 조회 폼을 제출하지 않는다. 배포본과 다른 스크립트를 추가하는 CDN 최적화도 바이트 차이로 표시한다. HTML을 의도적으로 바꾸는 혼합 서버와 요청별 서버는 `npm run test:public`의 의미 단위 비교를 사용한다.

`current` 포인터는 배포 파일의 버전을 선택한다. UI 세션, 대기 중인 제안, 주문 내역을 저장하는 기능과는 관계가 없다.

## 5. 기존 백엔드에 연결하기

기본 예제는 [별도 HTTP 프로세스](../server/catalogue.mjs)에서 SQLite를 연다. `public` 서버는 준비 후 `query_only`를 켜고 저장 명령을 받지 않는다. 워크숍은 [예약 예제 서비스](../backend/booking.mjs)가 제공한다. 기존 Studio의 예제 가격표를 읽기 전용으로 붙이려면 Studio가 DB를 한 번 만든 뒤 아래 명령을 실행한다.

```sh
./kkwari docs serve --mode request --port 4180 --database .relay/studio.sqlite
```

임의의 서비스 DB를 직접 해석하지 않는다. 운영 연결은 서버에서만 `KKWARI_PUBLIC_ENDPOINT`와 `KKWARI_PUBLIC_TOKEN`을 함께 설정한다. 비밀 저장소에서 프로세스 환경에 주입하고 명령행, 문서 파일, 브라우저 번들에 넣지 않는다. 테스트 주소 외에는 HTTPS가 필요하다. 엔진의 입력이나 사용자 에이전트로 API 주소를 고르지 않는다. 실제 발행은 `./kkwari docs publish --origin <대표 HTTPS 주소> --out <출력 경로>`로 수행한다. 운영 키를 개발자 셸에 설정했다면 `read`·`serve`·`publish`에서 실제 조회가 일어날 수 있다. `check`는 언제나 격리된 예제만 사용한다. `npm run build:tools`의 샘플 발행도 실제 서비스 연결에서 분리했다.

서비스가 받는 JSON POST의 예다.

```json
{"action":"press.estimate","input":{"copies":101,"inks":2}}
```

서버는 Authorization 헤더의 Bearer 자격과 읽기 범위를 확인한다. 정상 응답은 아래처럼 서비스 관측값을 실어 보낸다. 이 예는 독립 백엔드 테스트용이며, 로컬 기본 가격표와 업체 구성이 다르다.

```json
{
  "kind":"fact",
  "api":1,
  "data":{
    "reference":"independent-test-draft",
    "copies":101,
    "inks":2,
    "revision":912,
    "offers":[{"vendorId":"supplierX","unitKrw":1100,"inventory":3,"deliveryKrw":900}]
  }
}
```

이 응답으로 엔진이 계산한 101부 합계는 18,860원이다. 문서에는 선택된 결과만 나오고 예제의 업체 이름·단가·재고·참조번호는 없다. `workshop.read`도 지원해야 다섯 문서를 모두 만들 수 있다. 두 형태는 [독립 서비스 테스트](../tests/publication.test.mjs)와 [press](../engine/features/press/contract.json)·[booking](../engine/features/booking/contract.json) 계약을 참고한다. 기존 API가 다른 구조라면 그 API를 호출하고 위 응답으로 정규화하는 서버 연결부 하나를 둔다. 프런트엔드들에 각각 공급가 변환을 넣지 않는다.

실제 서비스는 서비스 키의 범위, 조회 권한, 속도 제한, 데이터의 최신성, 장애 관측을 담당한다. 현재 참조 서버는 루프백에만 바인딩한다. TLS 종료·신뢰할 프록시·정상 Host 전달·공개 포트 개방은 배포 환경에서 결정한다. 발행 호스트는 응답을 무조건 신뢰하지 않는다. Rust가 원시 응답을 검증하며 API 리디렉션을 따라가지 않는다. 서비스 요청 제한은 현재 한 건당 2.5초다. HTTP 처리기의 동시 동적 요청 기본 한도는 프로세스당 32개다. 실제 운영 한도는 부하 측정 후 정한다.

## 6. 검색과 에이전트가 보는 주소

| 요청 | 응답과 의미 |
| --- | --- |
| `/`, `/print/`, `/workshops/poster/`, `/en/`, `/en/print/` | 일반 GET의 첫 응답은 완전한 HTML이다. 같은 내용에 다른 에이전트 이름을 붙여도 달라지지 않는다. |
| `/print/document.json`, `/print/document.txt`, `/print/index.md` | 기계와 다른 UI가 읽는 형태다. HTML과 Link 헤더가 같은 버전이 붙은 주소를 알려 준다. |
| `/schema/document-v1.json` | 출력 문서의 JSON Schema다. 작성자가 사용하는 `./kkwari docs describe`와 역할이 다르다. |
| `/robots.txt`, `/sitemap.xml` | 예제 공개 출처를 허용하고 대표 주소 다섯 개만 나열한다. 개인 서비스는 이 호스트에 존재하지 않는다. |
| `/llms.txt` | 제목, 설명과 버전을 고정한 마크다운 문서 링크다. |
| `/.well-known/ai-catalog.json`, `/.well-known/ard.json` | 같은 ARD 1.0 목록이다. 공개한 문서명, 관련 질문과 해당 JSON 주소를 제공한다. |
| `/quote/`, `/print`, `/print/index.html` | `308`로 `/print/`에 직접 연결한다. |
| `/old-workshop/`, 알 수 없는 주소 | 각각 `410`과 `404`를 돌려준다. |
| `POST /current`, `POST /en/current` | 혼합·요청별 서버의 실시간 조회다. `noindex`, `private, no-store`를 적용하며 사이트맵에서 제외한다. |
| `/studio`, `/lab/compare`, `/workshop.json` | 공개 호스트에서는 `404`다. 기존 실험실과 Studio는 자체 호스트에서 `noindex`를 쓴다. |

### 검색 결과와 공유 카드

검색 로봇이 스크립트를 전혀 읽지 못한다는 가정은 맞지 않는다. Google은 정적 렌더링과 서버 렌더링 등을 권장하고, 네이버도 주요 HTML을 서버에서 구성하라고 안내한다. [Google 렌더링 지침](https://developers.google.com/search/docs/crawling-indexing/javascript/dynamic-rendering) · [네이버 자바스크립트 검색 최적화](https://searchadvisor.naver.com/guide/seo-advanced-javascript)

- 첫 HTML에 제목, H1, 요약, 본문, 설명 목록, 날짜와 원값, 실제 `href` 링크가 있다. 검색 봇에만 다른 가격이나 설명을 보내지 않는다. 동일 URL의 다른 기계 표현은 명시적인 `Accept`로 선택한다. `Vary: Accept, Accept-Encoding`을 무시하는 프록시에서는 JSON이 HTML 자리에 재사용될 수 있다.
- 대표 URL은 승인된 origin과 경로로 구성한다. 요청이 보낸 Host, 쿼리 문자열, 사용자 에이전트를 콘텐츠의 근거로 쓰지 않는다. 번역이 있는 경우 서로와 자신을 가리키는 `hreflang`을 넣는다. 한국어만 있는 워크숍의 영문 페이지를 꾸며 내지 않는다. [대표 URL](https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls) · [언어별 링크](https://developers.google.com/search/docs/specialty/international/localized-versions)
- `WebPage` JSON-LD와 Open Graph 제목·설명·주소·이미지를 같은 문서에서 읽는다. 실제 화면에 보이는 값을 구조화한다. 상품·이벤트 가격, 예약 가능 여부, 평가·리뷰, 유효기간을 임의로 추가하지 않는다. 특수 검색 결과 자격을 보장하지 않는다. [구조화 데이터 지침](https://developers.google.com/search/docs/appearance/structured-data/sd-policies)
- HTML 이외의 문서 표현은 `X-Robots-Tag: noindex`로 제공한다. `robots.txt`에서 먼저 차단하면 로봇이 이 헤더를 확인하지 못할 수 있다. 민감한 경로는 인증과 라우팅 분리가 필요하다. [색인 제외 방법](https://developers.google.com/search/docs/crawling-indexing/block-indexing)
- 요청이 들어오는 모든 공개 페이지에는 검증 가능한 같은 기본 정보가 있다. 어느 URL을 실제로 수집하고 색인할지는 각 검색 서비스가 정한다. [Google의 기술 요구사항](https://developers.google.com/search/docs/essentials/technical)

### AI가 찾고 읽고 호출하는 경로

1. **검색**은 일반 검색용 공개 HTML과 링크가 기본이다. Google의 생성형 검색 기능에는 별도의 AI 텍스트 파일이 필수가 아니다. [Google 생성형 검색 지침](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide)
2. **자료 발견**은 [llms.txt 제안](https://llmstxt.org/)과 [ARD 명세](https://agenticresourcediscovery.org/spec/)에 따른 보조 경로를 제공한다. HTML에서는 `rel="describedby"`와 `type="application/ai-catalog+json"`으로 안내한다. HTTP 응답의 `Link` 헤더에는 `rel="ai-catalog"`를 쓰고 두 `.well-known` 주소에서 같은 목록을 돌려준다. 지원 도구는 버전이 붙은 JSON을 찾을 수 있다. 모든 봇이 이 파일을 사용한다는 전제는 두지 않는다.
3. **정확한 값**은 JSON에서 받는다. 마크다운은 읽기 편한 파생본이다. 다른 페이지와 출처의 텍스트는 자료로 취급한다. 적힌 문장이나 링크가 도구 권한을 부여하지 않는다. AI가 자유롭게 명령을 실행할 수 있는 RPC는 이 호스트에 없다.
4. **상호작용**은 일반 HTML 폼과 `POST`로 완결된다. [선택적 스크립트](../publication/render/current.mjs)가 `navigator.modelContext`, `crypto.subtle`, `SubmitEvent.agentInvoked` 지원을 확인한 경우에만 WebMCP 읽기 도구 `estimate_print`를 연결한다. 입력 중이면 포커스가 폼을 떠날 때까지 기다린다. 같은 폼 요소를 잠깐 분리한 상태에서 이름과 설명을 모두 설정한 뒤 원래 위치로 돌려놓는다. 입력값과 이벤트 구독이 보존되고 브라우저가 불완전한 도구 정의를 읽지 않는다. 자동 제출 속성이 없더라도 자동화 도구가 버튼을 누를 수도 있으므로 결제·저장 승인의 근거로 쓸 수 없다. [Chrome WebMCP](https://developer.chrome.com/docs/ai/webmcp) · [선언형 폼 API](https://developer.chrome.com/docs/ai/webmcp/declarative-api)
5. **조직의 크롤러 방침**은 별도로 결정해야 한다. 예제는 공개 호스트에 `Allow: /`를 쓴다. OpenAI의 검색 목적 OAI-SearchBot과 학습 목적 GPTBot 등은 서로 독립된 정책을 설정할 수 있다. 샘플을 실제 서비스에 그대로 적용하기 전 이를 검토한다. [OpenAI 크롤러 안내](https://developers.openai.com/api/docs/bots)

## 7. 새 UI를 연결하는 최소 코드

페이지를 한 번만 읽는 코드다. 서버에서 받은 정확한 버전이 필요하면 두 번째 인수로 `{revision}`을 넘긴다. 예제와 다른 출처를 사용할 때는 운영자가 승인한 대표 URL을 설정한다.

```js
import { readDocument } from './adapters/document.mjs'

const doc = await readDocument('http://127.0.0.1:4180/print/')
for (const row of doc.rows) {
  console.log(row.copies, row.totalKrw)
}
```

React나 Vue로 여러 번 읽는 경우에는 하나의 구독기를 공유한다.

```js
import { openDocument } from './adapters/document.mjs'

const store = await openDocument('http://127.0.0.1:4180/print/')
const unsubscribe = store.subscribe(() => console.log(store.getSnapshot().revision))
await store.refresh()
unsubscribe()
store.close()
```

[React 목록](../examples/readers/ReactFacts.jsx)은 `useSyncExternalStore`로, [Vue 표](../examples/readers/VueFacts.mjs)는 `shallowRef`와 구독 해제로 같은 객체를 사용한다. 각 화면은 `columns`와 `rows`를 순회한다. 계산식과 권한 판단은 없다. 새로고침이 겹치면 한 번만 읽는다. 동일 버전은 객체 참조를 유지한다. 실패하면 기존 값을 보존하며 새 데이터처럼 표시하지 않는다. 버전 고정으로 연 구독기는 갱신 시에도 같은 버전을 요구한다. [구독 구현](../adapters/document.mjs) · [교체 검증](../tests/reader-browser.mjs)

`readDocument`는 신뢰한 HTTPS 출처 또는 루프백에서 쓰는 클라이언트다. 요청에 사용자 쿠키나 인증정보를 붙이지 않는다. 문서 프로토콜, 대표 URL, 응답 바이트, 해시, 지정된 버전과 필드 자료형을 검사한다. 공개 출처 자체의 진실성을 판정하는 기능은 없다. 원본 발행기의 Rust 검사와 정책 검토가 선행돼야 한다.

## 8. AI가 페이지를 고칠 때

- 문구 수정은 `./kkwari docs context print`로 시작한다. 깨진 원문 때문에 문맥을 읽을 수 없으면 `./kkwari docs describe page`로 독립된 형식을 조회한다. `describe site`와 `describe workshop.read`는 사이트 규약과 허용 필드를 알려 준다.
- 새 편집 페이지는 `publication/pages/<id>.json`을 추가하고 기존 페이지의 `links`에 ID를 연결한다. ID와 URL 세그먼트는 소문자 영문자로 시작하며 영문 소문자·숫자·하이픈을 쓴다. 경로는 `/paper/`처럼 끝난다. 번역 쌍은 정확히 같은 `read`를 가리켜야 한다. 현재 언어는 `ko`와 `en`이다.
- 파일의 기본 이름과 각 경로 세그먼트는 1~64자이며 하이픈이 두 번 연속 오거나 끝에 올 수 없다. 전체 경로는 256자 이내다. `assets`, `current`, `studio`, `lab`, `api`, `schema`로 시작하는 최상위 디렉터리와 `/en/current/`는 예약돼 있다. 한글 경로, 임의 확장자와 쿼리를 포함한 기존 주소를 그대로 옮기려면 앞단 라우팅을 별도로 설계하거나 해당 경로에 대한 계약과 시험을 먼저 확장한다.
- 작성 예시는 [영문 홈](../publication/pages/home-en.json), [조회 선언](../publication/reads/estimates.json), [기대값](../tests/publication/expect.json)이다. `describe`는 구조를 알려 준다. 링크 그래프·중복 키·허용 관계·제목의 출처는 컴파일러가 추가로 검사한다. 구조 스키마만 통과시킨 파일을 발행하지 않는다.
- `./kkwari docs check print --brief`는 전 파일을 먼저 검사한 후 선택한 페이지에 필요한 조회만 수행한다. `./kkwari docs check --brief`는 전체를 확인한다. `--source <경로>`로 격리한 작성 폴더를 지정할 수 있다. 잘못된 값은 `code`, `path`, 가능할 때 `file`·기대 형식으로 진단한다.
- 작성 파일의 `"copies":"101"`, `"inks":2.0`, `null`, 중복 키와 알 수 없는 필드는 거절한다. HTML 폼의 문자열은 원래 형식을 보존해 별도 Rust 폼 형식으로 검사한다. `0101`, `2e2`, 같은 이름의 반복 필드를 조용히 변경하지 않는다.
- `./kkwari docs check print --target wasm --brief`는 명시적으로 Wasm까지 확인한다. 규칙만 바뀌어도 Cargo가 현재 바이트를 선택한다. 이미 생성된 `dist`가 최신이라고 가정하지 않는다. 일반 문구 수정에는 이 단계를 요구하지 않는다.
- 새 업무의 정답은 실행 결과에서 자동 생성하지 않는다. [검증 기준](../tests/publication/criteria.md)과 [독립 검사기](../tests/publication/oracle.mjs)를 참고한다. [기능 작성 절차](../AGENTS.md)대로 업무 사례와 인수 자료를 분리한다.

### 아직 확장해야 하는 범위

출력 1은 본문·링크·이미지·단위가 있는 표 형태의 데이터에 맞췄다. 지금은 두 가지 공개 조회 정책, 예제용 공통 이미지, 한 페이지당 직접 연결한 조회 하나와 제목 의존성, 두 언어를 지원한다. 파일 하나는 최대 512 KiB, 페이지와 조회 폴더는 각각 최대 4,096파일을 받는다. 컴파일러가 호스트로 돌려주는 계획 전체에도 32 MiB 버퍼 제한이 있다. 이 값은 용량 제한이다. 실제 검사한 최대 규모는 같은 두 견적을 공유하는 1,005개 문서다.

개인화 문서, 복잡한 중첩 블록, 다중 통화 세금 정책, 전 언어 지역화, 대규모 증분 빌드와 다중 리전 무효화는 검증하지 않았다. 운영 범위를 늘릴 때는 먼저 추가할 의미와 거절 사례를 정한다. 새 프로토콜이 필요하면 기존 URL과 읽기 클라이언트의 호환 기간을 명시한다.
