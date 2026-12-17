/**
 * The prompt for a hero's look: one full-body figure on a plain white background, so the background can be cut away
 * without AI (backend/cutout.py) and the hero can be put into any scene.
 */
import { BASE_LOOK } from './scenePrompt'
import { HERO_COLORS, heroClass, type Hero } from './heroes'

/** How many looks are drawn to choose from: drawing is not steady, so the players pick */
export const LOOK_CHOICES = 4

export function heroLookPrompt(hero: Hero) {
  const colour = (HERO_COLORS.find((c) => c.value === hero.color)?.label ?? '').toLowerCase()
  const role = heroClass(hero).name.toLowerCase()
  // Plain words work best: "character design" draws a sheet of many small figures, "world" adds castle pillars
  return `a ${colour} ${role}, a medieval fantasy hero, one person only, full body, standing in the centre, front view, plain white background, no ground, no shadow, ${BASE_LOOK}`
}
