# 커밋 전 공개 파일 검사

전체 Git 저장소에서 커밋할 파일을 골라 `git add`로 올린 뒤 실행합니다. Node.js 24 이상과 Git이 필요합니다. npm 패키지나 브라우저는 설치할 필요가 없습니다.

```sh
git diff --cached --stat
node scripts/open-source/hygiene.mjs
```

검사기는 **다음 커밋에 들어갈 전체 파일**을 Git 인덱스에서 읽습니다. 성공하면 `ok`가 `true`이고 `issues`가 빈 배열입니다. 실패하면 파일 경로, 줄 번호와 오류 코드로 위치를 찾습니다. 본문은 출력하지 않습니다. 작업 폴더에서 고친 뒤 해당 파일을 다시 스테이징하고 검사하세요.

| 오류 코드 | 확인할 내용 |
| --- | --- |
| `LOCAL_FILE`, `LOCAL_PATH` | 앱의 로컬 설정, 빌드 캐시, 시연 DB, 개인 홈·임시 폴더 경로가 들어갔는지 확인합니다. 이미 추적 중인 파일에는 [제외 규칙](../../.gitignore)이 소급되지 않습니다. |
| `TOKEN`, `PRIVATE_KEY`, `CREDENTIAL_URL` | 키나 인증정보가 들어간 주소를 제거합니다. 실제 값이 노출됐다면 [보안 안내](../../SECURITY.md)를 따릅니다. |
| `INVALID_MANIFEST`, `ARCHIVE_VERSION` | npm 설정이 JSON 객체인지, 설치 안내의 파일명이 [설치본 버전](../../packages/kkwari/manifest.json)과 일치하는지 확인합니다. |
| `LAB_PACKAGE_INPUT` | [설치 파일 목록](../../scripts/framework/files.txt)에서 예제, 실습 업무, 저장소 시험·측정 자료가 섞인 행을 확인합니다. |
| `LEGACY_API`, `LAB_CLI` | 새 앱의 예제에서는 설치한 CLI와 새 API 이름을 사용합니다. [이행 안내](../kkwari/rename.ko.md)에 있는 이전 명령과 전송 식별자는 유지합니다. |
| `MISSING_EXAMPLE`, `UNKNOWN_ENTRY`, `UNKNOWN_SCRIPT` | [한국어](../../examples/README.ko.md)와 [영문](../../examples/README.md) 목록에서 예제 링크를 확인합니다. 실행 폴더의 스크립트와 파일명이 대소문자까지 일치해야 합니다. |

예제 안내의 npm 명령은 각 앱의 `package.json`과 대조합니다. 설치 파일을 만드는 `npm run pack:framework`는 저장소 루트에서 검사합니다. 다른 명령을 개발 저장소에서만 실행한다면 다음처럼 안내 문장 맨 앞에 실행 위치를 표시하세요.

```md
**개발 저장소 전용** · `npm run test:framework:web`은 표시 오류를 검사합니다.
**Development checkout only** · `npm run test:framework:web` checks for display errors.
```

줄 맨 앞의 표시 바로 뒤에 백틱으로 감싼 명령 하나만 루트와 대조합니다. 같은 줄에 이어지는 명령과 다음 줄부터는 다시 앱 기준입니다.

[회귀 시험](../../scripts/open-source/hygiene.test.mjs)은 임시 저장소와 메모리 사본으로 잘못된 입력을 확인합니다. 일부만 스테이징한 파일, 로컬 DB, 잘못된 버전, 예제 앱에서 사라진 빌드 명령도 포함합니다.

```sh
node --test scripts/open-source/hygiene.test.mjs
```

## 검사 범위

- 파일명은 전체 인덱스에서 검사합니다. 본문은 NUL 바이트가 없는 파일에서 일부 인증정보와 로컬 경로 형식을 찾습니다. 이미지의 글자나 메타데이터, Git 이력과 작성자 정보는 별도로 검토하세요.
- 명령 검사는 현재 설치·사용 안내에 있는 `npm run`, `npm start`, `npm test`와 일부 `node` 경로, 버전이 적힌 설치 파일명을 대조합니다. 문서에 적힌 코드를 실행하지 않습니다. [설치본 검사](../framework/README.ko.md#프레임워크-개발-시-검증)로 CLI와 실제 브라우저 동작을 확인하세요.
- npm 조립기는 작업 폴더에서, 소스 ZIP 생성기는 선택한 커밋에서 입력을 읽습니다. 공개 후보를 정한 뒤 [배포 자료별 검사](README.md)를 실행해 각 산출물을 대조하세요.
