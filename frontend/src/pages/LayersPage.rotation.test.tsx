/**
 * Rotation on the layers page, against a stand-in backend: an act kept with a turned layer shows it turned,
 * a layer from a save made before rotation existed shows upright, and the next save keeps both.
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
              { name: 'cottage', pictureId: 'cottage', ...layer, rotation: 30 },
              { name: 'fox', pictureId: 'fox', ...layer }, // Kept before rotation existed: no rotation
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

it('shows a kept rotation, loads a save without one as 0, and saves both again', async () => {
  render(<LayersPage />)
  const turned = (name: string) => (screen.getByAltText(name).parentElement as HTMLElement).style.transform

  await waitFor(() => expect(turned('cottage')).toBe('rotate(30deg)'))
  expect(turned('fox')).toBe('')

  fireEvent.click(screen.getByRole('button', { name: 'Hide fox' })) // Any change makes the page save again
  await waitFor(() => expect(saves.s1.play!.acts![0].layers[2].hidden).toBe(true), { timeout: 3000 })
  expect(saves.s1.play!.acts![0].layers.map((l) => l.rotation)).toEqual([0, 30, 0])
})
