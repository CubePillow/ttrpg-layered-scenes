import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Save } from '../data/saves'
import { DEMO_IMAGES } from '../data/demoScene'
import LayersPage from './LayersPage'

vi.mock('../components/pixel-scene/PixelScene', () => ({ default: () => null }))
vi.mock('../components/ui/MusicToggle', () => ({ default: () => null }))

const story = [{ heroId: 'h1', text: 'A cottage, tree and fox.' }]
let saves: Record<string, Save>
let requested: string[]

const json = (body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }))

beforeEach(() => {
  saves = {
    s1: {
      version: 2,
      phase: 'playing',
      setup: {
        title: 'The Sample Story',
        count: 1,
        party: [{ id: 'h1', classId: 'wizard', name: 'Mira', color: '#4f7fd9' }],
        style: 'pixel',
        gameId: null,
      },
      play: { act: 1, actState: 'writing', story },
    },
  }
  requested = []
  sessionStorage.setItem(
    'picked-picture:s1',
    JSON.stringify({ image: DEMO_IMAGES[0], prompt: 'Demo scene', seed: 1, demo: true }),
  )
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      requested.push(url)
      if (url === '/api/saves/s1' && init?.method === 'PUT') {
        saves.s1 = JSON.parse(String(init.body))
        return new Response(null, { status: 204 })
      }
      if (url === '/api/saves/s1') return saves.s1 ? json(saves.s1) : json({ detail: 'missing' })
      if (url === '/api/pixelize') {
        const { layers } = JSON.parse(String(init?.body))
        return json({
          grid: [512, 512],
          layers: layers.map(({ name }: { name: string }) => ({
            name,
            x: 0,
            y: 0,
            width: 512,
            height: 512,
            image: 'data:image/png;base64,AAAA',
          })),
        })
      }
      if (url === '/api/pictures') return json({ id: `picture-${requested.length}` })
      throw new Error(`Unexpected request: ${url}`)
    }),
  )
  window.history.replaceState(null, '', '/layers?save=s1')
})

afterEach(() => {
  cleanup()
  sessionStorage.clear()
  vi.unstubAllGlobals()
})

describe('demo layers', () => {
  it('uses the built-in split locally and avoids Kaggle image endpoints', async () => {
    render(<LayersPage />)
    const names = (await screen.findByLabelText('Back to front, with commas')) as HTMLInputElement
    await waitFor(() => expect(names.value).toBe('cottage, tree, fox'))

    fireEvent.click(screen.getByRole('button', { name: 'Split' }))

    expect(await screen.findByText('Background')).toBeTruthy()
    expect(screen.getByText('cottage')).toBeTruthy()
    expect(screen.getByText('tree')).toBeTruthy()
    expect(screen.getByText('fox')).toBeTruthy()
    fireEvent.change(screen.getByLabelText(/Repaint the cottage/), { target: { value: 'make the leaves autumn red' } })
    fireEvent.click(screen.getByRole('button', { name: 'Repaint' }))
    await waitFor(() => expect(requested.filter((url) => url === '/api/pixelize')).toHaveLength(2))
    expect(requested).toContain('/api/pixelize')
    expect(requested.some((url) => url.startsWith('/api/images/') || url === '/api/layers/edit')).toBe(false)
  })
})
