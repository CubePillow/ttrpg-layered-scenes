import { describe, expect, it } from 'vitest'
import {
  apply,
  compose,
  frameAffine,
  frameChange,
  IDENTITY,
  imageAffine,
  invert,
  partFrame,
  placeLike,
  sourceAffine,
  type Frame,
} from './affine'

const near = (p: { x: number; y: number }, x: number, y: number) => {
  expect(p.x).toBeCloseTo(x, 9)
  expect(p.y).toBeCloseTo(y, 9)
}

const plain: Frame = { x: 0.2, y: 0.3, w: 0.4, h: 0.2, rotation: 0, flipped: false }

describe('frameAffine', () => {
  it('puts the unit square on the box', () => {
    near(apply(frameAffine(plain), { x: 0, y: 0 }), 0.2, 0.3)
    near(apply(frameAffine(plain), { x: 1, y: 1 }), 0.6, 0.5)
  })

  it('mirrors inside the box when flipped', () => {
    const flipped = { ...plain, flipped: true }
    near(apply(frameAffine(flipped), { x: 0, y: 0 }), 0.6, 0.3)
    near(apply(frameAffine(flipped), { x: 1, y: 1 }), 0.2, 0.5)
  })

  it('turns clockwise about the centre of the box', () => {
    const turned = { ...plain, rotation: 90 }
    // The centre stays; the top left corner (0.2, 0.3) goes to the top right of the turned box
    near(apply(frameAffine(turned), { x: 0.5, y: 0.5 }), 0.4, 0.4)
    near(apply(frameAffine(turned), { x: 0, y: 0 }), 0.5, 0.2)
  })

  it('mirrors first and turns after, as the stage draws a layer', () => {
    const both = { ...plain, rotation: 90, flipped: true }
    // Mirrored, the unit square's (0, 0) is at the box's top right (0.6, 0.3), which then turns about (0.4, 0.4)
    near(apply(frameAffine(both), { x: 0, y: 0 }), 0.5, 0.6)
  })
})

describe('invert and compose', () => {
  it('undo each other', () => {
    const m = frameAffine({ ...plain, rotation: 33, flipped: true })
    near(apply(compose(invert(m), m), { x: 0.37, y: 0.81 }), 0.37, 0.81)
    expect(compose(invert(IDENTITY), IDENTITY)).toEqual(IDENTITY)
  })
})

describe('imageAffine and sourceAffine', () => {
  it('take pixels of the shown image and of the whole picture to the stage', () => {
    const layer: Frame = { x: 0.1, y: 0.1, w: 0.2, h: 0.2, rotation: 0, flipped: false }
    near(apply(imageAffine(layer, 10, 10), { x: 5, y: 5 }), 0.2, 0.2)
    // The layer was cut from the box (0.25..0.5) of a 100 pixel picture and sits where its box says
    const cut = { x: 0.25, y: 0.25, w: 0.25, h: 0.25 }
    near(apply(sourceAffine(layer, cut, 100, 100), { x: 25, y: 25 }), 0.1, 0.1)
    near(apply(sourceAffine(layer, cut, 100, 100), { x: 50, y: 50 }), 0.3, 0.3)
  })

  it('map a known source pixel to the stage and back, for a turned and flipped layer', () => {
    const layer: Frame = { x: 0.3, y: 0.2, w: 0.3, h: 0.45, rotation: 30, flipped: true }
    const cut = { x: 0.2, y: 0.1, w: 0.15, h: 0.225 } // Half the size on the stage: the layer was scaled by 2
    const toStage = sourceAffine(layer, cut, 512, 512)
    const point = { x: 120, y: 90 }
    const back = apply(invert(toStage), apply(toStage, point))
    near(back, 120, 90)
    // The picture's left edge is where the layer's unit square starts, which a flip puts at the box's right side
    const edge = apply(frameAffine(layer), { x: 0, y: 0.5 })
    near(apply(toStage, { x: cut.x * 512, y: (cut.y + cut.h / 2) * 512 }), edge.x, edge.y)
  })
})

