/**
 * The drawing page with the AI summary, against a stand-in backend: summarize, edit in place, choose what the
 * painter reads (AI summary or act text), then draw. No real API, Gemini or Kaggle call is made.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ScenePrompt } from '../data/aiPrompt'
import type { Save } from '../data/saves'
import { BASE_LOOK } from '../data/scenePrompt'
import DrawPage from './DrawPage'

vi.mock('../components/pixel-scene/PixelScene', () => ({ default: () => null }))
vi.mock('../components/ui/MusicToggle', () => ({ default: () => null })) // jsdom has no AudioContext

const party = [
  { id: 'h1', classId: 'wizard', name: 'Mira', color: '#4f7fd9' },
  { id: 'h2', classId: 'ranger', name: 'Bram', color: '#5fae57' },
]
const story = [
  { heroId: 'h1', text: 'A red dragon circles the tower. ' },
  { heroId: 'h2', text: 'The dragon is blue, and it is night.' },
]
const SUMMARY = {
  prompt: 'A [red / blue] dragon circles a tower at night.',
  conflicts: [
    {
      topic: 'colour of the dragon',
      placeholder: '[red / blue]',
      alternatives: [
        { player_ids: ['h1'], text: 'red' },
        { player_ids: ['h2'], text: 'blue' },
      ],
    },
  ],
  model: 'gemini-3.5-flash-lite',
}

/** The stand-in backend: saves in memory, a summary route that answers what the test says, and a painter. */
let saves: Record<string, Save>
let summaryCalls: unknown[]
let painted: string[]
let answer: () => Promise<Response>

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))

