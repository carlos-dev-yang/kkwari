// Identity is fixed by the verifier, never by the caller's JSON arguments.
export const failure = (code) => ({ kind: 'failure', code })
export const owner = Object.freeze({ user: 'demo', scope: 'review' })