describe('frameChange', () => {
  it('moves, resizes and turns the points of the first frame to the second', () => {
    const before = plain
    const after: Frame = { x: 0.5, y: 0.1, w: 0.2, h: 0.1, rotation: 0, flipped: false }
    const change = frameChange(before, after)
    near(apply(change, { x: 0.2, y: 0.3 }), 0.5, 0.1) // Top left corner to top left corner
    near(apply(change, { x: 0.6, y: 0.5 }), 0.7, 0.2) // Bottom right to bottom right
  })

  it('is a mirror across the box when only the flip changes', () => {
    const change = frameChange(plain, { ...plain, flipped: true })
    near(apply(change, { x: 0.25, y: 0.35 }), 0.55, 0.35)
  })
})

describe('placeLike', () => {
  const start = { x: 0.2, y: 0.2, w: 0.4, h: 0.2 }

  it('keeps a piece of an unchanged layer where it was', () => {
    const layer = { x: 0.2, y: 0.2, w: 0.4, h: 0.2, rotation: 0, flipped: false, start }
    const same = (box: Frame, x: number, y: number, w: number, h: number) =>
      [box.x, box.y, box.w, box.h].forEach((v, i) => expect(v).toBeCloseTo([x, y, w, h][i], 9))
    same(placeLike(layer, { x: 0.2, y: 0.2, w: 0.2, h: 0.2 }), 0.2, 0.2, 0.2, 0.2)
    // A piece that shrank the layer's box to its right half stays where that half was
    same(placeLike(layer, { x: 0.4, y: 0.2, w: 0.2, h: 0.2 }), 0.4, 0.2, 0.2, 0.2)
  })

  it('follows a layer that was moved and made twice as big', () => {
    const layer = { x: 0.1, y: 0.5, w: 0.8, h: 0.4, rotation: 0, flipped: false, start }
    const box = placeLike(layer, { x: 0.4, y: 0.2, w: 0.2, h: 0.2 })
    expect(box.x).toBeCloseTo(0.5)
    expect(box.y).toBeCloseTo(0.5)
    expect(box.w).toBeCloseTo(0.4)
    expect(box.h).toBeCloseTo(0.4)
  })

  it('lands on the same stage point for a turned and flipped layer, and copies the turn and the flip', () => {
    const layer = { x: 0.3, y: 0.2, w: 0.6, h: 0.3, rotation: 40, flipped: true, start }
    const piece = placeLike(layer, { x: 0.4, y: 0.2, w: 0.2, h: 0.2 })
    expect(piece).toMatchObject({ rotation: 40, flipped: true })
    // The centre of the piece's picture is where the layer shows that point of its picture
    const where = apply(frameAffine(layer), { x: (0.5 - 0.2) / 0.4, y: (0.3 - 0.2) / 0.2 })
    const centre = apply(frameAffine(piece), { x: 0.5, y: 0.5 })
    expect(centre.x).toBeCloseTo(where.x)
    expect(centre.y).toBeCloseTo(where.y)
  })
})

describe('partFrame', () => {
  it('is the box of the pixels on the stage for a plain layer', () => {
    const layer: Frame = { x: 0.1, y: 0.2, w: 0.4, h: 0.4, rotation: 0, flipped: false }
    const frame = partFrame(layer, { x0: 2, y0: 4, x1: 6, y1: 8 }, 10, 10)
    expect(frame.x).toBeCloseTo(0.1 + 0.4 * 0.2)
    expect(frame.y).toBeCloseTo(0.2 + 0.4 * 0.4)
    expect(frame.w).toBeCloseTo(0.16)
    expect(frame.h).toBeCloseTo(0.16)
  })

  it('has its pixels where the layer shows them, also when turned and flipped', () => {
    const layer: Frame = { x: 0.3, y: 0.2, w: 0.4, h: 0.3, rotation: 25, flipped: true }
    const box = { x0: 1, y0: 2, x1: 4, y1: 6 }
    const frame = partFrame(layer, box, 10, 10)
    // The centre of the pixel box, shown by the layer, is the centre of the frame
    const shown = apply(imageAffine(layer, 10, 10), { x: 2.5, y: 4 })
    const centre = apply(frameAffine(frame), { x: 0.5, y: 0.5 })
    expect(centre.x).toBeCloseTo(shown.x)
    expect(centre.y).toBeCloseTo(shown.y)
    // The image's own top left pixel corner is the frame's unit corner (0, 0), mirrored and turned with the layer
    const corner = apply(frameAffine(frame), { x: 0, y: 0 })
    const expected = apply(imageAffine(layer, 10, 10), { x: box.x0, y: box.y0 })
    expect(corner.x).toBeCloseTo(expected.x)
    expect(corner.y).toBeCloseTo(expected.y)
  })
})
