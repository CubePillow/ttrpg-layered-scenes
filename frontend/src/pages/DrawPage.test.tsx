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
vi.mock('../components/heroes/HeroLooks', () => ({ default: () => null })) // draws hero looks; its own window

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
let seeds: number[]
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
  seeds = []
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
        const body = JSON.parse(String(init?.body))
        painted.push(body.prompt)
        seeds.push(body.seed)
        return json({ image: 'data:image/png;base64,AAAA' })
      }
      if (url === '/api/pictures' && init?.method === 'POST') return json({ id: `p${seeds.length}` })
      if (url.startsWith('/api/pictures/')) return new Response(new Blob(['png'], { type: 'image/png' }))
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
    expect(button(/Draw 3 variants/)).toHaveProperty('disabled', true) // Nothing to draw from yet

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
    expect(button(/Draw 3 variants/)).toHaveProperty('disabled', false)
    await waitFor(() => expect(stored()).toMatchObject({ act: 1, text: SUMMARY.prompt, selected: true, source: story }))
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
    fireEvent.click(button(/Draw 3 variants/))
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
    fireEvent.change(await screen.findByLabelText(/The AI's summary/), {
      target: { value: 'A blue dragon over our tower.' },
    })
    await waitFor(() => expect(stored().text).toBe('A blue dragon over our tower.'), { timeout: 2000 })
    expect(stored().generated).toBe(SUMMARY.prompt)

    view.unmount()
    render(<DrawPage />)
    expect((await screen.findByLabelText(/The AI's summary/)) as HTMLTextAreaElement).toHaveProperty(
      'value',
      'A blue dragon over our tower.',
    )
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
    fireEvent.click(await screen.findByRole('button', { name: /Draw 3 variants/ }))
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
    fireEvent.click(button(/Draw 3 variants/))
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
    saves.s1.play!.scenePrompt = {
      ...made({ text: 'Confirmed long ago.', conflicts: [] }),
      selected: undefined,
      confirmed: true,
    } as unknown as ScenePrompt
    render(<DrawPage />)
    expect(((await screen.findByLabelText(/The AI's summary/)) as HTMLTextAreaElement).value).toBe(
      'Confirmed long ago.',
    )
  })
})

describe('specifying the number of variants', () => {
  const switchOn = async () => {
    fireEvent.click(await screen.findByRole('button', { name: /Table settings/ }))
    fireEvent.click(screen.getByRole('switch', { name: /Choose how many pictures to draw/ }))
  }
  const draw = (name: RegExp) => fireEvent.click(button(name))

  beforeEach(() => {
    saves.s1.play!.scenePrompt = made({ conflicts: [] })
  })

  it('draws three variants with no stepper until the feature is switched on', async () => {
    render(<DrawPage />)
    await screen.findByRole('button', { name: /Draw 3 variants/ })
    expect(screen.queryByRole('button', { name: /Fewer variants|More variants/ })).toBeNull()
    draw(/Draw 3 variants/)
    await waitFor(() => expect(screen.getAllByTitle('Use this one')).toHaveLength(3))
    expect(painted).toHaveLength(3)
  })

  it('draws as many variants as the stepper says, from consecutive seeds, one card each', async () => {
    render(<DrawPage />)
    await switchOn()
    fireEvent.click(button(/Fewer variants/))
    fireEvent.click(button(/Fewer variants/))
    draw(/Draw 1 variant$/)
    await waitFor(() => expect(screen.getAllByTitle('Use this one')).toHaveLength(1))
    expect(painted).toHaveLength(1)

    for (let i = 0; i < 6; i++) fireEvent.click(button(/More variants/))
    expect(button(/More variants/)).toHaveProperty('disabled', true) // Five is the most
    draw(/Draw 5 again/)
    await waitFor(() => expect(screen.getAllByTitle('Use this one')).toHaveLength(5))
    expect(painted).toHaveLength(6)
    expect(seeds.slice(1)).toEqual([0, 1, 2, 3, 4].map((i) => seeds[1] + i))
  })

  it('keeps the variants shown until the next draw, and locks the stepper while drawing', async () => {
    render(<DrawPage />)
    await switchOn()
    fireEvent.click(button(/Fewer variants/))
    draw(/Draw 2 variants/)
    await waitFor(() => expect(screen.getAllByTitle('Use this one')).toHaveLength(2))

    fireEvent.click(button(/More variants/))
    fireEvent.click(button(/More variants/))
    expect(screen.getAllByTitle('Use this one')).toHaveLength(2)
    draw(/Draw 4 again/)
    expect(screen.getByText('Drawing 1 of 4…')).toBeTruthy()
    expect(button(/More variants/)).toHaveProperty('disabled', true)
    await waitFor(() => expect(screen.getAllByTitle('Use this one')).toHaveLength(4))
  })

  it('keeps the choice with the story, and a new story starts from the defaults', async () => {
    const view = render(<DrawPage />)
    await switchOn()
    fireEvent.click(button(/Fewer variants/))
    await waitFor(() => expect(saves.s1.settings).toEqual({ flags: { variantCount: true }, variants: 2 }))

    view.unmount()
    render(<DrawPage />)
    expect(await screen.findByRole('button', { name: /Draw 2 variants/ })).toBeTruthy()

    delete saves.s1.settings // A story saved before settings existed
    cleanup()
    render(<DrawPage />)
    expect(await screen.findByRole('button', { name: /Draw 3 variants/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /More variants/ })).toBeNull()
  })

  it('closes the settings menu with Escape', async () => {
    render(<DrawPage />)
    fireEvent.click(await screen.findByRole('button', { name: /Table settings/ }))
    expect(screen.getByRole('switch', { name: /Choose how many pictures to draw/ })).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('switch')).toBeNull()
  })
})

describe('the drawn versions', () => {
  it('are kept with the act, and come back when the page opens again instead of being drawn again', async () => {
    saves.s1.play!.scenePrompt = made()
    const first = render(<DrawPage />)
    await waitFor(() => expect(button(/Draw 3 variants/)).toHaveProperty('disabled', false))
    fireEvent.click(button(/Draw 3 variants/))
    await waitFor(() => expect(saves.s1.play!.drawn?.pictures).toHaveLength(3))
    expect(saves.s1.play!.drawn!.act).toBe(1)
    first.unmount()

    const before = painted.length
    render(<DrawPage />)
    await waitFor(() => expect(screen.getAllByAltText(/^Variant \d$/)).toHaveLength(3))
    expect(painted).toHaveLength(before) // Nothing drawn again
  })
})
