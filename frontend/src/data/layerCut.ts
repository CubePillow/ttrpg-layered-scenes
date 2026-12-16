/**
 * Cutting a selected part out of a layer's picture: the selection as a mask, the picture split into the selected
 * part and the rest, and the pieces drawn again (moved, resized, turned or flipped) as new pictures.
 * The mask and the splitting work on plain pixel arrays, so they run (and are tested) without a canvas.
 */
import {
  apply,
  compose,
  frameAffine,
  imageAffine,
  invert,
  sourceAffine,
  type Affine,
  type Cut,
  type Frame,
  type Point,
} from './affine'

/** One drag of the rectangle or lasso tool: added to the selection, or taken out of it. The points are in some pixel space. */
export type Shape = { op: 'add' | 'subtract'; polygon: Point[] }

/** A pixel counts as part of a layer when it is more than half opaque, the rule the layers are trimmed and pixelized by */
export const SOLID = 127

/**
 * The pixels inside a polygon: 1 inside, 0 outside, a pixel being inside when its centre is.
 * With `block` above 1 whole blocks of block x block pixels are taken by their centre instead,
 * so the cut follows the big pixels of a pixel-art layer and no block is split in two.
 */
export function polygonMask(polygon: Point[], width: number, height: number, block = 1): Uint8Array {
  const mask = new Uint8Array(width * height)
  const rows = Math.ceil(height / block)
  const columns = Math.ceil(width / block)
  for (let row = 0; row < rows; row++) {
    const y = (row + 0.5) * block
    const crossings: number[] = []
    polygon.forEach((p, i) => {
      const q = polygon[(i + 1) % polygon.length]
      if (p.y <= y !== q.y <= y) crossings.push(p.x + ((y - p.y) * (q.x - p.x)) / (q.y - p.y))
    })
    crossings.sort((a, b) => a - b)
    for (let k = 0; k + 1 < crossings.length; k += 2) {
      // The blocks whose centre lies between this pair of crossings
      const from = Math.max(0, Math.ceil(crossings[k] / block - 0.5))
      const to = Math.min(columns, Math.ceil(crossings[k + 1] / block - 0.5))
      for (let column = from; column < to; column++) {
        for (let py = row * block; py < Math.min(height, (row + 1) * block); py++) {
          mask.fill(1, py * width + column * block, py * width + Math.min(width, (column + 1) * block))
        }
      }
    }
  }
  return mask
}

/** The selection as one mask: each shape in turn is added to what is selected, or taken out of it. */
export function selectionMask(shapes: Shape[], width: number, height: number, block = 1): Uint8Array {
  const mask = new Uint8Array(width * height)
  for (const shape of shapes) {
    const inside = polygonMask(shape.polygon, width, height, block)
    for (let i = 0; i < mask.length; i++) {
      if (shape.op === 'add') mask[i] ||= inside[i]
      else if (inside[i]) mask[i] = 0
    }
  }
  return mask
}

/** The same shapes in the pixels of another picture, given where that picture's pixels are on the stage */
export const shapesInPixels = (shapes: Shape[], pixelsToStage: Affine): Shape[] => {
  const toPixels = invert(pixelsToStage)
  return shapes.map((s) => ({ op: s.op, polygon: s.polygon.map((p) => apply(toPixels, p)) }))
}

/** The picture twice: only the masked pixels (`part`), and everything but them (`rest`). Both keep the full size. */
export function splitByMask(rgba: Uint8ClampedArray, mask: Uint8Array) {
  const part = new Uint8ClampedArray(rgba)
  const rest = new Uint8ClampedArray(rgba)
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) rest.fill(0, i * 4, i * 4 + 4)
    else part.fill(0, i * 4, i * 4 + 4)
  }
  return { part, rest }
}

/**
 * Whether anything of a picture shows. For pixel art (`block` above 1) a block must be more than half solid,
 * which is when `pixelize` keeps it, so a few stray pixels do not make a layer that pixelizes to nothing.
 */
export function hasContent(rgba: Uint8ClampedArray, width: number, height: number, block = 1): boolean {
  if (block === 1) {
    for (let i = 3; i < rgba.length; i += 4) if (rgba[i] > SOLID) return true
    return false
  }
  for (let by = 0; by + block <= height; by += block) {
    for (let bx = 0; bx + block <= width; bx += block) {
      let solid = 0
      for (let y = by; y < by + block; y++) {
        for (let x = bx; x < bx + block; x++) if (rgba[(y * width + x) * 4 + 3] > SOLID) solid++
      }
      if (solid > (block * block) / 2) return true
    }
  }
  return false
}

/** The smallest box (pixels, right and bottom edge excluded) around the solid pixels, or null when there are none */
export function contentBox(rgba: Uint8ClampedArray, width: number, height: number) {
  let x0 = width
  let y0 = height
  let x1 = -1
  let y1 = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (rgba[(y * width + x) * 4 + 3] <= SOLID) continue
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
  }
  return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 }
}

/* ---- The canvas steps, which only run in a browser ---- */

