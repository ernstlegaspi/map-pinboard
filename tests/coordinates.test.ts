import { expect, it } from 'vitest'
import { formatAddress, formatPoint } from '../client/src/coordinates'

it('formats both hemispheres in degrees, minutes and tenths of a second', () => {
  expect(formatPoint({ lat: -37.754, lng: 144.961 })).toBe('37°45\'14.4"S 144°57\'39.6"E')
  expect(formatPoint({ lat: 14.5995, lng: -120.9842 })).toBe('14°35\'58.2"N 120°59\'3.1"W')
})

it('carries seconds and minutes at rounding boundaries', () => {
  expect(formatPoint({ lat: 0.999999, lng: -179.999999 })).toBe('1°0\'0.0"N 180°0\'0.0"W')
})

it('keeps the street number, street and suburb together in a compact row', () => {
  expect(formatAddress('42, High Street, Northcote, Melbourne, Australia', true)).toBe('42 High Street, Northcote')
  expect(formatAddress('Sydney Road, Brunswick, Victoria, Australia', true)).toBe('Sydney Road, Brunswick')
  expect(formatAddress('Museum, 11, High Street, Melbourne', true)).toBe('Museum, 11 High Street')
  expect(formatAddress('Museum, 11, High Street, Melbourne')).toBe('Museum, 11 High Street, Melbourne')
  expect(formatAddress('Melbourne')).toBe('Melbourne')
})
