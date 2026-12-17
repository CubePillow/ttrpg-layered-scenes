/**
 * The eraser on the layers page: rubs out what a cut-out left behind (a white corner, a bit of ground).
 *
 * A layer is shown as `image` (cut to its content, or in pixel art) inside its box on the stage, and kept as `source`
 * (the whole picture-sized layer). A stroke rubs out both, at the same place: a point in the box maps to the same
 * point of the shown image, and through the layer's `start` box (where it was cut, in picture fractions) to the source.
 */

export type Box = { x: number; y: number; w: number; h: number }

/** The two pictures of one layer, ready to be rubbed out */
export type Rubbing = {
  shown: HTMLCanvasElement
  kept: HTMLCanvasElement
  /** Where the shown image sits in the kept one, in fractions of the picture */
  start: Box
  last: { u: number; v: number } | null
}

function canvasOf(src: string): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = img.naturalWidth
      canvas.height = img.naturalHeight
      canvas.getContext('2d')!.drawImage(img, 0, 0)
      resolve(canvas)
    }
    img.onerror = () => reject(new Error('The layer could not be opened for erasing.'))
    img.src = src
  })
}

export async function startRubbing(image: string, source: string, start: Box): Promise<Rubbing> {
  const [shown, kept] = await Promise.all([canvasOf(image), canvasOf(source)])
  return { shown, kept, start, last: null }
}

/** A round stroke from (a) to (b) rubbed out of one canvas; radius in its pixels */
function rub(canvas: HTMLCanvasElement, a: [number, number], b: [number, number], radius: number) {
  const ctx = canvas.getContext('2d')!
  ctx.save()
  ctx.globalCompositeOperation = 'destination-out'
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.lineWidth = radius * 2
  ctx.beginPath()
  ctx.moveTo(a[0], a[1])
  ctx.lineTo(b[0] + 0.01, b[1]) // a tiny line, so a single click leaves a dot
  ctx.stroke()
  ctx.restore()
}

/**
 * Rubs out at a point of the layer's box: (u, v) from 0 to 1 across it. `brush` is the radius as a share of the
 * box's width, so the brush looks the same size on the screen however the layer is scaled.
 */
export function rubAt(r: Rubbing, u: number, v: number, brush: number) {
  const from = r.last ?? { u, v }
  const { shown, kept, start } = r
  rub(shown, [from.u * shown.width, from.v * shown.height], [u * shown.width, v * shown.height], brush * shown.width)
  const kx = (p: number) => (start.x + p * start.w) * kept.width
  const ky = (p: number) => (start.y + p * start.h) * kept.height
  rub(kept, [kx(from.u), ky(from.v)], [kx(u), ky(v)], brush * start.w * kept.width)
  r.last = { u, v }
}

export const shownImage = (r: Rubbing) => r.shown.toDataURL('image/png')
export const keptImage = (r: Rubbing) => r.kept.toDataURL('image/png')
