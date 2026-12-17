import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import PixelScene from '../components/pixel-scene/PixelScene'
import {
  ActSteps,
  Button,
  Eyebrow,
  GuideHint,
  MusicToggle,
  Panel,
  SectionTitle,
  SettingsMenu,
  TextInput,
} from '../components/ui'
import { GUIDANCE } from '../data/guidance'
import { roman } from '../data/roman'
import { editLayer, pixelize, splitImage } from '../api/images'
import { pictureData, storePicture } from '../api/pictures'
import { clearPicked, loadPicked, type PickedPicture } from '../data/picked'
import { actStart, loadSave, storeSave, type ActSave, type Save } from '../data/saves'
import { settingsOf, withSettings, type Settings } from '../data/settings'
import { editStory, splitStory, storyText, type StoryPiece } from '../data/story'
import { exportLayersZip, exportScenePng, fileSafe, pictureSize } from '../data/exportScene'
import { keptImage, rubAt, shownImage, startRubbing, type Rubbing } from '../data/eraser'
import { library, withProp, type Asset } from '../data/assets'
import HeroLooks from '../components/heroes/HeroLooks'
import { resizedBox, rotatedBy } from '../data/layerTransform'
import styles from './LayersPage.module.css'

/**
 * The tools on the rail at the left of the scene, like an image editor's: one is in use at a time, and the bar
 * above the scene shows its options. Keys: V, E, R.
 */
type Tool = 'move' | 'erase' | 'repaint'
const TOOLS: { id: Tool; icon: string; label: string; key: string; tip: string }[] = [
  { id: 'move', icon: '✥', label: 'Move', key: 'v', tip: 'Move and resize layers' },
  { id: 'erase', icon: '🧽', label: 'Eraser', key: 'e', tip: 'Rub out bits the cut-out left' },
  { id: 'repaint', icon: '✎', label: 'Repaint', key: 'r', tip: 'Change a layer by describing it' },
]

/** Eraser sizes: the brush radius in screen pixels */
const BRUSHES = [
  { label: 'S', px: 5 },
  { label: 'M', px: 12 },
  { label: 'L', px: 24 },
]

const MAX_OBJECTS = 8
/** The smallest a layer can be made, as a share of the picture's width */
const MIN_SIZE = 0.04

const saveId = () => new URLSearchParams(window.location.search).get('save')
/** `?act=2` opens an act already drawn, to look at its layers and move them again */
const actParam = () => Number(new URLSearchParams(window.location.search).get('act')) || null

/** A layer on the stage. Place and size are shares of the picture (0 to 1), so they hold at any stage size. */
type StageLayer = {
  name: string
  /** What is shown: the layer cut to its content, in pixel art for pixel-art stories */
  image: string
  /** The whole layer as the split made it, which is what gets kept; and its id once kept */
  source: string
  sourceId?: string
  x: number
  y: number
  w: number
  h: number
  /** Turned clockwise about the centre of its box, in degrees */
  rotation: number
  /** Mirrored left to right in its own frame, before it is turned */
  flipped: boolean
  hidden: boolean
  /** The repaint instructions this layer went through, oldest first; they also go into the act's prompt */
  edits?: string[]
  /**
   * On the background only, which is never deleted: the names of the layers deleted from this act.
   * Kept here so Undo and Redo bring them back with the layers.
   */
  removed?: string[]
  /** Where the split put it, for Reset */
  start: { x: number; y: number; w: number; h: number }
}

/** The part of a layer that is not see-through, cut out, with where it was in the picture. */
async function trimLayer(src: string) {
  const picture = new Image()
  picture.src = src
  await picture.decode()
  const { width: W, height: H } = picture
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const context = canvas.getContext('2d')!
  context.drawImage(picture, 0, 0)
  const alpha = context.getImageData(0, 0, W, H).data
  let left = W
  let top = H
  let right = -1
  let bottom = -1
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (alpha[(y * W + x) * 4 + 3] > 127) {
        if (x < left) left = x
        if (x > right) right = x
        if (y < top) top = y
        if (y > bottom) bottom = y
      }
    }
  }
  if (right < 0) return null // Nothing in this layer
  const cut = document.createElement('canvas')
  cut.width = right - left + 1
  cut.height = bottom - top + 1
  cut.getContext('2d')!.drawImage(canvas, -left, -top)
  return { image: cut.toDataURL(), x: left / W, y: top / H, w: cut.width / W, h: cut.height / H }
}

type Part = { name: string; image: string; id?: string }

/** The split layers made ready for the stage: cut to their content, and turned into pixel art if the story is. */
async function stageLayers(parts: Part[], pixelStyle: boolean): Promise<StageLayer[]> {
  const layer = (part: Part, image: string, box: { x: number; y: number; w: number; h: number }): StageLayer => ({
    name: part.name,
    image,
    source: part.image,
    sourceId: part.id,
    ...box,
    rotation: 0,
    flipped: false,
    hidden: false,
    start: box,
  })
  if (pixelStyle) {
    // All layers on one pixel grid with one palette, each cut to what it shows
    const { grid, layers: pixels } = await pixelize(parts.map(({ name, image }) => ({ name, image })))
    const [W, H] = grid
    return pixels.map((l, i) => layer(parts[i], l.image, { x: l.x / W, y: l.y / H, w: l.width / W, h: l.height / H }))
  }
  const cut = await Promise.all(parts.map((p) => trimLayer(p.image)))
  return parts.flatMap((p, i) => (cut[i] ? [layer(p, cut[i].image, cut[i])] : []))
}

/** Moves, resizes, turns and flips from where each layer was cut, as kept in the save */
const moved = (l: StageLayer) => ({
  dx: l.x - l.start.x,
  dy: l.y - l.start.y,
  scale: l.w / l.start.w,
  rotation: l.rotation,
  flipped: l.flipped,
  hidden: l.hidden,
  edits: l.edits ?? [],
  removed: l.removed,
})

/** A layer made ready again, put back where it was moved to, with its repaints */
const placeAgain = (
  l: StageLayer,
  m: Omit<ReturnType<typeof moved>, 'rotation' | 'flipped'> & { rotation?: number; flipped?: boolean },
): StageLayer => ({
  ...l,
  x: l.x + m.dx,
  y: l.y + m.dy,
  w: l.w * m.scale,
  h: l.h * m.scale,
  rotation: m.rotation ?? 0, // A save from before rotation has none
  flipped: m.flipped ?? false, // Nor has one from before flip
  hidden: m.hidden,
  edits: m.edits,
  removed: m.removed,
})

