/**
 * Optional features the table can switch on in the settings menu. A feature that is off leaves the game as it is
 * by default. Add a feature here and it gets its own switch; the switches are kept with the story (data/settings.ts).
 */
export const FEATURES = [
  {
    key: 'variantCount',
    label: 'Choose how many pictures to draw',
    tip: 'Lets the table choose how many variants each draw makes',
  },
] as const

export type FeatureKey = (typeof FEATURES)[number]['key']

export const DEFAULT_FLAGS: Record<FeatureKey, boolean> = { variantCount: false }