beforeEach(() => {
  saves = {
    s1: {
      version: 2,
      phase: 'playing',
      setup: { title: 'The Ashen Lantern', count: 2, party, style: 'cartoon', gameId: null },
      play: { act: 1, actState: 'writing', story },
    },
  }
  summaryCalls = []
  painted = []
  answer = () => json(SUMMARY)
  HTMLCanvasElement.prototype.getContext = (() => null) as never
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/prompts/summarize') {
        summaryCalls.push(JSON.parse(String(init?.body)))
        return answer()
      }
      if (url === '/api/images/generate') {
        painted.push(JSON.parse(String(init?.body)).prompt)
        return json({ image: 'data:image/png;base64,AAAA' })
      }
      const id = decodeURIComponent(url.split('/').pop()!)
      if (init?.method === 'PUT') {
        saves[id] = JSON.parse(String(init.body))
        return new Response(null, { status: 204 })
      }
      return saves[id] ? json(saves[id]) : json({ detail: 'missing' }, 404)
    }),
  )
  window.history.replaceState(null, '', '/draw?save=s1')
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const stored = () => saves.s1.play!.scenePrompt as ScenePrompt
const button = (name: RegExp) => screen.getByRole('button', { name })
const radio = (name: RegExp) => screen.getByRole('radio', { name })
const summaryField = () => screen.getByLabelText(/The AI's summary/) as HTMLTextAreaElement
const made = (changes: Partial<ScenePrompt> = {}): ScenePrompt => ({
  act: 1,
  source: story,
  generated: SUMMARY.prompt,
  text: SUMMARY.prompt,
  conflicts: SUMMARY.conflicts,
  model: SUMMARY.model,
  selected: true,
  ...changes,
})

describe('summarizing', () => {
  it('starts on the AI summary, sends every contribution once, and shows the summary to edit', async () => {
    let finish!: () => void
    answer = () => new Promise((resolve) => (finish = () => resolve(json(SUMMARY) as never)))
    render(<DrawPage />)

    const summarize = await screen.findByRole('button', { name: /Summarize with AI/ })
    expect(radio(/AI summary/).getAttribute('aria-checked')).toBe('true')
    expect(button(/Draw 3 versions/)).toHaveProperty('disabled', true) // Nothing to draw from yet

    fireEvent.click(summarize)
    fireEvent.click(summarize)
    await screen.findByRole('button', { name: /Summarizing…/ })
    expect(summaryCalls).toEqual([
      {
        contributions: [
          { player_id: 'h1', player_name: 'Mira', character: 'wizard', text: 'A red dragon circles the tower.' },
          { player_id: 'h2', player_name: 'Bram', character: 'ranger', text: 'The dragon is blue, and it is night.' },
        ],
        story_context: 'Story title: The Ashen Lantern.',
      },
    ])

    await act(async () => finish())
    expect(summaryField().value).toBe(SUMMARY.prompt)
    expect(button(/Draw 3 versions/)).toHaveProperty('disabled', false)
    await waitFor(() => expect(stored()).toMatchObject({ act: 1, text: SUMMARY.prompt, selected: true, source: story }))
  })

  it('sends a whole-table discussion as one transcript in group mode', async () => {
    const talk = [{ heroId: 'group', text: 'a bear, no, a wolf\nand a dragon chasing it' }]
    saves.s1.play = { act: 1, actState: 'writing', inputMode: 'group', story: talk }
    answer = () => json({ prompt: 'A dragon chases a wolf.', conflicts: [], model: SUMMARY.model })
    render(<DrawPage />)

    fireEvent.click(await screen.findByRole('button', { name: /Summarize with AI/ }))

    await waitFor(() => expect(summaryField().value).toBe('A dragon chases a wolf.'))
    expect(summaryCalls).toEqual([
      {
        contributions: [
          { player_id: 'group', player_name: 'Group', character: '', text: 'a bear, no, a wolf and a dragon chasing it' },
        ],
        story_context: 'Story title: The Ashen Lantern.',
        mode: 'group',
      },
    ])
  })

  it('says that Gemini is busy when the answer takes long', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let finish!: () => void
    answer = () => new Promise((resolve) => (finish = () => resolve(json(SUMMARY) as never)))
    render(<DrawPage />)
    fireEvent.click(await screen.findByRole('button', { name: /Summarize with AI/ }))
    expect(screen.queryByText(/Gemini is busy/)).toBeNull()
    await act(async () => vi.advanceTimersByTime(5000))
    expect(screen.getByText(/Gemini is busy/)).toBeTruthy()
    await act(async () => finish())
  })

  it('shows why the AI failed, and the act text can still be drawn', async () => {
    answer = () => json({ detail: 'The free Gemini limit is used up for now. Wait a minute and try again.' }, 429)
    render(<DrawPage />)
    fireEvent.click(await screen.findByRole('button', { name: /Summarize with AI/ }))
    expect((await screen.findByRole('alert')).textContent).toContain('free Gemini limit')
    expect(button(/Summarize with AI/)).toHaveProperty('disabled', false)

    fireEvent.click(radio(/Act I's text/))
    fireEvent.click(button(/Draw 3 versions/))
    await waitFor(() => expect(painted).toHaveLength(3))
    expect(painted[0]).toContain('A red dragon circles the tower.')
  })
})

describe('editing the summary in place', () => {
  beforeEach(() => {
    saves.s1.play!.scenePrompt = made()
  })

  it('saves the players’ changes by themselves, keeps them after a reload, and can go back to the AI’s words', async () => {
    const view = render(<DrawPage />)
    fireEvent.change(await screen.findByLabelText(/The AI's summary/), { target: { value: 'A blue dragon over our tower.' } })
    await waitFor(() => expect(stored().text).toBe('A blue dragon over our tower.'), { timeout: 2000 })
    expect(stored().generated).toBe(SUMMARY.prompt)

    view.unmount()
    render(<DrawPage />)
    expect((await screen.findByLabelText(/The AI's summary/)) as HTMLTextAreaElement).toHaveProperty('value', 'A blue dragon over our tower.')
    expect(screen.getByText('edited')).toBeTruthy()

    fireEvent.click(button(/Back to the AI's words/))
    expect(summaryField().value).toBe(SUMMARY.prompt)
    expect(screen.queryByText('edited')).toBeNull()
  })

  it('puts a player’s version in place of a disagreement', async () => {
    render(<DrawPage />)
    expect(await screen.findByText(/Players disagree on colour of the dragon/)).toBeTruthy()
    fireEvent.click(button(/^blue/))
    expect(summaryField().value).toBe('A blue dragon circles a tower at night.')
    expect(screen.queryByText(/Players disagree/)).toBeNull()
  })

  it('asks before a new summary replaces the players’ changes', async () => {
    render(<DrawPage />)
    fireEvent.change(await screen.findByLabelText(/The AI's summary/), { target: { value: 'Our own words.' } })
    fireEvent.click(button(/Summarize again/))
    expect(screen.getByRole('alertdialog').textContent).toContain('replaces your changes')
    fireEvent.click(button(/Keep mine/))
    expect(summaryField().value).toBe('Our own words.')
    expect(summaryCalls).toHaveLength(0)

    answer = () => json({ ...SUMMARY, prompt: 'A brand new summary.', conflicts: [] })
    fireEvent.click(button(/Summarize again/))
    fireEvent.click(button(/Replace them/))
    await waitFor(() => expect(summaryField().value).toBe('A brand new summary.'))
    expect(summaryCalls).toHaveLength(1)
  })
})

describe('choosing what the painter reads', () => {
  const after = (text: string) => `${BASE_LOOK}. ${text}`

  it('draws from the edited AI summary, not from the raw story', async () => {
    saves.s1.play!.scenePrompt = made({ text: 'A blue dragon over our tower.', conflicts: [] })
    render(<DrawPage />)
    fireEvent.click(await screen.findByRole('button', { name: /Draw 3 versions/ }))
    await waitFor(() => expect(painted).toHaveLength(3))
    expect(painted[0]).toBe(after('A blue dragon over our tower.'))
  })

  it('switches to the act text and back without losing either, and remembers the choice', async () => {
    saves.s1.play!.scenePrompt = made({ text: 'Our summary.', conflicts: [] })
    const view = render(<DrawPage />)
    await screen.findByLabelText(/The AI's summary/)

    // Editing the act text no longer switches by itself: the players choose
    fireEvent.click(radio(/Act I's text/))
    fireEvent.change(screen.getByLabelText(/Act I's text\. Changing it/), {
      target: { value: 'A red dragon circles the tower. The dragon is blue, and it is night. Lightning strikes.' },
    })
    await waitFor(() => expect(stored().selected).toBe(false))
    fireEvent.click(button(/Draw 3 versions/))
    await waitFor(() => expect(painted).toHaveLength(3))
    expect(painted[0]).toContain('Lightning strikes.')

    view.unmount()
    render(<DrawPage />)
    expect((await screen.findByRole('radio', { name: /Act I's text/ })).getAttribute('aria-checked')).toBe('true')

    // Back to the summary: it is still there, with a note that the text changed since
    fireEvent.click(radio(/AI summary/))
    expect(summaryField().value).toBe('Our summary.')
    expect(screen.getByText(/text changed after this summary/)).toBeTruthy()
    await waitFor(() => expect(stored().selected).toBe(true))
  })

  it('opens a save from the first version on the summary it confirmed', async () => {
    // JSON drops the undefined "selected", as an old save never had it
    saves.s1.play!.scenePrompt = { ...made({ text: 'Confirmed long ago.', conflicts: [] }), selected: undefined, confirmed: true } as unknown as ScenePrompt
    render(<DrawPage />)
    expect(((await screen.findByLabelText(/The AI's summary/)) as HTMLTextAreaElement).value).toBe('Confirmed long ago.')
  })
})