/** The repaints and deletions, as short notes: "tree: autumn leaves", "cat: removed" */
const changeNotes = (layers: { name: string; edits?: string[]; removed?: string[] }[]) => [
  ...layers.flatMap((l) => (l.edits ?? []).map((e) => `${l.name}: ${e}`)),
  ...layers.flatMap((l) => (l.removed ?? []).map((name) => `${name}: removed`)),
]

/** The repaints and deletions as lines added to the act's text: " tree: autumn leaves. cat: removed." */
const repaintLines = (layers: { name: string; edits?: string[]; removed?: string[] }[]) =>
  changeNotes(layers)
    .map((note) => ` ${note}.`)
    .join('')

/**
 * The story with this act's text ending in the current repaint lines instead of the ones saved before,
 * so a repaint shows on the story and drawing pages too, and Undo takes its line out again.
 */
function storyWithRepaints(story: StoryPiece[], start: number, before: string, after: string, writer: string) {
  const { earlier, current } = splitStory(story, start)
  let text = storyText(current)
  // The notes may have been written without their first space, after text that already ended in one
  for (const old of [before, before.trimStart()]) {
    if (old && text.endsWith(old)) {
      text = text.slice(0, -old.length)
      break
    }
  }
  const lines = /\s$/.test(text) ? after.trimStart() : after
  return [...earlier, ...editStory(current, text + lines, writer)]
}

/** The act's prompt with the repaints added, each once: "…, tree: autumn leaves" */
function promptWithEdits(base: string, layers: StageLayer[]) {
  const added = changeNotes(layers).filter((e) => !base.includes(e))
  return [base, ...added].join(', ')
}

/**
 * The picked picture, split into a background and one layer per object.
 * Every object layer can then be dragged to move it and resized from its corner.
 */
