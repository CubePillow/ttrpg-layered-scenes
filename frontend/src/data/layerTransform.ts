/**
 * The maths of turning and resizing a layer on the stage. A layer is a box (x, y, w, h: shares of the picture)
 * turned clockwise by `rotation` degrees about its centre. The stage is square, so a share is the same length
 * across and down.
 */

export type Box = { x: number; y: number; w: number; h: number }
export type Point = { x: number; y: number }

const RADIANS = Math.PI / 180

/**
 * The box after the bottom right corner was dragged by (dx, dy), keeping the layer's shape.
 * The drag counts along the layer's own width, and the top left corner stays where it is on the screen.
 */
export function resizedBox(box: Box, rotation: number, dx: number, dy: number, minWidth: number): Box {
  const cos = Math.cos(rotation * RADIANS)
  const sin = Math.sin(rotation * RADIANS)
  const scale = Math.max(minWidth / box.w, (box.w + dx * cos + dy * sin) / box.w)
  const w = box.w * scale
  const h = box.h * scale
  // Where the top left corner is, as the vector from the centre turned with the layer
  const cx = box.x + box.w / 2
  const cy = box.y + box.h / 2
  const cornerX = cx + (-box.w / 2) * cos - (-box.h / 2) * sin
  const cornerY = cy + (-box.w / 2) * sin + (-box.h / 2) * cos
  // The new centre, so that the same corner is still there
  const newX = cornerX + (w / 2) * cos - (h / 2) * sin
  const newY = cornerY + (w / 2) * sin + (h / 2) * cos
  return { x: newX - w / 2, y: newY - h / 2, w, h }
}

/** The rotation after the pointer went from `from` to `to`, turning about `centre` */
export function rotatedBy(rotation: number, centre: Point, from: Point, to: Point): number {
  const before = Math.atan2(from.y - centre.y, from.x - centre.x)
  const after = Math.atan2(to.y - centre.y, to.x - centre.x)
  return rotation + (after - before) / RADIANS
}
