/**
 * Flip on the layers page, against a stand-in backend: an act kept with a flipped layer shows it flipped (inside the
 * layer's turn), a layer from a save made before flip existed shows unflipped, and the flip button on the stage flips,
 * undoes, resets and is saved.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Save } from '../data/saves'
import LayersPage from './LayersPage'

vi.mock('../components/pixel-scene/PixelScene', () => ({ default: () => null }))
vi.mock('../components/ui/MusicToggle', () => ({ default: () => null })) // jsdom has no AudioContext

const json = (body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }))

const layer = { dx: 0, dy: 0, scale: 1, hidden: false }
let saves: Record<string, Save>

beforeEach(() => {
  saves = {
    s1: {
      version: 2,
      phase: 'playing',
      setup: { title: 'The Ashen Lantern', count: 1, party: [], style: 'pixel', gameId: null },
      play: {
        act: 1,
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
              { name: 'cottage', pictureId: 'cottage', ...layer, rotation: 30, flipped: true },
              { name: 'fox', pictureId: 'fox', ...layer }, // Kept before flip existed: no flipped
            ],
          },
        ],
      },
    },
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/saves/s1' && init?.method === 'PUT') {
        saves.s1 = JSON.parse(String(init.body))
        return new Response(null, { status: 204 })
      }
      if (url === '/api/saves/s1') return json(saves.s1)
      // A plain object: jsdom's Blob does not go into Node's Response
      if (url.startsWith('/api/pictures/')) return { ok: true, blob: async () => new Blob(['png'], { type: 'image/png' }) }
      if (url === '/api/pixelize') {
        const { layers } = JSON.parse(String(init?.body))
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
  window.history.replaceState(null, '', '/layers?save=s1')
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const picture = (name: string) => screen.getByAltText(name) as HTMLImageElement
const flipChip = (name: string) => screen.queryByRole('button', { name: `Flip ${name}` })
const anyFlipChip = () => screen.queryByRole('button', { name: /^Flip / })
const undoButton = () => screen.getByRole('button', { name: /Undo/ }) as HTMLButtonElement

it('shows a kept flip inside the layer\'s turn, and a save without one as not flipped', async () => {
  render(<LayersPage />)

  await waitFor(() => expect(picture('cottage').style.transform).toBe('scaleX(-1)'))
  // The turn is on the layer's box, the flip on its picture: flipped first, then turned
  expect(picture('cottage').parentElement!.style.transform).toBe('rotate(30deg)')
  expect(picture('fox').style.transform).toBe('')
})

it('has a flip button only beside the selected object layer', async () => {
  render(<LayersPage />)
  await waitFor(() => expect(picture('fox')).toBeTruthy())
  expect(anyFlipChip()).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: 'fox' })) // Select it in the layer list
  expect(flipChip('fox')).toBeTruthy()
  expect(flipChip('cottage')).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: 'Background' }))
  expect(anyFlipChip()).toBeNull()
})

it('does not start a move or deselect when the button is pressed', async () => {
  render(<LayersPage />)
  await waitFor(() => expect(picture('fox')).toBeTruthy())
  fireEvent.click(screen.getByRole('button', { name: 'fox' }))
  const box = picture('fox').parentElement!
  const place = box.style.cssText
  // jsdom has none; without it a drag that wrongly starts would throw before it recorded a step, and hide the fault
  const capture = vi.fn()
  Object.defineProperty(HTMLElement.prototype, 'setPointerCapture', { value: capture, configurable: true })

  try {
    fireEvent.pointerDown(flipChip('fox')!)
  } finally {
    delete (HTMLElement.prototype as Partial<HTMLElement>).setPointerCapture
  }

  expect(capture).not.toHaveBeenCalled() // No drag started
  expect(undoButton().disabled).toBe(true) // So no step recorded
  expect(flipChip('fox')).toBeTruthy() // Still selected
  expect(box.style.cssText).toBe(place)
})

it('flips and saves it, Undo takes it back, and Reset unflips every layer', async () => {
  render(<LayersPage />)
  await waitFor(() => expect(picture('cottage').style.transform).toBe('scaleX(-1)'))
  fireEvent.click(screen.getByRole('button', { name: 'fox' }))

  fireEvent.click(flipChip('fox')!)
  expect(picture('fox').style.transform).toBe('scaleX(-1)')
  // Saved a moment later: the layer from before flip is written as not flipped
  await waitFor(() => expect(saves.s1.play!.acts![0].layers.map((l) => l.flipped)).toEqual([false, true, true]), {
    timeout: 3000,
  })

  fireEvent.click(undoButton()) // One click, one step
  expect(picture('fox').style.transform).toBe('')
  expect(picture('cottage').style.transform).toBe('scaleX(-1)')

  fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
  expect(picture('cottage').style.transform).toBe('')
  expect(picture('cottage').parentElement!.style.transform).toBe('')
})