export default function LayersPage() {
  const id = saveId()
  const openAct = actParam()
  /** The picture to split: the one just picked on the drawing page, or the act's kept picture */
  const [picked, setPicked] = useState<(PickedPicture & { pictureId?: string }) | null>(() =>
    id && !openAct ? loadPicked(id) : null,
  )
  const [save, setSave] = useState<Save | null>(null)
  const [saving, setSaving] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle')
  /** An act drawn earlier can only be arranged again: its layers move and resize, nothing is redrawn or removed */
  const arrangeOnly = openAct !== null && save !== null && openAct < (save.play?.act ?? 1)
  /** The objects to cut out, comma separated, back to front, as in the prototype */
  const [namesText, setNamesText] = useState('')
  const names = [
    ...new Set(
      namesText
        .split(',')
        .map((n) => n.trim())
        .filter(Boolean),
    ),
  ]
  const [layers, setLayers] = useState<StageLayer[]>([])
  const [selected, setSelected] = useState<number | null>(null)
  const [splitting, setSplitting] = useState(false)
  /** A short message in the toolbar, such as what was just deleted */
  const [notice, setNotice] = useState<string | null>(null)
  const noticeTimer = useRef<number | undefined>(undefined)
  /** Changing the selected layer by a text instruction */
  const [editText, setEditText] = useState('')
  const [editing, setEditing] = useState(false)
  const [editNote, setEditNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** Saving the scene or its layers as files */
  const [exporting, setExporting] = useState<'scene' | 'layers' | null>(null)
  const stage = useRef<HTMLDivElement>(null)
  /** The grey work area round the canvas; the canvas is fitted into it, or zoomed */
  const area = useRef<HTMLDivElement>(null)
  const [areaSize, setAreaSize] = useState({ w: 600, h: 600 })
  const [zoom, setZoom] = useState<'fit' | number>('fit')
  /** The picture's size in pixels (pictures are square) */
  const [natural, setNatural] = useState(1024)
  useEffect(() => {
    const el = area.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(([entry]) =>
      setAreaSize({ w: entry.contentRect.width, h: entry.contentRect.height }),
    )
    watch.observe(el)
    return () => watch.disconnect()
  })
  const fitSide = Math.max(120, Math.min(areaSize.w, areaSize.h) - 40)
  const side = zoom === 'fit' ? fitSide : Math.round(natural * zoom)
  const zoomBy = (factor: number) =>
    setZoom(Math.min(4, Math.max(0.1, Math.round((side / natural) * factor * 100) / 100)))
  /** The drag going on: moving a layer, or resizing it from its corner */
  const drag = useRef<{
    index: number
    mode: 'move' | 'resize' | 'rotate'
    px: number
    py: number
    box: StageLayer
  } | null>(null)
  /** The eraser: on or off, its size, and the stroke being rubbed */
  const [tool, setTool] = useState<Tool>('move')
  const erasing = tool === 'erase'
  const [brush, setBrush] = useState(BRUSHES[1].px)
  const rubbing = useRef<{ index: number; r: Rubbing; frame: number } | null>(null)

  useEffect(() => {
    if (!id) return
    loadSave(id).then(async (loaded) => {
      setSave(loaded)
      if (!loaded) return
      // Open the act as it was kept, unless another picture has been picked since
      const kept = loaded.play?.acts?.find((a) => a.number === (openAct ?? loaded.play?.act ?? 1))
      const fresh = openAct ? null : loadPicked(id)
      if (!kept || (fresh && fresh.seed !== kept.seed)) return
      try {
        const image = await pictureData(kept.pictureId)
        const parts = await Promise.all(
          kept.layers.map(async (l) => ({ name: l.name, image: await pictureData(l.pictureId), id: l.pictureId })),
        )
        const restored = (await stageLayers(parts, loaded.setup.style === 'pixel')).map((l, i) => {
          const m = kept.layers[i]
          return placeAgain(l, { ...m, edits: m.edits ?? [], removed: m.removed })
        })
        setPicked({ image, prompt: kept.prompt, seed: kept.seed, pictureId: kept.pictureId })
        setLayers(restored)
        setSaving('saved')
      } catch (failure) {
        setError((failure as Error).message)
      }
    })
  }, [id, openAct])

  const pixelStyle = save?.setup.style === 'pixel'
  const drawLink = id ? `/draw?save=${encodeURIComponent(id)}` : '/saves'
  const storyLink = id ? `/story?save=${encodeURIComponent(id)}` : '/saves'

  /**
   * Keeps the act: the picked picture and every layer go to the backend once (only their ids go in the save),
   * then the save gets the act with how each layer was moved, and the act counts as drawn.
   */
  const keepAct = async (current: StageLayer[] = layers): Promise<Save | null> => {
    if (!id || !save || !picked || saving === 'saving') return null
    setSaving('saving')
    setError(null)
    try {
      const pictureId = picked.pictureId ?? (await storePicture(id, picked.image))
      const ids = await Promise.all(current.map((l) => l.sourceId ?? storePicture(id, l.source)))
      setPicked({ ...picked, pictureId })
      // Remember which pictures are kept, so they are not sent again
      const kept = new Map(current.map((l, i) => [l.source, ids[i]]))
      setLayers((all) => all.map((l) => ({ ...l, sourceId: l.sourceId ?? kept.get(l.source) })))
      const number = openAct ?? save.play?.act ?? 1
      // An earlier act keeps its text and the act being written stays the current one
      const past = number < (save.play?.act ?? 1)
      const start = actStart(save.play, number)
      const before = repaintLines(save.play?.acts?.find((a) => a.number === number)?.layers ?? [])
      const oldStory = save.play?.story ?? []
      const writer = splitStory(oldStory, start).current.at(-1)?.heroId ?? save.setup.party[0]?.id ?? ''
      const story = past ? oldStory : storyWithRepaints(oldStory, start, before, repaintLines(current), writer)
      const earlier = save.play?.acts?.find((a) => a.number === number)
      const act: ActSave = {
        number,
        from: past && earlier ? earlier.from : start,
        to: past && earlier ? earlier.to : storyText(story).length,
        // A prompt changed on the drawing page since the picture was picked wins
        // and the repaints are added, so Undo of a repaint takes its words out again
        prompt: promptWithEdits(save.play?.draft?.act === number ? save.play.draft.prompt : picked.prompt, current),
        seed: picked.seed,
        pictureId,
        layers: current.map((l, i) => ({ name: l.name, pictureId: ids[i], ...moved(l) })),
      }
      const play = save.play ?? {}
      const next: Save = {
        ...save,
        phase: 'playing',
        play: {
          ...play,
          story,
          act: past ? play.act : number,
          actState: past ? play.actState : 'drawn',
          acts: [...(play.acts ?? []).filter((a) => a.number !== number), act],
        },
      }
      await storeSave(id, next)
      setSave(next)
      setSaving('saved')
      return next
    } catch (failure) {
      setError((failure as Error).message)
      setSaving('failed')
      return null
    }
  }

  const split = async () => {
    if (!picked || names.length === 0 || names.length > MAX_OBJECTS || splitting) return
    setError(null)
    setSplitting(true)
    try {
      const next = await stageLayers(await splitImage(picked.image, names), pixelStyle)
      setLayers(next)
      setSelected(next.length > 1 ? 1 : null)
      // Kept right away: a split takes the GPU a minute, and a page reload would otherwise lose it
      void keepAct(next)
    } catch (failure) {
      setError((failure as Error).message)
    }
    setSplitting(false)
  }

  /** Earlier versions of the layers, newest last, for Undo */
  const history = useRef<StageLayer[][]>([])
  const [undoCount, setUndoCount] = useState(0)
  /** Steps taken back by Undo, newest last, for Redo */
  const future = useRef<StageLayer[][]>([])
  const [redoCount, setRedoCount] = useState(0)

  /** Remembers the layers as they are now, so the next change can be undone */
  const remember = () => {
    history.current = [...history.current.slice(-49), layers]
    setUndoCount(history.current.length)
    // A new change ends the steps Redo could bring back
    future.current = []
    setRedoCount(0)
  }

  /** Replaces all layers, as one step that Undo can take back */
  const commit = (next: StageLayer[]) => {
    remember()
    setLayers(next)
    setSaving('idle')
    saveSoon()
  }

  /**
   * Moves, resizes, order and hiding are kept a moment after the last change, so the save (and an act
   * reopened from the story's history) always has the layers where they were left
   */
  const saveTimer = useRef<number | undefined>(undefined)
  const keepRef = useRef<() => Promise<unknown>>(async () => null)
  const saveSoon = () => {
    window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => void keepRef.current(), 800)
  }

  /** Changes one layer. A drag records one step when it starts, so its moves pass `record = false`. */
  const change = (index: number, box: Partial<StageLayer>, record = true) => {
    if (record) remember()
    setLayers((all) => all.map((l, i) => (i === index ? { ...l, ...box } : l)))
    setSaving('idle')
    saveSoon()
  }

  /** Shows an earlier or later version of the layers */
  const show = (version: StageLayer[]) => {
    setLayers(version)
    const still = selected !== null && selected < version.length ? selected : null
    setSelected(still)
    // The repaint box shows the instruction of the version now shown
    setEditText(still === null ? '' : (version[still].edits?.at(-1) ?? ''))
    setSaving('idle')
    void keepAct(version) // Kept at once, so a reload does not bring back an undone repaint
  }

  /** Back to naming the objects: the layers and their steps are dropped */
  const splitAgain = () => {
    history.current = []
    future.current = []
    setUndoCount(0)
    setRedoCount(0)
    setLayers([])
  }

  const undo = () => {
    const last = history.current.at(-1)
    if (!last) return
    history.current = history.current.slice(0, -1)
    future.current = [...future.current, layers]
    setUndoCount(history.current.length)
    setRedoCount(future.current.length)
    show(last)
  }

  const redo = () => {
    const next = future.current.at(-1)
    if (!next) return
    future.current = future.current.slice(0, -1)
    history.current = [...history.current, layers]
    setUndoCount(history.current.length)
    setRedoCount(future.current.length)
    show(next)
  }

  /**
   * Repaints the selected layer from a text instruction. The whole layer goes to the model, as the split made it;
   * then every layer is made ready again (one shared pixel palette), keeping where each was moved to.
   */
  const repaint = async () => {
    const index = selected
    const text = editText.trim()
    if (index === null || !text || editing) return
    setEditing(true)
    setEditNote(null)
    setError(null)
    try {
      const { image, accepted } = await editLayer(layers[index].source, layers[index].name, text)
      const parts = layers.map((l, i) => ({
        name: l.name,
        image: i === index ? image : l.source,
        id: i === index ? undefined : l.sourceId,
      }))
      const fresh = await stageLayers(parts, pixelStyle)
      const next = fresh.map((l, i) => {
        const m = moved(layers[i])
        return placeAgain(l, i === index ? { ...m, edits: [...m.edits, text] } : m)
      })
      commit(next)
      void keepAct(next) // A repaint is GPU work too, so it is kept at once
      if (!accepted) setEditNote('The model was not sure about this change; Undo takes it back.')
    } catch (failure) {
      setError((failure as Error).message)
    }
    setEditing(false)
  }

  /**
   * Puts a hero's chosen look into the scene as a new layer: a third of the picture high, standing at the bottom,
   * or where it was dropped. Like a repaint, every layer is made ready again so a pixel story keeps one palette.
   */
  const [adding, setAdding] = useState<string | null>(null)
  const addAsset = async (asset: Asset, at?: { x: number; y: number }) => {
    if (adding) return
    setAdding(asset.id)
    setError(null)
    try {
      const image = await pictureData(asset.pictureId)
      const parts = [
        ...layers.map((l) => ({ name: l.name, image: l.source, id: l.sourceId })),
        { name: asset.name, image },
      ]
      const fresh = await stageLayers(parts, pixelStyle)
      const added = fresh[fresh.length - 1]
      // A hero stands a third of the picture high; a prop keeps the size it had where it was cut
      const scale = asset.kind === 'hero' ? 0.35 / added.h : 1
      const w = added.w * scale
      const h = added.h * scale
      const x = at ? at.x - w / 2 : 0.5 - w / 2
      const y = at ? at.y - h / 2 : 0.97 - h
      const next = fresh.map((l, i) => (i < layers.length ? placeAgain(l, moved(layers[i])) : { ...l, x, y, w, h }))
      commit(next)
      setSelected(next.length - 1)
      void keepAct(next)
    } catch (failure) {
      setError((failure as Error).message)
    }
    setAdding(null)
  }

  /** The text of the act shown here, where the assets it names are looked for */
  const actText = (() => {
    if (!save) return ''
    const number = openAct ?? save.play?.act ?? 1
    const act = save.play?.acts?.find((a) => a.number === number)
    const text = storyText(save.play?.story ?? [])
    return act ? text.slice(act.from, act.to) : text.slice(actStart(save.play, number))
  })()

  /** Keeps the selected layer in the asset library, to put into later scenes */
  const [keeping, setKeeping] = useState(false)
  const keepAsAsset = async (index: number) => {
    const l = layers[index]
    if (!id || !save || !l || index === 0 || keeping) return
    setKeeping(true)
    setError(null)
    try {
      const cut = await trimLayer(l.source)
      if (!cut) throw new Error('This layer is empty.')
      const pictureId = await storePicture(id, cut.image)
      const next: Save = { ...save, play: withProp(save.play, l.name, pictureId, crypto.randomUUID()) }
      await storeSave(id, next)
      setSave(next)
      setNotice(`Kept ${l.name} in the assets (on the left): use it in any act.`)
    } catch (failure) {
      setError((failure as Error).message)
    }
    setKeeping(false)
  }

  /** Deletes an object layer; the background always stays */
  const remove = (index: number) => {
    if (index === 0) return
    // The background remembers the deleted layer, so the act's text and prompt can say it is gone
    const next = layers
      .filter((_, i) => i !== index)
      .map((l, i) => (i === 0 ? { ...l, removed: [...(l.removed ?? []), layers[index].name] } : l))
    commit(next)
    void keepAct(next) // Kept at once, like a repaint, so the text and prompt follow
    // Keep a layer selected, so the side panel stays; the note says how to get the deleted one back
    setSelected(next.length > 1 ? Math.min(index, next.length - 1) : null)
    setNotice(`Deleted ${layers[index].name}. Undo brings it back.`)
    window.clearTimeout(noticeTimer.current)
    noticeTimer.current = window.setTimeout(() => setNotice(null), 4000)
  }

  /** A short message in the toolbar that goes away by itself */
  const flash = (message: string) => {
    setNotice(message)
    window.clearTimeout(noticeTimer.current)
    noticeTimer.current = window.setTimeout(() => setNotice(null), 4000)
  }

  /** Saves the scene as one PNG, or every shown layer as its own PNG in a ZIP, named after the story and the act */
  const exportAs = async (kind: 'scene' | 'layers') => {
    if (exporting || layers.length === 0) return
    setExporting(kind)
    setError(null)
    try {
      const size = await pictureSize(layers[0].source)
      const act = openAct ?? save?.play?.act ?? 1
      const baseName = `${fileSafe(save?.setup.title ?? 'scene')}-act-${act}`
      if (kind === 'scene') {
        await exportScenePng(layers, size, pixelStyle, baseName)
        flash('Saved the scene as a PNG.')
      } else {
        await exportLayersZip(layers, size, pixelStyle, baseName)
        flash('Saved every shown layer as a PNG, in one ZIP.')
      }
    } catch {
      setError('The export did not work. Please try again.')
    } finally {
      setExporting(null)
    }
  }

  /** Moves an object layer one place to the front (+1) or the back (-1); the background stays at the back */
  const reorder = (index: number, step: 1 | -1) => {
    const to = index + step
    if (index === 0 || to < 1 || to >= layers.length) return
    const next = [...layers]
    ;[next[index], next[to]] = [next[to], next[index]]
    commit(next)
    setSelected(to)
  }

  // Ctrl+Z undoes, Ctrl+Y or Ctrl+Shift+Z redoes (Cmd on a Mac), except while typing in a field
  const undoRef = useRef(undo)
  const redoRef = useRef(redo)
  useEffect(() => {
    undoRef.current = undo
    redoRef.current = redo
    keepRef.current = () => keepAct()
  })
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return
      const key = event.key.toLowerCase()
      const wantsRedo = key === 'y' || (key === 'z' && event.shiftKey)
      if (key !== 'z' && !wantsRedo) return
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return
      event.preventDefault()
      if (wantsRedo) redoRef.current()
      else undoRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  /** The table's settings are kept with the story, at once */
  const changeSettings = (next: Settings) => {
    if (!id || !save) return
    const kept = withSettings(save, next)
    setSave(kept)
    storeSave(id, kept).catch(() => setError('The settings could not be kept. Is the backend running?'))
  }

  /** Keeps the act (if it is not kept yet), then the story goes on with the next act, written after this one's text */
  const nextAct = async () => {
    if (!id) return
    const kept = saving === 'saved' ? save : await keepAct()
    if (!kept) return
    const play = kept.play ?? {}
    try {
      await storeSave(id, { ...kept, play: { ...play, act: (play.act ?? 1) + 1, actState: 'writing' } })
      clearPicked(id)
      window.location.assign(`/story?save=${encodeURIComponent(id)}`)
    } catch (failure) {
      setError((failure as Error).message)
    }
  }

  const startDrag = (event: ReactPointerEvent, index: number, mode: 'move' | 'resize' | 'rotate') => {
    if (index === 0) return // The background stays where it is
    event.preventDefault()
    event.stopPropagation()
    setSelected(index)
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
    remember()
    drag.current = { index, mode, px: event.clientX, py: event.clientY, box: layers[index] }
  }

  const moveDrag = (event: ReactPointerEvent) => {
    const d = drag.current
    const area = stage.current
    const size = area?.getBoundingClientRect()
    if (!d || !area || !size) return
    const dx = (event.clientX - d.px) / size.width
    const dy = (event.clientY - d.py) / size.height
    if (d.mode === 'move') {
      change(d.index, { x: d.box.x + dx, y: d.box.y + dy }, false)
    } else if (d.mode === 'resize') {
      // From the bottom right corner, keeping the layer's shape
      change(d.index, resizedBox(d.box, d.box.rotation, dx, dy, MIN_SIZE), false)
    } else {
      // Turns about the centre of the layer's box, which sits inside the stage's border
      const centre = {
        x: size.left + area.clientLeft + (d.box.x + d.box.w / 2) * area.clientWidth,
        y: size.top + area.clientTop + (d.box.y + d.box.h / 2) * area.clientHeight,
      }
      const rotation = rotatedBy(d.box.rotation, centre, { x: d.px, y: d.py }, { x: event.clientX, y: event.clientY })
      change(d.index, { rotation }, false)
    }
  }

  const endDrag = () => {
    drag.current = null
  }

  /** Picks a tool; Repaint goes straight to the box where the change is described */
  const pickTool = (next: Tool) => {
    setTool(next)
    if (next === 'repaint') window.setTimeout(() => document.getElementById('repaint')?.focus(), 0)
  }
  const pickToolRef = useRef(pickTool)
  useEffect(() => {
    pickToolRef.current = pickTool
  })
  // V, E and R pick the tools, as in image editors, unless a text box has the keys
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return
      const target = event.target
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable]')) return
      const found = TOOLS.find((t) => t.key === event.key.toLowerCase())
      if (!found) return
      event.preventDefault()
      pickToolRef.current(found.id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  /** Point of a pointer event in the layer's box, 0 to 1 across, and the brush as a share of the box's width */
  const pointIn = (event: ReactPointerEvent) => {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
    return {
      u: (event.clientX - box.left) / box.width,
      v: (event.clientY - box.top) / box.height,
      size: brush / box.width,
    }
  }

  /** The stroke shows as it goes, at most once a frame */
  const showRubbing = () => {
    const now = rubbing.current
    if (!now || now.frame) return
    now.frame = requestAnimationFrame(() => {
      now.frame = 0
      const image = shownImage(now.r)
      setLayers((all) => all.map((l, i) => (i === now.index ? { ...l, image } : l)))
    })
  }

  const startRub = async (event: ReactPointerEvent, index: number) => {
    event.preventDefault()
    event.stopPropagation()
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
    const point = pointIn(event)
    const l = layers[index]
    remember()
    try {
      const r = await startRubbing(l.image, l.source, l.start)
      rubbing.current = { index, r, frame: 0 }
      rubAt(r, point.u, point.v, point.size)
      showRubbing()
    } catch (failure) {
      setError((failure as Error).message)
    }
  }

  const moveRub = (event: ReactPointerEvent) => {
    const now = rubbing.current
    if (!now) return
    const point = pointIn(event)
    rubAt(now.r, point.u, point.v, point.size)
    showRubbing()
  }

  /** The end of a stroke: both pictures change, the kept one is stored again, and Undo takes the stroke back */
  const endRub = () => {
    const now = rubbing.current
    if (!now) return
    rubbing.current = null
    cancelAnimationFrame(now.frame)
    const image = shownImage(now.r)
    const source = keptImage(now.r)
    setLayers((all) => all.map((l, i) => (i === now.index ? { ...l, image, source, sourceId: undefined } : l)))
    setSaving('idle')
    saveSoon()
  }

  /** Arrow keys nudge the selected layer; Shift moves it further */
  const nudge = (event: KeyboardEvent) => {
    if (selected === null || selected === 0) return
    const step = event.shiftKey ? 0.05 : 0.01
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    }
    const move = moves[event.key]
    if (!move) return
    event.preventDefault()
    const l = layers[selected]
    change(selected, { x: l.x + move[0], y: l.y + move[1] })
  }

  const percent = (n: number) => `${n * 100}%`

  if (picked && layers.length > 0) {
    const act = openAct ?? save?.play?.act ?? 1
    const zoomPercent = Math.round((side / natural) * 100)
    return (
      <div className={styles.app}>
        <header className={styles.menubar}>
          <strong className={styles.appTitle}>{save?.setup.title ?? 'Layers'}</strong>
          <span className={styles.appAct}>
            Act {roman(act)}
            {openAct && openAct < (save?.play?.act ?? 1) ? ' · drawn earlier' : ''}
          </span>
          <ActSteps current={2} />
          <span className={styles.menuRight}>
            <button
              type="button"
              className={styles.tb}
              onClick={() => keepAct()}
              disabled={saving === 'saving' || saving === 'saved'}
            >
              {{ idle: 'Save', saving: 'Saving…', saved: 'Saved ✓', failed: 'Save again' }[saving]}
            </button>
            <MusicToggle />
            <a className={styles.tb} href="/" title="Home">
              ⌂
            </a>
          </span>
        </header>
        <div className={styles.optionsBar}>
          <div className={styles.options}>
            <span className={styles.toolName}>{TOOLS.find((t) => t.id === tool)?.label}</span>
            {tool === 'erase' && (
              <span className={styles.brushes} role="radiogroup" aria-label="Eraser size">
                {BRUSHES.map((b) => (
                  <button
                    key={b.label}
                    type="button"
                    role="radio"
                    aria-checked={brush === b.px}
                    className={styles.brush}
                    onClick={() => setBrush(b.px)}
                  >
                    <span style={{ width: b.px, height: b.px }} aria-hidden="true" />
                    {b.label}
                  </button>
                ))}
              </span>
            )}
            <span className={notice ? styles.notice : styles.hint} role="status">
              {notice ??
                (arrangeOnly
                  ? 'This act is drawn: its layers can be moved, resized, reordered and hidden'
                  : tool === 'erase'
                    ? selected === null || selected === 0
                      ? 'Select a layer to erase from'
                      : `Rub over ${layers[selected]?.name} · Undo takes a stroke back`
                    : tool === 'repaint'
                      ? selected === null
                        ? 'Select a layer to repaint'
                        : 'Describe the change under Selected layer'
                      : 'Drag to move · corner resizes · round handle turns · ⇋ flips · arrows nudge')}
            </span>
          </div>
          <div className={styles.actions}>
            <button type="button" className={styles.tb} onClick={undo} disabled={undoCount === 0} title="Undo (Ctrl+Z)">
              ↶ Undo
            </button>
            <button type="button" className={styles.tb} onClick={redo} disabled={redoCount === 0} title="Redo (Ctrl+Y)">
              ↷ Redo
            </button>
            <button
              type="button"
              className={styles.tb}
              onClick={() =>
                commit(layers.map((l) => ({ ...l, ...l.start, rotation: 0, flipped: false, hidden: false })))
              }
            >
              Reset
            </button>
            {!arrangeOnly && (
              <button type="button" className={styles.tb} onClick={splitAgain}>
                Split again
              </button>
            )}
            <button
              type="button"
              className={styles.tb}
              onClick={() => void exportAs('scene')}
              disabled={exporting !== null}
              title="Save the scene as it looks now, as one PNG"
            >
              {exporting === 'scene' ? 'Saving…' : '⤓ PNG'}
            </button>
            <button
              type="button"
              className={styles.tb}
              onClick={() => void exportAs('layers')}
              disabled={exporting !== null}
              title="Save every shown layer as its own PNG, in one ZIP"
            >
              {exporting === 'layers' ? 'Saving…' : '⤓ Layers'}
            </button>
          </div>
        </div>
        <div className={`${styles.work} ${arrangeOnly ? styles.noRail : ''}`}>
          {!arrangeOnly && (
            <nav className={styles.rail} aria-label="Tools">
              {TOOLS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={styles.railTool}
                  aria-pressed={tool === t.id}
                  title={`${t.label} (${t.key.toUpperCase()}) · ${t.tip}`}
                  onClick={() => pickTool(t.id)}
                >
                  <span aria-hidden="true">{t.icon}</span>
                  <span className={styles.railLabel}>{t.label}</span>
                </button>
              ))}
            </nav>
          )}
          <div
            ref={area}
            className={styles.canvasArea}
            onWheel={(event) => {
              if (!event.ctrlKey && !event.altKey) return
              event.preventDefault()
              zoomBy(event.deltaY < 0 ? 1.25 : 0.8)
            }}
          >
            <div
              ref={stage}
              className={`${styles.stage} ${erasing ? styles.erasing : ''}`}
              style={{ width: side, height: side }}
              tabIndex={0}
              aria-label="The scene: drag a layer to move it, drag its corner to resize it, arrow keys nudge it"
              onPointerDown={() => setSelected(null)}
              onKeyDown={nudge}
              onDragOver={(event) => {
                if (event.dataTransfer.types.includes('text/asset-id')) event.preventDefault()
              }}
              onDrop={(event) => {
                const asset = library(save).find((a) => a.id === event.dataTransfer.getData('text/asset-id'))
                const box = stage.current?.getBoundingClientRect()
                if (!asset || !box) return
                event.preventDefault()
                void addAsset(asset, {
                  x: (event.clientX - box.left) / box.width,
                  y: (event.clientY - box.top) / box.height,
                })
              }}
            >
              {layers.map((l, i) =>
                l.hidden ? null : (
                  <div
                    key={l.name + i}
                    className={`${styles.layer} ${i === 0 ? styles.background : ''} ${selected === i ? styles.selected : ''}`}
                    style={{
                      left: percent(l.x),
                      top: percent(l.y),
                      width: percent(l.w),
                      height: percent(l.h),
                      transform: l.rotation ? `rotate(${l.rotation}deg)` : undefined,
                    }}
                    onPointerDown={(e) =>
                      !erasing
                        ? startDrag(e, i, 'move')
                        : selected === i
                          ? void startRub(e, i)
                          : (e.stopPropagation(), setSelected(i))
                    }
                    onPointerMove={(e) => (rubbing.current ? moveRub(e) : moveDrag(e))}
                    onPointerUp={() => (rubbing.current ? endRub() : endDrag())}
                    onPointerCancel={() => (rubbing.current ? endRub() : endDrag())}
                  >
                    <img
                      src={l.image}
                      alt={l.name}
                      draggable={false}
                      className={pixelStyle ? styles.pixel : undefined}
                      style={l.flipped ? { transform: 'scaleX(-1)' } : undefined}
                      onLoad={i === 0 ? (e) => setNatural(e.currentTarget.naturalWidth || 1024) : undefined}
                    />
                    {selected === i && i > 0 && !erasing && (
                      <span
                        className={styles.turn}
                        aria-hidden="true"
                        onPointerDown={(e) => startDrag(e, i, 'rotate')}
                        onPointerMove={moveDrag}
                        onPointerUp={endDrag}
                        onPointerCancel={endDrag}
                      />
                    )}
                    {selected === i && i > 0 && !erasing && (
                      // A plain click: its pointer-down must not start a move or deselect the layer
                      <button
                        type="button"
                        className={styles.flip}
                        aria-label={`Flip ${l.name}`}
                        title="Flip left to right"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={() => change(i, { flipped: !l.flipped })}
                      >
                        <FlipIcon />
                      </button>
                    )}
                    {selected === i && !erasing && (
                      <span
                        className={styles.handle}
                        aria-hidden="true"
                        onPointerDown={(e) => startDrag(e, i, 'resize')}
                        onPointerMove={moveDrag}
                        onPointerUp={endDrag}
                        onPointerCancel={endDrag}
                      />
                    )}
                  </div>
                ),
              )}
            </div>
          </div>
          <div className={styles.side}>
            <details className={styles.pane} open>
              <summary className={styles.panelHead}>Layers</summary>
              <ol className={styles.list}>
                {/* Like an editor: the front layer on top, the background at the bottom */}
                {layers
                  .map((l, i) => [l, i] as const)
                  .reverse()
                  .map(([l, i]) => (
                    <li key={l.name + i} className={selected === i ? styles.current : undefined}>
                      <button type="button" className={styles.layerName} onClick={() => setSelected(i)}>
                        <img src={l.image} alt="" className={pixelStyle ? styles.pixel : undefined} />
                        {l.name}
                      </button>
                      <span className={styles.tools}>
                        {i > 0 && (
                          <>
                            <button
                              type="button"
                              className={styles.eye}
                              aria-label={`Move ${l.name} to the front`}
                              title="Further to the front"
                              disabled={i === layers.length - 1}
                              onClick={() => reorder(i, 1)}
                            >
                              ▲
                            </button>
                            <button
                              type="button"
                              className={styles.eye}
                              aria-label={`Move ${l.name} to the back`}
                              title="Further to the back"
                              disabled={i === 1}
                              onClick={() => reorder(i, -1)}
                            >
                              ▼
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          className={styles.eye}
                          aria-pressed={!l.hidden}
                          aria-label={l.hidden ? `Show ${l.name}` : `Hide ${l.name}`}
                          title={l.hidden ? 'Show' : 'Hide'}
                          onClick={() => change(i, { hidden: !l.hidden })}
                        >
                          <EyeIcon open={!l.hidden} />
                        </button>
                        {i > 0 && !arrangeOnly && (
                          <button
                            type="button"
                            className={`${styles.eye} ${styles.bin}`}
                            aria-label={`Delete ${l.name}`}
                            title="Delete this layer"
                            onClick={() => remove(i)}
                          >
                            <BinIcon />
                          </button>
                        )}
                      </span>
                    </li>
                  ))}
              </ol>
            </details>
            {!arrangeOnly && (
              <details className={styles.pane} open>
                <summary className={styles.panelHead}>
                  Selected layer{' '}
                  <span className={styles.panelNote}>
                    {selected !== null && layers[selected] ? layers[selected].name : 'no layer selected'}
                  </span>
                </summary>
                {selected === null || !layers[selected] ? (
                  <p className={styles.assetHint}>Click a layer in the scene or in Layers.</p>
                ) : (
                  <form
                    className={styles.editBox}
                    onSubmit={(event) => {
                      event.preventDefault()
                      repaint()
                    }}
                  >
                    <label htmlFor="repaint" className={styles.editTitle}>
                      ✎ Repaint the {layers[selected].name}
                    </label>
                    <span className={styles.hint}>Describe the change</span>
                    <textarea
                      id="repaint"
                      className={styles.editText}
                      rows={4}
                      placeholder="e.g. autumn leaves, orange and red"
                      value={editText}
                      maxLength={300}
                      disabled={editing}
                      onChange={(e) => setEditText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault()
                          repaint()
                        }
                      }}
                    />
                    <button
                      type="submit"
                      className={`${styles.tb} ${styles.go}`}
                      disabled={!editText.trim() || editing}
                    >
                      {editing ? 'Repainting… (~30 s)' : 'Repaint'}
                    </button>
                    {editNote && <span className={styles.hint}>{editNote}</span>}
                  </form>
                )}
                {!arrangeOnly && selected !== null && selected > 0 && layers[selected] && (
                  <button
                    type="button"
                    className={styles.tb}
                    onClick={() => void keepAsAsset(selected)}
                    disabled={keeping}
                    title="Keep this layer, to drag it into later scenes"
                  >
                    {keeping ? 'Keeping…' : '★ Keep'}
                  </button>
                )}
              </details>
            )}
          </div>
        </div>
        <footer className={styles.statusBar}>
          <span className={styles.zoom} role="group" aria-label="Zoom">
            <button type="button" className={styles.tb} title="Zoom out (Ctrl+wheel)" onClick={() => zoomBy(0.8)}>
              −
            </button>
            <span className={styles.zoomValue}>{zoomPercent}%</span>
            <button type="button" className={styles.tb} title="Zoom in (Ctrl+wheel)" onClick={() => zoomBy(1.25)}>
              +
            </button>
            <button
              type="button"
              className={styles.tb}
              aria-pressed={zoom === 'fit'}
              title="Fit the canvas in the window"
              onClick={() => setZoom('fit')}
            >
              Fit
            </button>
            <button
              type="button"
              className={styles.tb}
              aria-pressed={zoom !== 'fit' && zoomPercent === 100}
              title="Actual size"
              onClick={() => setZoom(1)}
            >
              100%
            </button>
          </span>
          <span className={styles.statusText}>
            {natural} × {natural} px
            {selected !== null && layers[selected] ? ` · ${layers[selected].name}` : ''}
          </span>
          {error && (
            <span className={styles.statusError} role="alert">
              {error}
            </span>
          )}
          <span className={styles.statusRight}>
            {openAct && openAct < (save?.play?.act ?? 1) ? (
              <>
                <a className={styles.tb} href={storyLink}>
                  Back
                </a>
                <a className={styles.tb} href={storyLink}>
                  Back to the story →
                </a>
              </>
            ) : (
              <>
                <a className={styles.tb} href={drawLink}>
                  Back
                </a>
                <button
                  type="button"
                  className={`${styles.tb} ${styles.go}`}
                  onClick={nextAct}
                  disabled={saving === 'saving'}
                >
                  {saving === 'saving' ? 'Saving…' : `Write act ${(save?.play?.act ?? 1) + 1} →`}
                </button>
              </>
            )}
          </span>
        </footer>
        {saveId() && save && (
          <HeroLooks
            saveId={saveId()!}
            save={save}
            onChange={setSave}
            actText={!arrangeOnly ? actText : undefined}
            useHint={!arrangeOnly ? 'Drag into the scene, or click to add it.' : undefined}
            onUse={!arrangeOnly ? (asset) => void addAsset(asset) : undefined}
            adding={adding}
          />
        )}
      </div>
    )
  }

  return (
    <div className={styles.page}>
      <PixelScene highlight={null} className={styles.scene} />
      <div className={styles.shade} />
      <main className={styles.content}>
        <div className={styles.topBar}>
          <ActSteps current={2} />
          <div className={styles.topActions}>
            <Button href="/">Home</Button>
            <MusicToggle />
            {save && <SettingsMenu settings={settingsOf(save)} onChange={changeSettings} />}
            {layers.length > 0 && (
              <Button onClick={() => keepAct()} disabled={saving === 'saving' || saving === 'saved'}>
                {{ idle: 'Save', saving: 'Saving…', saved: 'Saved ✓', failed: 'Save again' }[saving]}
              </Button>
            )}
          </div>
        </div>
        <Panel className={`${styles.panel} ${layers.length > 0 ? styles.workspace : ''}`}>
          <header className={styles.header}>
            <div>
              <Eyebrow>
                Act {roman(openAct ?? save?.play?.act ?? 1)}
                {openAct && openAct < (save?.play?.act ?? 1) ? ' · drawn earlier' : ''}
              </Eyebrow>
              <SectionTitle className={styles.title}>{save?.setup.title ?? 'Layers'}</SectionTitle>
            </div>
          </header>
          {picked && !arrangeOnly && layers.length === 0 && (
            <GuideHint>
              {splitting
                ? GUIDANCE.layers.splitting
                : layers.length === 0
                  ? GUIDANCE.layers.name
                  : GUIDANCE.layers.arrange}
            </GuideHint>
          )}

          {!picked ? (
            <>
              <p>No picture picked yet.</p>
              <Button variant="primary" href={drawLink}>
                Draw the scene
              </Button>
            </>
          ) : layers.length === 0 ? (
            <>
              <div className={styles.editor}>
                <div className={styles.picture}>
                  <img
                    src={pixelStyle && picked.pixel ? picked.pixel : picked.image}
                    alt="The picked picture"
                    className={pixelStyle ? styles.pixel : undefined}
                  />
                  {splitting && <span className={styles.working}>Cutting out {names.length} objects…</span>}
                </div>
                <div className={styles.side}>
                  <span className={styles.sideTitle}>Objects to cut out</span>
                  <TextInput
                    label="Back to front, with commas"
                    placeholder="cottage, tree, fox"
                    value={namesText}
                    maxLength={500}
                    disabled={splitting}
                    onChange={(e) => setNamesText(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && split()}
                  />
                  <span className={styles.hint}>
                    {names.length > MAX_OBJECTS
                      ? `At most ${MAX_OBJECTS} objects at once`
                      : `${names.length} object${names.length === 1 ? '' : 's'} + the background`}
                  </span>
                </div>
              </div>
              <footer className={styles.footer}>
                <Button href={drawLink}>Back</Button>
                <Button
                  variant="primary"
                  disabled={names.length === 0 || names.length > MAX_OBJECTS || splitting}
                  onClick={split}
                >
                  {splitting ? 'Splitting…' : 'Split'}
                </Button>
              </footer>
            </>
          ) : null}

          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
        </Panel>
        {saveId() && save && (
          <HeroLooks
            saveId={saveId()!}
            save={save}
            onChange={setSave}
            actText={layers.length > 0 && !arrangeOnly ? actText : undefined}
            useHint={layers.length > 0 && !arrangeOnly ? 'Drag into the scene, or click to add it.' : undefined}
            onUse={layers.length > 0 && !arrangeOnly ? (asset) => void addAsset(asset) : undefined}
            adding={adding}
          />
        )}
      </main>
    </div>
  )
}

