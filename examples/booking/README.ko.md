# 두 패널에서 회의 좌석 확정하기

[English](README.md) · [예제 목록](../README.ko.md)

승인을 보류한 채 요청 패널을 닫으면 그 승인은 만료됩니다. 접수 패널에서는 같은 두 자리를 계속 확정할 수 있습니다. 두 패널은 이 문서에서 앱 하나를 공유합니다. 상태는 메모리에만 남아 새로고침하면 사라집니다. 서버에 실제 좌석을 예약하지 않습니다.

## 저장소 밖에서 실행하기

Node.js 24 이상, npm, 안정판 Rust, Cargo, rustup, 네이티브 링커, Python 3을 준비하고 저장소 루트에서 시작하세요. 첫 빌드에서는 Rust 의존성을 내려받을 수 있습니다.

```sh
npm run pack:framework
rustup target add wasm32-unknown-unknown
repo="$PWD"
app="$(mktemp -d)"
cd "$app" && printf '{"name":"booking","private":true}\n' > package.json
npm install --ignore-scripts --save-dev "$repo/dist/framework/kkwari-0.1.0.tgz"
./node_modules/.bin/kkwari init
cp -R "$repo/examples/booking/seats" engine/features/
./node_modules/.bin/kkwari context seats --case confirm --view
./node_modules/.bin/kkwari check seats --case confirm --brief
./node_modules/.bin/kkwari build --brief
cp "$repo/examples/booking/index.html" "$repo/examples/booking/app.mjs" dist/
python3 -m http.server 8080 --bind 127.0.0.1 --directory dist
```

[로컬 페이지](http://127.0.0.1:8080/)를 여세요. Python은 `dist/`의 정적 파일만 제공합니다. 페이지가 열리고 **Review** 버튼이 활성화되면 네트워크를 끊어도 아래 과정을 진행할 수 있습니다. 좌석 정보는 이 탭의 메모리에만 남습니다. 새로고침하려면 파일을 다시 읽을 수 있도록 연결을 복구하세요. 실습을 마치면 Ctrl+C로 종료합니다.

1. **Review**를 누르면 두 패널 모두 `2 under review`를 표시합니다.
2. 요청 패널(Request)에서 **Hold approval**을 누르고 **Close**로 닫습니다. **Deliver held approval**을 누르면 저장해 둔 함수가 `STALE_VIEW`로 거부됩니다. 접수 패널(Desk)의 두 자리는 여전히 검토 중입니다.
3. 접수 패널에서 **Confirm**을 눌러 `2 confirmed`를 확인한 뒤 닫습니다. 두 패널을 **Reopen**으로 다시 열면 처음부터 두 자리 모두 확정된 상태이고 다시 확정할 수 없습니다.

[화면 코드](app.mjs)는 패널마다 `app.flows.seats.attach()`를 한 번 호출합니다. 승인을 보류하면 요청 패널에 표시한 함수를 그대로 보관합니다. `detach()`를 호출하면 그 함수가 만료되고 앱에는 업무 결과가 남습니다.

새로고침한 뒤 이번에는 승인을 보류한 상태에서 요청 패널을 열어 두고 다른 좌석 수로 다시 검토하세요. 이전 승인으로는 바뀐 좌석 수를 확정할 수 없어 `STALE_VIEW`가 반환됩니다.

## 브라우저 없이 정원 바꾸기

[계약](seats/contract.json)은 1~8석을 검토할 수 있게 하고 [회의실 규칙](seats/mod.rs)은 최대 네 자리까지 허용합니다. 임시 앱의 `engine/features/seats/`에서 [정원 사례](seats/cases/capacity.json)를 먼저 수정하세요. 세 자리는 수락하고 네 자리는 거부하며 직전 세 자리를 계속 검토하도록 기대값을 적습니다. 규칙을 고치기 전후에 아래 명령을 실행하세요. 기존 규칙에서는 `$.steps[1].reject`가 처음 어긋납니다.

```sh
./node_modules/.bin/kkwari context seats --case capacity
./node_modules/.bin/kkwari check seats --case capacity --brief
```
