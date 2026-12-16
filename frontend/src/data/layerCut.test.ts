import { describe, expect, it } from 'vitest'
import {
  contentBox,
  hasContent,
  polygonMask,
  selectionFrame,
  selectionMask,
  selectionOutline,
  shapesInPixels,
  splitByMask,
  traceOutline,
  type Shape,
} from './layerCut'

const rect = (x0: number, y0: number, x1: number, y1: number) => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
]
const count = (mask: Uint8Array) => mask.reduce((sum, v) => sum + v, 0)
const at = (mask: Uint8Array, width: number, x: number, y: number) => mask[y * width + x]

/** An RGBA picture, `size` x `size`, opaque where `solid(x, y)` says so */
const picture = (size: number, solid: (x: number, y: number) => boolean) => {
  const rgba = new Uint8ClampedArray(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (solid(x, y)) rgba.set([200, 50, 20, 255], (y * size + x) * 4)
    }
  }
  return rgba
}

describe('polygonMask', () => {
  it('selects the pixels whose centre is inside a rectangle', () => {
    const mask = polygonMask(rect(2, 3, 6, 5), 10, 10)
    expect(count(mask)).toBe(4 * 2)
    expect(at(mask, 10, 2, 3)).toBe(1)
    expect(at(mask, 10, 5, 4)).toBe(1)
    expect(at(mask, 10, 6, 4)).toBe(0)
    expect(at(mask, 10, 1, 3)).toBe(0)
  })

  it('takes a half pixel only when its centre is in', () => {
    expect(count(polygonMask(rect(0, 0, 2.4, 1), 10, 10))).toBe(2) // Centre 2.5 is out
    expect(count(polygonMask(rect(0, 0, 2.6, 1), 10, 10))).toBe(3)
  })

  it('follows a triangle', () => {
    const mask = polygonMask(
      [
        { x: 0, y: 0 },
        { x: 8, y: 0 },
        { x: 0, y: 8 },
      ],
      8,
      8,
    )
    expect(at(mask, 8, 0, 0)).toBe(1)
    expect(at(mask, 8, 6, 0)).toBe(1)
    expect(at(mask, 8, 7, 7)).toBe(0)
    expect(at(mask, 8, 3, 3)).toBe(1) // Its centre (3.5, 3.5) is inside the line x + y = 8
    expect(at(mask, 8, 4, 4)).toBe(0) // Centre (4.5, 4.5) is past it
  })

  it('leaves out the dent of a concave shape', () => {
    // A U: two arms (x 0..2 and 4..6) joined at the bottom (y 3..6)
    const u = [
      { x: 0, y: 0 },
      { x: 2, y: 0 },
      { x: 2, y: 3 },
      { x: 4, y: 3 },
      { x: 4, y: 0 },
      { x: 6, y: 0 },
      { x: 6, y: 6 },
      { x: 0, y: 6 },
    ]
    const mask = polygonMask(u, 6, 6)
    expect(at(mask, 6, 3, 1)).toBe(0)
    expect(at(mask, 6, 3, 4)).toBe(1)
    expect(at(mask, 6, 0, 1)).toBe(1)
    expect(count(mask)).toBe(36 - 2 * 3)
  })

  it('clips a selection that goes off the picture', () => {
    expect(count(polygonMask(rect(-5, -5, 3, 3), 10, 10))).toBe(9)
    expect(count(polygonMask(rect(8, 8, 30, 30), 10, 10))).toBe(4)
    expect(count(polygonMask(rect(20, 20, 30, 30), 10, 10))).toBe(0)
  })

  it('takes whole blocks by their centre for pixel art', () => {
    const mask = polygonMask(rect(1, 1, 7, 3), 16, 16, 4)
    // Block (0, 0) has its centre (2, 2) inside, block (1, 0) has (6, 2) inside, the blocks below do not
    expect(count(mask)).toBe(2 * 16)
    expect(at(mask, 16, 0, 0)).toBe(1)
    expect(at(mask, 16, 7, 3)).toBe(1)
    expect(at(mask, 16, 8, 0)).toBe(0)
    expect(at(mask, 16, 0, 4)).toBe(0)
  })
})

describe('selectionMask', () => {
  const add = (x0: number, y0: number, x1: number, y1: number): Shape => ({ op: 'add', polygon: rect(x0, y0, x1, y1) })
  const subtract = (x0: number, y0: number, x1: number, y1: number): Shape => ({
    op: 'subtract',
    polygon: rect(x0, y0, x1, y1),
  })

  it('joins shapes that are added', () => {
    expect(count(selectionMask([add(0, 0, 4, 4), add(2, 2, 6, 6)], 8, 8))).toBe(16 + 16 - 4)
  })

  it('takes a subtracted shape out of what is selected', () => {
    const mask = selectionMask([add(0, 0, 6, 6), subtract(2, 2, 4, 4)], 8, 8)
    expect(count(mask)).toBe(36 - 4)
    expect(at(mask, 8, 3, 3)).toBe(0)
    expect(at(mask, 8, 1, 1)).toBe(1)
  })

  it('goes in order, so a shape added again after a subtraction is selected', () => {
    const mask = selectionMask([add(0, 0, 4, 4), subtract(0, 0, 4, 4), add(1, 1, 2, 2)], 8, 8)
    expect(count(mask)).toBe(1)
  })

  it('selects nothing before anything is added', () => {
    expect(count(selectionMask([subtract(0, 0, 4, 4)], 8, 8))).toBe(0)
    expect(count(selectionMask([], 8, 8))).toBe(0)
  })
})

