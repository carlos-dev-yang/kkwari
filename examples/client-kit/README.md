# kkwari 브라우저 예제

압축을 푼 `kkwari` 폴더에서 아래 명령을 실행한다. 같은 운영체제와 CPU용 Go 실행 파일이 들어 있다. 실행에 Node, Rust, Go 개발 도구가 필요하지 않다.

```sh
./folio -site site -db store.json -port 4710
```

[프린트 주문](http://127.0.0.1:4710/room)에서 블루 가든을 한 장 담으면 31,000원, 두 장이면 56,000원이 된다. 같은 계정의 [기본 스토어](http://127.0.0.1:4710/shop)를 열어 한쪽에서 수량을 바꾸고 다른 쪽의 표시를 확인한다. [다른 계정](http://127.0.0.1:4711/shop)의 카트는 따로 유지된다. 끝낼 때는 터미널에서 Ctrl+C를 누른다. 포트가 겹치면 연속한 포트 다섯 개를 비울 수 있는 다른 시작 번호를 쓴다.

두 장을 담은 뒤 프린트 주문에서 **주문 검토**를 누른다. 기본 스토어에서 한 장을 빼면 첫 탭의 합계가 31,000원으로 바뀌고 다시 검토하라는 안내가 나온다. 검토를 다시 연 뒤 마지막 한 장도 빼면 “장바구니가 비었습니다.”라는 안내가 나오고 검토 버튼을 사용할 수 없다. 이 과정에서는 주문을 전송하지 않는다.

`site/room.html`, `site/assets/order.mjs`, `site/assets/order.css`만 바꾸고 Go를 다시 실행한 뒤 새로고침하면 된다. 직접 추가한 파일은 `site/files.json`의 목록에 있는 것만 제공한다. 화면 스크립트와 스타일은 `site/assets/`, 이미지는 `site/media/`에 둔다. 서버는 파일을 시작할 때 읽는다.

## 화면 연결

합계만 읽는 화면을 확인하려면 예제 폴더를 복사한 뒤 `site/assets/order.mjs`의 내용을 아래 코드로 교체한다. Go를 다시 실행하고 `/room`에서 ‘스토어 열기’를 누른다. 새 탭에서 상품을 담으면 첫 탭에 배송비를 포함한 합계가 나타난다. 새 HTML 요소를 미리 만들 필요는 없다.

```js
import { startKkwari, readers } from './kkwari.js'

const main = document.createElement('main')
const line = document.createElement('output')
line.setAttribute('aria-label', '장바구니 합계')
main.append('장바구니 합계 ', line)
document.querySelector('main')?.replaceWith(main)
try {
  const app = await startKkwari('shop', {
    observe(event) {
      if (event.type === 'terminal') {
        line.value = ''
        main.replaceChildren('연결이 종료되었습니다.')
      }
    },
  })
  const { shop } = readers(app.controller)
  const detach = shop.totalKrw.watch((value) => {
    line.value = value === undefined ? '' : value.toLocaleString('ko-KR') + '원'
  })
  window.addEventListener('pagehide', () => {
    detach()
    line.value = ''
  }, { once: true })
} catch {
  main.replaceChildren('연결하지 못했습니다. 새로고침해 주세요.')
}
```

- 시작 코드는 문서에서 한 번만 실행한다. 여러 화면은 `app.controller`를 공유한다. `detach()`로 한 화면만 분리할 수 있다. `app.close()`는 문서의 전체 작업을 종료한다. 화면을 바꿀 때는 호출하지 않는다.
- 페이지를 떠나거나 접근 권한이 철회되면 기본 주문 화면은 구독을 해제하고 이전 금액, 상품 목록과 클릭 동작을 지운다. 이전 검토의 버튼 함수를 보관했다가 호출해도 새 주문을 보내지 않는다.
- `shop.totalKrw.getSnapshot()`은 메모리의 현재 값만 동기로 읽는다. 표시용 필드와 버튼을 조합할 때는 `shop.view` 한 번으로 같은 시점의 값을 얻는다. `frame.mutate.review?.()`와 `frame.mutate.back?.()`은 네트워크 없이 Worker에서 실행하고 Promise를 반환한다. 유효한 버튼의 함수를 해당 시점에 연결한다.
- `frame.mutate.order`는 서버 저장을 요청한다. 주문 결과는 개별 반환값으로 확인하고, 다음 화면은 계속 구독에서 그린다. 응답이 유실된 경우 예제의 `confirmed`와 `guidance`를 따른다. 저장을 임의로 반복하지 않는다. 늦은 비동기 표시에는 `watchLatest`를 사용한다.
- `startKkwari('room')`은 주문·실시간 차트·피드를 함께 연다. `shop`, `live`, `feed`, `vote`, `shared`, `host`, `wall`은 개별 업무를 연다. `{ transport: 'sse' }`로 전송을 고를 수 있다. 서버의 계정 권한을 따라야 한다.
- 배포본에는 타입 선언이 포함된다. TypeScript 5.9.3로 `tsc -p .`를 실행하면 이 예제를 검사한다. `kkwari.js`는 같은 빌드의 JS 조각, Worker, Wasm과 Go API를 사용한다. 파일 하나만 다른 사이트로 옮기거나 임의의 REST API로 주소를 바꾸는 방식은 지원하지 않는다.

이 예제는 로컬 시험용이다. 포트별로 고정 계정을 사용한다. 주문·게시·투표는 이 폴더의 Go 저장소에 남으며 실제 결제나 배송은 없다. 운영 로그인, 개인정보 관리, 다중 서버 DB, 외부 공개와 제3자 자료의 권리 확인은 별도다. 실제 고객 데이터나 운영용 비밀을 넣지 않는다.
