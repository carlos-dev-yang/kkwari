import type { Reader } from './controller.mjs'
export function useKkwari<T>(store: Reader<T>): { readonly value: T }
export { useKkwari as useRelay }
