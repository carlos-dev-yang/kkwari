# Print Club · kkwari 0.4.0

[English](README.md) · [업무 모듈](workflows/README.md) · [Go 검사](server/acceptance.md)

브라우저 Worker 하나에서 인쇄물 가게, 커뮤니티, 차트와 투표를 실행합니다. Rust가 클라이언트 업무를 판단하고 Go가 권한을 확인한 뒤 이 컴퓨터에 저장합니다. 작품 여섯 점은 CSS로 표현했습니다. 실제 결제는 없습니다.

**미게시 소스 예제입니다.** 자체 코드와 안내서에는 [MIT 라이선스](LICENSE)를 적용합니다. [제3자 자료 검토](THIRD_PARTY.md)와 프로젝트의 외부 배포 승인은 아직 남아 있습니다.

## 같은 버전의 프레임워크로 실행하기

신뢰할 수 있는 경로로 받은 해시와 ZIP 두 개를 대조합니다. 커밋 `@COMMIT@`의 이 앱과 `kkwari-0.4.0-source-candidate.zip`을 같은 상위 폴더에 풉니다. 두 README의 커밋이 일치하는지 확인합니다. `kkwari-0.4.0-club-source/`에서 시작합니다. npm 패키지는 프레임워크 ZIP으로 만듭니다. 앱 ZIP에는 패키지와 잠금 파일이 없습니다.

macOS 또는 Linux에서 Node.js 24 이상, npm, 안정판 Rust와 Cargo, rustup, 네이티브 링커, Go 1.23 이상을 준비합니다. npm 캐시가 비어 있어도 로컬 패키지로 설치할 수 있습니다. Wasm 대상 설치와 Rust·Go 첫 빌드에는 인터넷 연결이 필요할 수 있습니다.

```sh
@RUN@
```

출력된 `url`을 엽니다. `mina`를 선택하고 **입장 코드**에 `codes.mina` 값을 넣은 뒤 **입장하기**를 누릅니다. 터미널에 나온 코드와 저장 파일 `club.json`은 비공개로 보관하세요. Ctrl+C로 서버를 종료합니다. 재시작하면 주소와 코드는 새로 발급되고 저장 자료는 유지됩니다.

## 검토 중 주문 금액 바꾸기

1. **블루 가든**의 **+**를 눌러 한 장을 담고 **주문 검토**를 선택합니다. 배송비를 포함해 31,000원입니다.
2. 같은 프로필의 다른 탭을 열어 한 장 더 담습니다. 첫 탭의 이전 확정 버튼이 사라집니다. 무료 배송이 적용된 56,000원을 다시 검토하고 **주문 확정**을 한 번 누릅니다. **주문 내역**에서 한 건이 보이는지 확인합니다.
3. 다른 프로필에서는 `jun`으로 입장합니다. **게시하기**로 글을 올리고 **투표**에 참여합니다. 다른 창에서도 바뀐 값이 보입니다. 장바구니와 투표는 WebSocket으로, 커뮤니티와 차트는 SSE로 알림을 받습니다. 투표 마감은 `curator`만 할 수 있습니다.

## 화면 없이 규칙 하나 고치기

첫 검사나 빌드 때 `workflows/`를 `engine/features/`에, `host.json`을 `engine/host.json`에 복사합니다. 이후에는 복사본을 수정합니다. 먼저 `engine/features/market/cases/review.json`에 기대값을 적고 `mod.rs`를 바꿉니다. Go 서버나 브라우저 없이 `./node_modules/.bin/kkwari check market --case review --brief`로 확인합니다. 화면에 반영하려면 `npm run build` 후 서버를 재시작합니다.
