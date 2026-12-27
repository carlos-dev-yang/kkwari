# Print Club

[English](README.md)

인쇄물 가게, 커뮤니티, 실시간 차트와 작품 투표를 한 탭에서 체험합니다. Worker 하나가 kkwari 업무 네 개를 실행합니다. Go 서버는 권한을 확인하고 변경을 로컬에 저장합니다. 실제 결제는 없습니다.

## 독립 ZIP으로 시작하기

macOS 또는 Linux에 Node.js 24 이상, npm, 최신 안정판 Rust, Cargo, rustup, 네이티브 링커, Go 1.23 이상을 준비합니다. `rustup target add wasm32-unknown-unknown`으로 Wasm 대상을 한 번 설치합니다.

개발 저장소 없이 ZIP만 풀면 됩니다. `package.json`, `package-lock.json`, `vendor/kkwari-0.4.0.tgz`가 있는 쓰기 가능한 앱 폴더에서 실행합니다. npm 캐시가 비어 있어도 동봉한 패키지로 설치됩니다. Rust 대상 설치와 첫 Cargo·Go 빌드에는 인터넷 연결이 필요할 수 있습니다.

```sh
npm ci --offline --ignore-scripts --no-audit --no-fund
npm test
npm run build
npm run server
npm start
```

`npm test`는 로컬 사례를 검사하고 빌드 때는 Wasm도 대조합니다.

터미널을 열어 둔 채 출력된 `url`에 접속합니다. `mina`를 고르고 **입장 코드**에 `codes.mina` 값을 넣어 **입장하기**를 누릅니다. 다른 브라우저나 별도 프로필에서는 `jun`과 `codes.jun`으로 입장합니다. 같은 프로필의 일반 탭끼리는 로그인을 공유합니다. 코드는 공개하지 마세요.

## 두 브라우저로 체험하기

세 계정 모두 주문, 글쓰기, 활동 조회와 투표 관람이 가능합니다. 빈 장바구니와 투표가 열린 회차에서 시작합니다.

1. **금액 검토.** `mina`로 **블루 가든**의 `+`를 누르고 **주문 검토**를 선택합니다. 배송비 3,000원을 포함해 31,000원입니다. `mina`의 새 탭에서 같은 주소를 열어 한 장 더 담으면 첫 탭의 이전 확정 버튼이 사라집니다. 무료 배송이 적용된 56,000원을 다시 검토합니다.
2. **주문과 취소.** **돌아가기**를 누르면 서버 요청 없이 장바구니로 돌아옵니다. 다시 검토하고 **주문 확정**을 한 번 누릅니다. 처리 여부가 불분명하면 **결과 확인**이 나타날 때 누릅니다. 접수 60초 후 인쇄가 시작됩니다. 그 전에 **주문 내역 → 주문 취소 → 취소 확정**을 선택하면 재고가 복구됩니다.
3. **커뮤니티와 차트.** `mina`가 **한눈에**에서 글을 쓰고 **게시하기**를 누릅니다. `jun`이 좋아요와 댓글을 남기면 새로고침 없이 양쪽에 반영됩니다. **라이브**에서 차트를 일시정지하고 다른 브라우저에서 글을 더 쓴 뒤 재개합니다.
4. **작품 투표.** **투표**에서 `mina`와 `jun`이 한 표씩 행사합니다. 작품을 바꿔도 참여자는 두 명입니다. `jun`이 **로그아웃**한 뒤 `curator`로 입장합니다. **타이머 시작**(5~600초), **즉시 마감**, **다음 회차**는 진행자 전용입니다. 진행자는 투표할 수 없습니다.

커뮤니티와 차트는 SSE로, 장바구니와 투표는 WebSocket으로 변경 알림을 받습니다. 다시 연결 중에는 마지막으로 받은 값이 표시됩니다.

## 재시작과 수정

Ctrl+C로 종료한 뒤 같은 폴더에서 `npm start`를 실행하고 새 주소와 코드를 사용합니다. `club.json`에 장바구니, 주문, 게시글과 투표 상태가 남으므로 이 파일은 비공개로 보관하세요. 로그인 세션과 요청 수는 초기화됩니다. 화면은 계정별 최근 주문 30건, 최신 글 24개와 글별 최근 댓글 4개까지 보여 줍니다.

- ZIP에는 `engine/`이 없습니다. 첫 `npm test` 또는 `npm run build` 실행 시 `workflows/`를 `engine/features/`로, `host.json`을 `engine/host.json`으로 복사합니다. 이후 복사본을 수정합니다. [장바구니 예제](workflows/README.md)는 `engine/features/market/cases/review.json`에 기대값을 먼저 적고 `mod.rs`를 바꿉니다. `./node_modules/.bin/kkwari check market --case review --brief`로 확인한 뒤 `npm test`와 `npm run build`를 실행합니다.
- 화면은 `web/`에서 수정합니다. [Go 서버](server/acceptance.md)를 고치면 `(cd server && go test ./...)`와 `npm run server`를 실행합니다. 시작할 때 웹 파일을 읽으므로 수정 후 서버를 재시작합니다.

## 프레임워크 개발 저장소에서 실행하는 경우

개발 저장소에는 앱의 잠금 파일과 tarball이 없습니다. 저장소 루트에서 `npm run pack:framework`에 이어 `node scripts/club/isolated.mjs`를 실행합니다. 출력의 `location`에 표시된 빌드 폴더에서 `npm start`를 실행합니다.
