import { describe, expect, it } from 'vitest'
import type { Save } from './saves'
import { clampVariants, DEFAULT_SETTINGS, settingsOf, variantsToDraw, withSettings } from './settings'

const save = { version: 2, phase: 'playing', setup: {}, play: null } as unknown as Save

describe('settings', () => {
  it('are the defaults for a save that has none', () => {
    expect(settingsOf(save)).toEqual(DEFAULT_SETTINGS)
    expect(settingsOf(null)).toEqual(DEFAULT_SETTINGS)
  })

  it('keep what the save holds, and fix numbers that are out of range', () => {
    const kept = withSettings(save, { flags: { variantCount: true }, variants: 9 })
    expect(settingsOf(kept)).toEqual({ flags: { variantCount: true }, variants: 5 })
    expect(clampVariants(0)).toBe(1)
    expect(clampVariants(Number.NaN)).toBe(3)
  })

  it('give the chosen number only while the feature is on', () => {
    expect(variantsToDraw({ flags: { variantCount: false }, variants: 5 })).toBe(3)
    expect(variantsToDraw({ flags: { variantCount: true }, variants: 5 })).toBe(5)
  })
})
