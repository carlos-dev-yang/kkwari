# kkwari 0.2 검토 중 발견한 문제와 대조군

[통합 결과](../../docs/client/kkwari-release.ko.md) · [브라우저 실험 절차](../../tests/client/platform/README.ko.md) · [고정한 빌드의 관측 원본](../client-current/)

이 폴더는 **개발 중의 실패와 별도 실험**을 보존한다. 통합 검사에서 성공한 기록을 넣는 `client-current`와 구분한다. 기본 설정의 문제를 파악하기 위해 실패한 관측도 그대로 열어 볼 수 있게 했다. 기기의 절전·디스플레이 설정은 변경하지 않았다.

## 브라우저 키트에서 Firefox 오류가 보인 이유

첫 통합본 `782673b`의 [키트 검사](../../tests/client/kit.mjs)는 주문 요약을 떠날 때 이전 버튼과 값이 지워지는지 보려고 같은 서버의 `/layers.svg`를 직접 연다. Firefox 153.0은 이 이미지 문서에 기본 파비콘을 요청했다. 해당 주소에 자산이 없고 이미지 정책에도 없어서 CSP 오류가 발생했다. 저장 여부와 무관하게 콘솔 오류가 있으면 전체 검사가 실패한다.

동일한 브라우저와 사이트에서 Go 실행 파일만 바꿨다. [수정 전](before-favicon.json)에는 SVG 단독·스토어에서 SVG로 이동·복합 화면에서 SVG로 이동한 세 경우에 모두 차단이 기록됐다. 스토어와 복합 화면 자체는 오류가 없었다. [수정 후](after-favicon.json)에는 다섯 경우 모두 오류가 없었다. 관찰한 메시지 앞부분만 보존했고 임시 주소는 `localhost`로 통일했다.

[자산 처리](../../backend/folio/assets.go)는 `/favicon.ico`에 같은 SVG와 MIME 타입, ETag를 반환한다. 아이콘을 단독 문서로 열 때 스크립트와 Worker의 실행을 허용하지 않는다. 기존 UI와 Worker 정책은 변경하지 않았다. [회귀 검사](../../backend/folio/assets_test.go)는 GET·HEAD, 조건부 재검증, 쓰기 거부, 아이콘 없는 배포를 나누어 확인한다.

## 64번째 이동이 멈춘 위치

첫 [빈 문서 검사](782673b-nav-empty.json)에서 64번째 이동이 8초를 넘겼다. `870531e`에서 다른 검사와 분리해 [빈 문서](870531e-nav-empty.json), [정적 이미지](870531e-nav-static.json), [스토어 새 탭](870531e-nav-tabs.json)을 다시 실행해도 63회 뒤 멈췄다. 모두 해당 시도에서 `about:blank`에 머물렀고 요청은 0건이었다. 별도로 확인한 Go는 HTTP 200을 반환했다. [같은 탭 새로고침](870531e-nav-repeat.json)은 90회를 마쳤다.

[앱 없이 180ms씩 쉬는 대조](noapp-paced.json)도 64번째에 멈췄다. [시작 전에 한 탭을 열어 둔 경우](noapp-pinned.json)에는 그 탭을 더하면 합계 64번째였다. 이 두 파일은 창 설정을 기록하는 필드가 생기기 전의 기본 설정 진단이다.

| 같은 macOS, Playwright 1.62.1, WebKit 26.5 | 완료 / 목표 | 관측한 스레드 수의 최댓값 |
| --- | ---: | ---: |
| [앱과 Go 없는 기본 실행](noapp-plain.json) | 63 / 90 | [73](noapp-plain-samples.json) |
| [같은 동작에서 시험 프로세스의 창 애니메이션만 끔](noapp-process.json) | 90 / 90 | [14](noapp-process-samples.json) |
| [실제 스토어, 기본 실행](shop-defaults.json) | 63 / 90 | [74](shop-defaults-samples.json) |
| [실제 스토어, 같은 창 옵션 적용](shop-isolated.json) | 90 / 90 | [14](shop-isolated-samples.json) |

`*-samples.json`의 `data`는 시작 후 초와 Playwright 브라우저 프로세스의 스레드 수를 짝지은 배열이다. Node가 실행한 자식 중 이번 Playwright 실행 파일만 골라 `ps -M`의 헤더를 뺀 줄 수를 세고 약 0.4초씩 쉬었다. 관측 시점 사이의 최댓값은 알 수 없다.

