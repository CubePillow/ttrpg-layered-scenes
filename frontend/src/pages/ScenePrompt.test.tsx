/**
 * The whole "Summarize with AI" flow against a stand-in backend:
 * story page -> AI summary -> prompt page -> confirm -> drawing page draws from the confirmed prompt.
 * No real API, Gemini or Kaggle call is made.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Save } from '../data/saves'
import { confirmedPrompt, type ScenePrompt } from '../data/aiPrompt'
import { BASE_LOOK } from '../data/scenePrompt'
import DrawPage from './DrawPage'
import ScenePromptPage from './ScenePromptPage'
import StoryPage from './StoryPage'

vi.mock('../components/pixel-scene/PixelScene', () => ({ default: () => null }))
vi.mock('../components/ui/MusicToggle', () => ({ default: () => null })) // jsdom has no AudioContext
vi.mock('../data/navigate', () => ({ goTo: vi.fn() }))
const { goTo } = await import('../data/navigate')

const party = [
  { id: 'h1', classId: 'wizard', name: 'Mira', color: '#4f7fd9' },
  { id: 'h2', classId: 'ranger', name: 'Bram', color: '#5fae57' },
]
const story = [
  { heroId: 'h1', text: 'A red dragon circles the tower. ' },
  { heroId: 'h2', text: 'The dragon is blue, and it is night.' },
]
const SUMMARY = {
  prompt: 'pixel art, retro game scene. A [red / blue] dragon circles a tower at night.',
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

/** The stand-in backend: saves in memory, and a summary route that answers what the test says. */
let saves: Record<string, Save>
let summaryCalls: unknown[]
let answer: () => Promise<Response>

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))

beforeEach(() => {
  saves = {
    s1: {
      version: 2,
      phase: 'playing',
      setup: { title: 'The Ashen Lantern', count: 2, party, style: 'pixel', gameId: null },
      play: { act: 1, actState: 'writing', story },
    },
  }
  summaryCalls = []
  answer = () => json(SUMMARY)
  HTMLCanvasElement.prototype.getContext = (() => null) as never
  vi.mocked(goTo).mockReset()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/prompts/summarize') {
        summaryCalls.push(JSON.parse(String(init?.body)))
        return answer()
      }
      const id = decodeURIComponent(url.split('/').pop()!)
      if (init?.method === 'PUT') {
        saves[id] = JSON.parse(String(init.body))
        return new Response(null, { status: 204 })
      }
      return saves[id] ? json(saves[id]) : json({ detail: 'missing' }, 404)
    }),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const open = (path: string) => window.history.replaceState(null, '', path)
const stored = () => saves.s1.play!.scenePrompt as ScenePrompt
const button = (name: RegExp) => screen.getByRole('button', { name })

