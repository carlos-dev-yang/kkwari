// Identity is supplied by the lab, never by the caller's JSON arguments.
export const failure = (code) => ({ kind: 'failure', code })
export const owner = Object.freeze({ user: 'demo', scope: 'review' })
