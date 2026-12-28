import { useReducedMotion } from 'framer-motion'

// The map, list and incoming empty state share the same opacity curve.
export function usePinFade() {
  const reduced = useReducedMotion()
  return { duration: reduced ? 0 : 0.15, ease: 'easeOut' } as const
}
