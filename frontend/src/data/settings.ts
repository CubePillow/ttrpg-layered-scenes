/**
 * The table's settings: the feature switches and how many variants a draw makes. They are kept in the story's save
 * (`Save.settings`), so loading a story brings them back and a new story starts from the defaults.
 */
import { DEFAULT_FLAGS, type FeatureKey } from './features'
import type { Save } from './saves'

export const MIN_VARIANTS = 1
export const MAX_VARIANTS = 5
export const DEFAULT_VARIANTS = 3

export type Settings = {
  flags: Record<FeatureKey, boolean>
  /** How many variants a draw makes; only used while the "Choose how many pictures to draw" feature is on */
  variants: number
}

export const DEFAULT_SETTINGS: Settings = { flags: DEFAULT_FLAGS, variants: DEFAULT_VARIANTS }

export const clampVariants = (n: number) =>
  Number.isFinite(n) ? Math.min(MAX_VARIANTS, Math.max(MIN_VARIANTS, Math.round(n))) : DEFAULT_VARIANTS

/** The save's settings, with anything missing or out of range replaced by the default (old saves have none). */
export function settingsOf(save: Save | null | undefined): Settings {
  const kept = save?.settings
  return {
    flags: { ...DEFAULT_FLAGS, ...(kept?.flags ?? {}) },
    variants: clampVariants(kept?.variants ?? DEFAULT_VARIANTS),
  }
}

export const withSettings = (save: Save, settings: Settings): Save => ({ ...save, settings })

/** How many variants the next draw makes: the chosen number with the feature on, otherwise the default. */
export const variantsToDraw = (settings: Settings) =>
  settings.flags.variantCount ? settings.variants : DEFAULT_VARIANTS