describe('shapesInPixels', () => {
  it('turns shapes from the stage into the pixels of a picture', () => {
    // A pixel is 0.01 of the stage and the picture starts at 0.5: a point at 0.6 on the stage is pixel 10
    const [shape] = shapesInPixels([{ op: 'add', polygon: [{ x: 0.6, y: 0.5 }] }], [0.01, 0, 0, 0.01, 0.5, 0.5])
    expect(shape.polygon[0].x).toBeCloseTo(10)
    expect(shape.polygon[0].y).toBeCloseTo(0)
  })
})

describe('splitByMask', () => {
  const size = 8
  const rgba = picture(size, (x, y) => x >= 2 && x < 7 && y >= 1 && y < 6)

  it('gives a part and a rest that add up to the picture', () => {
    const mask = polygonMask(rect(4, 0, 8, 8), size, size)
    const { part, rest } = splitByMask(rgba, mask, size)
    for (let i = 0; i < rgba.length; i += 4) {
      const was = rgba[i + 3]
      expect(part[i + 3] + rest[i + 3]).toBe(was)
      expect(part[i + 3] === 0 || rest[i + 3] === 0).toBe(true)
    }
    expect(contentBox(part, size, size)).toEqual({ x0: 4, y0: 1, x1: 7, y1: 6 })
    expect(contentBox(rest, size, size)).toEqual({ x0: 2, y0: 1, x1: 4, y1: 6 })
  })

  it('leaves the picture alone', () => {
    const copy = new Uint8ClampedArray(rgba)
    splitByMask(rgba, polygonMask(rect(0, 0, 4, 4), size, size), size)
    expect(rgba).toEqual(copy)
  })

  it('has no content in a part that selects only see-through pixels', () => {
    const { part, rest } = splitByMask(rgba, polygonMask(rect(0, 0, 2, 8), size, size), size)
    expect(hasContent(part, size, size)).toBe(false)
    expect(hasContent(rest, size, size)).toBe(true)
    expect(contentBox(part, size, size)).toBeNull()
  })

  it('has no content in the rest when everything is selected', () => {
    const { rest } = splitByMask(rgba, polygonMask(rect(0, 0, 8, 8), size, size), size)
    expect(hasContent(rest, size, size)).toBe(false)
  })

  it('takes the soft rim of a turned part along, so no faint trace line is left behind', () => {
    const alphaAt = (x: number, y: number) => (x === 3 ? 90 : x >= 4 && x < 7 && y >= 1 && y < 6 ? 255 : 0)
    const soft = new Uint8ClampedArray(size * size * 4)
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) soft[(y * size + x) * 4 + 3] = alphaAt(x, y)
    const { part, rest } = splitByMask(soft, polygonMask(rect(4, 0, 8, 8), size, size), size)
    expect(part[(2 * size + 3) * 4 + 3]).toBe(90) // The rim pixel just outside the selection goes with the part
    expect(rest[(2 * size + 3) * 4 + 3]).toBe(0)
    expect(hasContent(rest, size, size)).toBe(false) // Nothing is left behind
  })

  it('leaves solid pixels, and soft ones that do not touch the selection, where they are', () => {
    const alphaAt = (x: number, y: number) =>
      x === 3 ? 255 : x === 1 ? 90 : x >= 4 && x < 7 && y >= 1 && y < 6 ? 255 : 0
    const soft = new Uint8ClampedArray(size * size * 4)
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) soft[(y * size + x) * 4 + 3] = alphaAt(x, y)
    const { rest } = splitByMask(soft, polygonMask(rect(4, 0, 8, 8), size, size), size)
    expect(rest[(2 * size + 3) * 4 + 3]).toBe(255) // A solid neighbour stays
    expect(rest[(2 * size + 1) * 4 + 3]).toBe(90) // A soft pixel two away stays
  })
})

describe('hasContent for pixel art', () => {
  it('needs a block more than half solid, as pixelize keeps it', () => {
    const half = picture(8, (x, y) => x < 2 && y < 4) // Exactly half of block (0, 0): dropped
    expect(hasContent(half, 8, 8, 4)).toBe(false)
    const more = picture(8, (x, y) => x < 3 && y < 4)
    expect(hasContent(more, 8, 8, 4)).toBe(true)
    expect(hasContent(half, 8, 8)).toBe(true) // Without blocks any solid pixel counts
  })
})

/** The area an outline's rings enclose, in the units of its points (a hole counts against it) */
const enclosed = (rings: { x: number; y: number }[][]) =>
  Math.abs(
    rings.reduce(
      (sum, ring) =>
        sum +
        ring.reduce((a, p, n) => a + (p.x * ring[(n + 1) % ring.length].y - ring[(n + 1) % ring.length].x * p.y), 0) /
          2,
      0,
    ),
  )

