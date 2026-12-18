/**
 * The selection tools on the layers page, against a stand-in backend: draw a selection (and add to it, take from it,
 * clear it), cut it to a new layer, delete it, drag the selected part, and rename a layer.
 * jsdom has no canvas, so the two canvas steps (`previewSelection`, `bakeSelection`) are stand-ins; what is checked is
 * what the page asks of them and does with their answers: the layers, the saved act, Undo and Redo.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Save } from '../data/saves'
import { bakeSelection, previewSelection } from '../data/layerCut'
import LayersPage from './LayersPage'

vi.mock('../components/pixel-scene/PixelScene', () => ({ default: () => null }))
vi.mock('../components/ui/MusicToggle', () => ({ default: () => null })) // jsdom has no AudioContext
vi.mock('../data/layerCut', async (original) => ({
  ...(await original<typeof import('../data/layerCut')>()),
  previewSelection: vi.fn(),
  bakeSelection: vi.fn(),
}))

const json = (body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }))

const layer = { dx: 0, dy: 0, scale: 1, hidden: false }
let saves: Record<string, Save>
let pixelized: string[][]
let stored: number
let edited: { image: string; prompt: string }[]

const savedLayers = () => saves.s1.play!.acts![0].layers
/** The layers in the list at the side, back to front (the list shows the front layer on top, as editors do) */
const names = () =>
  screen
    .getAllByRole('listitem')
    .filter((li) => li.querySelector('button[aria-label^="Hide"], button[aria-label^="Show"]'))
    .map((li) => li.querySelector('input')?.value ?? li.querySelector('button')?.textContent?.trim())
    .reverse()

function setup(act = 1) {
  saves = {
    s1: {
      version: 2,
      phase: 'playing',
      setup: { title: 'The Ashen Lantern', count: 1, party: [], style: 'pixel', gameId: null },
      play: {
        act,
        actState: 'drawn',
        story: [{ heroId: 'h1', text: 'A cottage and a fox.' }],
        acts: [
          {
            number: 1,
            from: 0,
            to: 20,
            prompt: 'A cottage and a fox',
            seed: 1,
            pictureId: 'whole',
            layers: [
              { name: 'Background', pictureId: 'back', ...layer },
              { name: 'cottage', pictureId: 'cottage', ...layer },
              { name: 'fox', pictureId: 'fox', ...layer },
            ],
          },
        ],
      },
    },
  }
  window.history.replaceState(null, '', '/layers?save=s1')
}

