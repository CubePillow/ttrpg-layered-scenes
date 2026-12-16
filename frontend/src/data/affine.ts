/**
 * The maths that takes a point of a layer's picture to the stage and back, so a selection drawn on the stage
 * can be cut out of the picture it belongs to, even when the layer was moved, resized, turned or flipped.
 *
 * A matrix is six numbers `[a, b, c, d, e, f]`, in the order of a canvas' `setTransform`:
 * x' = a·x + c·y + e and y' = b·x + d·y + f.
 */

export type Affine = [number, number, number, number, number, number]
export type Point = { x: number; y: number }
/** A layer's box on the stage (shares of the picture), turned clockwise about its centre, mirrored first if flipped */
export type Frame = { x: number; y: number; w: number; h: number; rotation: number; flipped: boolean }
/** Where a layer's picture sits in the whole picture: the box it was cut to, as shares */
export type Cut = { x: number; y: number; w: number; h: number }

export const IDENTITY: Affine = [1, 0, 0, 1, 0, 0]

/** The matrix that does `n` first and then `m` */
export const compose = (m: Affine, n: Affine): Affine => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
]

export function invert(m: Affine): Affine {
  const det = m[0] * m[3] - m[1] * m[2]
  const a = m[3] / det
  const b = -m[1] / det
  const c = -m[2] / det
  const d = m[0] / det
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])]
}

export const apply = (m: Affine, p: Point): Point => ({
  x: m[0] * p.x + m[2] * p.y + m[4],
  y: m[1] * p.x + m[3] * p.y + m[5],
})

const scale = (sx: number, sy: number): Affine => [sx, 0, 0, sy, 0, 0]
const translate = (x: number, y: number): Affine => [1, 0, 0, 1, x, y]
const turn = (degrees: number): Affine => {
  const cos = Math.cos((degrees * Math.PI) / 180)
  const sin = Math.sin((degrees * Math.PI) / 180)
  return [cos, sin, -sin, cos, 0, 0]
}

/** The unit square (0..1 across and down the layer's picture) to the stage, as the layer is shown there */
export function frameAffine(frame: Frame): Affine {
  const mirror: Affine = frame.flipped ? [-1, 0, 0, 1, 1, 0] : IDENTITY
  const centre = { x: frame.x + frame.w / 2, y: frame.y + frame.h / 2 }
  const placed = compose(translate(frame.x, frame.y), scale(frame.w, frame.h))
  const turned = compose(translate(centre.x, centre.y), compose(turn(frame.rotation), translate(-centre.x, -centre.y)))
  return compose(turned, compose(placed, mirror))
}

/** A pixel of the layer's shown image (`width` x `height` pixels) to the stage */
export const imageAffine = (frame: Frame, width: number, height: number): Affine =>
  compose(frameAffine(frame), scale(1 / width, 1 / height))

/** A pixel of the whole picture the layer was cut from (`width` x `height` pixels) to the stage */
export const sourceAffine = (frame: Frame, cut: Cut, width: number, height: number): Affine =>
  compose(
    frameAffine(frame),
    compose(scale(1 / cut.w, 1 / cut.h), compose(translate(-cut.x, -cut.y), scale(1 / width, 1 / height))),
  )

/** How the stage changes when a frame goes from `before` to `after`: where each point of the first lands in the second */
export const frameChange = (before: Frame, after: Frame): Affine =>
  compose(frameAffine(after), invert(frameAffine(before)))

/**
 * Where a piece cut out of a layer's picture (`cut`, shares of the whole picture) goes on the stage so that it stays
 * exactly where the layer showed it, turned and flipped like the layer. Without this, the rest of a layer would jump
 * when its box shrinks, and a part would not sit where it was cut from.
 */
export function placeLike(layer: Frame & { start: Cut }, cut: Cut): Frame {
  const centre = apply(frameAffine(layer), {
    x: (cut.x + cut.w / 2 - layer.start.x) / layer.start.w,
    y: (cut.y + cut.h / 2 - layer.start.y) / layer.start.h,
  })
  const w = (cut.w * layer.w) / layer.start.w
  const h = (cut.h * layer.h) / layer.start.h
  return { x: centre.x - w / 2, y: centre.y - h / 2, w, h, rotation: layer.rotation, flipped: layer.flipped }
}

/** The frame around a box of pixels (`box`) of a layer's shown image (`width` x `height` pixels), turned and flipped like the layer */
export function partFrame(
  layer: Frame,
  box: { x0: number; y0: number; x1: number; y1: number },
  width: number,
  height: number,
): Frame {
  const w = ((box.x1 - box.x0) * layer.w) / width
  const h = ((box.y1 - box.y0) * layer.h) / height
  const centre = apply(imageAffine(layer, width, height), { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 })
  return { x: centre.x - w / 2, y: centre.y - h / 2, w, h, rotation: layer.rotation, flipped: layer.flipped }
}
