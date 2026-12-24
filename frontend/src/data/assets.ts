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

/**
 * One kept item in the save: a layer the players want again, with its own id. Items of the same name show as one
 * folder ("tree": an oak, a pine, an autumn tree); the newest is the folder's cover, the one used when the folder is
 * dragged in. A save from before items had their own id kept a folder as one entry with `pictures`: it is read as
 * one item per picture.
 */
/** `imported`: brought in from a file, so it waits in the assets until it is dragged into a scene */
export type AssetSave = { id: string; name: string; pictureId: string; pictures?: string[]; imported?: boolean }

export type Asset = {
  /** "hero:<hero id>" or "prop:<asset id>" */
  id: string
  kind: 'hero' | 'prop'
  name: string
  /** The picture in use: the folder's cover */
  pictureId: string
  /** Every picture of the folder, oldest first, the cover last; a hero has just its look */
  pictures: string[]
  /** The kept items of the folder, each with its own id, in the order of `pictures` (none for a hero) */
  items?: { id: string; pictureId: string }[]
  /** The words that find it in a text, in lower case */
  words: string[]
  hero?: Hero
  /** Every item of the folder was imported: it never goes into a scene by itself */
  imported?: boolean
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
      pictures: [looks[h.id]],
      words: [...wordsOfName(h.name), ...wordsOfName(heroClass(h).name)],
      hero: h,
    }))
  // One folder per name, where its first item was; its id is that item's
  const folders = new Map<string, AssetSave[]>()
  for (const item of itemsOf(save.play)) {
    const key = item.name.toLowerCase()
    folders.set(key, [...(folders.get(key) ?? []), item])
  }
  const props: Asset[] = [...folders.values()].map((items) => ({
    id: `prop:${items[0].id}`,
    kind: 'prop',
    name: items[0].name,
    pictureId: items[items.length - 1].pictureId,
    pictures: items.map((x) => x.pictureId),
    items: items.map((x) => ({ id: x.id, pictureId: x.pictureId })),
    words: wordsOfName(items[0].name),
    ...(items.every((x) => x.imported) ? { imported: true } : {}),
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

/**
 * The kept items, one per picture: an entry of an older save that held a folder (`pictures`) becomes one item per
 * picture, its first keeping the entry's id, the one that was in use last (the cover)
 */
function itemsOf(play: PlaySave | null | undefined): AssetSave[] {
  return (play?.assets ?? []).flatMap((a) => {
    if (!a.pictures || a.pictures.length === 0)
      return [{ id: a.id, name: a.name, pictureId: a.pictureId, ...(a.imported ? { imported: true } : {}) }]
    const all = a.pictures.includes(a.pictureId) ? a.pictures : [...a.pictures, a.pictureId]
    const ordered = [...all.filter((p) => p !== a.pictureId), a.pictureId]
    return ordered.map((pictureId, k) => ({ id: k === 0 ? a.id : `${a.id}-${pictureId}`, name: a.name, pictureId }))
  })
}

/** The folder (by its id, a prop asset id without "prop:") an item's name belongs to: its items' names */
const folderName = (items: AssetSave[], id: string) => items.find((x) => x.id === id)?.name.toLowerCase()

const withItems = (play: PlaySave | null, items: AssetSave[]): PlaySave => ({ ...(play ?? {}), assets: items })

/** The play part of a save with one more kept item, with its own id; one of the same name goes in that folder, as its cover */
export function withProp(
  play: PlaySave | null,
  name: string,
  pictureId: string,
  id: string,
  imported = false,
): PlaySave {
  return withItems(play, [...itemsOf(play), { id, name, pictureId, ...(imported ? { imported: true } : {}) }])
}

/** The play part of a save with another item of a folder as its cover (moved last) */
export function withChosenPicture(play: PlaySave | null, id: string, pictureId: string): PlaySave {
  const items = itemsOf(play)
  const name = folderName(items, id)
  const chosen = items.find((x) => x.name.toLowerCase() === name && x.pictureId === pictureId)
  if (!chosen) return withItems(play, items)
  return withItems(play, [...items.filter((x) => x !== chosen), chosen])
}

/** The play part of a save without one kept item, by its own id: the others of its folder stay */
export function withoutItem(play: PlaySave | null, itemId: string): PlaySave {
  return withItems(
    play,
    itemsOf(play).filter((x) => x.id !== itemId),
  )
}

/** The play part of a save without the item of a folder that has this picture (one item, the first found) */
export function withoutPicture(play: PlaySave | null, id: string, pictureId: string): PlaySave {
  const items = itemsOf(play)
  const name = folderName(items, id)
  const gone = items.find((x) => x.name.toLowerCase() === name && x.pictureId === pictureId)
  return withItems(
    play,
    items.filter((x) => x !== gone),
  )
}

/** The play part of a save without a folder: every item of its name */
export function withoutProp(play: PlaySave | null, id: string): PlaySave {
  const items = itemsOf(play)
  const name = folderName(items, id)
  return withItems(
    play,
    items.filter((x) => x.name.toLowerCase() !== name),
  )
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