별도 기본 설정 실행에서는 마지막 진행 표시가 60회였고 브라우저 문맥 종료도 끝나지 않았다. [1초 표본](window-sample.json)에서 69개 스레드 중 65개에 AppKit의 `NSAnimation _runBlocking` 호출이 있었다. 이 실행은 시험 프로세스를 직접 종료했고 마지막 페이지 번호를 추정하지 않았다. 전체 기기 경로나 메모리 자료는 동봉하지 않는다. 이제 실패 시 최초 진단을 먼저 기록하고 개별 탭의 응답을 기다리지 않고 시험 브라우저와 임시 Go를 종료한다.

[Playwright 공개 이슈 #42385](https://github.com/microsoft/playwright/issues/42385)에는 디스플레이가 잠들 때의 비슷한 현상과 창 애니메이션 대기가 보고돼 있다. 이 기기의 디스플레이 상태와 운영체제 내부 원인까지 확인한 것은 아니다. 위 비교를 근거로 **macOS Playwright의 반복 새 창 검사에만** 프로세스 인수를 적용했다. 일반 브라우저 검사는 그대로다. 원래 조건으로 재현하려면 `node tests/client/navigation.mjs webkit tabs --system-windows`를 실행한다. 설정을 바꾼 실행과 별개로 macOS 시스템의 [WKWebView](../client-current/system-tabs.json)로 실제 스토어를 90회 열고 닫았다. Safari와 같은 환경으로 간주하지 않는다.

## Android 14에서 업무 시작 전에 기록한 전환

`2104918`에서 [첫 실행](2104918-android-start.json)은 56,000원과 저장 한 건, 재연결과 권한 상실을 확인했지만 통합 판정이 멈췄다. [별도 가상 기기 재실행](2104918-android-repeat.json)도 같은 순서를 보였다. 두 기록 모두 `active → background → active → started`로 시작했다. [Android 시험 앱](../../tests/mobile/Trial.java)은 `onResume`과 `onStop`을 기기 이벤트로 기록한다. 웹의 [시험 코드](../../tests/mobile/room.js)는 문서를 연 뒤 `started`를 보고한다. 이 둘을 섞어 세던 판정기는 웹 검사가 시작하기 전의 `background`까지 업무 중 전환으로 판단했다. 운영체제가 해당 시점에 앱을 내린 원인까지 특정하지는 못했다.

[수정한 판정](../../scripts/client/mobile-observations.mjs)은 Android에서 시작 전에 끝난 전환 수를 별도로 기록한다. 시작 전 오류, 업무 단계, 복귀를 누락한 전환까지 허용하지 않는다. 시작 신호는 한 번만 허용한다. 그 후 첫 구독 해제와 56,000원 재표시 사이에 기기 복귀가 필요하다. 두 번째 복귀에서는 iOS의 권한 철회 표시가 기기 활성 알림보다 먼저 올 수 있다. 두 번 모두 문서 숨김·표시와 기기 이벤트를 각각 확인한다. [회귀 검사](../../tests/client/mobile-observations.test.mjs)는 시작 전 전환을 더한 뒤 필수 단계를 하나씩 빼서 검출 여부를 확인한다.

## HTTP 200인데 브라우저가 중단으로 기록한 경우

[이전 주문 비교 원본](2104918-comparison.json)의 36회 중 Chromium의 C 경로에서 화면 유지와 분리 시 각각 한 번 `GET /v1/store`가 HTTP 200 뒤 `net::ERR_ABORTED`로 기록됐다. [측정 코드](../../experiments/order/judge.mjs)는 Worker가 읽은 응답 목록, 상태와 바이트 수를 확인한다. 정상 응답 5건은 각각 200이며 본문이 있다. 의도적으로 끊은 주문 응답과 첫 저장 확인은 본문 0바이트 두 건으로 별도 대조한다. 문제가 보인 두 회차의 Go 주문 전송과 저장은 각각 한 번이다.

원인을 확정할 수 없어 중단 신호를 그대로 보관했다. 최종 보고서에는 [마지막 실험](../client-current/comparison.json)의 `after200`만 합산한다. 저장된 자료를 다시 읽을 때도 정상 응답 경로와 횟수 범위를 벗어난 중단, 다른 주문으로 바뀐 확인, 저장 금액 오류를 각각 거부한다. 다른 네트워크나 실서비스에서의 유실률을 나타내는 자료는 아니다.

이전 통합본 `kkwari-0.3-framework-review-1`(소스 지문 `58d7cf4a`)의 실험에서도 한 번 관찰했다. 구현 C에서 화면을 유지한 채 주문한 경우의 `GET /v1/store`였다. [실행 중 대조](../../experiments/order/judge.mjs)에서는 Worker의 HTTP 200과 본문 수신을 확인했다. 해당 회차의 주문 제출은 한 번, 저장 결과 조회는 두 번, 실제 저장은 56,000원 한 건이었다. 전체 36회에서는 단독 32건과 다른 탭도 주문한 4회 각 2건이 저장됐다. 중단 신호의 원인은 확인하지 못했다. 0.3.1 공유 코드의 새 실험(소스 지문 `e6e5772e`)에서는 동일한 36회 조건에서 중단 신호가 없었다. 원인 해소의 근거로 사용하지 않는다.

## 버전 경계와 기록 검증

- [두 버전의 계약](contracts.json)과 [실제 저장 데이터의 양방향 확인](upgrade.json)은 [이관 절차](../../docs/kkwari/rename.ko.md)를 사용했다. 비교 결과를 기대값으로 사용하지 않는다.
- [고의로 바꾼 기록](rejections.json)은 [판정기 검사](../../scripts/open-source/check-evidence.mjs)에서 거부한 사례다. 매번 한 항목만 바꾼 임시 사본을 사용하고, 마지막에는 원본과 같은 색인이 생성되는지 확인한다. 각 반례는 파일 해시가 달라졌다는 이유만으로는 통과하지 못한다.
- 원래 관측 기기와 동일한 산출물이 있는 상태에서 `node scripts/open-source/check-evidence.mjs`로 다시 검사할 수 있다. 다른 기기에서는 먼저 `npm run evidence:check`로 소스와 동봉된 기록을 확인한다.

## Android 16의 첫 문서가 교체된 경우

API 36.1 이미지의 첫 실행은 `/room`에서 주문·저장·철회 검사를 거친 뒤 `started`가 2회라 실패했다. [진단 기록](android-36-launch.json)은 처음 실패한 시험의 판정과 별도 가상 기기에서 얻은 진단용 사건을 구분한다. 포트, 도구 경로와 화면 본문은 제외했다. `at`은 에뮬레이터 부팅 후 밀리초, `origin`은 브라우저의 `performance.timeOrigin`이다.

- 임시 시험 앱의 Activity마다 식별자와 생명주기를, 각 문서에는 주입 횟수를 기록했다. 첫 진단에서 문서가 두 개 생겼고 각 문서의 횟수는 1이었다. 첫 Activity는 `isChangingConfigurations()`가 참인 상태로 종료됐다. 두 번째 문서에서는 검사를 처음부터 진행할 조건이 맞지 않아 실패했다.
- 다음 진단에서는 첫 페이지가 열리기 전에 Activity가 교체됐다. 구성의 자산 순번이 2에서 3으로 바뀌었고 `getChangingConfigurations()`의 값은 −2147483648이었다. Android의 [리소스 경로 변경 플래그](https://developer.android.com/reference/android/content/pm/ActivityInfo#CONFIG_ASSETS_PATHS)와 일치한다. 두 실행의 [Activity 재생성](https://developer.android.com/guide/topics/resources/runtime-changes) 시점이 다르다. 최초 실패 당시의 정확한 시스템 변경을 역으로 확정할 수는 없다.
- [새 시험용 Activity](../../tests/mobile/Trial.java)는 처음 로드하기 전에만 연속 5초의 전면 상태를 기다린다. [수정된 검사](../../tests/mobile/verify.mjs)는 시작 기록이 중복되면 즉시 실패한다. 정상 실행은 한 번 시작해 한 건을 저장했다. 별도 시험 사본의 `onPageFinished`에서 100ms 뒤 `Trial.this.recreate()`를 호출한 대조군은 `Activity destroyed after navigation`으로 실패했다.

이 5초는 에뮬레이터 준비 절차다. 브라우저 제품에 지연을 추가하지 않았다. Activity나 웹 문서가 소멸해도 같은 앱 세션이 자동 복원된다고 보장하지 않는다. 본래 검사는 [모바일 안내](../../tests/mobile/README.ko.md)의 API 36.1 명령으로 재실행할 수 있다.
