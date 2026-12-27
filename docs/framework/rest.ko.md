# 기존 공개 JSON API 연결하기

[English](rest.md) · [프레임워크 안내](README.ko.md) · [종이 재고 예제 앱](../../examples/rest/)

종이 카탈로그가 기존 GET API로 재고 50장과 주문용으로 확보해 둔 8장을 돌려줍니다. [재고 업무](../../examples/rest/stock/mod.rs)가 품목과 수량을 확인한 뒤 주문 가능 수량 42장을 공개합니다. 화면에서는 종이 이름을 보내고 결과만 표시합니다. 서버의 경로와 응답 형식은 그대로 둡니다.

## 저장소 밖에서 예제 실행하기

[설치 준비](README.ko.md)를 마치고 전체 개발 저장소에서 `npm run pack:framework`로 패키지 파일을 만드세요. 이미 패키지 파일이 있다면 아래 `ARCHIVE`에 해당 절대 경로를 넣으면 됩니다. `examples/rest`가 있는 소스 루트에서 시작합니다. 예제 사본만 바뀝니다.

```sh
ARCHIVE="$PWD/dist/framework/kkwari-0.4.0.tgz"
APP="$(mktemp -d)/paper-inventory"
cp -R examples/rest "$APP"
mkdir -p "$APP/vendor"
cp "$ARCHIVE" "$APP/vendor/"
cd "$APP"
npm install --save-dev --offline --ignore-scripts --no-audit ./vendor/kkwari-0.4.0.tgz
./node_modules/.bin/kkwari init
mv stock engine/features/
mv reads.json engine/
./node_modules/.bin/kkwari context stock --case read
npm run check
rustup target add wasm32-unknown-unknown
npm run build
npm start
```

출력된 로컬 주소를 열고 첫 품목과 Vellum, Kraft를 차례로 조회하세요. **42장**, **0장**, 재고 오류 안내가 나옵니다. Kraft는 재고 5장 중 6장을 확보했다는 모순된 응답을 보내므로 이전 수량도 사라져야 합니다. 네트워크를 보면 품목명에 `+`, `&`, `#`이 있어도 `q` 값 하나로 인코딩됩니다.

`npm run check`는 화면과 서버 없이 3개 사례를 네이티브에서 9회 대조합니다. 빌드에서는 네이티브와 Wasm으로 18회 대조합니다. 둘 다 [업무의 시험 응답](../../examples/rest/stock/fixture.json)을 사용합니다. [실제 카탈로그](../../examples/rest/catalog.mjs)와의 HTTP 연결은 브라우저에서 확인합니다.

## 요청과 응답의 필드 연결하기

앱의 Cargo 설정 옆에 `engine/reads.json`을 만듭니다. 예제의 [설정 전체](../../examples/rest/reads.json)는 다음과 같습니다.

```json
{
  "version": 1,
  "routes": [{
    "module": "stock",
    "action": "inventory.lookup",
    "path": "/catalog/paper.json",
    "query": {"term":"q", "includeHeld":"include_held", "limit":"limit"},
    "reply": {"title":"item.name", "onHand":"item.on_hand", "held":"item.on_hold"}
  }]
}
```

Vellum을 선택하면 `GET /catalog/paper.json?include_held=true&limit=1&q=Vellum` 요청이 나갑니다. 서버는 기존 JSON을 보냅니다.

```json
{"item":{"name":"Vellum","on_hand":7,"on_hold":7},"warehouse":"Seoul"}
```

