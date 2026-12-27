# Print Club 화면 검증

정적 공개 파일은 `index.html`, `style.css`, `app.mjs`, `ui.mjs`, `market.mjs`, `social.mjs`, `pulse.mjs`, `gallery.mjs`, `prints.webp`이다. `/`는 첫 파일을, 나머지는 루트의 같은 이름을 제공한다. `/kkwari/`는 설치본 빌드에서 실행에 필요한 파일만 제공한다. 이 문서는 공개하지 않는다. 작품 이미지는 기존 Folio 포스터 모음을 그대로 복사한 파일이다.

## 먼저 정한 판정 기준

- 실행 시 발급된 코드로만 입장한다. 잘못된 코드는 입력값을 지우고 다시 입력할 수 있다. 통신 오류는 재시도할 수 있어야 한다. 비밀번호와 세션 식별자는 URL, 화면 기록, 웹 저장소에 넣지 않는다.
- 입장 시 `/api/me`가 알려 준 계정과 Worker의 `app.actor`가 다르면 로그아웃 없이 앱을 닫고 새 문서에서 입장을 다시 확인한다. `mina`에서 `curator`로 바뀌었다면 진행자 버튼과 함께 `curator`가 표시되어야 한다. 표시 이름은 `app.actor`만 쓴다. 이름이나 입장 시 받은 세션 식별자가 없으면 열지 않는다.
- 로그아웃은 해당 문서가 입장할 때 받은 식별자를 `X-Kkwari-Session` 헤더에 넣어 한 번만 보낸다. 같은 이름으로 다시 입장해도 이전 문서에서 새 세션을 종료할 수 없어야 한다. 로그아웃 회신을 잃으면 ‘다시 시도’는 새로고침으로 로그인 상태만 확인한다.
- 빈 장바구니에서 블루 가든 한 장을 담으면 31,000원이다. 검토와 복귀는 업무 HTTP 요청을 만들지 않는다. 검토 중 다른 탭에서 두 장으로 바꾸면 56,000원으로 갱신되고 이전 주문 버튼은 쓸 수 없다. 확인되지 않은 쓰기를 다시 전송하지 않는다. 확정 후 주문 내역에서 해당 주문 한 건을 보고 취소할 수 있다.
- 게시한 글에 좋아요와 댓글을 달고 작성자만 삭제한다. 정렬, 실시간 새 글, 조회 실패로 작성 중인 입력을 잃지 않는다. 다른 사람의 글은 HTML로 실행되지 않는다.
- 활동 차트의 범위 전환과 일시정지·재개는 업무 동작으로 처리한다. 총액, 합계, 투표 비율, 선두, 마감 시간은 화면이 계산하지 않는다. 관객은 투표를 바꿀 수 있고 진행자는 타이머, 즉시 마감과 다음 회차를 조작한다.
- 한눈에 화면에서 네 업무가 동시에 동작한다. 다른 탭을 골라 원래 영역을 분리해도 진행 중인 업무가 이어진다. 돌아오면 최신 상태부터 그리고 추가 Worker를 열지 않는다. 권한 철회 시 모든 값, 입력, 이전 버튼의 핸들러를 지운다.
- 업무별로 채널이 끊어지면 다시 연결 중이라고, 채널은 열려 있지만 조회가 실패하면 갱신이 지연된다고 알린다. 두 경우 모두 표시할 행이 남아 있으면 마지막 수신 값임을 밝히고 차트의 초록색 점을 숨긴다. 해당 업무가 `online`으로 돌아오면 안내가 사라진다. 연결 표시로 동작 허용이나 쓰기 결과를 추정하지 않는다. 연결 정보가 없는 빌드도 기존 화면을 사용할 수 있다.

## 화면이 판단하는 범위