async function read(src: string) {
  const picture = new Image()
  picture.src = src
  await picture.decode()
  const canvas = document.createElement('canvas')
  canvas.width = picture.naturalWidth
  canvas.height = picture.naturalHeight
  const context = canvas.getContext('2d')!
  context.drawImage(picture, 0, 0)
  return context.getImageData(0, 0, canvas.width, canvas.height)
}

function canvasOf(rgba: Uint8ClampedArray, width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0)
  return canvas
}

/** A new transparent canvas of this size with the pieces drawn on it in turn, each through its own matrix (pixels to pixels) */
function composite(width: number, height: number, ...pieces: [HTMLCanvasElement, Affine | null][]) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')!
  for (const [piece, matrix] of pieces) {
    context.setTransform(...(matrix ?? [1, 0, 0, 1, 0, 0]))
    context.drawImage(piece, 0, 0)
  }
  return canvas
}

/** A layer as the cut needs it: where it is on the stage, and where its picture sits in the whole picture */
type Layer = Frame & { start: Cut }

/**
 * What a cut leaves: `merge` puts the selected part back, moved by `change`; `split` gives the part (moved by `change`)
 * as a picture of its own; `delete` only drops it. `shapes` and `change` are on the stage (shares); they are taken
 * into the pixels of `source`, the whole picture of `layer`.
 * 'nothing' is answered when the selection holds nothing of the picture, and 'all' when `split` or `delete`
 * would leave nothing of it.
 */
export async function bakeSelection(
  source: string,
  layer: Layer,
  shapes: Shape[],
  block: number,
  wanted: 'merge' | 'split' | 'delete',
  change: Affine | null = null,
): Promise<{ rest: string; part?: string } | 'nothing' | 'all'> {
  const { data, width, height } = await read(source)
  const toStage = sourceAffine(layer, layer.start, width, height)
  const { part, rest } = splitByMask(data, selectionMask(shapesInPixels(shapes, toStage), width, height, block))
  if (!hasContent(part, width, height, block)) return 'nothing'
  if (wanted !== 'merge' && !hasContent(rest, width, height, block)) return 'all'
  const partCanvas = canvasOf(part, width, height)
  const restCanvas = canvasOf(rest, width, height)
  // The change of the stage, as a change of the picture's own pixels
  const moved = change && compose(invert(toStage), compose(change, toStage))
  if (wanted === 'merge') {
    return { rest: composite(width, height, [restCanvas, null], [partCanvas, moved]).toDataURL() }
  }
  if (wanted === 'delete') return { rest: restCanvas.toDataURL() }
  const alone = composite(width, height, [partCanvas, moved])
  const shown = alone.getContext('2d')!.getImageData(0, 0, width, height)
  if (!hasContent(shown.data, width, height, block)) return 'nothing' // Moved right off the picture
  return { rest: restCanvas.toDataURL(), part: alone.toDataURL() }
}

/**
 * The box round a selection, as editors show it: the bounds of what was selected (the added shapes, cut to the
 * picture), upright and not mirrored. Null when nothing is selected.
 */
export function selectionFrame(shapes: Shape[]): Frame | null {
  const points = shapes.filter((s) => s.op === 'add').flatMap((s) => s.polygon)
  if (points.length === 0) return null
  const clip = (n: number) => Math.min(1, Math.max(0, n))
  const x0 = clip(Math.min(...points.map((p) => p.x)))
  const x1 = clip(Math.max(...points.map((p) => p.x)))
  const y0 = clip(Math.min(...points.map((p) => p.y)))
  const y1 = clip(Math.max(...points.map((p) => p.y)))
  if (x1 - x0 <= 0 || y1 - y0 <= 0) return null
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, rotation: 0, flipped: false }
}

/**
 * The selected part of a layer's shown picture, for showing it move before anything is cut for real: the layer
 * without it (`rest`), the part as a picture of the selection's box (`part`), and that box, the `frame`, on the stage.
 * The box is the bounds of the selection until the part is turned; then it stays turned with it (`turned`).
 */
export async function previewSelection(image: string, layer: Layer, shapes: Shape[], turned?: Frame) {
  const frame = turned ?? selectionFrame(shapes)
  if (!frame) return null
  const { data, width, height } = await read(image)
  const inImage = shapesInPixels(shapes, imageAffine(layer, width, height))
  const { part, rest } = splitByMask(data, selectionMask(inImage, width, height))
  if (!hasContent(part, width, height)) return null
  // The part drawn into the frame's own box (upright in the box, whatever the box's turn), at about the layer's own sharpness
  const k = width / layer.w
  const cutOut = document.createElement('canvas')
  cutOut.width = Math.max(1, Math.ceil(frame.w * k))
  cutOut.height = Math.max(1, Math.ceil(frame.h * k))
  const context = cutOut.getContext('2d')!
  context.imageSmoothingEnabled = false
  const toBox = invert(frameAffine({ ...frame, flipped: false }))
  context.setTransform(
    ...compose([cutOut.width, 0, 0, cutOut.height, 0, 0], compose(toBox, imageAffine(layer, width, height))),
  )
  context.drawImage(canvasOf(part, width, height), 0, 0)
  return { frame, rest: canvasOf(rest, width, height).toDataURL(), part: cutOut.toDataURL() }
}
