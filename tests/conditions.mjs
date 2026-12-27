// Independent small reference tables. No imports from a feature, catalogue,
// fixture service or the engine. These inputs are never read by the compiler.
const request = (action, input, afterMs = 0) => ({ action, input, afterMs })
const choices = [false, true]

export function* expiry() {
  const item = { workshopId: 'ws-7' }
  const operation = { ...item, operationId: 'op-demo' }
  const status = request('reservation.status', operation, 250)
  for (const seats of [1, 2])
    for (const elapseMs of [0, 599999, 600000, 600001])
      for (const prepare of choices)
        for (const drop of choices)
          for (const compete of choices) {
            const final = elapseMs >= 600000 ? 'closed' : compete ? 'conflict' : 'confirmed'
            const requests = [
              request('workshop.read', item),
              request('reservation.prepare', { ...operation, quantity: 1, resourceVersion: 41 }),
              ...(prepare ? [status] : []),
              request('reservation.confirm', { ...operation, proposalId: 'p-demo', resourceVersion: 41 }),
              ...(drop ? [status] : []),
            ]
            yield {
              name: ['seats', seats, elapseMs, prepare, drop, compete].join('-'),
              scope: 'review',
              initial: { seats, now: 1000000 },
              steps: [
                { action: 'reservation.prepare', input: { ...item, quantity: 1 }, faults: { drop: prepare } },
                { action: 'reservation.confirm', faults: { drop, compete, elapseMs } },
                { action: 'reservation.confirm', reject: 'NOT_ALLOWED' },
              ],
              expect: {
                phases: [
                  'blank',
                  'loading',
                  'preparing',
                  ...(prepare ? ['recoveringProposal'] : []),
                  'awaitingConfirmation',
                  'submitting',
                  ...(drop ? ['outcomeUnknown'] : []),
                  final,
                  final,
                ],
                requests,
                effects: requests.map((r) => r.action),
                actions: ['reservation.status'],
                deductions: compete || final === 'confirmed' ? 1 : 0,
                bookedByOwner: final === 'confirmed',
                forbid: ['reservation.decline'],
              },
            }
          }
}
export function* entitlement() {
  for (const member of choices)
    for (const pollId of ['open', 'club'])
      for (const votesUsed of [0, 1]) {
        const limit = member && pollId === 'club' ? 3 : 1
        const left = limit - votesUsed
        for (let mask = 0; mask < 2 ** left; mask++) {
          const steps = [],
            requests = [],
            phases = ['blank']
          let ballot
          for (let i = 0; i < Math.max(1, left); i++) {
            const input = { pollId, candidateId: ['blue', 'green', 'sand'][i] }
            const requestId = 'r-demo-' + pollId + '-' + (i + 1)
            const drop = (mask & (1 << i)) !== 0
            const used = Math.min(limit, votesUsed + i + 1)
            ballot = { ...input, limit, used, remaining: limit - used }
            steps.push({ action: 'vote.select', input })
            requests.push(request('vote.select', input))
            phases.push('voteLoading', left ? 'voteSelected' : 'voteFull')
            if (left) {
              const actions = used === limit ? ['vote.status'] : ['vote.select', 'vote.status']
              steps.push({
                action: 'vote.submit',
                faults: { drop },
                expect: { phase: 'voteRecorded', actions, ballot },
              })
              requests.push(request('vote.submit', { ...input, requestId, resourceVersion: i + 1 }))
              phases.push('voteSending')
              if (drop) {
                phases.push('voteUnknown')
                requests.push(request('vote.status', { pollId, requestId }, 180))
              }
              phases.push('voteRecorded')
            }
            steps.push({ action: 'vote.submit', reject: 'NOT_ALLOWED' })
            phases.push(left ? 'voteRecorded' : 'voteFull')
          }
          yield {
            name: ['quota', member, pollId, votesUsed, mask].join('-'),
            scope: 'review',
            initial: { member, votesUsed },
            steps,
            expect: {
              phases,
              requests,
              effects: requests.map((r) => r.action),
              votesWritten: left,
              actions: left ? ['vote.status'] : [],
              ballot,
            },
          }
        }
      }
}

export function* quotes() {
  for (const [copies, pages] of [
    [1, 1],
    [2, 1],
    [3, 2],
    [100, 50],
    [101, 51],
    [9999, 5000],
    [10000, 5000],
  ]) {
    for (const [inks, extra, setup, perSheet] of [
      [1, 5, 3000, 120],
      [2, 10, 6000, 160],
      [3, 15, 9000, 200],
      [4, 20, 12000, 240],
    ]) {
      const sheets = pages + extra
      yield {
        name: 'sheets-' + copies + '-' + inks,
        scope: 'public',
        steps: [{ action: 'edition.quote', input: { copies, inks } }],
        expect: {
          phases: ['blank', 'quoted'],
          effects: [],
          actions: ['edition.quote'],
          quote: { copies, inks, sheets, impressions: sheets * inks, totalKrw: setup + sheets * perSheet },
        },
      }
    }
  }
}

export function* availability() {
  const itemId = 'blue'
  const table = [
    [
      1,
      [
        ['c', 1200],
        ['a', 1900],
        ['b', 2300],
      ],
    ],
    [
      2,
      [
        ['a', 3300],
        ['b', 3300],
      ],
    ],
    [
      3,
      [
        ['b', 4300],
        ['a', 4700],
      ],
    ],
    [
      4,
      [
        ['b', 5300],
        ['a', 6100],
      ],
    ],
    [
      5,
      [
        ['b', 6300],
        ['a', 7500],
      ],
    ],
    [6, [['a', 8900]]],
    [7, [['a', 10300]]],
    [8, [['a', 11700]]],
    [9, []],
    [100, []],
  ]
  const actions = ['supply.compare', 'supply.resize']
  for (const order of [table, [...table].reverse()]) {
    const steps = order.map(([quantity, rows], index) => ({
      action: index ? 'supply.resize' : 'supply.compare',
      input: index ? { quantity } : { itemId, quantity },
      expect: {
        phase: 'compared',
        actions,
        supply: { itemId, quantity, choices: rows.map(([vendorId, totalKrw]) => ({ vendorId, totalKrw })) },
      },
    }))
    yield {
      name: 'prices-from-' + order[0][0],
      scope: 'propose',
      steps,
      expect: {
        phases: ['blank', 'fetchingOffers', ...steps.map(() => 'compared')],
        effects: ['supply.compare'],
        requests: [request('supply.compare', { itemId })],
        actions,
      },
    }
  }
}
