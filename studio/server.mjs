import { createElement } from 'react'
import { renderToString as reactHTML } from 'react-dom/server'
import { createSSRApp } from 'vue'
import { renderToString as vueHTML } from 'vue/server-renderer'
import { ReactQuote } from './ReactQuote.jsx'
import VueQuote from './VueQuote.vue'

export async function render(renderer, boot) {
  const read = () => boot.view
  const props = { fields: boot.fields, store: { getSnapshot: read, getServerSnapshot: read }, controls: {} }
  const worker = boot.runtime === 'worker'
  const body = worker
    ? '<p>브라우저에서 엔진을 여는 중…</p>'
    : renderer === 'react'
      ? reactHTML(createElement(ReactQuote, props))
      : await vueHTML(createSSRApp(VueQuote, props))
  const tabs = ['React', 'Vue', 'JSON']
    .map(
      (name) =>
        '<button data-view="' +
        name.toLowerCase() +
        '" aria-pressed="' +
        (renderer === name.toLowerCase()) +
        '">' +
        name +
        '</button>',
    )
    .join('')
  const data = JSON.stringify(boot).replaceAll('<', '\\u003c')
  return `<!doctype html>
<html lang="ko" data-renderer="${renderer}">
<head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>인쇄 견적 · kkwari</title>
  <link rel="icon" href="/studio-ui/layers.svg"><link rel="stylesheet" href="/studio-ui/studio.css">
  <link rel="modulepreload" href="/studio-ui/${renderer}.mjs">
  <script type="module" src="/studio-ui/app.mjs"></script>
</head>
<body>
  <header>
    <div class="brand"><b>kkwari</b>인쇄 견적</div>
    <nav aria-label="표현 방식" class="seg">${tabs}</nav>
    <div class="engine">Rust · ${worker ? 'Worker' : '서버'}</div>
  </header>
  <noscript>계산하려면 JavaScript를 켜 주세요. <a href="/studio">서버 견적 열기</a></noscript>
  <aside role="alert" hidden></aside>
  <main inert>${body}</main>
  <details>
    <summary>실행 기록 <code id="phase">${boot.view?.phase ?? 'blank'}</code></summary>
    <div class="history">
      <p id="source">GET /studio · 서버 응답 <strong>${renderer === 'react' ? 'React' : 'Vue'}</strong></p>
      <p>데스크톱은 React, 모바일은 Vue, Kkwari-Agent는 JSON을 받습니다. 상단에서 화면을 바꿔도 실행 중인 견적은 그대로입니다.</p>
      <p><a href="${worker ? '/studio' : '/studio?engine=worker'}">${worker ? '서버에서' : '브라우저 Worker에서'} 새 견적 시작</a></p>
      <ol></ol>
      <p>견적 보관 시 인쇄 조건과 가격표가 이 컴퓨터의 SQLite에 저장됩니다. 주문은 발생하지 않습니다.</p>
    </div>
  </details>
  <script type="application/json" id="bootstrap">${data}</script>
</body>
</html>`
}
