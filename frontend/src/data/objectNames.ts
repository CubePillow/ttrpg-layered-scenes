/**
 * Suggests the objects to cut out from the act's own text, so nobody has to think up layer names
 * while the story is running (issue #28).
 *
 * No model call and no network: the words are matched against a list of things a scene can show, so the
 * suggestions appear at once and the table can still type anything it likes instead.
 *
 * Why a word list and not just "every noun": the act text is also full of verbs, names and feelings, and a
 * layer name that matches nothing in the picture comes back as an empty layer. Known scene words keep the
 * suggestions to things the model can actually find.
 */

/** Where a thing usually sits in a picture, back to front. The split wants its names in this order. */
const Depth = { Sky: 0, Far: 1, Building: 2, Ground: 3, Creature: 4, Near: 5 } as const
type Depth = (typeof Depth)[keyof typeof Depth]

/**
 * Things a scene can show, with the depth they usually sit at. Singular only: plurals are matched by
 * `singular()` below. Add to this list freely, the order inside a depth does not matter.
 */
const SCENE_WORDS: Record<string, Depth> = {
  // Sky and weather
  sky: Depth.Sky,
  sun: Depth.Sky,
  moon: Depth.Sky,
  star: Depth.Sky,
  cloud: Depth.Sky,
  storm: Depth.Sky,
  rainbow: Depth.Sky,
  aurora: Depth.Sky,

  // Far scenery
  mountain: Depth.Far,
  hill: Depth.Far,
  cliff: Depth.Far,
  valley: Depth.Far,
  horizon: Depth.Far,
  island: Depth.Far,
  volcano: Depth.Far,
  glacier: Depth.Far,
  forest: Depth.Far,
  wood: Depth.Far,
  jungle: Depth.Far,
  desert: Depth.Far,
  swamp: Depth.Far,
  sea: Depth.Far,
  ocean: Depth.Far,
  lake: Depth.Far,
  waterfall: Depth.Far,

  // Buildings and large made things
  tower: Depth.Building,
  castle: Depth.Building,
  keep: Depth.Building,
  fortress: Depth.Building,
  temple: Depth.Building,
  shrine: Depth.Building,
  church: Depth.Building,
  cathedral: Depth.Building,
  tavern: Depth.Building,
  inn: Depth.Building,
  cottage: Depth.Building,
  hut: Depth.Building,
  house: Depth.Building,
  barn: Depth.Building,
  mill: Depth.Building,
  windmill: Depth.Building,
  lighthouse: Depth.Building,
  bridge: Depth.Building,
  gate: Depth.Building,
  wall: Depth.Building,
  ruin: Depth.Building,
  statue: Depth.Building,
  monolith: Depth.Building,
  obelisk: Depth.Building,
  ship: Depth.Building,
  boat: Depth.Building,
  wagon: Depth.Building,
  cart: Depth.Building,
  airship: Depth.Building,

  // Ground, plants and things standing on the ground
  tree: Depth.Ground,
  oak: Depth.Ground,
  pine: Depth.Ground,
  willow: Depth.Ground,
  bush: Depth.Ground,
  hedge: Depth.Ground,
  stump: Depth.Ground,
  rock: Depth.Ground,
  boulder: Depth.Ground,
  stone: Depth.Ground,
  cave: Depth.Ground,
  path: Depth.Ground,
  road: Depth.Ground,
  river: Depth.Ground,
  stream: Depth.Ground,
  pond: Depth.Ground,
  well: Depth.Ground,
  fountain: Depth.Ground,
  campfire: Depth.Ground,
  bonfire: Depth.Ground,
  fire: Depth.Ground,
  tent: Depth.Ground,
  altar: Depth.Ground,
  grave: Depth.Ground,
  door: Depth.Ground,
  chest: Depth.Ground,
  barrel: Depth.Ground,
  crate: Depth.Ground,
  table: Depth.Ground,
  throne: Depth.Ground,
  portal: Depth.Ground,

  // Creatures and people
  knight: Depth.Creature,
  mage: Depth.Creature,
  wizard: Depth.Creature,
  witch: Depth.Creature,
  druid: Depth.Creature,
  bard: Depth.Creature,
  rogue: Depth.Creature,
  thief: Depth.Creature,
  ranger: Depth.Creature,
  paladin: Depth.Creature,
  priest: Depth.Creature,
  monk: Depth.Creature,
  warrior: Depth.Creature,
  soldier: Depth.Creature,
  guard: Depth.Creature,
  king: Depth.Creature,
  queen: Depth.Creature,
  child: Depth.Creature,
  villager: Depth.Creature,
  merchant: Depth.Creature,
  traveller: Depth.Creature,
  stranger: Depth.Creature,
  dragon: Depth.Creature,
  wyvern: Depth.Creature,
  griffin: Depth.Creature,
  troll: Depth.Creature,
  ogre: Depth.Creature,
  goblin: Depth.Creature,
  orc: Depth.Creature,
  skeleton: Depth.Creature,
  ghost: Depth.Creature,
  spirit: Depth.Creature,
  demon: Depth.Creature,
  golem: Depth.Creature,
  giant: Depth.Creature,
  fox: Depth.Creature,
  wolf: Depth.Creature,
  bear: Depth.Creature,
  deer: Depth.Creature,
  stag: Depth.Creature,
  horse: Depth.Creature,
  raven: Depth.Creature,
  crow: Depth.Creature,
  owl: Depth.Creature,
  cat: Depth.Creature,
  dog: Depth.Creature,
  hound: Depth.Creature,
  rat: Depth.Creature,
  snake: Depth.Creature,
  spider: Depth.Creature,
  fish: Depth.Creature,
  bird: Depth.Creature,

  // Close to the camera
  lantern: Depth.Near,
  torch: Depth.Near,
  candle: Depth.Near,
  banner: Depth.Near,
  flag: Depth.Near,
  sword: Depth.Near,
  shield: Depth.Near,
  axe: Depth.Near,
  bow: Depth.Near,
  staff: Depth.Near,
  book: Depth.Near,
  scroll: Depth.Near,
  map: Depth.Near,
  key: Depth.Near,
  lamp: Depth.Near,
  fern: Depth.Near,
  flower: Depth.Near,
  mushroom: Depth.Near,
  grass: Depth.Near,
}