describe('story page', () => {
  it('sends every player’s contribution once, shows that it is working, and goes on to the prompt', async () => {
    let finish!: () => void
    answer = () => new Promise((resolve) => (finish = () => resolve(json(SUMMARY) as never)))
    open('/story?save=s1')
    render(<StoryPage />)

    const summarize = await screen.findByRole('button', { name: /Summarize with AI/ })
    fireEvent.click(summarize)
    fireEvent.click(summarize)
    await screen.findByRole('button', { name: /Summarizing…/ })
    expect(button(/Summarizing…/)).toHaveProperty('disabled', true)
    expect(summaryCalls).toHaveLength(1)
    expect(summaryCalls[0]).toEqual({
      contributions: [
        { player_id: 'h1', player_name: 'Mira', character: 'wizard', text: 'A red dragon circles the tower.' },
        { player_id: 'h2', player_name: 'Bram', character: 'ranger', text: 'The dragon is blue, and it is night.' },
      ],
      story_context: 'Story title: The Ashen Lantern.',
    })

    await act(async () => finish())
    await waitFor(() => expect(goTo).toHaveBeenCalledWith('/story/prompt?save=s1'))
    expect(stored()).toMatchObject({ act: 1, generated: SUMMARY.prompt, text: SUMMARY.prompt, confirmed: false, source: story })
    expect(saves.s1.play!.story).toEqual(story) // The story is kept alongside
  })

  it('says that Gemini is busy when the answer takes long', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      let finish!: () => void
      answer = () => new Promise((resolve) => (finish = () => resolve(json(SUMMARY) as never)))
      open('/story?save=s1')
      render(<StoryPage />)
      fireEvent.click(await screen.findByRole('button', { name: /Summarize with AI/ }))
      await screen.findByRole('button', { name: /Summarizing…/ })
      expect(screen.queryByText(/Gemini is busy/)).toBeNull()

      await act(async () => vi.advanceTimersByTime(5000))
      expect(screen.getByText(/Gemini is busy/)).toBeTruthy()

      await act(async () => finish())
      await waitFor(() => expect(goTo).toHaveBeenCalledWith('/story/prompt?save=s1'))
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows the backend’s message when the AI fails, and lets the players try again', async () => {
    answer = () => json({ detail: 'The free Gemini limit is used up for now. Wait a minute and try again.' }, 429)
    open('/story?save=s1')
    render(<StoryPage />)
    fireEvent.click(await screen.findByRole('button', { name: /Summarize with AI/ }))

    expect((await screen.findByRole('alert')).textContent).toContain('free Gemini limit')
    expect(goTo).not.toHaveBeenCalled()
    expect(saves.s1.play!.scenePrompt).toBeUndefined()
    expect(button(/Summarize with AI/)).toHaveProperty('disabled', false)
  })

  it('opens the players’ edited prompt again instead of replacing it', async () => {
    saves.s1.play!.scenePrompt = { act: 1, source: story, generated: 'AI words', text: 'our words', conflicts: [], model: 'm', confirmed: false }
    saves.s1.play!.story = [...story, { heroId: 'h1', text: ' Then it lands.' }]
    open('/story?save=s1')
    render(<StoryPage />)
    fireEvent.click(await screen.findByRole('button', { name: /Review AI prompt/ }))
    await waitFor(() => expect(goTo).toHaveBeenCalledWith('/story/prompt?save=s1'))
    expect(summaryCalls).toHaveLength(0)
    expect(stored().text).toBe('our words')
  })

  it('shows the confirmed prompt under the story', async () => {
    saves.s1.play!.scenePrompt = { act: 1, source: story, generated: 'x', text: 'A blue dragon at night.', conflicts: [], model: 'm', confirmed: true }
    open('/story?save=s1')
    render(<StoryPage />)
    expect(await screen.findByText('A blue dragon at night.')).toBeTruthy()
  })
})

