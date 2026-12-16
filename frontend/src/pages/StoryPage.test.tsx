/**
 * The story page against a stand-in backend and a stand-in for the browser's speech recognition:
 * "Each player" works as before, and "Whole table" records the discussion into the shared box under the Group author.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Save } from '../data/saves'
import StoryPage from './StoryPage'

/** Each recognizer the page starts, so a test can make it hear phrases or end as the browser does. */
const speech = vi.hoisted(() => {
  type Result = { isFinal: boolean; 0: { transcript: string } }
  class FakeRecognition {
    lang = ''
    continuous = false
    interimResults = false
    running = false
    onresult: ((event: { resultIndex: number; results: Result[] }) => void) | null = null
    onstart: (() => void) | null = null
    onend: (() => void) | null = null
    onerror: ((event: { error: string }) => void) | null = null
    start() {
      this.running = true
      speech.started.push(this)
      this.onstart?.()
    }
    stop() {
      this.end()
    }
    /** The browser ends listening (after stop, a pause or a hiccup) */
    end() {
      if (!this.running) return
      this.running = false
      this.onend?.()
    }
    say(text: string, isFinal = true) {
      this.onresult?.({ resultIndex: 0, results: [{ isFinal, 0: { transcript: text } }] })
    }
  }
  const state = { started: [] as FakeRecognition[] }
  ;(window as unknown as { SpeechRecognition: unknown }).SpeechRecognition = FakeRecognition
  return state
})

vi.mock('../components/pixel-scene/PixelScene', () => ({ default: () => null }))
vi.mock('../components/ui/MusicToggle', () => ({ default: () => null })) // jsdom has no AudioContext
vi.mock('../components/party/HeroPortrait', () => ({ default: ({ label }: { label: string }) => <span>{label}</span> }))
vi.mock('../components/ui/VoiceMeter', () => ({ default: () => null }))

const party = [
  { id: 'h1', classId: 'wizard', name: 'Mira', color: '#4f7fd9' },
  { id: 'h2', classId: 'ranger', name: 'Bram', color: '#5fae57' },
]

let saves: Record<string, Save>

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))

beforeEach(() => {
  speech.started.length = 0
  saves = {
    s1: {
      version: 2,
      phase: 'playing',
      setup: { title: 'The Ashen Lantern', count: 2, party, style: 'cartoon', gameId: null },
      play: { act: 1, actState: 'writing', story: [] },
    },
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const id = decodeURIComponent(url.split('/').pop()!)
      if (init?.method === 'PUT') {
        saves[id] = JSON.parse(String(init.body))
        return new Response(null, { status: 204 })
      }
      return saves[id] ? json(saves[id]) : json({ detail: 'missing' }, 404)
    }),
  )
  window.history.replaceState(null, '', '/story?save=s1')
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const radio = (name: RegExp) => screen.getByRole('radio', { name })
const field = () => screen.getByPlaceholderText(/what (happens next|the table agreed on)/) as HTMLTextAreaElement
const recognizer = () => speech.started[speech.started.length - 1]
const stored = () => saves.s1.play!

async function openPage() {
  render(<StoryPage />)
  await screen.findByRole('radiogroup', { name: /How you describe the scene/ })
}

describe('each player (the default)', () => {
  it('starts in this mode, with the hero chips and the Speak button, and writes as the chosen hero', async () => {
    await openPage()

    expect(radio(/Each player/).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('radiogroup', { name: /Who is writing/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Speak/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Record discussion/ })).toBeNull()

    fireEvent.click(radio(/Bram/))
    fireEvent.click(screen.getByRole('button', { name: /Speak/ }))
    act(() => recognizer().say('A fox in the reeds.'))

    expect(field().value).toBe('A fox in the reeds.')
    await waitFor(() => expect(stored().story).toEqual([{ heroId: 'h2', text: 'A fox in the reeds.' }]))
    expect(stored().inputMode).toBe('players')

    // The browser ends listening on its own: one player's voice input stops, as before
    act(() => recognizer().end())
    expect(speech.started).toHaveLength(1)
    expect(screen.getByRole('button', { name: /Speak/ })).toBeTruthy()
  })
})

describe('whole table', () => {
  it('shows one Record button instead of the hero chips and the Speak button', async () => {
    await openPage()
    fireEvent.click(radio(/Whole table/))

    expect(radio(/Whole table/).getAttribute('aria-checked')).toBe('true')
    expect(screen.queryByRole('radiogroup', { name: /Who is writing/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Speak/ })).toBeNull()
    expect(screen.getByRole('button', { name: /Record discussion/ })).toBeTruthy()
    await waitFor(() => expect(stored().inputMode).toBe('group'))
  })

  it('writes the discussion into the shared box under the Group author, through the browser’s own stops', async () => {
    await openPage()
    fireEvent.click(radio(/Whole table/))
    fireEvent.click(screen.getByRole('button', { name: /Record discussion/ }))
    expect(recognizer().continuous).toBe(true)

    act(() => recognizer().say('so it is night in the woods', false))
    expect(screen.getByText('so it is night in the woods')).toBeTruthy() // Still being spoken: shown, not written
    expect(field().value).toBe('')

    act(() => recognizer().say('so it is night in the woods'))
    act(() => recognizer().say('a bear no wait a wolf'))
    act(() => recognizer().onerror?.({ error: 'no-speech' })) // A pause
    act(() => recognizer().end()) // The browser stops by itself…
    expect(speech.started).toHaveLength(2) // …and listening starts again
    act(() => recognizer().say('and a dragon chasing it'))

    expect(field().value).toBe('so it is night in the woods\na bear no wait a wolf\nand a dragon chasing it')
    expect(screen.queryByText(/Voice input stopped/)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /Recording discussion/ }))
    expect(speech.started).toHaveLength(2) // Stop is stop
    expect(screen.getByRole('button', { name: /Record more discussion/ })).toBeTruthy()
    expect(screen.getByText(/Fix any misheard words/)).toBeTruthy()

    // The transcript is fixed by hand in the same box, still as the Group
    fireEvent.change(field(), {
      target: { value: 'so it is night in the woods\na bear no wait a wolf\nand a red dragon chasing it' },
    })
    await waitFor(() =>
      expect(stored().story).toEqual([
        { heroId: 'group', text: 'so it is night in the woods\na bear no wait a wolf\nand a red dragon chasing it' },
      ]),
    )
  })

  it('stops recording when the microphone is blocked, and when switching back to each player', async () => {
    await openPage()
    fireEvent.click(radio(/Whole table/))
    fireEvent.click(screen.getByRole('button', { name: /Record discussion/ }))
    act(() => recognizer().onerror?.({ error: 'not-allowed' }))
    act(() => recognizer().end())
    expect(speech.started).toHaveLength(1)
    expect(screen.getByText(/Microphone access was blocked/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Record discussion/ }))
    expect(recognizer().running).toBe(true)
    fireEvent.click(radio(/Each player/))
    expect(recognizer().running).toBe(false)
    expect(speech.started).toHaveLength(2)
    await waitFor(() => expect(stored().inputMode).toBe('players'))
  })

  it('opens in the mode the story was left in', async () => {
    saves.s1.play = { act: 1, actState: 'writing', inputMode: 'group', story: [{ heroId: 'group', text: 'a wolf' }] }
    await openPage()

    expect(radio(/Whole table/).getAttribute('aria-checked')).toBe('true')
    expect(field().value).toBe('a wolf')
    expect(screen.getByRole('button', { name: /Record more discussion/ })).toBeTruthy()
  })
})
