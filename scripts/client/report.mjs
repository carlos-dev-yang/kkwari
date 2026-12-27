// A static review of verified observations. No client code or network.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { root } from '../../node/paths.mjs'
import { distribution } from '../stats.mjs'

const style = readFileSync(new URL('report.css', import.meta.url), 'utf8')
const escape = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const browser = { chromium: 'Chromium', webkit: 'WebKit', firefox: 'Firefox' }
const sec = (ms) => (ms / 1000).toFixed(2)
const fmt = (x) => x.toFixed(1)
function environments(read, archive) {
  const results = []
  function add(key, os, name, version, group, quiet, series) {
    const variants = ['ws', 'sse'].map((via) => ({
      via,
      ...distribution(series.filter((r) => r.via === via).map((r) => Math.max(r.sender, r.socket, r.stream))),
    }))
    results.push({
      id: key + '-' + name,
      env: os + ' · ' + browser[name],
      version: escape(version),
      group,
      variants,
      quiet,
    })
  }
  if (!archive) {
    for (const { name, version, data } of read('matrix').results) {
      if (name === 'headless') continue
      const group = (key) => data[key].results[0]
      add('mac', 'macOS', name, version, group, group('silence'), group('latency').rows)
    }
  } else {
    for (const [key, os] of [
      ['mac', 'macOS'],
      ['linux', 'Linux'],
    ]) {
      const suite = read(key)
      const silence = read(key + '-silence').data.silence.results
      const delivery = read(key + '-delivery').data.latency.results
      for (const { name, version } of suite.data.boot.results) {
        const find = (a) => a.find((item) => item.name === name)
        add(key, os, name, version, (id) => find(suite.data[id].results), find(silence), find(delivery).rows)
      }
    }
  }
  return results
}

function coverage(check) {
  const { shared, mobile } = check
  const sdk = check.engines.flatMap((engine) => engine.sdk)
  const cartWrites = sdk.reduce((n, r) => n + r.actions['PUT /v1/cart'], 0)
  const late = sdk.reduce((n, r) => n + r.requestsAfterEnd, 0)
  const confirmed = sdk.filter((r) => r.after.accepted && !r.after.current).length
  const os = { a34: 'Android 14', a36: 'Android 16', i18: 'iOS 18.3', i27: 'iOS 27.3' }
  return `<section id="consistency"><h2>금액이 같아도 주문을 다시 검토해야 하는 경우</h2>
  <p>두 상품의 가격이 28,000원과 24,000원일 때 결제 예정액은 52,000원이다. 첫 상품을 25,000원으로 내리면 배송비 3,000원이 생겨 합계는 그대로다. 이때 이전 검토 결과로 주문을 보내 봤다.</p>
  <ul><li><strong>이전 검토로 제출</strong><span>장바구니 버전이 3에서 4로 바뀜</span><b>HTTP ${shared.staleOrder} · 저장 ${shared.stored}건</b></li>
  <li><strong>다시 검토한 주문</strong><span>변경된 단가와 배송비를 확인한 후 제출</span><b>52,000원 · 1건</b></li>
  <li><strong>별도 내역 조회</strong><span>최근 30건과 그 이전 2건을 구분</span><b>동시 5번째 요청 전송 0건</b></li></ul>
  <p class="note">상태 구독은 최신 합계와 허용된 동작을 받는다. 제출 결과는 요청마다 따로 확인하고, 일회성 조회는 화면의 현재 상태를 덮어쓰지 않는다.</p></section>
  <section id="sdk"><h2>기존 화면과 새 화면이 같은 앱을 쓰는가</h2>
  <p>각 브라우저에서 이전 이름과 새 이름의 SDK를 불러오는 순서를 바꿨다. 각 경로의 Reader가 같은 컨트롤러에서 합계를 읽었다. 이미 사용 중인 문서에서 두 번째 앱을 열려는 시도는 거부됐다.</p>
  <ul><li><strong>불러오기 순서별 검사 ${sdk.length}건</strong><span>각각 한 장씩 담아 저장 확인</span><b>장바구니 변경 ${cartWrites}회</b></li>
  <li><strong>앱 종료 또는 권한 철회</strong><span>새 구독에서도 값과 동작이 남지 않음</span><b>종료 후 추가 요청 ${late}건</b></li>
  <li><strong>이전 제출의 회신</strong><span>현재 화면은 비어도 처리 결과는 유지</span><b>확인된 결과 ${confirmed}건</b></li></ul>
  <p class="note">같은 버전에서 두 SDK 경로를 사용한 결과다. 다른 빌드의 Worker를 섞는 경우나 탭을 닫은 뒤의 복원은 포함하지 않는다.</p></section>
  <section id="mobile"><h2>모바일 가상 기기에서 백그라운드로 보냈다가 돌아오면</h2>
  <p>앱을 백그라운드로 보내고 다른 사용자가 데이터를 바꿨다. 돌아온 뒤 Go를 잠시 멈추고 검토와 뒤로 가기를 한 번씩 실행했다. 두 동작을 합친 단일 관측값이다.</p>
  <ul>${mobile.map((m) => `<li><strong>${os[m.key]}</strong><span>${m.key.startsWith('a') ? 'WebView' : 'WKWebView'} · ${m.viewport}px · HTTP·소켓 발신 0건</span><b>${m.localMs} ms</b></li>`).join('')}</ul>
  <p>각 기기에서 56,000원 주문이 한 건 저장됐다. 서버 재시작 뒤 WS와 SSE가 다시 연결됐다. 별도 시험용 서버로 401을 반환하자 개인정보가 담긴 행과 자동 재접속은 모두 0건이었다.</p>
  <p class="note">웹 검사 시작 전에 끝난 기기 전환은 ${mobile.reduce((n, m) => n + m.startupCycles, 0)}회였다. 시작 후 기기마다 두 번의 복귀와 웹 화면의 숨김·표시를 따로 확인했다.</p>
  </section>`
}

