/**
 * The story's asset library: transparent pictures that can be put into any act's scene.
 *
 *   * heroes: each hero's chosen look (play.heroLooks, chosen in the Heroes window after the style step);
 *   * props: layers the players kept from a scene ("Keep in assets" on the layers page), in play.assets.
 *
 * When an act's text names an asset ("Bram draws his sword", "the cat sleeps"), the layers page shows it first and
 * marks it, so it can be dragged straight in. The match is plain word matching, no AI: a hero by name or class,
 * a prop by the words of its name, plurals included ("cats" finds "cat").
 */
import { heroClass, type Hero } from './heroes'
import type { PlaySave, Save } from './saves'

/** A prop kept in the save: a layer the players want again */
export type AssetSave = { id: string; name: string; pictureId: string }

export type Asset = {
  /** "hero:<hero id>" or "prop:<asset id>" */
  id: string
  kind: 'hero' | 'prop'
  name: string
  pictureId: string
  /** The words that find it in a text, in lower case */
  words: string[]
  hero?: Hero
}

const wordsOfName = (name: string) =>
  name
    .toLowerCase()
    .split(/[^a-z0-9']+/)
    .filter((w) => w.length > 1)

/** Every asset of the story: the heroes with a look, in party order, then the props, newest last */
export function library(save: Save | null): Asset[] {
  if (!save) return []
  const looks = save.play?.heroLooks ?? {}
  const heroes: Asset[] = save.setup.party
    .filter((h) => looks[h.id])
    .map((h) => ({
      id: `hero:${h.id}`,
      kind: 'hero',
      name: h.name,
      pictureId: looks[h.id],
      words: [...wordsOfName(h.name), ...wordsOfName(heroClass(h).name)],
      hero: h,
    }))
  const props: Asset[] = (save.play?.assets ?? []).map((a) => ({
    id: `prop:${a.id}`,
    kind: 'prop',
    name: a.name,
    pictureId: a.pictureId,
    words: wordsOfName(a.name),
  }))
  return [...heroes, ...props]
}

/** The words of a text in lower case, each also without a plural ending, so "cats" and "foxes" match */
export function textWords(text: string): Set<string> {
  const out = new Set<string>()
  for (const word of text.toLowerCase().match(/[a-z0-9']+/g) ?? []) {
    const bare = word.replace(/'s$/, '')
    out.add(bare)
    if (bare.endsWith('es') && bare.length > 4) out.add(bare.slice(0, -2))
    if (bare.endsWith('s') && bare.length > 3) out.add(bare.slice(0, -1))
  }
  return out
}

export const isMentioned = (asset: Asset, words: Set<string>) => asset.words.some((w) => words.has(w))

/** The assets with the ones the text names first (in their own order), each marked */
export function forText(assets: Asset[], text: string): { asset: Asset; mentioned: boolean }[] {
  const words = textWords(text)
  const marked = assets.map((asset) => ({ asset, mentioned: isMentioned(asset, words) }))
  return [...marked.filter((m) => m.mentioned), ...marked.filter((m) => !m.mentioned)]
}

/** The play part of a save with one more prop kept; a prop of the same name is replaced by the new picture */
export function withProp(play: PlaySave | null, name: string, pictureId: string, id: string): PlaySave {
  const current = play ?? {}
  const others = (current.assets ?? []).filter((a) => a.name.toLowerCase() !== name.toLowerCase())
  return { ...current, assets: [...others, { id, name, pictureId }] }
}

/** The play part of a save without one prop */
export function withoutProp(play: PlaySave | null, id: string): PlaySave {
  const current = play ?? {}
  return { ...current, assets: (current.assets ?? []).filter((a) => a.id !== id) }
}

const escaped = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The text without the assets it names, so the scene is drawn without them: "Felando sits under a tree" becomes
 * "sits under a tree", and Felando is put in from the assets afterwards, as he looks there. Plurals, "the"/"a" and
 * "'s" go with the name; the commas and spaces left behind are tidied.
 */
const nameIn = (word: string) => new RegExp(`\\b(?:(?:the|a|an)\\s+)?${escaped(word)}(?:'s|es|s)?\\b`, 'gi')

/**
 * The text in pieces, the names of `assets` marked `out`, so a page can show which words the painter will not read
 * (greyed). Joined back, the pieces are the text.
 */
export function assetPieces(text: string, assets: Asset[]): { text: string; out: boolean }[] {
  const marks: [number, number][] = []
  for (const asset of assets)
    for (const word of asset.words)
      for (const m of text.matchAll(nameIn(word))) marks.push([m.index, m.index + m[0].length])
  marks.sort((a, b) => a[0] - b[0])
  const pieces: { text: string; out: boolean }[] = []
  let at = 0
  for (const [from, to] of marks) {
    if (from < at) continue
    if (from > at) pieces.push({ text: text.slice(at, from), out: false })
    pieces.push({ text: text.slice(from, to), out: true })
    at = to
  }
  if (at < text.length) pieces.push({ text: text.slice(at), out: false })
  return pieces
}

export function withoutAssets(text: string, assets: Asset[]): string {
  let out = text
  for (const asset of assets) for (const word of asset.words) out = out.replace(nameIn(word), '')
  return out
    .replace(/\b(?:and|with)\s+(?=and\b|with\b|[,.;!?]|$)/gi, '')
    .replace(/\s+([,.;!?])/g, '$1')
    .replace(/([,;])(?=\s*[,.;!?])/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/(^|[.!?]\s*)[,;]\s*/g, '$1')
    .replace(/(^\s*|[.!?]\s+)(?:and|with)\s+/gi, '$1')
    .trim()
}

/** Words the painter gets when heroes are left out, so it does not draw other people in their place */
export const NO_PEOPLE = 'no people'

/** Words that say nothing to draw on their own: little words and common verbs ("sits", "is", "looks") */
const NOT_A_THING = new Set(
  (
    'a an the and or but with of in on at to by for from into onto under over near next is are was were be been ' +
    'it its he she they them his her their there here this that then now very just also still ' +
    'sit sits sat sitting stand stands stood standing walk walks walked walking run runs ran running look looks ' +
    'looked looking lie lies lay lying sleep sleeps slept sleeping wait waits waited waiting rest rests rested ' +
    'resting smile smiles smiled hold holds held holding go goes went going come comes came coming see sees saw ' +
    'has have had do does did says said quietly slowly together alone'
  ).split(' '),
)

/** Whether a text still names something to draw, besides the assets taken out of it */
export const hasSceneLeft = (text: string) =>
  (text.toLowerCase().match(/[a-z']+/g) ?? []).some((w) => w.length > 1 && !NOT_A_THING.has(w))