describe('traceOutline', () => {
  const maskOf = (width: number, height: number, inside: (x: number, y: number) => boolean) => {
    const mask = new Uint8Array(width * height)
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) mask[y * width + x] = inside(x, y) ? 1 : 0
    return mask
  }

  it('is one ring of four corners round a rectangle', () => {
    const rings = traceOutline(
      maskOf(8, 8, (x, y) => x >= 2 && x < 6 && y >= 1 && y < 4),
      8,
      8,
    )
    expect(rings).toHaveLength(1)
    expect(rings[0]).toHaveLength(4)
    expect(enclosed(rings)).toBe(12)
  })

  it('gives a hole a ring of its own, and two apart areas one ring each', () => {
    const hole = traceOutline(
      maskOf(10, 10, (x, y) => x >= 1 && x < 9 && y >= 1 && y < 9 && !(x >= 4 && x < 6 && y >= 4 && y < 6)),
      10,
      10,
    )
    expect(hole).toHaveLength(2)
    expect(enclosed(hole)).toBe(64 - 4)
    const apart = traceOutline(
      maskOf(10, 4, (x) => x < 3 || x >= 6),
      10,
      4,
    )
    expect(apart).toHaveLength(2)
  })

  it('encloses exactly the selected cells for any shape, also one that touches itself at a corner', () => {
    const mask = maskOf(9, 9, (x, y) => (x + y) % 2 === 0 || (x >= 3 && x < 6 && y >= 3 && y < 6))
    const cells = mask.reduce((n, v) => n + v, 0)
    expect(enclosed(traceOutline(mask, 9, 9))).toBe(cells)
  })

  it('is empty for nothing selected', () => {
    expect(traceOutline(new Uint8Array(16), 4, 4)).toEqual([])
  })
})

describe('selectionOutline', () => {
  it('makes a union of what is added and a difference of what is taken away', () => {
    const area = (shapes: Shape[]) => enclosed(selectionOutline(shapes))
    const a: Shape = { op: 'add', polygon: rect(0.1, 0.1, 0.5, 0.5) }
    const b: Shape = { op: 'add', polygon: rect(0.3, 0.3, 0.7, 0.7) }
    const out: Shape = { op: 'subtract', polygon: rect(0.3, 0.3, 0.5, 0.5) }
    expect(area([a])).toBeCloseTo(0.16, 2)
    expect(area([a, b])).toBeCloseTo(0.16 + 0.16 - 0.04, 2) // The overlap counts once
    expect(area([a, out])).toBeCloseTo(0.16 - 0.04, 2)
    expect(selectionOutline([a, out])).toHaveLength(1) // A bite out of the corner: no hole
    expect(selectionOutline([a, { op: 'subtract', polygon: rect(0.2, 0.2, 0.3, 0.3) }])).toHaveLength(2) // A hole
  })

  it('is empty without an added shape, or when everything was taken away', () => {
    expect(selectionOutline([])).toEqual([])
    expect(selectionOutline([{ op: 'subtract', polygon: rect(0, 0, 1, 1) }])).toEqual([])
    expect(
      selectionOutline([
        { op: 'add', polygon: rect(0.1, 0.1, 0.5, 0.5) },
        { op: 'subtract', polygon: rect(0, 0, 1, 1) },
      ]),
    ).toEqual([])
  })
})

describe('selectionFrame', () => {
  const near = (frame: ReturnType<typeof selectionFrame>, want: number[]) =>
    [frame!.x, frame!.y, frame!.w, frame!.h].forEach((n, i) => expect(Math.abs(n - want[i])).toBeLessThan(0.004))

  it('is the bounds of what is selected together, upright and not mirrored', () => {
    const frame = selectionFrame([
      { op: 'add', polygon: rect(0.1, 0.2, 0.3, 0.4) },
      { op: 'add', polygon: rect(0.5, 0.5, 0.6, 0.9) },
    ])
    near(frame, [0.1, 0.2, 0.5, 0.7])
    expect([frame!.rotation, frame!.flipped]).toEqual([0, false])
  })

  it('shrinks when a strip is taken off its edge', () => {
    near(
      selectionFrame([
        { op: 'add', polygon: rect(0.1, 0.2, 0.6, 0.9) },
        { op: 'subtract', polygon: rect(0.4, 0, 1, 1) },
      ]),
      [0.1, 0.2, 0.3, 0.7],
    )
  })

  it('is cut to the picture, and is null without a selection or when everything was taken away', () => {
    near(selectionFrame([{ op: 'add', polygon: rect(-0.2, 0.5, 0.4, 1.3) }]), [0, 0.5, 0.4, 0.5])
    expect(selectionFrame([])).toBeNull()
    expect(
      selectionFrame([
        { op: 'add', polygon: rect(0.1, 0.1, 0.5, 0.5) },
        { op: 'subtract', polygon: rect(0, 0, 1, 1) },
      ]),
    ).toBeNull()
  })
})
