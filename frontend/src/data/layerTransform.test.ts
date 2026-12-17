import { describe, expect, it } from 'vitest'
import { resizedBox, rotatedBy, type Box } from './layerTransform'

const box: Box = { x: 0.2, y: 0.3, w: 0.2, h: 0.1 }

/** Where the top left corner of the box is on the stage once it is turned about its centre */
const topLeft = (b: Box, rotation: number) => {
  const turn = (rotation * Math.PI) / 180
  const [px, py] = [-b.w / 2, -b.h / 2]
  return {
    x: b.x + b.w / 2 + px * Math.cos(turn) - py * Math.sin(turn),
    y: b.y + b.h / 2 + px * Math.sin(turn) + py * Math.cos(turn),
  }
}

describe('resizedBox', () => {
  it('is the plain resize from the top left corner when the layer is not turned', () => {
    const next = resizedBox(box, 0, 0.1, 0.05, 0.04)
    expect(next.x).toBeCloseTo(0.2)
    expect(next.y).toBeCloseTo(0.3)
    expect(next.w).toBeCloseTo(0.3)
    expect(next.h).toBeCloseTo(0.15)
  })

  it('never gets smaller than the minimum width', () => {
    expect(resizedBox(box, 0, -1, 0, 0.04).w).toBeCloseTo(0.04)
  })

  it.each([30, 90, 200])('keeps the top left corner in place and the shape at %i degrees', (rotation) => {
    const next = resizedBox(box, rotation, 0.07, -0.03, 0.04)
    const [before, after] = [topLeft(box, rotation), topLeft(next, rotation)]
    expect(after.x).toBeCloseTo(before.x)
    expect(after.y).toBeCloseTo(before.y)
    expect(next.w / next.h).toBeCloseTo(box.w / box.h)
  })

  it('grows along the layer\'s own width, which points down once it is turned by 90 degrees', () => {
    expect(resizedBox(box, 90, 0, 0.1, 0.04).w).toBeCloseTo(0.3)
    expect(resizedBox(box, 90, 0.1, 0, 0.04).w).toBeCloseTo(0.2)
  })
})

describe('rotatedBy', () => {
  it('turns clockwise when the pointer goes from above the centre to the right of it', () => {
    const centre = { x: 0.5, y: 0.5 }
    expect(rotatedBy(10, centre, { x: 0.5, y: 0.2 }, { x: 0.8, y: 0.5 })).toBeCloseTo(100)
  })
})
