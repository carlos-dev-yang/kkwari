import type { Reader } from './controller.mjs'
export function useKkwari<T>(store: Reader<T>): T
export { useKkwari as useRelay }