beforeEach(() => {
  pixelized = []
  stored = 0
  edited = []
  setup()
  // A stage 100 pixels wide, so a pointer position is a percentage of the picture
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    right: 100,
    bottom: 100,
    width: 100,
    height: 100,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  })
  Element.prototype.setPointerCapture = () => undefined
  let baked = 0
  vi.mocked(previewSelection).mockImplementation(async (_image, l) => ({
    frame: { x: l.x, y: l.y, w: l.w, h: l.h, rotation: l.rotation, flipped: l.flipped },
    rest: 'data:image/png;base64,REST',
    part: 'data:image/png;base64,PART',
  }))
  vi.mocked(bakeSelection).mockImplementation(async (_source, _layer, _shapes, _block, wanted) => ({
    rest: `data:image/png;base64,REST${++baked}`,
    part: wanted === 'split' ? `data:image/png;base64,PART${baked}` : undefined,
  }))
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/saves/s1' && init?.method === 'PUT') {
        saves.s1 = JSON.parse(String(init.body))
        return new Response(null, { status: 204 })
      }
      if (url === '/api/saves/s1') return json(saves.s1)
      if (url === '/api/pictures') return json({ id: `new-${++stored}` })
      // A plain object: jsdom's Blob does not go into Node's Response
      if (url.startsWith('/api/pictures/'))
        return { ok: true, blob: async () => new Blob(['png'], { type: 'image/png' }) }
      if (url === '/api/layers/edit') {
        edited.push(JSON.parse(String(init?.body)))
        return json({ image: 'data:image/png;base64,EDITED', report: { accepted: true } })
      }
      if (url === '/api/pixelize') {
        const { layers } = JSON.parse(String(init?.body))
        pixelized.push(layers.map(({ name }: { name: string }) => name))
        const small = layers.map(({ name }: { name: string }) => ({
          name,
          x: 0,
          y: 0,
          width: 4,
          height: 4,
          image: 'data:image/png;base64,AAAA',
        }))
        return json({ grid: [8, 8], layers: small })
      }
      throw new Error(`Unexpected request: ${url}`)
    }),
  )
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const drag = (target: Element, from: [number, number], to: [number, number], modifiers: object = {}) => {
  fireEvent.pointerDown(target, { clientX: from[0], clientY: from[1], pointerId: 1, ...modifiers })
  fireEvent.pointerMove(target, { clientX: to[0], clientY: to[1], pointerId: 1, ...modifiers })
  fireEvent.pointerUp(target, { clientX: to[0], clientY: to[1], pointerId: 1 })
}
const outline = () => screen.getByTestId('selection')
/** The outline is one path (drawn twice, light and dark): a ring for each selected area and each hole in it */
const outlinePath = () => outline().querySelector('path')?.getAttribute('d') ?? ''
const outlines = () => outlinePath().split('M').length - 1
/** The bounds of the outline, on the picture */
const box = () => {
  const n = (outlinePath().match(/[\d.]+/g) ?? []).map(Number)
  const xs = n.filter((_, i) => i % 2 === 0)
  const ys = n.filter((_, i) => i % 2 === 1)
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}
const expectBox = (want: number[]) => box().forEach((n, i) => expect(Math.abs(n - want[i])).toBeLessThan(0.005))
const button = (name: string | RegExp) => screen.getByRole('button', { name })

/** Opens the act, picks the cottage and draws a rectangle on it */
async function selectOnCottage() {
  render(<LayersPage />)
  fireEvent.click(await screen.findByRole('button', { name: 'cottage' }))
  fireEvent.click(button('Rectangle'))
  drag(outline(), [10, 10], [50, 50])
}