describe('prompt page', () => {
  beforeEach(() => {
    saves.s1.play!.scenePrompt = {
      act: 1,
      source: story,
      generated: SUMMARY.prompt,
      text: SUMMARY.prompt,
      conflicts: SUMMARY.conflicts,
      model: SUMMARY.model,
      confirmed: false,
    }
    open('/story/prompt?save=s1')
  })

  it('shows what each player wrote in their colour, and the prompt to edit', async () => {
    render(<ScenePromptPage />)
    const mira = await screen.findByText('A red dragon circles the tower.')
    expect(mira.closest('li')!.getAttribute('style')).toContain('#4f7fd9')
    expect(screen.getByText('The dragon is blue, and it is night.').closest('li')!.getAttribute('style')).toContain('#5fae57')
    expect(screen.getByLabelText(/Prompt for the picture/)).toHaveProperty('value', SUMMARY.prompt)
    expect(screen.getByText('colour of the dragon')).toBeTruthy()
  })

  it('saves the players’ edits, and keeps them after a reload', async () => {
    const view = render(<ScenePromptPage />)
    fireEvent.change(await screen.findByLabelText(/Prompt for the picture/), { target: { value: 'A blue dragon over our tower.' } })
    await waitFor(() => expect(stored().text).toBe('A blue dragon over our tower.'), { timeout: 2000 })
    expect(stored().generated).toBe(SUMMARY.prompt)

    view.unmount()
    render(<ScenePromptPage />)
    expect(await screen.findByLabelText(/Prompt for the picture/)).toHaveProperty('value', 'A blue dragon over our tower.')
    expect(screen.getByText('edited')).toBeTruthy()
  })

  it('puts a player’s version in place of the disagreement', async () => {
    render(<ScenePromptPage />)
    fireEvent.click(await screen.findByRole('button', { name: /^blue/ }))
    expect(screen.getByLabelText(/Prompt for the picture/)).toHaveProperty(
      'value',
      'pixel art, retro game scene. A blue dragon circles a tower at night.',
    )
  })

  it('asks before regenerating over edits, and keeps them when the players say so', async () => {
    render(<ScenePromptPage />)
    fireEvent.change(await screen.findByLabelText(/Prompt for the picture/), { target: { value: 'Our own prompt.' } })
    fireEvent.click(button(/Regenerate/))
    expect(screen.getByRole('alertdialog').textContent).toContain('replaces your edited prompt')
    expect(summaryCalls).toHaveLength(0)

    fireEvent.click(button(/Keep my edits/))
    expect(screen.getByLabelText(/Prompt for the picture/)).toHaveProperty('value', 'Our own prompt.')
    expect(summaryCalls).toHaveLength(0)

    answer = () => json({ ...SUMMARY, prompt: 'A brand new prompt.', conflicts: [] })
    fireEvent.click(button(/Regenerate/))
    fireEvent.click(button(/Replace my edits/))
    await waitFor(() => expect(screen.getByLabelText(/Prompt for the picture/)).toHaveProperty('value', 'A brand new prompt.'))
    expect(summaryCalls).toHaveLength(1)
    expect(stored().text).toBe('A brand new prompt.')
  })

  it('regenerates at once when nothing was edited, and shows errors', async () => {
    answer = () => json({ detail: 'The AI took too long to answer. Please try again.' }, 504)
    render(<ScenePromptPage />)
    fireEvent.click(await screen.findByRole('button', { name: /Regenerate/ }))
    expect((await screen.findByRole('alert')).textContent).toContain('too long')
    expect(stored().text).toBe(SUMMARY.prompt)
  })

  it('confirms the edited prompt and goes on to drawing the act', async () => {
    render(<ScenePromptPage />)
    fireEvent.change(await screen.findByLabelText(/Prompt for the picture/), { target: { value: '  A blue dragon, by the table.  ' } })
    fireEvent.click(button(/Use this prompt/))
    await waitFor(() => expect(goTo).toHaveBeenCalledWith('/draw?save=s1'))
    expect(stored()).toMatchObject({ text: 'A blue dragon, by the table.', confirmed: true })
    expect(confirmedPrompt(saves.s1)).toBe('A blue dragon, by the table.')
  })

  it('shows no prompt of an earlier act', async () => {
    saves.s1.play!.act = 2
    render(<ScenePromptPage />)
    expect(await screen.findByText(/no AI prompt for this act yet/)).toBeTruthy()
  })

  it('asks before using a prompt with a disagreement still open', async () => {
    render(<ScenePromptPage />)
    fireEvent.click(await screen.findByRole('button', { name: /Use this prompt/ }))
    expect(screen.getByRole('alertdialog').textContent).toContain('still open')
    expect(goTo).not.toHaveBeenCalled()
    fireEvent.click(button(/Use it anyway/))
    await waitFor(() => expect(goTo).toHaveBeenCalledWith('/draw?save=s1'))
    expect(stored().confirmed).toBe(true)
  })

  it('goes back to the story', async () => {
    render(<ScenePromptPage />)
    expect((await screen.findByRole('link', { name: /Back to the story/ })).getAttribute('href')).toBe('/story?save=s1')
  })
})

describe('drawing page', () => {
  const draws = () =>
    vi.mocked(fetch).mock.calls.filter(([url]) => url === '/api/images/generate').map(([, init]) => JSON.parse(String(init?.body)).prompt)

  beforeEach(() => {
    const generate = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation(async (url, init) =>
      url === '/api/images/generate' ? json({ image: 'data:image/png;base64,AAAA' }) : generate(url as string, init),
    )
    open('/draw?save=s1')
  })

  it('draws from the confirmed, edited AI prompt instead of the raw story', async () => {
    saves.s1.setup.style = 'cartoon' // No pixel filter in this test
    saves.s1.play!.scenePrompt = { act: 1, source: story, generated: SUMMARY.prompt, text: 'A blue dragon over our tower.', conflicts: [], model: 'm', confirmed: true }
    render(<DrawPage />)
    expect(await screen.findByText(/A blue dragon over our tower\./)).toBeTruthy()
    fireEvent.click(button(/Draw 3 versions/))
    await waitFor(() => expect(draws()).toHaveLength(3))
    expect(draws()[0]).toBe(`${BASE_LOOK}. A blue dragon over our tower.`)
    expect(draws()[0]).not.toContain('red dragon circles')
  })

  it('draws from the act text while no AI prompt is confirmed', async () => {
    saves.s1.setup.style = 'cartoon'
    saves.s1.play!.scenePrompt = { act: 1, source: story, generated: 'x', text: 'Not confirmed yet.', conflicts: [], model: 'm', confirmed: false }
    render(<DrawPage />)
    fireEvent.click(await screen.findByRole('button', { name: /Draw 3 versions/ }))
    await waitFor(() => expect(draws()).toHaveLength(3))
    expect(draws()[0]).toContain('A red dragon circles the tower.')
    expect(draws()[0]).not.toContain('Not confirmed yet')
  })
})
