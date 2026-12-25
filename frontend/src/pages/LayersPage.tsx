import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import PixelScene from '../components/pixel-scene/PixelScene'
import {
  ArrowDownIcon,
  ArrowUpIcon,
  EyeIcon,
  LassoIcon,
  MoveIcon,
  RectangleIcon,
  RedoIcon,
  ScissorsIcon,
  TrashIcon,
  UndoIcon,
} from '../components/ui/PixelIcons'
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
import { editLayer, PIXEL_BLOCK, pixelize, splitImage } from '../api/images'
import { pictureData, storePicture } from '../api/pictures'
import { clearPicked, loadPicked, type PickedPicture } from '../data/picked'
import { actStart, loadSave, storeSave, type ActSave, type Save } from '../data/saves'
import { settingsOf, withSettings, type Settings } from '../data/settings'
import { editStory, splitStory, storyText, type StoryPiece } from '../data/story'
import { exportLayersZip, exportScenePng, fileSafe, pictureSize } from '../data/exportScene'
import { keptImage, rubAt, shownImage, startRubbing, type Rubbing } from '../data/eraser'
import { library, withProp, type Asset } from '../data/assets'
import HeroLooks from '../components/heroes/HeroLooks'
import { sceneFromZip } from '../data/importAssets'
import { resizedBox, rotatedBy } from '../data/layerTransform'
import { apply, frameBounds, frameChange, placeLike, type Frame, type Point } from '../data/affine'
import { bakeSelection, previewSelection, selectionOutline, type Shape } from '../data/layerCut'
import styles from './LayersPage.module.css'

/**
 * The tools on the rail at the left of the scene, like an image editor's: one is in use at a time, and the bar
 * above the scene shows its options. Keys: V, E, R.
 */
type Tool = 'move' | 'rect' | 'lasso' | 'erase' | 'repaint'
const TOOLS: { id: Tool; icon: ReactNode; label: string; key: string; tip: string }[] = [
  { id: 'move', icon: <MoveIcon />, label: 'Move', key: 'v', tip: 'Move layers and the selected part' },
  {
    id: 'rect',
    icon: <RectangleIcon />,
    label: 'Rectangle',
    key: 'm',
    tip: 'Select a rectangle of the layer. Shift adds, Ctrl takes away',
  },
  {
    id: 'lasso',
    icon: <LassoIcon />,
    label: 'Lasso',
    key: 'l',
    tip: 'Select a free shape of the layer. Shift adds, Ctrl takes away',
  },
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
/** The smallest a selected part can be made, as a share of the picture's width */
const MIN_PART = 0.01
/** No selection: the layer it was made on is none */
/** What is selected on a layer; `frame` is the box round it once it was turned (until then, the bounds of the shapes) */
type Selection = { layer: number; shapes: Shape[]; frame?: Frame }
const NO_SELECTION: Selection = { layer: -1, shapes: [] }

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
  /** The asset picture this layer shows (put in from the assets, or kept to them), to mark it in the assets panel */
  asset?: string
  /**
   * On the background only, which is never deleted: the names of the layers deleted from this act.
   * Kept here so Undo and Redo bring them back with the layers.
   */
  removed?: string[]
  /** What was cut from this layer or out of another to make it, which the act's text and prompt mention: "part removed" */
  cuts?: string[]
  /** Where the split put it: the saved move and resize are kept relative to this */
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

/** The pixels of each layer picture, read once, to tell a click on what a layer shows from one on its empty corners */
const pixelsOf = new Map<string, ImageData | null>()
function pixels(src: string): ImageData | null | undefined {
  if (pixelsOf.has(src)) return pixelsOf.get(src)
  pixelsOf.set(src, null)
  const img = new Image()
  img.onload = () => {
    const canvas = document.createElement('canvas')
    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    const context = canvas.getContext('2d')
    if (!context) return
    context.drawImage(img, 0, 0)
    pixelsOf.set(src, context.getImageData(0, 0, canvas.width, canvas.height))
  }
  img.src = src
  return undefined
}

/** Whether a point (shares of the stage) falls on a shown pixel of the layer, after its turn and flip */
function showsAt(l: StageLayer, px: number, py: number): boolean {
  const cx = l.x + l.w / 2
  const cy = l.y + l.h / 2
  const turn = (-(l.rotation ?? 0) * Math.PI) / 180
  const dx = px - cx
  const dy = py - cy
  let u = (dx * Math.cos(turn) - dy * Math.sin(turn)) / l.w + 0.5
  const v = (dx * Math.sin(turn) + dy * Math.cos(turn)) / l.h + 0.5
  if (u < 0 || u > 1 || v < 0 || v > 1) return false
  if (l.flipped) u = 1 - u
  const data = pixels(l.image)
  if (!data) return true // Not read yet (or no canvas): the layer's box counts
  const x = Math.min(data.width - 1, Math.floor(u * data.width))
  const y = Math.min(data.height - 1, Math.floor(v * data.height))
  return data.data[(y * data.width + x) * 4 + 3] > 24
}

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
  cuts: l.cuts ?? [],
  asset: l.asset,
})

/** A layer made ready again, put back where it was moved to, with its repaints */
const placeAgain = (
  l: StageLayer,
  m: Omit<ReturnType<typeof moved>, 'rotation' | 'flipped' | 'cuts' | 'asset'> & {
    asset?: string
    rotation?: number
    flipped?: boolean
    cuts?: string[]
  },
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
  cuts: m.cuts,
  asset: m.asset,
})

/** A picture to put on the stage as a layer, and the layer it was made from, whose place, turn and flip it keeps */
type Entry = {
  part: Part
  from: StageLayer
  /** A new picture is cut to its content again and put where `from` showed it; one that is not new is put back as it was */
  changed: boolean
  /** What the layer has apart from what `from` had: a layer cut out of another has no repaints, for one */
  extra?: Partial<StageLayer>
}

/**
 * The layers made ready again with some pictures changed or added (every layer is cut or pixelized again, so
 * they keep sharing one pixel grid and palette), each one in the place it had.
 */
