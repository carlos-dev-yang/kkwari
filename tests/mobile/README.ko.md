# 모바일에서 앱을 내렸다 다시 열어 보기

새 Android 이미지에서는 부팅 완료 신호 뒤에도 시스템이 리소스 경로를 바꿔 Activity를 재생성할 수 있다. 시험용 Activity는 포그라운드를 5초 유지한 뒤 처음으로 `/room`을 연다. 그 전에 일시 정지하면 이 준비 시간만 다시 센다. 실제 웹 요청을 시작한 다음에는 Activity 파기와 문서 중복 시작을 모두 실패로 기록한다. 이 준비 시간은 시험 앱에서만 사용하며, 제품 화면이나 엔진의 대기 시간에 포함되지 않는다.

[판정 기준](acceptance.ko.md)을 먼저 본다. 같은 배포본을 기기별로 한 번씩 검사한다. 일반 업무 수정 때는 `./kkwari check market --brief`와 `npm run smoke:client`를 사용한다. Worker·브라우저 API·구독 수명·접속 복구·모바일 레이아웃을 바꿨거나 배포 후보를 고를 때 이 시험을 추가한다.

## 준비와 실행

저장소 루트에서 `npm ci`와 `npm run build`를 먼저 실행한다. 각 명령은 설치된 도구와 시스템 이미지를 사용한다. 런타임을 내려받거나 라이선스에 동의하는 단계는 포함하지 않는다.

| 환경 | 필요한 도구 |
| --- | --- |
| iOS | macOS, Xcode 명령행 도구와 iPhone 16 Pro 기종, iOS 18 이상 Simulator 런타임. `xcrun simctl list runtimes`로 설치한 버전을 확인한다. |
| Android | 이번 검사는 Apple Silicon에서 실행했다. JDK 17의 `JAVA_HOME`, SDK의 `ANDROID_HOME`, `cmdline-tools/latest`, `platform-tools`, Emulator, `platforms/android-35`, Build Tools 36.1.0, Pixel 7 하드웨어 프로필과 가상화 가능한 시스템 이미지가 필요하다. |

```sh
KKWARI_IOS=18-3 node tests/mobile/verify.mjs ios
KKWARI_IOS=27-3 node tests/mobile/verify.mjs ios
KKWARI_ANDROID='android-34;google_apis;arm64-v8a' node tests/mobile/verify.mjs android
KKWARI_ANDROID='android-36.1;google_apis_playstore;arm64-v8a' node tests/mobile/verify.mjs android
```

한 번에 한 기기만 실행한다. `npm run test:client:mobile -- ios`와 `npm run test:client:mobile -- android`는 먼저 빌드한다. 기본 런타임은 각각 27-3과 android-34 Google APIs다. `KKWARI_TOOLS`로 Build Tools 버전, `KKWARI_EMULATOR`로 별도의 Emulator 실행 파일 경로를 지정할 수 있다. `KKWARI_SCREENSHOTS`에 빈 출력 경로를 지정하면 복귀 직후, 주문 저장 후, 이력 확인 시점의 화면을 저장한다.

## 결과를 읽는 방법

- `product`는 Go가 실제로 읽는 격리 디렉터리의 파일 지문이다. `setupMs`는 복사부터 기기 준비와 앱 실행까지, `exerciseMs`는 실행 직후부터 마지막 DB 대조까지다. 전체 `ms`에는 정리도 들어간다. `local.ms`는 두 버튼과 렌더링 대기를 포함한다.
- 앱을 설치하기 전에 실패했다면 운영체제나 도구 준비 단계다. `KKWARI_TRACE_AVD=1`이면 Android의 커널 로그가 표준 오류에 나온다. 최초 Android 부팅은 최대 12분 기다린다. `started`부터는 WebView가 보고한 단계와 화면 대기 오류를 확인한다. 제어 스크립트는 [room.js](room.js) 하나를 쓴다.
- iOS는 별도 `simctl --set` 디렉터리의 새 기기와 비영구 WebView를 쓴다. Android는 새 AVD에 임시 키로 서명한 테스트 앱을 설치하고 별도 포트의 adb로 해당 기기에만 Go 포트를 연결한다. 일반 종료와 검사 실패 시 기기와 임시 파일을 정리한다. 앱의 HTTP 허용과 디버그 옵션은 이 시험에 한정한다.
- API 36.1 이미지에 `avdmanager`가 `target=android-0`을 쓰는 경우가 있었다. 패키지와 `build.prop`의 실제 버전이 일치할 때에만 새 AVD의 값을 `android-36`으로 고치고, 부팅 후 `getprop ro.build.version.sdk_full`이 `36.1`인지 확인한다. `runtime.targetRepaired`와 `runtime.observed`에 기록한다.
- 정상 저장과 재시작, 이력 대조까지는 복사한 Go 실행 파일을 그대로 쓴다. 두 번째 백그라운드 전환에서만 시험용 Go 빌드로 교체해 `/v1/session`의 401을 재현한다. `revocation`은 그때의 관찰이다. WebView에 응답을 주입하지 않는다. 기존 로그인 서버의 만료 시간을 측정한 결과가 아니다.
- 운영체제가 앱을 완전히 종료하는 상황, 실기기·무선망·터치 품질, Safari나 Chrome 전체를 대표하지 않는다. 테스트용 WebView에서 네이티브 백그라운드 전환과 로컬 Go 장애를 재현한다.
