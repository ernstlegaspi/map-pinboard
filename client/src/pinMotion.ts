import type { CSSProperties } from 'react'
import { mapEasingToNativeEasing, spring, useReducedMotion } from 'framer-motion'
import type { Layout } from './Board'

// Sample the Figma spring on its specified timeline. An automatic spring would
// settle at different times for a one-unit fade and an 80px change in height.
const duration = 0.416708
const model = spring({ keyframes: [0, 1], mass: 1, stiffness: 720, damping: 60, velocity: 0 })
const ease = (progress: number) => progress >= 1 ? 1 : model.next(progress * duration * 1000).value
const mobileRemoval = { duration, ease }
const standardFade = { duration: 0.15, ease: 'easeOut' } as const
const instant = { duration: 0 }

export const sheetMotion = {
  '--pin-removal': `${duration}s ${mapEasingToNativeEasing(ease, duration * 1000)}`,
} as CSSProperties

export function usePinMotion(layout: Layout) {
  const reduced = useReducedMotion()
  const fade = reduced ? instant : standardFade
  const removal = reduced || layout === 'desktop' ? fade : mobileRemoval
  return { fade, removal }
}