async function restage(entries: Entry[], pixelStyle: boolean): Promise<StageLayer[]> {
  const fresh = await stageLayers(
    entries.map((e) => e.part),
    pixelStyle,
  )
  if (fresh.length !== entries.length) throw new Error('A layer was left with nothing in it.')
  return fresh.map((l, i) => {
    const { from, changed, extra } = entries[i]
    if (!changed) return placeAgain(l, moved(from))
    const { hidden, edits, removed, cuts } = from
    return { ...l, ...placeLike(from, l.start), hidden, edits, removed, cuts, ...extra }
  })
}

/** The repaints, deletions and cuts, as short notes: "tree: autumn leaves", "cat: removed", "fox: part removed" */
const changeNotes = (layers: { name: string; edits?: string[]; removed?: string[]; cuts?: string[] }[]) => [
  ...layers.flatMap((l) => (l.edits ?? []).map((e) => `${l.name}: ${e}`)),
  ...layers.flatMap((l) => (l.removed ?? []).map((name) => `${name}: removed`)),
  ...layers.flatMap((l) => (l.cuts ?? []).map((c) => `${l.name}: ${c}`)),
]

/** The repaints and deletions as lines added to the act's text: " tree: autumn leaves. cat: removed." */
const repaintLines = (layers: { name: string; edits?: string[]; removed?: string[]; cuts?: string[] }[]) =>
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

/** Where a frame sits on the stage, as a layer's box does */
const frameStyle = (f: Frame) => ({
  left: `${f.x * 100}%`,
  top: `${f.y * 100}%`,
  width: `${f.w * 100}%`,
  height: `${f.h * 100}%`,
  transform: f.rotation ? `rotate(${f.rotation}deg)` : undefined,
})

/** A shape of the selection after the stage changed by `change` */
const followShape = (s: Shape, change: Parameters<typeof apply>[0]): Shape => ({
  op: s.op,
  polygon: s.polygon.map((point) => apply(change, point)),
})

/**
 * The picked picture, split into a background and one layer per object.
 * Every object layer can then be dragged to move it and resized from its corner.
 */
