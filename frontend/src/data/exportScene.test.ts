/**
 * The export draws a flipped layer mirrored in its own frame, before it is turned, as the stage shows it.
 * jsdom cannot draw, so the 2d context is a recorder and the test reads the calls made on it.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { exportScenePng, type ExportLayer } from './exportScene'

const calls: unknown[][] = []
const record =
  (name: string) =>
  (...args: unknown[]) => {
    calls.push([name, ...args])
  }
const context = {
  imageSmoothingEnabled: true,
  save: record('save'),
  restore: record('restore'),
  translate: record('translate'),
  rotate: record('rotate'),
  scale: record('scale'),
  drawImage: record('drawImage'),
}

beforeEach(() => {
  calls.length = 0
  vi.useFakeTimers() // The download link's revoke timer
  vi.stubGlobal(
    'Image',
    class {
      src = ''
      async decode() {}
    },
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => context as unknown as CanvasRenderingContext2D,
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => callback(new Blob(['png'])))
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  Object.assign(URL, { createObjectURL: () => 'blob:scene', revokeObjectURL: () => {} })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete (URL as Partial<typeof URL>).createObjectURL
  delete (URL as Partial<typeof URL>).revokeObjectURL
})

const box = { x: 0.25, y: 0.5, w: 0.5, h: 0.25, hidden: false }
const plain: ExportLayer = { name: 'tree', image: 'a.png', ...box, rotation: 0, flipped: false }
const flipped: ExportLayer = { name: 'fox', image: 'b.png', ...box, rotation: 90, flipped: true }

it('mirrors only a flipped layer, after turning it and before drawing it', async () => {
  await exportScenePng([plain, flipped], { width: 100, height: 100 }, false, 'scene')

  expect(calls.map(([name]) => name)).toEqual([
    ...['save', 'translate', 'rotate', 'drawImage', 'restore'], // The plain layer
    ...['save', 'translate', 'rotate', 'scale', 'drawImage', 'restore'], // The flipped one: turned, then mirrored
  ])
  expect(calls[8]).toEqual(['scale', -1, 1])
  // Drawn about the centre of its box, so the mirror leaves the object where it stands
  expect(calls[9].slice(2)).toEqual([-25, -12.5, 50, 25])
})