| 설정 | CLI가 검사하는 내용 |
| --- | --- |
| `module`과 `action` | 해당 모듈이 소유하고 추가 권한이 필요 없는 공개 `read` 명령이어야 합니다. 한 명령은 한 번만 연결합니다. 명령의 접두어와 모듈명은 달라도 됩니다. `engine/host.json`에 선언한 모듈은 세션 규격을 사용합니다. |
| `path` | `/`로 시작하는 같은 출처의 고정 경로로 최대 256자입니다. 각 구간에 영문자, 숫자, `_`, `-`를 쓰고 `paper.json`처럼 단어 사이에 점을 넣을 수 있습니다. 맨 끝의 슬래시 하나는 그대로 보존합니다. 경로 변수, 퍼센트 인코딩, 쿼리, 프래그먼트, 인증 정보와 콜백은 받지 않습니다. |
| `query` | **Rust가 요청하는 필드 전체**를 서로 다른 쿼리 이름에 연결합니다. 이름에는 영문자, 숫자, 밑줄, 하이픈을 1~64자 사용합니다. 필드가 없으면 `{}`를 씁니다. Rust가 선택 필드를 생략하면 전송하지 않습니다. Worker가 각 값을 한 번씩 URL 인코딩합니다. |
| `reply` | Rust 응답의 최상위 필드마다 겹치지 않는 JSON 객체 경로를 지정합니다. 쿼리 이름과 같은 규칙을 따르는 키를 점으로 연결하세요. 응답 필드가 하나일 때 `"$"`로 본문 전체를 받을 수 있습니다. 배열을 포함한 하위 값도 선언한 타입에 맞아야 합니다. |

[계약](../../examples/rest/stock/contract.json)을 보면 화면이 주는 입력은 `{ title: 'Vellum' }`입니다. 실제 요청의 `term`, `includeHeld`, `limit`는 Rust가 만듭니다. `query.term`을 `query.title`로 잘못 적으면 `kkwari check stock --brief`가 사례를 실행하기 전에 실패합니다. 전체 검사와 빌드에서는 모든 모듈의 연결을 확인합니다. 서버 쪽 필드명을 잘못 적은 경우는 실제 HTTP 시험이 필요합니다.

Rust가 UTF-8 원본을 먼저 해석합니다. 사용하지 않는 필드라도 중복 키, 소수점이 들어간 숫자 표기와 안전한 정수 범위를 넘는 값은 거부합니다. Worker는 `warehouse`처럼 선택하지 않은 속성을 제외합니다. 선택한 값은 필수 필드와 범위를 포함해 Rust의 기존 응답 검사를 거칩니다. 선택 필드의 누락과 명시적인 `null`은 구분합니다. 계산·비교·거절 같은 업무 규칙은 `mod.rs`에 둡니다.

## 실행 경로 선택하기

- 모든 공개 조회를 연결했으면 [예제 화면](../../examples/rest/app.mjs)처럼 `startKkwari()`를 사용합니다. 컴파일한 경로를 화면에서 바꿀 수 없습니다.
- `build --brief`가 `requiresEndpoint: true`를 반환하면 `startKkwari({ endpoint: '/api/effect' })`를 사용합니다. 별도 연결이 없는 공개 조회는 기존 JSON POST로 보냅니다. 연결한 공개 조회는 계속 GET을 사용합니다.
- 로그인한 업무는 `engine/host.json`에 설정합니다. 같은 앱에서도 공개 GET은 쿠키, 세션 헤더나 참조 주소를 보내지 않습니다. 상태를 변경하지 않는 공개 API만 사용하세요. URL이 로그에 남을 수 있으므로 민감한 값을 쿼리에 넣지 마세요.

Worker는 120 KiB 이내의 HTTP 200 JSON을 받고 최대 5초 동안 요청을 기다립니다. 리다이렉트는 따르지 않습니다. 401 또는 403을 받으면 모든 업무를 종료합니다. 그 밖의 HTTP 실패는 `TRANSPORT`, 성공 상태의 잘못된 응답은 `INVALID_RESPONSE`로 전달합니다. 다음 행동은 업무가 결정합니다. 경로를 바꾼 뒤에는 Wasm 지문이 같아도 생성 폴더 전체를 함께 배포하세요.

전체 개발 저장소에서 `npm run test:framework`로 설정 오류와 이전 빌드 보존을 확인할 수 있습니다. 브라우저 준비 후 `npm run test:framework:web`을 실행하면 실제 예제 화면과 별도 HTTP 서버에서 한 앱의 공개 GET·공개 POST·로그인 업무까지 대조합니다. 세 브라우저의 REST 검사는 `KKWARI_BROWSERS=chromium,firefox,webkit npm run test:framework:web`으로 실행합니다.