/** A layer's asset mark for "not for the assets": the folder does not offer it */
const NOT_ASSET = '-'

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
  /** Back at the Split step with the layers kept: they come back unless the picture is split again */
  const [naming, setNaming] = useState(false)
  /** The layers as they were when this page opened them (or when they were split): Reset goes back to these */
  const entered = useRef<StageLayer[]>([])

  /** A short message in the options bar, such as what was just kept */
  const [notice, setNotice] = useState<string | null>(null)
  const noticeTimer = useRef<number | undefined>(undefined)
  const [splitting, setSplitting] = useState(false)
  /** A short message in the toolbar, such as what was just deleted */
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
  /** The selection on the stage (shares of the picture), and the layer it was made on */
  const [selection, setSelection] = useState<Selection>(NO_SELECTION)
  const shapes = selected !== null && selection.layer === selected ? selection.shapes : NO_SELECTION.shapes
  const turnedFrame = selected !== null && selection.layer === selected ? selection.frame : undefined
  /** The shape being drawn, and how: the tool, whether it adds or subtracts, and the shapes kept from before */
  const [draft, setDraft] = useState<{ shape: Shape; keep: Shape[] } | null>(null)
  const sketch = useRef<{
    tool: 'rect' | 'lasso'
    op: Shape['op']
    keep: Shape[]
    plain: boolean
    start: Point
    points: Point[]
    moved: boolean
  } | null>(null)
  /** The selected part, lifted out of the picture only to show it move: nothing is cut until it is let go */
  const [made, setMade] = useState<{
    shapes: Shape[]
    layer: StageLayer
    frame: Frame
    rest: string
    part: string
  } | null>(null)
  /** Where the selected part is now, while it is dragged and until its new picture is ready */
  const [lifted, setLifted] = useState<Frame | null>(null)
  const grab = useRef<{
    mode: 'move' | 'resize' | 'rotate'
    px: number
    py: number
    frame: Frame
    latest: Frame
  } | null>(null)
  /** A cut is being made: the stage waits for it */
  const [working, setWorking] = useState(false)
  /** The layer whose name is being typed over, after a double click */
  const [renaming, setRenaming] = useState<{ index: number; text: string } | null>(null)
  const renameCancelled = useRef(false)

  useEffect(() => {
    if (!id) return
    loadSave(id).then(async (loaded) => {
      setSave(loaded)
      if (!loaded) return
      // Open the act as it was kept, unless another picture has been picked since
      const kept = loaded.play?.acts?.find((a) => a.number === (openAct ?? loaded.play?.act ?? 1))
      const fresh = openAct ? null : loadPicked(id)
      // Picked but not split yet, and not in this browser tab (Load story, or the steps): the save has it
      const saved = loaded.play?.picked
      if (!openAct && !fresh && saved && saved.act === (loaded.play?.act ?? 1) && (!kept || kept.seed !== saved.seed)) {
        try {
          const image = await pictureData(saved.pictureId)
          setPicked({ image, prompt: saved.prompt, seed: saved.seed, pictureId: saved.pictureId, assets: saved.assets })
          return
        } catch (failure) {
          setError((failure as Error).message)
        }
      }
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
        entered.current = restored
        setSaving('saved')
      } catch (failure) {
        setError((failure as Error).message)
      }
    })
  }, [id, openAct])

  const pixelStyle = save?.setup.style === 'pixel'

  /** Back to the Split step with the layers kept: the objects as they are now, ready to change */
  const backToSplit = () => {
    // The assets put in after the split are not split out of the picture
    const reused = new Set((picked?.assets ?? []).flatMap((p) => library(save).find((a) => a.id === p.id)?.name ?? []))
    setNamesText(
      layers
        .slice(1)
        .map((l) => l.name)
        .filter((name) => !reused.has(name))
        .join(', '),
    )
    setNaming(true)
  }

  /** Opened at the Split step (from the steps, or Load story): once the layers are back, go to it */
  const splitAsked = useRef(new URLSearchParams(window.location.search).get('step') === 'split')
  useEffect(() => {
    if (!splitAsked.current || layers.length === 0) return
    splitAsked.current = false
    backToSplit()
  })

  /** Which step the act is at, kept in the save for Load story */
  const step: 'split' | 'layers' = layers.length === 0 || naming ? 'split' : 'layers'
  useEffect(() => {
    if (!id || !save?.play || arrangeOnly || !picked || save.play.stage === step) return
    const next = { ...save, play: { ...save.play, stage: step } }
    storeSave(id, next)
      .then(() => setSave((now) => (now?.play ? { ...now, play: { ...now.play, stage: step } } : now)))
      .catch(() => undefined)
  }, [id, save, step, arrangeOnly, picked])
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
      const cutOut = await stageLayers(await splitImage(picked.image, names), pixelStyle)
      // The assets the act named and the drawing left out go in now, so the scene has them
      const reused = (picked.assets ?? []).flatMap((p) => {
        const found = library(save).find((a) => a.id === p.id)
        return found
          ? [{ ...found, pictureId: found.pictures.includes(p.pictureId) ? p.pictureId : found.pictureId }]
          : []
      })
      const next = reused.length > 0 ? await withAssets(cutOut, reused) : cutOut
      dropSteps()
      setNaming(false)
      setLayers(next)
      entered.current = next
      setSelected(next.length > 1 ? 1 : null)
      // Kept right away: a split takes the GPU a minute, and a page reload would otherwise lose it
      void keepAct(next)
    } catch (failure) {
      setError((failure as Error).message)
    }
    setSplitting(false)
  }

  /** Earlier versions of the layers, each with the selection that was there, newest last, for Undo */
  const history = useRef<{ layers: StageLayer[]; selection: Selection }[]>([])
  const [undoCount, setUndoCount] = useState(0)
  /** Steps taken back by Undo, newest last, for Redo */
  const future = useRef<{ layers: StageLayer[]; selection: Selection }[]>([])
  const [redoCount, setRedoCount] = useState(0)

  /** Remembers the layers as they are now, so the next change can be undone */
  const remember = () => {
    history.current = [...history.current.slice(-49), { layers, selection }]
    setUndoCount(history.current.length)
    // A new change ends the steps Redo could bring back
    future.current = []
    setRedoCount(0)
  }

  /** Replaces all layers, as one step that Undo can take back */
  const commit = (next: StageLayer[]) => {
    remember()
    setLayers(next)
    setSelection(NO_SELECTION)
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
  const show = (version: StageLayer[], kept: Selection = NO_SELECTION) => {
    setLayers(version)
    // Undo and Redo bring back the selection of that step, as they bring back its layers
    setSelection(kept.layer < version.length ? kept : NO_SELECTION)
    const was = kept.shapes.length > 0 && kept.layer < version.length ? kept.layer : selected
    const still = was !== null && was < version.length ? was : null
    setSelected(still)
    // The repaint box shows the instruction of the version now shown
    setEditText(still === null ? '' : (version[still].edits?.at(-1) ?? ''))
    setSaving('idle')
    void keepAct(version) // Kept at once, so a reload does not bring back an undone repaint
  }

  /** Everything since the page opened is undone in one step (Undo brings it back), and the act is kept so */
  const reset = () => {
    const back = entered.current
    if (back.length === 0) return
    commit(back)
    setSelection(NO_SELECTION)
    setSelected(null)
    void keepAct(back)
  }

  /** A new split: the old layers and their steps are dropped */
  const dropSteps = () => {
    history.current = []
    future.current = []
    setUndoCount(0)
    setRedoCount(0)
    setSelection(NO_SELECTION)
  }

  const undo = () => {
    const last = history.current.at(-1)
    if (!last) return
    history.current = history.current.slice(0, -1)
    future.current = [...future.current, { layers, selection }]
    setUndoCount(history.current.length)
    setRedoCount(future.current.length)
    show(last.layers, last.selection)
  }

  const redo = () => {
    const next = future.current.at(-1)
    if (!next) return
    future.current = future.current.slice(0, -1)
    history.current = [...history.current, { layers, selection }]
    setUndoCount(history.current.length)
    setRedoCount(future.current.length)
    show(next.layers, next.selection)
  }

  /**
   * Repaints the selected layer from a text instruction. The whole layer goes to the model, as the split made it;
   * then every layer is made ready again (one shared pixel palette), keeping where each was moved to.
   */
  const repaint = async () => {
    const index = selected
    const text = editText.trim()
    if (index === null || !text || editing || working) return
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
  // While an asset goes in, the mouse shows it is busy, wherever it is on the page
  useEffect(() => {
    if (!adding) return
    document.documentElement.classList.add('busy')
    return () => document.documentElement.classList.remove('busy')
  }, [adding])
  /**
   * The layers with assets put in front: a hero a third of the picture high, a prop the size it had where it was
   * cut, at the point given, or else standing on the bottom, side by side.
   */
  const withAssets = async (base: StageLayer[], assets: Asset[], at?: { x: number; y: number }) => {
    const added = await Promise.all(assets.map(async (a) => ({ name: a.name, image: await pictureData(a.pictureId) })))
    // Pixel art: every layer again, so all share one grid and palette. Otherwise only the new ones are made ready:
    // the layers already there stay as they are, so dropping one in is quick
    const fresh = pixelStyle
      ? await stageLayers([...base.map((l) => ({ name: l.name, image: l.source, id: l.sourceId })), ...added], true)
      : [...base, ...(await stageLayers(added, false))]
    return fresh.map((l, i) => {
      if (i < base.length) return pixelStyle ? placeAgain(l, moved(base[i])) : base[i]
      const k = i - base.length
      const scale = assets[k]?.kind === 'hero' ? 0.35 / l.h : 1
      const w = l.w * scale
      const h = l.h * scale
      const x = at ? at.x - w / 2 : (k + 1) / (assets.length + 1) - w / 2
      const y = at ? at.y - h / 2 : 0.97 - h
      return { ...l, x, y, w, h, asset: assets[k]?.pictureId }
    })
  }

  const addAsset = async (asset: Asset, at?: { x: number; y: number }) => {
    if (adding) return
    setAdding(asset.id)
    setError(null)
    try {
      const next = await withAssets(layers, [asset], at)
      commit(next)
      setSelected(next.length - 1)
      void keepAct(next)
    } catch (failure) {
      setError((failure as Error).message)
    }
    setAdding(null)
  }

  /** Names whose layer was deleted from the scene (and not put back): the assets panel no longer shows them as in the act */
  const gone = (layers[0]?.removed ?? [])
    .filter((name) => !layers.some((l) => l.name.toLowerCase() === name.toLowerCase()))
    .map((name) => name.toLowerCase())

  /** The text of the act shown here, where the assets it names are looked for */
  const actText = (() => {
    if (!save) return ''
    const number = openAct ?? save.play?.act ?? 1
    const act = save.play?.acts?.find((a) => a.number === number)
    const text = storyText(save.play?.story ?? [])
    return act ? text.slice(act.from, act.to) : text.slice(actStart(save.play, number))
  })()

  /**
   * The heroes and items the act names but the scene lacks, as when the act was split before they were put in
   * automatically: they were not drawn (the drawing left them out to use the assets), so they go in from the
   * assets. Not one whose layer was deleted, and not one the prompt drew. Once each time the page opens an act.
   */
  const placedFor = useRef<string | null>(null)
  useEffect(() => {
    if (!save || !picked || arrangeOnly || naming || splitting || layers.length === 0 || adding) return
    const key = `${openAct ?? save.play?.act ?? 1}:${picked.seed}`
    if (placedFor.current === key) return
    placedFor.current = key
    const have = new Set(layers.map((l) => l.name.toLowerCase()))
    const deleted = new Set((layers[0].removed ?? []).map((n) => n.toLowerCase()))
    // Only the assets chosen as "Use asset" on the drawing page go in: they were left out of the picture. One drawn
    // new is in the picture already (and split out of it), and an imported one waits in the assets
    const all = library(save)
    const missing = (picked.assets ?? []).flatMap((c) => {
      const a = all.find((x) => x.id === c.id || x.pictures.includes(c.pictureId))
      if (!a || have.has(a.name.toLowerCase()) || deleted.has(a.name.toLowerCase())) return []
      return [a.pictures.includes(c.pictureId) ? { ...a, pictureId: c.pictureId } : a]
    })
    if (missing.length === 0) return
    void withAssets(layers, missing)
      .then((next) => {
        commit(next)
        void keepAct(next)
      })
      .catch((failure: Error) => setError(failure.message))
  })

  /**
   * A layer kept to the assets before layers remembered their asset picture is found again by its picture: the
   * picture keeping makes (the layer cut to its content) is the one in the folder. Then the folder lights that
   * picture, instead of showing the layer as one more, not kept.
   */
  const matched = useRef(new Set<string>())
  useEffect(() => {
    if (!save || layers.length === 0) return
    const folders = library(save).filter((a) => a.kind === 'prop')
    layers.forEach((l, index) => {
      const folder = folders.find((f) => f.name.toLowerCase() === l.name.toLowerCase())
      if (index === 0 || !folder || l.asset === NOT_ASSET || (l.asset && folder.pictures.includes(l.asset))) return
      const key = `${l.source.length}:${l.source.slice(-64)}:${folder.pictures.join()}`
      if (matched.current.has(key)) return
      matched.current.add(key)
      void (async () => {
        const cut = await trimLayer(l.source)
        if (!cut) return
        for (const picture of folder.pictures) {
          if ((await pictureData(picture)) !== cut.image) continue
          setLayers((all) =>
            all.map((x) =>
              x.source === l.source && !(x.asset && folder.pictures.includes(x.asset)) ? { ...x, asset: picture } : x,
            ),
          )
          return
        }
      })().catch(() => undefined)
    })
  })

  /** Keeps the selected layer in the asset library, to put into later scenes */
  const [keeping, setKeeping] = useState(false)
  /** Whether the layer is already one of the pictures in the assets */
  const isKept = (l: { asset?: string }) =>
    !!save && !!l.asset && library(save).some((a) => a.pictures.includes(l.asset!))

  const keepAsAsset = async (index: number) => {
    const l = layers[index]
    if (!id || !save || !l || index === 0 || keeping) return
    if (isKept(l)) return // Already a picture in its folder: not added twice
    setKeeping(true)
    setError(null)
    try {
      const cut = await trimLayer(l.source)
      if (!cut) throw new Error('This layer is empty.')
      const pictureId = await storePicture(id, cut.image)
      const next: Save = { ...save, play: withProp(save.play, l.name, pictureId, crypto.randomUUID()) }
      await storeSave(id, next)
      setSave(next)
      // The layer now shows that asset picture
      // Only this layer: another copy of the same picture stays apart, to keep or not
      setLayers((all) => all.map((x, i) => (i === index ? { ...x, asset: pictureId } : x)))
      setSaving('idle')
      saveSoon()
      const folder = library(next).find((x) => x.kind === 'prop' && x.name.toLowerCase() === l.name.toLowerCase())
      const count = folder?.pictures.length ?? 1
      setNotice(
        count > 1
          ? `Added to the ${folder!.name} folder in the assets: ${count} pictures to choose from.`
          : `Kept ${l.name} in the assets: use it in any act.`,
      )
      window.clearTimeout(noticeTimer.current)
      noticeTimer.current = window.setTimeout(() => setNotice(null), 4000)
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
    // Keep a layer selected, so the side panel stays
    setSelected(next.length > 1 ? Math.min(index, next.length - 1) : null)
  }

  /**
   * An item removed from "In this act" leaves the scene too: every layer of that name, or showing one of its
   * pictures, goes at once (one Undo brings them back)
   */
  const removeAsset = (asset: Asset) => {
    const gone = (l: StageLayer, i: number) =>
      i > 0 && (l.name.toLowerCase() === asset.name.toLowerCase() || (!!l.asset && asset.pictures.includes(l.asset)))
    const names = layers.filter(gone).map((l) => l.name)
    if (names.length === 0) return
    const next = layers
      .filter((l, i) => !gone(l, i))
      .map((l, i) => (i === 0 ? { ...l, removed: [...(l.removed ?? []), ...names] } : l))
    commit(next)
    void keepAct(next)
    setSelected(null)
  }

  const chosen = selected !== null ? layers[selected] : undefined
  /** The selected part of the chosen layer, once it is made ready to be shown moving */
  const part = made && made.layer === chosen && made.shapes === shapes ? made : null
  /** What the outline shows: the selection, or while a shape is drawn the selection it is being added to or cut from */
  const shownShapes = useMemo(() => (draft ? [...draft.keep, draft.shape] : shapes), [draft, shapes])
  const outline = useMemo(() => selectionOutline(shownShapes), [shownShapes])
  useEffect(() => {
    if (!chosen || shapes.length === 0) return
    let current = true
    previewSelection(chosen.image, chosen, shapes, turnedFrame)
      .then((lifted) => current && lifted && setMade({ shapes, layer: chosen, ...lifted }))
      .catch(() => undefined)
    return () => {
      current = false
    }
  }, [chosen, shapes, turnedFrame])

  /**
   * Cuts the selection out of the selected layer. `merge` puts it back where `after` says (moved, resized, turned or
   * flipped), `split` makes a layer of it, `delete` drops it. Every layer is made ready again, as for a repaint,
   * and the whole thing is one step for Undo.
   */
  const cutSelection = async (wanted: 'merge' | 'split' | 'delete', after?: Frame) => {
    const index = selected
    if (index === null || shapes.length === 0 || working || editing) return
    const old = layers[index]
    const change = after && part ? frameChange(part.frame, after) : null
    setWorking(true)
    setError(null)
    try {
      const baked = await bakeSelection(old.source, old, shapes, pixelStyle ? PIXEL_BLOCK : 1, wanted, change)
      if (typeof baked === 'string') return // Nothing of this layer selected, or all of it: nothing to change
      const entries: Entry[] = layers.map((l, i) =>
        i === index
          ? {
              part: { name: l.name, image: baked.rest },
              from: l,
              changed: true,
              extra: wanted === 'delete' ? { cuts: [...(l.cuts ?? []), 'part removed'] } : undefined,
            }
          : { part: { name: l.name, image: l.source, id: l.sourceId }, from: l, changed: false },
      )
      let name = ''
      if (wanted === 'split' && baked.part) {
        const used = layers.map((l) => Number(/^Selection (\d+)$/.exec(l.name)?.[1] ?? 0))
        name = `Selection ${Math.max(0, ...used) + 1}`
        const extra = { edits: [], removed: undefined, cuts: [`cut out of ${old.name}`] }
        entries.splice(index + 1, 0, { part: { name, image: baked.part }, from: old, changed: true, extra })
      }
      const next = await restage(entries, pixelStyle)
      commit(next)
      void keepAct(next)
      if (wanted === 'merge' && change) {
        // The outline goes with the part, and the box round it stays turned with it (a flip mirrors the part, not the box)
        setSelection({
          layer: index,
          shapes: shapes.map((s) => followShape(s, change)),
          frame: after && { ...after, flipped: false },
        })
      } else if (wanted === 'split') {
        setSelected(index + 1)
        setEditText('')
      }
    } catch (failure) {
      setError((failure as Error).message)
    } finally {
      setLifted(null)
      setWorking(false)
    }
  }

  /** Starts dragging the selected part (inside its frame), resizing it from the corner or turning it by the round handle */
  const startPart = (event: ReactPointerEvent, mode: 'move' | 'resize' | 'rotate') => {
    event.preventDefault()
    event.stopPropagation()
    if (!part || working) return
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
    grab.current = { mode, px: event.clientX, py: event.clientY, frame: part.frame, latest: part.frame }
    setLifted(part.frame)
  }

  const movePart = (event: ReactPointerEvent) => {
    const g = grab.current
    const area = stage.current
    const size = area?.getBoundingClientRect()
    if (!g || !area || !size) return
    const dx = (event.clientX - g.px) / size.width
    const dy = (event.clientY - g.py) / size.height
    const box = g.frame
    let next: Frame
    if (g.mode === 'move') {
      // The picture is all there is to keep a part in: the part stops at its edge instead of being cut off by it
      const b = frameBounds(box)
      next = {
        ...box,
        x: box.x + Math.min(1 - b.x1, Math.max(-b.x0, dx)),
        y: box.y + Math.min(1 - b.y1, Math.max(-b.y0, dy)),
      }
    } else if (g.mode === 'resize') {
      next = { ...box, ...resizedBox(box, box.rotation, dx, dy, MIN_PART) }
    } else {
      const centre = {
        x: size.left + area.clientLeft + (box.x + box.w / 2) * area.clientWidth,
        y: size.top + area.clientTop + (box.y + box.h / 2) * area.clientHeight,
      }
      next = {
        ...box,
        rotation: rotatedBy(box.rotation, centre, { x: g.px, y: g.py }, { x: event.clientX, y: event.clientY }),
      }
    }
    // Resizing and turning stop where the part would reach past the picture (a little give for rounding)
    const b = frameBounds(next)
    const e = 1e-6
    if (g.mode === 'move' || (b.x0 >= -e && b.y0 >= -e && b.x1 <= 1 + e && b.y1 <= 1 + e)) g.latest = next
    setLifted(g.latest)
  }

  /** Letting go cuts the part out and draws it again where it was left; a click without a move changes nothing */
  const endPart = () => {
    const g = grab.current
    grab.current = null
    if (!g) return
    if (g.latest === g.frame) setLifted(null)
    else void cutSelection('merge', g.latest)
  }

  const flipPart = () => {
    if (!part || working) return
    const after = { ...part.frame, flipped: !part.frame.flipped }
    setLifted(after)
    void cutSelection('merge', after)
  }

  /** The outline drawn so far: the corners of the rectangle, or the lasso's points */
  const outlineOf = (s: { tool: 'rect' | 'lasso'; start: Point; points: Point[] }) => {
    if (s.tool === 'lasso') return s.points
    const b = s.points[s.points.length - 1]
    return [s.start, { x: b.x, y: s.start.y }, b, { x: s.start.x, y: b.y }]
  }

  /** A point of the stage as a share of the picture */
  const pointOf = (event: ReactPointerEvent<SVGSVGElement>): Point => {
    const box = event.currentTarget.getBoundingClientRect()
    return { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height }
  }

  /**
   * Starts a selection. A plain drag makes a new one; with Shift it is added to the one there is,
   * with Ctrl (or Cmd) it is taken out of it; a plain click without a drag deselects.
   */
  const startSketch = (event: ReactPointerEvent<SVGSVGElement>) => {
    if ((tool !== 'rect' && tool !== 'lasso') || working || arrangeOnly) return
    event.preventDefault()
    event.stopPropagation()
    if (selected === null) return // Select from a layer picked in the list
    event.currentTarget.setPointerCapture(event.pointerId)
    const op = event.shiftKey ? 'add' : event.ctrlKey || event.metaKey ? 'subtract' : null
    const start = pointOf(event)
    sketch.current = { tool, op: op ?? 'add', keep: op ? shapes : [], plain: !op, start, points: [start], moved: false }
  }

  const moveSketch = (event: ReactPointerEvent<SVGSVGElement>) => {
    const s = sketch.current
    if (!s) return
    const point = pointOf(event)
    if (Math.hypot(point.x - s.start.x, point.y - s.start.y) > 0.005) s.moved = true
    if (!s.moved) return
    if (s.tool === 'rect') {
      s.points = [s.start, point]
    } else if (
      Math.hypot(point.x - s.points[s.points.length - 1].x, point.y - s.points[s.points.length - 1].y) > 0.003
    ) {
      s.points = [...s.points, point]
    }
    setDraft({ shape: { op: s.op, polygon: outlineOf(s) }, keep: s.keep })
  }

  const endSketch = () => {
    const s = sketch.current
    sketch.current = null
    setDraft(null)
    if (!s || selected === null) return
    if (!s.moved) {
      if (s.plain) setSelection(NO_SELECTION)
      return
    }
    const polygon = outlineOf(s)
    if (polygon.length >= 3) setSelection({ layer: selected, shapes: [...s.keep, { op: s.op, polygon }] })
  }

  /** Keeps the name typed over a layer's name, unless it is empty or was given up with Escape */
  const finishRename = () => {
    const r = renaming
    setRenaming(null)
    if (renameCancelled.current) {
      renameCancelled.current = false
      return
    }
    const name = r?.text.trim()
    if (r && name && name !== layers[r.index]?.name) change(r.index, { name })
  }

  /** Saves the scene as one PNG, or every shown layer as its own PNG in a ZIP, named after the story and the act */
  /**
   * A layers ZIP exported earlier becomes this act's scene again: every layer where it was (its full-size picture
   * is cut to its content, so place, size, turn and flip come back as exported). Undo brings the old scene back
   */
  const sceneInput = useRef<HTMLInputElement>(null)
  const [restoring, setRestoring] = useState(false)
  const importScene = async (file: File) => {
    if (restoring || layers.length === 0) return
    setRestoring(true)
    setError(null)
    try {
      const read = await sceneFromZip(file)
      const background = read.find((l) => l.kind === 'background')
      const rest = read.filter((l) => l !== background)
      if (rest.length === 0 && !background) throw new Error('No layers found in this ZIP.')
      // Without a background in the ZIP, the act's own stays
      const back = background ?? { name: layers[0].name, image: layers[0].source }
      const made = await stageLayers(
        [back, ...rest].map(({ name, image }) => ({ name, image })),
        pixelStyle,
      )
      const looks = save?.play?.heroLooks ?? {}
      const next = made.map((l, i) => {
        if (i === 0) return { ...l, x: 0, y: 0, w: 1, h: 1, start: { x: 0, y: 0, w: 1, h: 1 } }
        const heroId = rest[i - 1]?.heroId
        return heroId && looks[heroId] ? { ...l, asset: looks[heroId] } : l
      })
      commit(next)
      void keepAct(next)
      setSelected(null)
    } catch (failure) {
      setError(`The scene could not be imported: ${(failure as Error).message}`)
    }
    setRestoring(false)
  }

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
      } else {
        // Each layer says what it is, so the ZIP can be imported again as the background, heroes and items
        const looks = Object.entries(save?.play?.heroLooks ?? {})
        const party = save?.setup.party ?? []
        const marked = layers.map((l, i) => {
          const heroId =
            looks.find(([, picture]) => picture === l.asset)?.[0] ??
            party.find((h) => h.name.toLowerCase() === l.name.toLowerCase())?.id
          const kind = i === 0 ? ('background' as const) : heroId ? ('hero' as const) : ('item' as const)
          return { ...l, kind, ...(i > 0 && heroId ? { heroId } : {}) }
        })
        await exportLayersZip(marked, size, pixelStyle, baseName)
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
    // A click on a layer picks it and can drag it at once, as in image editors. The background stays where it is
    // (a click on it reaches the stage), and while a part is selected the selection has the pointer.
    if (index === 0 || working || shapes.length > 0) return
    if (index !== selected && mode === 'move') {
      // The front-most layer that shows a pixel here, not just the one whose box is on top
      const box = stage.current?.getBoundingClientRect()
      const px = box ? (event.clientX - box.left) / box.width : 0
      const py = box ? (event.clientY - box.top) / box.height : 0
      let hit = -1
      for (let i = layers.length - 1; i > 0 && hit < 0; i--)
        if (!layers[i].hidden && showsAt(layers[i], px, py)) hit = i
      if (hit < 0) return // Only the background here: the click reaches the stage
      event.preventDefault()
      event.stopPropagation()
      stage.current?.setPointerCapture(event.pointerId)
      setSelected(hit)
      remember()
      drag.current = { index: hit, mode, px: event.clientX, py: event.clientY, box: layers[hit] }
      return
    }
    event.preventDefault()
    event.stopPropagation()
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
  /** Delete or Backspace: the selected part if there is one, otherwise the selected layer (Undo brings it back) */
  const deleteKey = () => {
    if (shapes.length > 0) return void cutSelection('delete')
    if (selected !== null && selected > 0 && !arrangeOnly && !naming) remove(selected)
  }
  const deleteKeyRef = useRef(deleteKey)
  useEffect(() => {
    pickToolRef.current = pickTool
    deleteKeyRef.current = deleteKey
  })
  // V, E and R pick the tools, as in image editors, unless a text box has the keys
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return
      const target = event.target
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable]')) return
      if (event.key === 'Escape') {
        setSelection(NO_SELECTION) // Esc drops the selection and changes nothing
        return
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault()
        deleteKeyRef.current()
        return
      }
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

  /** Arrow keys nudge the selected layer, and Shift moves it further (Delete is handled for the whole page) */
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

  if (picked && layers.length > 0 && !naming) {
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
          <ActSteps current={3} save={save} saveId={id} />
          <span className={styles.menuRight}>
            <button
              type="button"
              className={styles.tb}
              onClick={() => keepAct()}
              disabled={saving === 'saving' || saving === 'saved'}
            >
              {{ idle: 'Save', saving: 'Saving…', saved: 'Saved ✓', failed: 'Save again' }[saving]}
            </button>
            <MusicToggle className={styles.tb} />
            <a className={styles.tb} href="/" title="Home">
              Home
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
                    : shapes.length > 0
                      ? 'New layer cuts it out · Delete part rubs it away · Move drags it · click empty space to let go'
                      : tool === 'rect' || tool === 'lasso'
                        ? selected === null || selected === 0
                          ? 'Select a layer, then draw round a part of it'
                          : `Draw round a part of ${layers[selected]?.name} · Shift adds · Ctrl takes away`
                        : tool === 'repaint'
                          ? selected === null
                            ? 'Select a layer to repaint'
                            : 'Describe the change under Selected layer'
                          : 'Drag to move · corner resizes · round handle turns · ⇋ flips · arrows nudge')}
            </span>
            {shapes.length > 0 && !arrangeOnly && (
              <>
                <button
                  type="button"
                  className={styles.tb}
                  onClick={() => void cutSelection('split')}
                  disabled={working || editing}
                  title="Make the selected part a layer of its own, above this one"
                  aria-label="Cut to new layer"
                >
                  <ScissorsIcon /> New layer
                </button>
                <button
                  type="button"
                  className={styles.tb}
                  onClick={() => void cutSelection('delete')}
                  disabled={working || editing}
                  title="Delete the selected part from this layer (Delete or Backspace). Undo brings it back"
                >
                  <TrashIcon /> Delete part
                </button>
              </>
            )}
            {working && <span className={styles.hint}>Working…</span>}
          </div>
          <div className={styles.actions}>
            <button type="button" className={styles.tb} onClick={undo} disabled={undoCount === 0} title="Undo (Ctrl+Z)">
              <UndoIcon /> Undo
            </button>
            <button type="button" className={styles.tb} onClick={redo} disabled={redoCount === 0} title="Redo (Ctrl+Y)">
              <RedoIcon /> Redo
            </button>
            <button
              type="button"
              className={styles.tb}
              onClick={reset}
              title="Back to how the layers were when this page opened: deleted layers come back, added ones go. Undo takes it back"
            >
              Reset
            </button>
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
            {!arrangeOnly && (
              <>
                <button
                  type="button"
                  className={styles.tb}
                  onClick={() => sceneInput.current?.click()}
                  disabled={restoring}
                  title="Bring back a scene saved with ⤓ Layers: every layer where it was. Undo takes it back"
                >
                  {restoring ? 'Importing…' : '⤒ Scene'}
                </button>
                <input
                  ref={sceneInput}
                  type="file"
                  accept=".zip,application/zip"
                  hidden
                  aria-label="Import a scene ZIP"
                  onChange={(event) => {
                    const file = event.target.files?.[0]
                    event.target.value = ''
                    if (file) void importScene(file)
                  }}
                />
              </>
            )}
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
                  aria-label={t.id === 'repaint' ? 'Repaint tool' : t.label} // Not the same name as the Repaint button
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
            // A click on the empty grey round the canvas lets go of the selection, as in image editors
            onPointerDown={(event) => event.target === event.currentTarget && setSelection(NO_SELECTION)}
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
              aria-label="The scene"
              // A layer picked by a click is dragged from here (the stage holds the pointer for it)
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onPointerDown={() => setSelection(NO_SELECTION)} // Clicking the picture never picks or drops a layer
              onKeyDown={nudge}
              onDragOver={(event) => {
                if (event.dataTransfer.types.includes('text/asset-id')) event.preventDefault()
              }}
              onDrop={(event) => {
                const found = library(save).find((a) => a.id === event.dataTransfer.getData('text/asset-id'))
                const box = stage.current?.getBoundingClientRect()
                if (!found || !box) return
                event.preventDefault()
                // A picture dragged out of a folder, or the one the folder uses
                const picture = event.dataTransfer.getData('text/asset-picture')
                const asset = picture && found.pictures.includes(picture) ? { ...found, pictureId: picture } : found
                void addAsset(asset, {
                  x: (event.clientX - box.left) / box.width,
                  y: (event.clientY - box.top) / box.height,
                })
              }}
            >
              {adding && (
                // Putting an asset in takes a moment (in pixel art every layer is made again): a ring says so
                <div className={styles.adding} role="status">
                  <span className={styles.ring} aria-hidden="true" />
                  Adding…
                </div>
              )}
              {layers.map((l, i) =>
                l.hidden ? null : (
                  <Fragment key={l.name + i}>
                    <div
                      className={`${styles.layer} ${i === 0 ? styles.background : ''} ${selected === i && shapes.length === 0 ? styles.selected : ''}`}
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
                        src={selected === i && lifted && part ? part.rest : l.image}
                        alt={l.name}
                        draggable={false}
                        className={pixelStyle ? styles.pixel : undefined}
                        style={l.flipped ? { transform: 'scaleX(-1)' } : undefined}
                        onLoad={i === 0 ? (e) => setNatural(e.currentTarget.naturalWidth || 1024) : undefined}
                      />
                      {selected === i && i > 0 && !erasing && shapes.length === 0 && (
                        <span
                          className={styles.turn}
                          aria-hidden="true"
                          onPointerDown={(e) => startDrag(e, i, 'rotate')}
                          onPointerMove={moveDrag}
                          onPointerUp={endDrag}
                          onPointerCancel={endDrag}
                        />
                      )}
                      {selected === i && i > 0 && !erasing && shapes.length === 0 && (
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
                      {selected === i && !erasing && shapes.length === 0 && (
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
                    {selected === i && lifted && part && (
                      // The selected part while it is dragged, drawn as a layer is, in front of the layer it comes from
                      <div className={`${styles.layer} ${styles.lifted}`} style={frameStyle(lifted)} aria-hidden="true">
                        <img
                          src={part.part}
                          alt=""
                          draggable={false}
                          className={pixelStyle ? styles.pixel : undefined}
                          style={lifted.flipped ? { transform: 'scaleX(-1)' } : undefined}
                        />
                      </div>
                    )}
                  </Fragment>
                ),
              )}
              {tool === 'move' && !arrangeOnly && part && (
                <div
                  className={styles.partFrame}
                  style={frameStyle(lifted ?? part.frame)}
                  role="group"
                  aria-label="The selected part: drag to move it, drag the corner to resize it, drag the round handle to rotate it"
                  onPointerDown={(e) => startPart(e, 'move')}
                  onPointerMove={movePart}
                  onPointerUp={endPart}
                  onPointerCancel={endPart}
                >
                  <span
                    className={styles.turn}
                    aria-hidden="true"
                    onPointerDown={(e) => startPart(e, 'rotate')}
                    onPointerMove={movePart}
                    onPointerUp={endPart}
                    onPointerCancel={endPart}
                  />
                  <button
                    type="button"
                    className={styles.flip}
                    aria-label="Flip the selected part"
                    title="Flip left to right"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={flipPart}
                  >
                    <FlipIcon />
                  </button>
                  <span
                    className={styles.handle}
                    aria-hidden="true"
                    onPointerDown={(e) => startPart(e, 'resize')}
                    onPointerMove={movePart}
                    onPointerUp={endPart}
                    onPointerCancel={endPart}
                  />
                </div>
              )}
              <svg
                className={styles.outline}
                viewBox="0 0 1 1"
                preserveAspectRatio="none"
                style={{
                  pointerEvents: (tool === 'rect' || tool === 'lasso') && !arrangeOnly ? 'auto' : 'none',
                  cursor: 'crosshair',
                }}
                aria-hidden="true"
                data-testid="selection"
                onPointerDown={startSketch}
                onPointerMove={moveSketch}
                onPointerUp={endSketch}
                onPointerCancel={endSketch}
              >
                {outline.length > 0 &&
                  (() => {
                    // The outline goes with the part while it is dragged
                    const change = lifted && part && !draft ? frameChange(part.frame, lifted) : null
                    const d = outline
                      .map(
                        (ring) =>
                          'M' +
                          ring
                            .map((point) => {
                              const p = change ? apply(change, point) : point
                              return `${p.x} ${p.y}`
                            })
                            .join('L') +
                          'Z',
                      )
                      .join('')
                    return (
                      <>
                        <path
                          d={d}
                          fillRule="evenodd"
                          className={styles.outlineLight}
                          vectorEffect="non-scaling-stroke"
                        />
                        <path
                          d={d}
                          fillRule="evenodd"
                          className={styles.outlineDark}
                          vectorEffect="non-scaling-stroke"
                        />
                      </>
                    )
                  })()}
              </svg>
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
                      {renaming?.index === i ? (
                        <span className={styles.layerName}>
                          <img src={l.image} alt="" className={pixelStyle ? styles.pixel : undefined} />
                          <input
                            className={styles.nameInput}
                            aria-label={`Rename ${l.name}`}
                            value={renaming.text}
                            maxLength={40}
                            autoFocus
                            onFocus={(e) => e.target.select()}
                            onChange={(e) => setRenaming({ index: i, text: e.target.value })}
                            onBlur={finishRename}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') finishRename()
                              if (e.key === 'Escape') {
                                renameCancelled.current = true
                                finishRename()
                              }
                            }}
                          />
                        </span>
                      ) : (
                        <button
                          type="button"
                          className={styles.layerName}
                          title={arrangeOnly ? undefined : 'Double-click to rename'}
                          onClick={() => setSelected(i)}
                          onDoubleClick={() => !arrangeOnly && setRenaming({ index: i, text: l.name })}
                        >
                          <img src={l.image} alt="" className={pixelStyle ? styles.pixel : undefined} />
                          {l.name}
                        </button>
                      )}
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
                              <ArrowUpIcon />
                            </button>
                            <button
                              type="button"
                              className={styles.eye}
                              aria-label={`Move ${l.name} to the back`}
                              title="Further to the back"
                              disabled={i === 1}
                              onClick={() => reorder(i, -1)}
                            >
                              <ArrowDownIcon />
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
                            title="Delete this layer (Delete key)"
                            onClick={() => remove(i)}
                          >
                            <TrashIcon />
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
                    disabled={keeping || isKept(layers[selected])}
                    title={
                      isKept(layers[selected])
                        ? 'Already in the assets'
                        : 'Keep this layer, to drag it into later scenes'
                    }
                  >
                    {keeping ? 'Keeping…' : isKept(layers[selected]) ? '★ Kept' : '★ Keep'}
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
                <button
                  type="button"
                  className={styles.tb}
                  onClick={backToSplit}
                  title="Back to Split: change the objects, or come back to these layers"
                >
                  Back
                </button>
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
            gone={gone}
            inScene={layers.slice(1).map((l) => l.name.toLowerCase())}
            scenePictures={layers.flatMap((l) => (l.hidden || !l.asset ? [] : [l.asset]))}
            useHint={!arrangeOnly ? 'Drag into the scene, or click to add it.' : undefined}
            onUse={!arrangeOnly ? (asset) => void addAsset(asset) : undefined}
            onForgetInAct={!arrangeOnly ? removeAsset : undefined}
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
          <ActSteps current={2} save={save} saveId={id} />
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
        <Panel className={styles.panel}>
          <header className={styles.header}>
            <div>
              <Eyebrow>
                Act {roman(openAct ?? save?.play?.act ?? 1)}
                {openAct && openAct < (save?.play?.act ?? 1) ? ' · drawn earlier' : ''}
              </Eyebrow>
              <SectionTitle className={styles.title}>{save?.setup.title ?? 'Layers'}</SectionTitle>
            </div>
          </header>
          {picked && !arrangeOnly && (layers.length === 0 || naming) && (
            <GuideHint>
              {splitting
                ? GUIDANCE.layers.splitting
                : layers.length === 0 || naming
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
          ) : layers.length === 0 || naming ? (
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
                {naming && layers.length > 0 ? (
                  // Back here with layers: the two ways on, side by side, said in a line
                  <span className={styles.choice}>
                    <span className={styles.hint}>Split again, or keep the current split?</span>
                    <Button
                      onClick={() => setNaming(false)}
                      disabled={splitting}
                      title="Back to the layers as they are, with your edits"
                    >
                      Keep current split
                    </Button>
                    <Button
                      variant="primary"
                      disabled={names.length === 0 || names.length > MAX_OBJECTS || splitting}
                      onClick={split}
                      title="New layers from these names; your edits go"
                    >
                      {splitting ? 'Splitting…' : 'Split again'}
                    </Button>
                  </span>
                ) : (
                  <Button
                    variant="primary"
                    disabled={names.length === 0 || names.length > MAX_OBJECTS || splitting}
                    onClick={split}
                  >
                    {splitting ? 'Splitting…' : 'Split'}
                  </Button>
                )}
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
