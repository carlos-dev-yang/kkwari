import { validate } from '../node/guard.mjs'

// A command must be authorized as JSON before the process opens a resource.
export function parseLine(line, target) {
  const cmd = validate('command', line, target)
  return { action: cmd.action, input: cmd.input === undefined ? {} : cmd.input }
}

export function cliCall(session, line) {
  const { action, input } = parseLine(line)
  return session.dispatch(action, input)
}
