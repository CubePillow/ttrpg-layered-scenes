/**
 * Saved stories, kept by the backend (backend/saves.py) so any browser can load them.
 * One save is one story, in layers: the party setup first, then play, which later parts of the game fill in.
 */
import type { ArtStyleId } from './artStyles'
import type { Hero } from './heroes'
import type { ScenePrompt } from './aiPrompt'
import type { Settings } from './settings'
import type { StoryPiece } from './story'
import type { AssetSave } from './assets'

export const SAVE_VERSION = 2

export type SavePhase = 'setup' | 'playing' | 'ended'

/** Everything chosen while setting up the party. It is saved on the last step, so loading it opens that step. */
export type SetupSave = {
  title: string
  count: number
  party: Hero[]
  style: ArtStyleId
  gameId: string | null
}

/** Play: the shared story text, the act being played, and the acts drawn so far. */

/** One split layer of a drawn act: how far it was moved (shares of the picture) and resized from where it was cut. */
export type LayerSave = {
  name: string
  pictureId: string
  dx: number
  dy: number
  scale: number
  /** Turned clockwise about its centre, in degrees; a save from before rotation has none, which counts as 0 */
  rotation?: number
  /** Mirrored left to right, in the layer's own frame (before it is turned); a save from before flip has none, which counts as not flipped */
  flipped?: boolean
  hidden: boolean
  /** The repaint instructions this layer went through, oldest first */
  edits?: string[]
  /** The asset picture the layer shows, if it came from the assets or was kept to them */
  asset?: string
  /** What was cut from this layer or out of another to make it ("part removed", "cut out of fox"), which the act's text and prompt mention */
  cuts?: string[]
  /** On the background only: the layers deleted from this act, which the act's text and prompt mention as removed */
  removed?: string[]
}

/** A drawn act. Pictures are kept on the backend and held here by id; the pixel look is made again when shown. */
export type ActSave = {
  number: number
  /** The act's part of the story text, as character positions */
  from: number
  to: number
  prompt: string
  seed: number
  pictureId: string
  layers: LayerSave[]
}

/** Where an act's text starts: right after the text of the acts before it. */
export const actStart = (play: PlaySave | null | undefined, number: number) =>
  Math.max(0, ...(play?.acts ?? []).filter((a) => a.number < number).map((a) => a.to ?? 0))

/** Where the act being played stands: still being written, or drawn */
export type ActState = 'writing' | 'drawn'

/** The step of the act a story was left at, where Load story opens it again */
export type Stage = 'write' | 'draw' | 'split' | 'layers'

/** The picture picked on the drawing page, kept so the Split step opens with it again */
export type PickedSave = {
  act: number
  seed: number
  prompt: string
  pictureId: string
  assets?: { id: string; pictureId: string }[]
}

export type PlaySave = {
  /** The step of the act being played that was open last */
  stage?: Stage
  /** The picture picked for the act being played */
  picked?: PickedSave
  /** The act being played, from 1 */
  act?: number
  /** Kept for saves from before acts */
  scene?: number
  actState?: ActState
  /** The gamemaster's direction for the players' story contributions */
  gmDirection?: string
  story?: StoryPiece[]
  /** Each hero's chosen look: a transparent picture of them standing, by hero id -> picture id (pictures.py) */
  heroLooks?: Record<string, string>
  /** Layers kept to use again in later scenes (data/assets.ts); the heroes' looks are assets too */
  assets?: AssetSave[]
  /** The AI summary of the act being played (drawing page), as the players edited it, and whether it is drawn */
  scenePrompt?: ScenePrompt
  acts?: ActSave[]
  /** The picture prompt as last written on the drawing page, for the act being played */
  draft?: { act: number; prompt: string }
  /** The pictures drawn for the act being played, so the drawing page shows them again instead of drawing anew */
  drawn?: { act: number; pictures: { seed: number; pictureId: string; prompt: string }[] }
} & Record<string, unknown>

export type Save = {
  version: typeof SAVE_VERSION
  phase: SavePhase
  setup: SetupSave
  play: PlaySave | null
  /** The table's settings (settings menu); an old save has none, which means the defaults */
  settings?: Settings
}

/** What the Load story page shows about each save. */
export type SaveSummary = {
  id: string
  saved_at: string
  title: string
  phase: SavePhase
  /** A few words on how far the story got, such as "Set off" or "Act 2 · Writing" */
  progress: string
  style: ArtStyleId | null
  heroes: Pick<Hero, 'name' | 'classId' | 'color'>[]
}

const URL = '/api/saves'

/** A save that is still in the party setup. */
export const setupSave = (setup: SetupSave): Save => ({ version: SAVE_VERSION, phase: 'setup', setup, play: null })

/** All saves, newest first; empty when the backend cannot be reached. */
export async function listSaves(): Promise<SaveSummary[]> {
  try {
    const response = await fetch(URL)
    return response.ok ? await response.json() : []
  } catch {
    return []
  }
}

/** One save, or null when it is gone or the backend cannot be reached. */
export async function loadSave(id: string): Promise<Save | null> {
  try {
    const response = await fetch(`${URL}/${encodeURIComponent(id)}`)
    if (!response.ok) return null
    const save = (await response.json()) as Save
    return save.version === SAVE_VERSION && Array.isArray(save.setup?.party) ? save : null
  } catch {
    return null
  }
}

/** Saves over the save with this id, or makes a new save. Returns the id of the save. */
export async function storeSave(id: string | null, save: Save): Promise<string> {
  const response = await fetch(id ? `${URL}/${encodeURIComponent(id)}` : URL, {
    method: id ? 'PUT' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(save),
  })
  if (!response.ok) throw new Error(`Saving failed (${response.status})`)
  return id ?? ((await response.json()) as { id: string }).id
}

export async function deleteSave(id: string) {
  const response = await fetch(`${URL}/${encodeURIComponent(id)}`, { method: 'DELETE' })
  if (!response.ok) throw new Error(`Deleting failed (${response.status})`)
}
