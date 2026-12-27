// Only known status codes and validated routes may enter error pages.
// Request text, upstream messages and input values are never interpolated.
const titles = {
  400: ['입력 내용을 확인해 주세요', 'Check the input'],
  404: ['페이지를 찾을 수 없습니다', 'Page not found'],
  409: ['문서가 갱신되었습니다', 'The document has changed'],
  410: ['게시가 종료되었습니다', 'This page is no longer available'],
  429: ['잠시 후 다시 시도해 주세요', 'Please try again later'],
  503: ['지금은 조회할 수 없습니다', 'The service is unavailable'],
}
export function failurePage(status, lang, back) {
  const ko = lang === 'ko'
  const title = (titles[status] ?? ['요청을 처리할 수 없습니다', 'Cannot process this request'])[
    ko ? 0 : 1
  ]
  const label = ko ? '문서로 돌아가기' : 'Return to the guide'
  return `<!DOCTYPE html>
<html lang="${ko ? 'ko' : 'en'}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>${title}</title>
</head>
<body><main>
  <h1>${title}</h1>
  <p>HTTP ${status}</p>
  <a href="${back}">${label}</a>
</main></body>
</html>
`
}