export function orderSummary({ trials, competing, stored }) {
  if (![trials, competing, stored].every(Number.isSafeInteger) ||
      competing < 0 || competing > trials || stored !== trials + competing)
    throw Error('Expected one stored order per trial and a second order in each competing trial')
  return `네 방식으로 주문을 총 ${trials}회 시험했다. 단독 주문 ${trials - competing}회에는 1건씩, 다른 탭에서도 주문한 ${competing}회에는 2건씩 저장됐다. 저장된 주문은 총 ${stored}건이다.`
}

export function runSummary({ groups, engines, rows }) {
  const counts = engines.map((r) => browser[r.name] + ' ' + r.rows + '건').join(' · ')
  const perBrowser = engines[0].groups
  return `${groups}개 검사 묶음 중 화면 없는 공통 검사 ${groups - perBrowser}개는 한 번씩, 나머지 ${perBrowser}개는 브라우저마다 실행했다. 브라우저 검사 결과는 총 ${rows}건이다(${counts}). 한 결과를 확인하는 데 여러 탭을 쓰기도 했다.`
}

function experiment({ costs, comparison, mutations }) {
  const { field, policy } = costs.changes
  const sizes = Object.entries({ A: 'React', B: 'TypeScript', BW: 'TS Worker', C: 'kkwari' })
    .map(([key, name]) => name + ' ' + fmt(comparison.bytes[key].total / 1024) + ' KiB')
    .join(' · ')
  return `<section id="experiment"><h2>업무 변경에 필요한 파일과 첫 진단 시간</h2>
  <p>격리된 복제본에서 무료 배송까지 남은 금액을 추가한 뒤, 빈 장바구니에서는 0원을 돌려주도록 바꿨다. 각 단계에서 잘못된 구현을 먼저 넣고, 화면 없이 틀린 값의 경로가 나오는 시간을 쟀다.</p>
  <ul><li><strong>반환값 추가</strong><span>제품 파일 ${field.productionFiles}개 · 시험 자료 포함 ${field.totalFiles}개</span><b>${sec(field.diagnosticMs)}초</b></li>
  <li><strong>정책 변경</strong><span>제품 파일 ${policy.productionFiles}개 · 시험 자료 포함 ${policy.totalFiles}개</span><b>${sec(policy.diagnosticMs)}초</b></li></ul>
  <p>별도 오류 주입 검사에서 ${mutations}건을 모두 찾아냈다. ${orderSummary(comparison)}</p>
  <p>브라우저가 HTTP 200 이후 중단으로 기록한 요청은 ${comparison.after200}건이었다. 중단 기록이 있으면 Worker가 본문을 받은 기록과 실제 저장 결과를 함께 확인했다.</p>
  <p class="note">주문 예제의 최초 전송량은 ${sizes}였다. 세 대조군에는 이 실험에 필요한 규칙만 작성했다. kkwari는 주문 모듈 전체와 공통 SDK를 불러온다. 이 차이가 AI의 작업 시간을 직접 설명하지는 않는다.</p>
  </section>`
}