describe('selecting', () => {
  it('draws a rectangle, adds with Shift, takes away with Ctrl, and clears with a click', async () => {
    await selectOnCottage()
    expect(outlines()).toBe(1)
    expectBox([0.1, 0.1, 0.5, 0.5])

    drag(outline(), [60, 60], [90, 90], { shiftKey: true })
    expect(outlines()).toBe(2) // Apart from the first area, so an outline of its own
    drag(outline(), [20, 20], [30, 30], { ctrlKey: true })
    expect(outlines()).toBe(3) // A hole in the first area, with an outline of its own

    drag(outline(), [5, 5], [20, 30]) // A plain drag starts again
    expect(outlines()).toBe(1)
    fireEvent.pointerDown(outline(), { clientX: 70, clientY: 70, pointerId: 1 })
    fireEvent.pointerUp(outline(), { clientX: 70, clientY: 70, pointerId: 1 })
    expect(outlines()).toBe(0)
  })

  it('joins an area added by Shift to the selection (a union) and cuts one taken away by Ctrl out of it (a difference)', async () => {
    await selectOnCottage()
    drag(outline(), [30, 30], [80, 80], { shiftKey: true }) // Overlaps the first area
    expect(outlines()).toBe(1) // One outline round both
    expectBox([0.1, 0.1, 0.8, 0.8])
    drag(outline(), [60, 0], [100, 100], { ctrlKey: true }) // Takes a strip off the right side
    expect(outlines()).toBe(1)
    expectBox([0.1, 0.1, 0.6, 0.8])
  })

  it('shows a new selection alone as soon as it is started, and the combined one while Shift or Ctrl is held', async () => {
    await selectOnCottage()
    const target = outline()
    fireEvent.pointerDown(target, { clientX: 60, clientY: 60, pointerId: 1 })
    fireEvent.pointerMove(target, { clientX: 90, clientY: 90, pointerId: 1 })
    expectBox([0.6, 0.6, 0.9, 0.9]) // The old area is gone while the new one is drawn
    fireEvent.pointerUp(target, { clientX: 90, clientY: 90, pointerId: 1 })
    fireEvent.pointerDown(target, { clientX: 10, clientY: 10, pointerId: 1, shiftKey: true })
    fireEvent.pointerMove(target, { clientX: 20, clientY: 20, pointerId: 1, shiftKey: true })
    expectBox([0.1, 0.1, 0.9, 0.9]) // Both, before the pointer is let go
    fireEvent.pointerUp(target, { clientX: 20, clientY: 20, pointerId: 1 })
  })

  it('draws a lasso from the points the pointer went through', async () => {
    render(<LayersPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'cottage' }))
    fireEvent.click(button('Lasso'))
    const target = outline()
    fireEvent.pointerDown(target, { clientX: 10, clientY: 10, pointerId: 1 })
    fireEvent.pointerMove(target, { clientX: 40, clientY: 10, pointerId: 1 })
    fireEvent.pointerMove(target, { clientX: 40, clientY: 40, pointerId: 1 })
    fireEvent.pointerUp(target, { clientX: 40, clientY: 40, pointerId: 1 })
    expect(outlines()).toBe(1)
    expectBox([0.1, 0.1, 0.4, 0.4])
  })

  it('shows Cut to new layer and Delete only while something is selected', async () => {
    render(<LayersPage />)
    await screen.findByRole('button', { name: 'cottage' })
    expect(screen.queryByRole('button', { name: 'Cut to new layer' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Delete part' })).toBeNull()
    await selectOnCottage()
    expect(button('Cut to new layer')).toBeTruthy()
    expect(button('Delete part')).toBeTruthy()
    drag(outline(), [90, 90], [90, 90]) // A click on the picture clears the selection
    expect(screen.queryByRole('button', { name: 'Cut to new layer' })).toBeNull()
  })

  it('selects nothing when no layer is picked', async () => {
    render(<LayersPage />)
    await screen.findByRole('button', { name: 'cottage' })
    fireEvent.click(button('Rectangle'))
    drag(outline(), [10, 10], [50, 50])
    expect(outlines()).toBe(0)
  })

  it('has no tools and no rename in an act that is drawn already', async () => {
    setup(2)
    window.history.replaceState(null, '', '/layers?save=s1&act=1')
    render(<LayersPage />)
    await screen.findByRole('button', { name: 'cottage' })
    expect(screen.queryByRole('toolbar', { name: 'Selection tools' })).toBeNull()
    fireEvent.doubleClick(button('cottage'))
    expect(screen.queryByLabelText('Rename cottage')).toBeNull()
  })
})

describe('the layer arrows', () => {
  const stacking = () => [...screen.getByLabelText('The scene').querySelectorAll('img')].map((img) => img.alt)

  it('move a layer the way they point: up the list is further to the front, down the list further back', async () => {
    render(<LayersPage />)
    await screen.findByRole('button', { name: 'cottage' })
    expect(names()).toEqual(['Background', 'cottage', 'fox'])
    expect(stacking()).toEqual(['Background', 'cottage', 'fox']) // The list ends with the back
    // In each row the up arrow comes first and is the one that moves the layer up the list (toward the front)
    const arrows = button('Move fox to the back').parentElement!.querySelectorAll('button[aria-label^="Move"]')
    expect([...arrows].map((b) => b.getAttribute('aria-label'))).toEqual([
      'Move fox to the front',
      'Move fox to the back',
    ])

    fireEvent.click(button('Move fox to the back')) // The down arrow
    expect(names()).toEqual(['Background', 'fox', 'cottage'])
    expect(stacking()).toEqual(['Background', 'fox', 'cottage']) // The picture follows the list

    fireEvent.click(button('Move fox to the front')) // The up arrow
    expect(names()).toEqual(['Background', 'cottage', 'fox'])
    expect(stacking()).toEqual(['Background', 'cottage', 'fox'])
  })

  it('cannot go past the ends of the list', async () => {
    render(<LayersPage />)
    await screen.findByRole('button', { name: 'cottage' })
    expect(button('Move cottage to the back')).toHaveProperty('disabled', true) // Bottom of the movable layers
    expect(button('Move fox to the front')).toHaveProperty('disabled', true) // Top of the list
  })
})

describe('picking a layer', () => {
  const layerOnStage = (name: string) => screen.getByAltText(name).parentElement as HTMLElement
  const pickedName = () => screen.queryByText(/Repaint the/)?.textContent

  it('happens with a click on a layer too, as in image editors, but not on the empty picture', async () => {
    render(<LayersPage />)
    await screen.findByRole('button', { name: 'cottage' })
    expect(pickedName()).toBeUndefined()
    drag(layerOnStage('fox'), [10, 10], [10, 10]) // A click on a layer picks it
    expect(pickedName()).toMatch(/fox/)
    fireEvent.click(button('cottage')) // So does the list
    expect(pickedName()).toMatch(/cottage/)
    drag(screen.getByTestId('selection').parentElement!, [90, 90], [90, 90]) // The empty picture keeps it
    expect(pickedName()).toMatch(/cottage/)
  })

  it('drags the layer that was clicked, picked or not', async () => {
    render(<LayersPage />)
    await screen.findByRole('button', { name: 'cottage' })
    fireEvent.click(button('cottage'))
    const left = (name: string) => layerOnStage(name).style.left
    const [cottage, fox] = [left('cottage'), left('fox')]
    drag(layerOnStage('cottage'), [10, 10], [30, 10])
    expect(left('cottage')).not.toBe(cottage)
    drag(layerOnStage('fox'), [10, 10], [30, 10])
    expect(left('fox')).not.toBe(fox)
    expect(pickedName()).toMatch(/fox/)
  })

  it('clears the selection with a click elsewhere in the picture, but keeps the layer picked', async () => {
    await selectOnCottage()
    expect(outlines()).toBe(1)
    fireEvent.click(button('Move'))
    drag(layerOnStage('fox'), [90, 90], [90, 90]) // A click on the picture, outside the selection's box
    expect(outlines()).toBe(0)
    expect(pickedName()).toMatch(/cottage/)
  })
})

describe('cutting', () => {
  it('cuts the selection to a new layer above its layer, and Undo and Redo take it back and forth', async () => {
    await selectOnCottage()
    drag(outline(), [60, 60], [90, 90], { shiftKey: true })
    fireEvent.click(button('Cut to new layer'))

    await screen.findByRole('button', { name: 'Selection 1' })
    expect(names()).toEqual(['Background', 'cottage', 'Selection 1', 'fox'])
    expect(vi.mocked(bakeSelection)).toHaveBeenCalledTimes(1)
    const [, , shapes, block, wanted, change] = vi.mocked(bakeSelection).mock.calls[0]
    expect([block, wanted, change]).toEqual([4, 'split', null]) // The 4x4 blocks of a pixel story
    expect(shapes.map((s) => s.op)).toEqual(['add', 'add'])
    expect(pixelized.at(-1)).toEqual(['Background', 'cottage', 'Selection 1', 'fox'])
    expect(outlines()).toBe(0)

    // Kept in the save, with its own picture, a note, and the old layer still called what it was
    await waitFor(() => expect(savedLayers()).toHaveLength(4))
    expect(savedLayers().map((l) => l.name)).toEqual(['Background', 'cottage', 'Selection 1', 'fox'])
    expect(savedLayers().map((l) => l.pictureId)).toEqual(['back', 'new-1', 'new-2', 'fox'])
    expect(savedLayers()[2].cuts).toEqual(['cut out of cottage'])
    expect(JSON.stringify(saves.s1.play!.story)).toContain('Selection 1: cut out of cottage.')

    fireEvent.click(button(/Undo/))
    await waitFor(() => expect(names()).toEqual(['Background', 'cottage', 'fox']))
    expect(outlines()).toBe(2) // The selection that was cut is back
    await waitFor(() => expect(savedLayers()).toHaveLength(3))
    expect(JSON.stringify(saves.s1.play!.story)).not.toContain('Selection 1')
    fireEvent.click(button(/Redo/))
    await waitFor(() => expect(names()).toEqual(['Background', 'cottage', 'Selection 1', 'fox']))
  })

  it('numbers a second cut after the first', async () => {
    await selectOnCottage()
    fireEvent.click(button('Cut to new layer'))
    await screen.findByRole('button', { name: 'Selection 1' })
    fireEvent.click(await screen.findByRole('button', { name: 'cottage' }))
    drag(outline(), [10, 10], [50, 50])
    fireEvent.click(button('Cut to new layer'))
    await screen.findByRole('button', { name: 'Selection 2' })
  })

  it('deletes the selected part and keeps the layer, with a note', async () => {
    await selectOnCottage()
    fireEvent.click(button('Delete part'))

    await waitFor(() => {
      expect(savedLayers()[1].cuts).toEqual(['part removed'])
      expect(savedLayers()[1].pictureId).toBe('new-1') // A new picture: the layer without the part
    })
    expect(names()).toEqual(['Background', 'cottage', 'fox'])
    expect(vi.mocked(bakeSelection).mock.calls[0][4]).toBe('delete')
    expect(JSON.stringify(saves.s1.play!.story)).toContain('cottage: part removed.')
    fireEvent.click(button(/Undo/))
    await waitFor(() => expect(savedLayers()[1].pictureId).toBe('cottage'))
  })

  it('deletes the selected part with the Delete or Backspace key', async () => {
    await selectOnCottage()
    fireEvent.keyDown(screen.getByLabelText('The scene'), { key: 'Backspace' })
    await waitFor(() => {
      expect(savedLayers()[1].cuts).toEqual(['part removed'])
      expect(savedLayers()[1].pictureId).toBe('new-1')
    })
    expect(vi.mocked(bakeSelection).mock.calls[0][4]).toBe('delete')
  })

  it('changes nothing when the selection holds nothing or is the whole layer', async () => {
    await selectOnCottage()
    vi.mocked(bakeSelection).mockResolvedValueOnce('nothing')
    fireEvent.click(button('Cut to new layer'))
    await waitFor(() => expect(bakeSelection).toHaveBeenCalledTimes(1))
    vi.mocked(bakeSelection).mockResolvedValueOnce('all')
    fireEvent.click(button('Delete part'))
    await waitFor(() => expect(bakeSelection).toHaveBeenCalledTimes(2))
    expect(names()).toEqual(['Background', 'cottage', 'fox'])
    expect(pixelized).toHaveLength(1) // Only the one when the act was opened
    expect(outlines()).toBe(1) // Still selected
  })
})

describe('the selected part', () => {
  it('moves with the pointer without any call, and is cut out and drawn again when it is let go', async () => {
    await selectOnCottage()
    fireEvent.click(button('Move'))
    const frame = await screen.findByRole('group', { name: /The selected part/ })
    const before = pixelized.length

    fireEvent.pointerDown(frame, { clientX: 30, clientY: 30, pointerId: 1 })
    fireEvent.pointerMove(frame, { clientX: 40, clientY: 30, pointerId: 1 })
    expect(frame.style.left).toBe('10%') // The frame follows: the layer's box is at 0, and 0.1 further now
    expect(vi.mocked(bakeSelection)).not.toHaveBeenCalled()
    expect(pixelized).toHaveLength(before)

    fireEvent.pointerUp(frame, { clientX: 40, clientY: 30, pointerId: 1 })
    await waitFor(() => expect(vi.mocked(bakeSelection)).toHaveBeenCalledTimes(1))
    const [, , , , wanted, change] = vi.mocked(bakeSelection).mock.calls[0]
    expect(wanted).toBe('merge')
    expect(change!.map((n) => Math.round(n * 1000) / 1000)).toEqual([1, 0, 0, 1, 0.1, 0]) // A move by 0.1 across
    await waitFor(() => expect(pixelized).toHaveLength(before + 1))
    // The outline went along, and the part is one step for Undo
    await waitFor(() => expect(Math.abs(box()[0] - 0.2)).toBeLessThan(0.005))
    // Undo keeps the selection, where it was before the move
    fireEvent.click(button(/Undo/))
    await waitFor(() => expect(Math.abs(box()[0] - 0.1)).toBeLessThan(0.005))
    expect(names()).toEqual(['Background', 'cottage', 'fox'])
    fireEvent.click(button(/Redo/)) // And Redo the selection that went with the move
    await waitFor(() => expect(Math.abs(box()[0] - 0.2)).toBeLessThan(0.005))
  })

  it('does nothing for a click on the frame', async () => {
    await selectOnCottage()
    fireEvent.click(button('Move'))
    const frame = await screen.findByRole('group', { name: /The selected part/ })
    fireEvent.pointerDown(frame, { clientX: 30, clientY: 30, pointerId: 1 })
    fireEvent.pointerUp(frame, { clientX: 30, clientY: 30, pointerId: 1 })
    expect(vi.mocked(bakeSelection)).not.toHaveBeenCalled()
  })

  it('flips with one click', async () => {
    await selectOnCottage()
    fireEvent.click(button('Move'))
    await screen.findByRole('group', { name: /The selected part/ })
    fireEvent.click(button('Flip the selected part'))
    await waitFor(() => expect(vi.mocked(bakeSelection)).toHaveBeenCalledTimes(1))
    expect(vi.mocked(bakeSelection).mock.calls[0][4]).toBe('merge')
    // A mirror across the frame's middle: the frame is 0..0.5 across, so x goes to 0.5 - x
    expect(vi.mocked(bakeSelection).mock.calls[0][5]!.map((n) => Math.round(n * 1000) / 1000)).toEqual([
      -1, 0, 0, 1, 0.5, 0,
    ])
  })
})

describe('renaming', () => {
  it('renames on a double click, as one step for Undo, and keeps the name in the save', async () => {
    render(<LayersPage />)
    fireEvent.doubleClick(await screen.findByRole('button', { name: 'cottage' }))
    const field = screen.getByLabelText('Rename cottage') as HTMLInputElement
    expect(document.activeElement).toBe(field)
    fireEvent.change(field, { target: { value: '  barn ' } })
    fireEvent.keyDown(field, { key: 'Enter' })

    expect(names()).toEqual(['Background', 'barn', 'fox'])
    await waitFor(() => expect(savedLayers()[1].name).toBe('barn'), { timeout: 3000 })
    fireEvent.click(button(/Undo/))
    await waitFor(() => expect(names()).toEqual(['Background', 'cottage', 'fox']))
  })

  it('keeps the old name for Escape, an empty name and an unchanged name', async () => {
    render(<LayersPage />)
    for (const [text, key] of [
      ['barn', 'Escape'],
      ['  ', 'Enter'],
      ['cottage', 'Enter'],
    ]) {
      fireEvent.doubleClick(await screen.findByRole('button', { name: 'cottage' }))
      const field = screen.getByLabelText('Rename cottage')
      fireEvent.change(field, { target: { value: text } })
      fireEvent.keyDown(field, { key })
      expect(names()).toEqual(['Background', 'cottage', 'fox'])
    }
    expect(screen.getByRole('button', { name: /Undo/ })).toHaveProperty('disabled', true) // Nothing was changed
  })
})

describe('repainting after a cut', () => {
  const repaintWith = async (text: string) => {
    fireEvent.change(screen.getByPlaceholderText(/autumn leaves/), { target: { value: text } })
    fireEvent.click(button('Repaint'))
    await waitFor(() => expect(edited).toHaveLength(1), { timeout: 3000 })
  }

  it('repaints a cut-out layer from its own picture, as its own layer', async () => {
    await selectOnCottage()
    fireEvent.click(button('Cut to new layer'))
    await screen.findByRole('button', { name: 'Selection 1' })
    await repaintWith('autumn red')
    // The model gets the picture of the part alone, and is asked about the layer by its name
    expect(edited[0].image).toBe('data:image/png;base64,PART1')
    expect(edited[0].prompt).toContain('Change the Selection 1 so that it becomes: autumn red')
    await waitFor(() => expect(savedLayers()[2].edits).toEqual(['autumn red']), { timeout: 3000 })
    expect(savedLayers()[1].edits).toEqual([]) // The layer it was cut from is not repainted
    expect(savedLayers()[2].cuts).toEqual(['cut out of cottage'])
    expect(pixelized.at(-1)).toEqual(['Background', 'cottage', 'Selection 1', 'fox'])
  })

  it('repaints the layer a part was cut from, without the part', async () => {
    await selectOnCottage()
    fireEvent.click(button('Cut to new layer'))
    await screen.findByRole('button', { name: 'Selection 1' })
    fireEvent.click(button('cottage'))
    await repaintWith('weathered stone')
    expect(edited[0].image).toBe('data:image/png;base64,REST1')
    await waitFor(() => expect(savedLayers()[1].edits).toEqual(['weathered stone']), { timeout: 3000 })
    expect(savedLayers()[2].edits).toEqual([]) // The cut-out layer keeps its own picture
  })

  it('repaints a layer whose part was moved, from the picture with the part in its new place', async () => {
    await selectOnCottage()
    fireEvent.click(button('Move'))
    const frame = await screen.findByRole('group', { name: /The selected part/ })
    drag(frame, [30, 30], [40, 30])
    await waitFor(() => expect(vi.mocked(bakeSelection)).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(savedLayers()[1].pictureId).toBe('new-1'))
    await repaintWith('weathered stone')
    expect(edited[0].image).toBe('data:image/png;base64,REST1')
  })
})

describe('dropping the selection', () => {
  it('drops it with Esc and changes no layer', async () => {
    render(<LayersPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'cottage' }))
    fireEvent.click(button('Rectangle'))
    const area = screen.getByTestId('selection')
    fireEvent.pointerDown(area, { clientX: 10, clientY: 10, pointerId: 1 })
    fireEvent.pointerMove(area, { clientX: 60, clientY: 60, pointerId: 1 })
    fireEvent.pointerUp(area, { clientX: 60, clientY: 60, pointerId: 1 })
    const before = names()
    expect(button('Delete part')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('button', { name: 'Delete part' })).toBeNull()
    expect(names()).toEqual(before)
  })
})

describe('Reset', () => {
  it('goes back to how the layers were when the page opened, deleted ones too, and Undo takes it back', async () => {
    render(<LayersPage />)
    await screen.findByRole('button', { name: 'cottage' })
    const opened = names()
    fireEvent.click(button('Delete fox'))
    expect(names()).toEqual(opened.filter((n) => n !== 'fox'))
    fireEvent.click(button('Reset'))
    expect(names()).toEqual(opened)
    fireEvent.click(screen.getByTitle('Undo (Ctrl+Z)'))
    expect(names()).toEqual(opened.filter((n) => n !== 'fox'))
  })
})