/** Drops a simple English plural, so "wolves", "berries" and "towers" all find their word. */
function singular(word: string) {
  if (word.length > 3 && word.endsWith('ies')) return `${word.slice(0, -3)}y`
  if (word.length > 3 && word.endsWith('ves')) return `${word.slice(0, -3)}f`
  if (word.length > 3 && (word.endsWith('ches') || word.endsWith('shes') || word.endsWith('sses')))
    return word.slice(0, -2)
  if (word.length > 2 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1)
  return word
}

/**
 * The objects to offer for the split, taken from `text`. Which ones are kept is decided by the order the
 * story names them, because what the act is about tends to be said first and the sky tends to be scenery.
 * What comes back is then ordered back to front, which is the order the split wants. The same word is
 * only offered once, however often the story says it.
 */
export function suggestObjects(text: string, max = 6): string[] {
  const found = new Map<string, { depth: Depth; at: number }>()
  const words = text.toLowerCase().match(/[a-zà-ÿ]+/g) ?? []

  words.forEach((raw, at) => {
    const word = singular(raw)
    const depth = SCENE_WORDS[word]
    if (depth === undefined || found.has(word)) return
    found.set(word, { depth, at })
  })

  return [...found.entries()]
    .sort(([, a], [, b]) => a.at - b.at)
    .slice(0, max)
    .sort(([, a], [, b]) => a.depth - b.depth || a.at - b.at)
    .map(([word]) => word)
}

/**
 * Puts `word` into `names` where `order` (the suggestions, back to front) says it belongs, so picking
 * "fox" after "sky" still leaves the sky at the back. Anything typed by hand stays at the end.
 */
export function withObject(names: string[], word: string, order: string[]) {
  if (names.includes(word)) return names
  const rank = (name: string) => {
    const at = order.indexOf(name)
    return at === -1 ? order.length : at
  }
  const at = names.findIndex((name) => rank(name) > rank(word))
  return at === -1 ? [...names, word] : [...names.slice(0, at), word, ...names.slice(at)]
}