- 각 영역은 `app.flows[업무명].attach()`로 같은 앱에 연결한다. 영역을 닫을 때 `detach()`를 호출하면 그 화면이 보관한 동작은 만료된다. 이미 접수한 쓰기와 다른 화면은 계속 동작한다. 현재 행과 그때 허용된 `actions`로 버튼을 그린다. 투표할 수 있는 작품은 투표자에게만 제공되는 `canCast`로 구분한다. 확인창을 열었을 때의 값이 바뀌면 창을 닫는다.
- `recovery`는 앞서 보낸 쓰기의 결과를 확인하고 `refresh`는 현재 값을 다시 읽는다. 버튼에는 엔진이 발행한 함수를 연결한다. 화면에서 명령 이름을 해석하거나 쓰기를 다시 보내지 않는다. 저장 확인은 원래 제출의 `app.confirmed(receipt)`로 기다린다.
- 게시글 본문, 첨부 작품과 댓글은 같은 문서에서 메뉴를 바꿔도 유지한다. 입력할 때마다 새 초안으로 구분하므로 첨부만 변경하거나 본문을 수정했다가 되돌려도 앞선 제출의 성공으로 지워지지 않는다. 저장 안내도 해당 초안과 함께 유지하고 다시 편집할 때 지운다. 수정 없이 저장이 확인되면 해당 초안만 비운다. 최근 글 목록에서 사라진 글의 댓글 초안은 버린다.
- 구독을 떼면 입력란과 호출 함수를 정리한다. 로그인한 문서의 메모리에만 저장한 초안은 로그아웃이나 권한 상실 시 모두 지운다. 새 문서로 이전하지 않는다.

## 설치 전체와 실행 전용 검사

개발 저장소 루트에서 `npm run test:club`을 실행하면 임시 앱에 패키지를 설치해 빌드하고 Go 저장 결과와 대조한다. 브라우저별 결과의 `panelLifetime`은 보관한 주문 함수를 화면 분리 후 직접 호출해 전송과 저장이 없는지 검사한다. 같은 영역을 다시 붙인 뒤 이전 정리를 반복해도 새 화면은 유지되며, 새 주문은 회신 전에 화면을 떼어도 31,000원 한 건만 저장돼야 한다. `drafts`는 연속 제출, 편집한 초안, 늦은 성공, 두 번의 회신 유실과 권한 철회를 확인한다. `galleryRecovery`는 투표와 마감을 각각 한 번 보내고 회신과 자동 조회를 잃은 뒤 화면을 다시 붙여 같은 거래를 수동으로 조회하는지 검사한다.

이미 빌드한 같은 버전의 앱이 있으면 다음 명령으로 세 검사만 반복할 수 있다. `APP`은 `club`, `web/`, `dist/kkwari/`가 있는 디렉터리다.

```sh
node scripts/club/verify.mjs --app "$APP" --panels
```

선택 검사는 결과에 `"focus": "panels"`를 기록한다. 실행 전용 ZIP을 검증할 때는 `node scripts/club/verify.mjs --app "$APP"`을 사용한다. 이 명령은 주문, 권한, 실시간 연결과 복구 등 기존 인수 시나리오와 배포 파일을 검사하고 정해진 보고서 필드를 유지한다. 세 화면 검사와 설치 단계는 생략한다. 설치 전체, 선택 검사, `--together` 결과는 이 ZIP의 검증 보고서로 사용할 수 없다.

기본 브라우저는 Chromium이다. `KKWARI_BROWSERS=chromium,webkit`처럼 브라우저를 고를 수 있다. macOS에서 기본 Firefox가 시작되지 않으면 `node scripts/client/mac-firefox.mjs --club --app "$APP" --panels`로 세 검사를 격리한다.

## 화면만 다시 확인하기

개발 저장소 루트에서 Playwright Chromium으로 실행한다. 인수는 설치본으로 빌드한 `dist/kkwari/`와 `club` 실행 파일, 이 버전의 `web/`이 있는 앱 폴더다. 실행 중인 서버 주소나 운영 자료는 받지 않는다. 시험은 새 임시 저장 파일과 임의의 루프백 포트로 Go를 시작하고 종료한다. 사용자가 앱을 실행할 때 Playwright는 필요 없다.

```sh
node scripts/club/ui.mjs /path/to/built-club
```

