// Optional Korean form titles supplied by the application. No raw commands or
// labels for unavailable operations need to ship in the shared reader bundle.
const buttons = {
  'press.estimate': '견적 계산',
  'press.save': '현재 견적 보관',
  'press.status': '보관 결과 확인',
  'rates.read': '단가 조회',
  'rates.change': '단가 변경',
  'rates.status': '변경 결과 확인',
}
const labels = { copies: '인쇄 부수', inks: '잉크 색 수', unitKrw: '새 단가 (원)', vendorId: '공급사 코드' }

export function withTitles(catalog) {
  const commands = catalog.commands.map((command) => {
    const { action, inputSchema } = command
    if (!Object.hasOwn(buttons, action)) return command
    const properties = Object.fromEntries(
      Object.entries(inputSchema.properties).map(([key, field]) => [
        key,
        Object.hasOwn(labels, key) ? { ...field, title: labels[key] } : field,
      ]),
    )
    return { ...command, inputSchema: { ...inputSchema, title: buttons[action], properties } }
  })
  return { ...catalog, commands }
}