function render(check, archive) {
  const folder = archive ? 'evidence/client/' : 'evidence/client-current/'
  const read = (id) => JSON.parse(readFileSync(root + folder + id + '.json'))
  const quality = read('quality')
  const build = read('build')
  const results = environments(read, archive)
  // One zero-based axis across all runs. Rank each entire observation,
  // not the separate quantiles of three receivers.
  const scale = Math.ceil(Math.max(...results.flatMap((e) => e.variants.map((v) => v.p95))) / 5) * 5
  const lines = results
    .map(
      ({ id, env, variants }) => `<tbody>
${variants
  .map(
    ({ via, p50, p95 }, i) => `<tr data-sample="${id}-${via}">
${i ? '' : `<th rowspan="2" scope="rowgroup">${env}</th>`}
<th scope="row">${via === 'ws' ? 'WS' : 'POST'}</th>
<td class="axis"><div aria-hidden="true" class="track"><i style="width:${(p95 / scale) * 100}%"><b style="width:${(p50 / p95) * 100}%"></b></i></div></td>
<td>${fmt(p50)}</td><td>${fmt(p95)}</td></tr>`,
  )
  .join('')}
</tbody>`,
    )
    .join('')
  const details = results
    .map(({ id, env, version, group, quiet }) => {
      const panels = group('panels'),
        b = group('burst'),
        off = group('offline'),
        hand = group('handoff'),
        offline = group('restart'),
        cart = group('journey')
      return `<details id="${id}">
  <summary>${env} <small>${version}</small></summary>
  <dl>
  <div><dt>Go를 멈춘 동안</dt><dd>로컬 명령 ${off.readings.reduce((s, v) => s + v.command, 0)}건 · HTTP ${off.local.http}건 · 소켓 발신 ${off.local.ws}건</dd></div>
  <div><dt>룸의 구독 수 변화</dt><dd>${panels.observerSequence.join(' → ')} · 재부착 시 전송 ${panels.remountIO}건</dd></div>
  <div><dt>주문과 취소</dt><dd>${cart.orders}건, ${cart.paid.toLocaleString('ko-KR')}원 · 재고 ${cart.stockAfterOrder}장에서 ${cart.stockAfterCancel}장으로 복원</dd></div>
  <div><dt>다른 화면에서 확인</dt><dd>Vue에서 ${hand.confirmedByVue}건 확인 · 추가 저장 ${hand.additionalWrites}건</dd></div>
  <div><dt>두 관객의 연속 제출</dt><dd>WS ${b.ws}건과 POST ${b.rest}건 · 저장 ${b.receipts}건 · 역전 ${b.reversed}건</dd></div>
  <div><dt>실제 무응답</dt><dd>${sec(quiet.stoppedMs)}초 정지 · 복귀 ${quiet.resumeMs}ms · 전송 재개 ${quiet.reopens.length}개</dd></div>
  <div><dt>Go 프로세스 재시작</dt><dd>복귀 ${offline.resumeMs}ms · 최초 다섯 탭의 Worker 유지 · 쓰기 재전송 ${offline.replays}건</dd></div>
  </dl>
  </details>`
    })
    .join('')
  const first = results[0].group
  const scope = results.length
  const burst = first('burst')
  const r = first('offline').readings
  const doc = `<!doctype html><html lang="ko">
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><title>kkwari · ${archive ? '이전 버전 기록' : '클라이언트 검증 기록'}</title>
<style>${style}</style>
<header><strong>kkwari</strong><span>${archive ? '이전 버전 기록' : '클라이언트 검증 기록'}</span><span>${escape(build.created.slice(0, 10))} UTC</span></header>
<main>
  <h1>화면을 모두 떼어도<br>주문과 투표는 어디까지 이어질까?</h1>
  <p class="lead">브라우저 한 탭에 Worker 하나를 두고 React·Vue·DOM을 연결했다. ${scope}개 환경 모두에서 화면을 다시 붙인 첫 표시가 최신 상태였고, 이를 위한 추가 조회는 ${first('panels').remountIO}건이었다.</p>
  <nav aria-label="보고서 목차"><a href="#delivery">전달 시간</a><a href="#runs">환경별 기록</a>${archive ? '' : '<a href="#consistency">주문 검토</a><a href="#sdk">SDK 전환</a><a href="#mobile">모바일</a>'}<a href="#cost">빌드 비용</a><a href="#limits">한계</a></nav>
  <section class="facts"><h2>Go 수신 기록과 저장 파일로 확인한 결과</h2>
  <p>아래 수치는 각 환경에서 독립적으로 확인한 한 차례의 실험 결과다.</p>
  <ul><li><strong>로컬 처리</strong><span>주문 검토·복귀 ${r[0].command}건, 피드 정렬과 차트 정지 각 1건</span><b>외부 전송 0건</b></li>
  <li><strong>저장 응답 유실</strong><span>React에서 제출하고 Vue에서 결과 확인</span><b>주문 1건 · 게시 1건</b></li>
  <li><strong>동시 입력</strong><span>두 관객이 WS와 POST로 각 ${burst.ws}번 투표를 변경</span><b>저장 ${burst.receipts}건 · 역전 0건</b></li>
  <li><strong>화면에서 직접 호출</strong><span>시험용 코드의 조회·쓰기·WebSocket·SSE</span><b>Go 도착 0건</b></li></ul>
  </section>
  <section id="delivery">
    <h2>세 탭의 아홉 화면이 같은 집계를 표시하기까지</h2>
    <p>한 탭에서 투표하고 두 탭에서 각각 WebSocket과 SSE로 받았다. 세 탭 모두 React·Vue·DOM이 일치한 시점 중 마지막 통보를 쟀다. 발신 방식은 WebSocket 메시지 또는 HTTP POST다. 각 행은 36번의 제출이다.</p>
    <table data-scale="${scale}"><caption>버튼 실행 요청부터 DOM 반영 통보까지 걸린 시간 · 밀리초</caption>
    <thead><tr><th scope="col">실행 환경</th><th scope="col">발신</th><th scope="col" class="axis">0–${scale} ms</th><th scope="col">중앙값</th><th scope="col">P95</th></tr></thead>
    ${lines}</table>
    <p class="note">진한 막대는 중앙값, 테두리 끝은 95백분위(P95)다. 각 행을 오름차순으로 정렬해 18번째와 35번째 값을 썼다. 로컬 Go의 저장과 Playwright 전달 시간을 포함한다. 화면의 픽셀과 인터넷 지연은 측정하지 않았다. ${archive ? 'Linux는 가상 환경이다.' : '세 브라우저를 한 기기에서 동시에 실행했다.'}</p>
  </section>
  <section id="runs"><h2>환경별로 어떤 일이 일어났나</h2>
  <p>${
    archive
      ? `기본 검사의 ${check.pages}개 앱 페이지 외에 무응답 검사 ${check.idle}개와 전달 시간 검사 ${check.deliveryPages}개를 별도로 열었다.`
      : runSummary(check)
  } 각 실험은 새 저장소에서 시작했다.</p>
  ${details}
  <p class="note">동시 입력은 최신 상태의 일치 여부를 본다. 보는 화면에 따라 중간 집계가 생략될 수 있다. 각 제출의 결과는 별도로 대조했다.</p>
  ${archive ? '' : `<p>구독자가 0명인 동안 새 조회와 쓰기는 없었다. 차트는 매초 최근 60개 표본을 계속 받았다. SSE 본문만 세면 ${check.engines.map((r) => browser[r.name] + ' ' + sec(r.idleMs) + '초간 ' + r.idleBytesPerSecond.toLocaleString('ko-KR') + ' B/s').join(' · ')}였다. 연결 유지 신호와 헤더는 제외했다.</p>`}
  </section>
  ${archive ? '' : coverage(check)}
  <section id="cost"><h2>주문 규칙 한 곳을 수정한 비용</h2>
  <p>${escape(build.machine.cpu)}에서 주문 규칙 다섯 곳을 한 곳씩 같은 의미로 다시 썼다. 매번 주문 모듈만 재컴파일했다. 아래는 각 작업의 중앙값이다.</p>
  <ul><li><strong>배포물 빌드</strong><span>정적 파일과 Go 실행 파일</span><b>${sec(build.passing['web.wallMs'].p50)}초</b></li>
  <li><strong>한 업무 검사</strong><span>독립 사례 ${archive ? 8 : quality.focused[0].cases}개를 세 경로에서 대조</span><b>${sec(build.passing['native.wallMs'].p50)}초</b></li>
  <li><strong>화면 없는 실증</strong><span>네 업무의 브라우저용 Wasm을 Go와 연결</span><b>${sec(build.passing['proof.wallMs'].p50)}초</b></li></ul>
  <p>세 단계를 연달아 실행한 시간의 중앙값은 <strong>${sec(build.passing['total.wallMs'].p50)}초</strong>였다. 별도 전체 대조는 ${quality.cases}개 사례에서 ${quality.comparisons}회 통과했다.</p>
  </section>
  ${archive ? '' : experiment(check)}
  <section id="limits"><h2>실패와 확인 범위</h2>
    ${
      archive
        ? `<p class="warning"><strong>macOS용 Playwright WebKit의 새 페이지 대조 시험 2건 실패</strong><br>정적 SVG와 빈 문서 모두 64번째 새 페이지에서 멈췄다. 해당 시점에 서버로 간 요청은 없었다. 같은 탭의 스토어 90회 재탐색과 Linux WebKit의 두 대조 시험은 완료했다.</p>`
        : `<p class="warning"><strong>Firefox는 임시 앱 복사본으로 검사했다.</strong><br>전체 검사에서는 macOS용 Playwright Firefox의 앱 이름을 임시로 분리했다. 별도의 짧은 검사에서는 설치된 Firefox ${escape(check.quick[1].version)}와 macOS 시스템 WKWebView도 통과했다. 실제 Safari와 모바일 실기기의 동작은 확인하지 못했다.</p>
      <p><strong>첫 통합본 782673b에서 발견한 두 문제</strong><br>macOS WebKit에서 64번째 빈 문서 이동이 8초를 넘겼다. 이때 엔진 실행과 서버 요청은 모두 0건이었다. 이전 멈춤의 원인은 확정하지 못했다. Firefox에서는 SVG를 문서로 열 때 기본 아이콘 요청이 차단됐다. Go가 기존 그림을 /favicon.ico로도 제공하도록 고쳤고 화면과 Worker의 권한은 그대로다.</p>
      <p>후속 대조에서 애플리케이션과 Go를 빼도 64번째 탭에서 멈췄다. 새 탭을 반복하는 세 검사에서는 macOS 시험 프로세스의 창 애니메이션만 껐다. 시간 제한은 그대로 8초다. 이 조건에서 빈 문서, 정적 SVG, 스토어를 각각 ${check.navigation.tabs}회 열었다. 한 탭 새로고침은 기본 설정으로 ${check.navigation.repeat}회 완료했다. 기본 설정의 새 창 문제가 해결됐다고 단정할 수 없다.</p>
      <p>시스템 WKWebView에서도 별도로 스토어를 ${check.navigation.system}회 열고 닫았다. 매번 새 엔진이 하나씩 시작했고, 처음 장바구니를 한 번씩 읽었다. 저장 요청은 없었다.</p>`
    }
    <p>고정 계정·파일 저장·루프백 통신을 사용했다. 실제 결제와 인증, 인터넷 부하, 장기 접속, 탭을 닫은 뒤의 작업 복구, AI의 생산성 향상률은 이 시험에서 판정할 수 없다.</p>
  </section>
</main><footer>근거 <code>${folder}</code> · 소스 지문 <code>${check.source.slice(0, 16)}</code><br>다시 만들기 <code>npm run report:client</code> · ${archive ? '<a href="client-report.html">이번 검사</a>' : '<a href="client-report-archive.html">이전 버전 검사</a>'}</footer></html>`
  const path = 'dist/client-report' + (archive ? '-archive' : '') + '.html'
  writeFileSync(root + path, doc)
  console.log(path, Buffer.byteLength(doc), 'bytes')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const flags = process.argv.slice(2)
  if (flags.length && (flags.length !== 1 || flags[0] !== '--archive')) throw Error('Expected --archive or no flag')
  const verified = JSON.parse(execFileSync(process.execPath, ['scripts/client/evidence.mjs', ...flags], { cwd: root }))
  mkdirSync(root + 'dist', { recursive: true })
  if (!flags.length) render(verified, false)
  render(flags.length ? verified : verified.archive, true)
}