/** A small pixel eye; struck through when the layer is hidden. */
function EyeIcon({ open }: { open: boolean }) {
  return (
    <svg width="18" height="14" viewBox="0 0 9 7" shapeRendering="crispEdges" aria-hidden="true" fill="currentColor">
      <rect x="3" y="1" width="3" height="1" />
      <rect x="1" y="2" width="2" height="1" />
      <rect x="6" y="2" width="2" height="1" />
      <rect x="0" y="3" width="1" height="1" />
      <rect x="8" y="3" width="1" height="1" />
      <rect x="1" y="4" width="2" height="1" />
      <rect x="6" y="4" width="2" height="1" />
      <rect x="3" y="5" width="3" height="1" />
      {open ? (
        <rect x="4" y="3" width="1" height="1" />
      ) : (
        <path d="M0 6h1v1H0zM1 5h1v1H1zM7 1h1v1H7zM8 0h1v1H8zM2 4h1v1H2zM3 3h1v1H3zM5 3h1v1H5zM6 2h1v1H6zM4 3h1v1H4z" />
      )}
    </svg>
  )
}

/** A solid and an outlined pixel triangle on either side of a dashed line: the picture turned over. */
function FlipIcon() {
  return (
    <svg width="22" height="18" viewBox="0 0 11 9" shapeRendering="crispEdges" aria-hidden="true" fill="currentColor">
      {/* The solid triangle, pointing left */}
      <rect x="3" y="1" width="1" height="1" />
      <rect x="2" y="2" width="2" height="1" />
      <rect x="1" y="3" width="3" height="1" />
      <rect x="0" y="4" width="4" height="1" />
      <rect x="1" y="5" width="3" height="1" />
      <rect x="2" y="6" width="2" height="1" />
      <rect x="3" y="7" width="1" height="1" />
      {/* The outlined one, pointing right */}
      <rect x="7" y="1" width="1" height="7" />
      <rect x="8" y="2" width="1" height="1" />
      <rect x="9" y="3" width="1" height="1" />
      <rect x="10" y="4" width="1" height="1" />
      <rect x="9" y="5" width="1" height="1" />
      <rect x="8" y="6" width="1" height="1" />
      {/* The dashed line between them */}
      <rect x="5" y="0" width="1" height="1" />
      <rect x="5" y="2" width="1" height="1" />
      <rect x="5" y="4" width="1" height="1" />
      <rect x="5" y="6" width="1" height="1" />
      <rect x="5" y="8" width="1" height="1" />
    </svg>
  )
}

/** A small pixel bin. */
function BinIcon() {
  return (
    <svg width="12" height="14" viewBox="0 0 6 7" shapeRendering="crispEdges" aria-hidden="true" fill="currentColor">
      <rect x="2" y="0" width="2" height="1" />
      <rect x="0" y="1" width="6" height="1" />
      <rect x="1" y="2" width="1" height="5" />
      <rect x="3" y="2" width="1" height="4" />
      <rect x="4" y="2" width="1" height="5" />
      <rect x="1" y="6" width="4" height="1" />
    </svg>
  )
}
