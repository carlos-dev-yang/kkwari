# 설치한 앱에서 제본 규칙 바꾸기

[English](booklet.md) · [프레임워크 안내](README.ko.md) · [원본 업무](../../examples/booklet/)

인쇄소가 제본기를 48쪽짜리에서 40쪽짜리로 바꿨습니다. 접수할 수 없는 작업은 거절하고 화면에는 마지막으로 유효했던 계획을 남겨야 합니다. 화면마다 새 기계의 한도를 따로 적지 않아도 되는지 확인합니다.

## 기존 업무를 앱으로 가져오기

[도구를 준비](README.ko.md#한-번만-준비하기)하고 저장소 루트에서 시작합니다. 아래 명령은 새 임시 폴더에 npm 앱을 만듭니다. 제본 업무는 설치 패키지에 들어 있지 않습니다. 인쇄소가 소유한 업무 폴더를 한 번 복사하고 같은 터미널에서 진행합니다.

```sh
npm run pack:framework
REPO="$PWD"
APP="$(mktemp -d)/print-shop"
mkdir -p "$APP/vendor"
cp "$REPO/dist/framework/kkwari-0.1.0.tgz" "$APP/vendor/"
cd "$APP"
npm init -y
npm install --save-dev --offline --ignore-scripts --no-audit ./vendor/kkwari-0.1.0.tgz
./node_modules/.bin/kkwari init
cp -R "$REPO/examples/booklet" engine/features/
./node_modules/.bin/kkwari context booklet --case reject
./node_modules/.bin/kkwari check booklet --brief
```

사례 2개, 대조 2회, 화면 검사 2회를 확인합니다. 종이 한 장에 네 쪽을 인쇄하므로 14쪽은 용지 네 장에 빈 두 쪽이 남습니다. 다른 사례는 기존 48쪽 한도를 검사합니다. 거절되면 직전 계획의 `plannedPages`, `sheets`, `blanks`가 유지됩니다. 첫 요청부터 거절되면 계획은 없습니다. CLI와 MCP는 `UNAVAILABLE`과 함께 `requested`, `capacity`, `reason`, `retryable`을 반환합니다. 쪽수를 수정하면 `booklet.plan`으로 다시 계획할 수 있습니다.

## 새 요구사항부터 명시하기

**임시 앱 `$APP` 아래에 복사한** `engine/features/booklet/cases/reject.json`만 다음 내용으로 교체합니다. 40쪽에는 열 장이 필요합니다. 그다음 41쪽을 거절해도 열 장이 표시되고 다시 계획할 수 있어야 합니다.

```json
{
  "name": "A binder rated for 40 pages keeps the last valid job",
  "scope": "public",
  "steps": [
    { "action": "booklet.plan", "input": { "pages": 40 } },
    { "action": "booklet.plan", "input": { "pages": 41 } }
  ],
  "expect": {
    "phases": ["blank", "planned", "declined"],
    "code": "UNAVAILABLE",
    "binderLimit": { "requested": 41, "capacity": 40, "reason": "CAPACITY_EXCEEDED", "retryable": false },
    "effects": [],
    "layout": { "plannedPages": 40, "sheets": 10, "blanks": 0 },
    "actions": ["booklet.plan"]
  }
}
```

```sh
./node_modules/.bin/kkwari check booklet --case reject --brief
```

종료 코드 1, `CASE_MISMATCH`, `$.expect.binderLimit`이 나와야 합니다. 이전 규칙이 두 번째 작업을 허용하기 때문입니다. 방금 작성한 기대값을 유지합니다. 성공이 나온다면 어느 폴더에서 어떤 규칙을 검사했는지 확인하세요.

## 한 줄 수정하고 검증하기

`engine/features/booklet/mod.rs`의 `const CAPACITY: u32 = 48;`을 `const CAPACITY: u32 = 40;`으로 바꿉니다. 입력 계약은 1~64쪽을 받아서 평가할 수 있습니다. 0쪽이나 65쪽을 입력하면 `OUT_OF_RANGE`를 반환하고 리비전은 유지됩니다. 기계의 처리 한도는 Rust에서 판단합니다. 요청 형식, 표시할 열과 동작은 그대로 유지합니다.

```sh
./node_modules/.bin/kkwari check booklet --brief
rustup target add wasm32-unknown-unknown
./node_modules/.bin/kkwari build --brief
```

업무 하나만 있는 이 앱은 네이티브 대조 2회, 빌드 시 네이티브와 Wasm 대조 합계 4회, 화면 검사 4회가 나옵니다. 화면에서 사용하려면 `state.booklet.actions`에서 받은 `booklet.plan` 동작에 `{ pages: 14 }`를 담아 제출합니다. 표시는 상태를 구독해 갱신합니다. 거절되더라도 직전 계획을 지우지 않습니다.

[설치본 소비자 시험](../../packages/kkwari/test/consumer.mjs)은 다른 두 업무와 함께 같은 정책을 변경합니다. 실패한 빌드가 이전 산출물을 보존하는지, 수정 후 공개 타입과 통신 규격 식별자는 그대로이고 Wasm만 바뀌는지 확인합니다.
