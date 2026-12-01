/** Combines the players' contributions into one picture prompt with an AI model (backend/prompt_summary.py). */
import type { ArtStyleId } from '../data/artStyles'

export type Contribution = { player_id: string; player_name: string; character: string; text: string }

export type PromptConflict = {
  /** What the players disagree about, for example "colour of the dragon" */
  topic: string
  /** The exact part of the prompt that holds the alternatives, such as "[red / blue]"; null when it is not in the prompt */
  placeholder: string | null
  alternatives: { player_ids: string[]; text: string }[]
}

export type Summary = { prompt: string; conflicts: PromptConflict[]; model: string }

export type SummaryRequest = { contributions: Contribution[]; style?: ArtStyleId; story_context?: string }

/** Asks the backend for a summary. Throws an Error whose message can be shown to the players. */
export async function summarizeContributions(request: SummaryRequest, signal?: AbortSignal): Promise<Summary> {
  let response: Response
  try {
    response = await fetch('/api/prompts/summarize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal,
    })
  } catch {
    throw new Error('The backend cannot be reached. Is it running?')
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    if (typeof body?.detail === 'string') throw new Error(body.detail)
    if (response.status === 422) throw new Error('The story is too long or empty to summarize.')
    throw new Error(`The AI summary failed (${response.status}). Please try again.`)
  }
  return (await response.json()) as Summary
}

/** Whether this computer has a Gemini key for the AI summary (the key itself never comes back). */
export async function hasAiKey(): Promise<boolean> {
  const response = await fetch('/api/prompts/key')
  if (!response.ok) return false
  const data: { set: boolean } = await response.json()
  return data.set
}

/** Keeps the player's own Gemini key on this computer (backend/.env); it works from the next summary on. */
export async function saveAiKey(key: string): Promise<void> {
  const response = await fetch('/api/prompts/key', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key }),
  })
  if (!response.ok) {
    const detail = await response
      .json()
      .then((data) => (typeof data.detail === 'string' ? data.detail : null))
      .catch(() => null)
    throw new Error(detail ?? `The key could not be saved (${response.status}).`)
  }
}