`delayed`를 지원하는 설치본에서는 명령 끝에 `--disconnect`를 붙여 활동 조회만 차단한 동안 갱신 지연 안내와 차트를 확인한다. 이어서 macOS와 Linux에서 시험용 Go 자식 프로세스만 일시 정지하고 Worker가 연결 중단을 알릴 때까지 기다린다. 그 사이 로컬 검토와 복귀는 가능하고 확정은 불가능해야 한다. 화면을 바꾼 뒤 서버를 재개해 안내가 사라지는지 확인한다.

- 첫 활동 조회가 실패해도 다른 영역은 쓸 수 있고 재시도로 차트가 복구된다. 320px 폭에서 화면을 벗어나지 않는다.
- 키보드로 상품을 추가하면 갱신 후에도 같은 담기 버튼에 초점이 남는다. 같은 메뉴를 다시 눌러도 작성 중인 글은 사라지지 않는다. 장바구니가 바뀌면 열려 있던 비우기 확인창과 오래된 버튼이 폐기된다.
- 실제 게시와 자동 결과 확인이 성공한 뒤 두 회신을 버린다. 다시 게시할 수 없어야 한다. 수동 확인은 조회 한 번만 전송하고 해당 초안만 비운다. 확인 전에 편집한 다음 초안은 남아야 한다.
- 진행자가 1초를 입력하면 엔진의 거절을 표시한다. 입력을 바꾸고 Enter를 누르면 타이머를 설정할 수 있다.
- 로그아웃이 성공한 뒤 회신을 버린다. 입장 시 받은 식별자가 요청 헤더와 일치하고 화면에 노출되지 않아야 한다. ‘다시 시도’로 입장 화면에 돌아올 때까지 로그아웃은 한 번만 전송하며, 옆 탭에서 보관해 둔 버튼과 작성란도 사용할 수 없다.

주문 내역은 `market`이 현재 행에 제공한 최근 30건까지 표시한다. 전체 변경 사건을 재생하지 않는다.

## 브라우저 선택자

모두 `data-testid` 값이다. 중괄호 자리에 실제 행의 공개 ID를 넣는다. 업무 동작은 해당 시점의 컨트롤러가 허용해야 사용할 수 있다.

| 화면 | 선택자 |
| --- | --- |
| 입장 | `login-name` select에 `mina`, `jun`, `curator` 중 하나, `login-code`, `login-submit`, `login-error`, `actor`, `logout`, `startup-error`, `session-ended`, `retry` |
| 전환 | `nav-home`, `nav-market`, `nav-social`, `nav-pulse`, `nav-gallery`, `nav-orders` |
| 업무별 영역 | `market`, `social`, `pulse`, `gallery`. 각 영역의 `data-sequence`는 현재 공개 행의 sequence다. `{업무}-message`에 업무 안내가 나타난다. 연결 정보를 제공하면 영역의 `data-connection`은 `online`, `reconnecting`, `delayed` 중 하나이며 `{업무}-connection`에 연결 안내가 나타난다. |
| 가게 | `add-{sku}`, `cart-add-{sku}`, `cart-less-{sku}`, `cart-remove-{sku}`, `cart-units`, `cart-total`, `cart-clear`, `cart-clear-confirm`, `review`, `back`, `order`, `market-status` |
| 주문 내역 | `order-{orderNumber}`, `cancel-{orderNumber}`, `cancel-confirm` |
| 커뮤니티 | `post-body`, `post-sku`, `publish`, `sort-latest`, `sort-popular`, `post-{postId}`, `like-{postId}`, `replies-{postId}`, `comment-body-{postId}`, `comment-{postId}`, `delete-{postId}`, `delete-confirm`, `social-status`, `publish-note`, `comment-{postId}-note` |
| 라이브 | `chart`, `range-1`, `range-5`, `range-15`, `pause`, `resume`, `pulse-orders`, `pulse-revenue` |
| 투표 | `cast-{sku}`, `votes-{sku}`, `vote-total`, `vote-round`, `timer-seconds`, `timer`, `finish`, `next`, `gallery-status`, `gallery-audit` |
