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

export type SummaryRequest = {
  contributions: Contribution[]
  style?: ArtStyleId
  story_context?: string
  /** group: the contributions are a transcript of the whole table talking, not separate descriptions */
  mode?: 'players' | 'group'
}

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
