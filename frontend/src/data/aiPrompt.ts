/**
 * "Summarize with AI": the AI combines what every player wrote in the act into one picture prompt,
 * the players edit it, and the confirmed prompt is what the drawing page draws the act from
 * (after the fixed look, BASE_LOOK in scenePrompt.ts).
 */
import { summarizeContributions, type Contribution, type PromptConflict } from '../api/prompts'
import { heroClass, type Hero } from './heroes'
import { actStart, type Save } from './saves'
import { splitStory, storyText, type StoryPiece } from './story'

export type ScenePrompt = {
  /** The act it was made for */
  act: number
  /** The act's story pieces it was made from, to tell when the act's text has changed since */
  source: StoryPiece[]
  /** The AI's prompt, as it came back */
  generated: string
  /** The prompt as the players edited it */
  text: string
  conflicts: PromptConflict[]
  model: string
  /** True once the players chose "Use this prompt"; editing it again takes this back */
  confirmed: boolean
}

/** What the backend accepts (backend/prompt_summary.py) */
export const MAX_PIECE_CHARS = 2000
export const MAX_TOTAL_CHARS = 6000
const MAX_CONTRIBUTIONS = 60
const MAX_CONTEXT_CHARS = 2000

export const currentAct = (save: Save) => save.play?.act ?? 1

/** The act being played, split from the story: its own pieces, and everything written before it. */
export function actPieces(save: Save, story = save.play?.story ?? []) {
  return splitStory(story, actStart(save.play, currentAct(save)))
}

/** The AI prompt of the act being played, or null when there is none (or only one from an earlier act). */
export function promptOfAct(save: Save): ScenePrompt | null {
  const prompt = save.play?.scenePrompt
  return prompt && (prompt.act ?? 1) === currentAct(save) ? prompt : null
}

/** Cuts a long text into parts of at most `max` characters, at a space where possible. */
function chunks(text: string, max: number): string[] {
  const out: string[] = []
  let rest = text
  while (rest.length > max) {
    const space = rest.lastIndexOf(' ', max)
    const cut = space > max / 2 ? space : max
    out.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest) out.push(rest)
  return out
}

/** The players' contributions, in story order, as the backend wants them. Empty pieces are left out. */
export function contributionsFrom(pieces: StoryPiece[], party: Hero[]): Contribution[] {
  const one = (heroId: string, text: string): Contribution[] => {
    const hero = party.find((h) => h.id === heroId)
    return chunks(text.replace(/\s+/g, ' ').trim(), MAX_PIECE_CHARS).map((part) => ({
      player_id: heroId,
      player_name: hero?.name ?? 'Player',
      character: hero ? heroClass(hero).name.toLowerCase() : '',
      text: part,
    }))
  }
  const inOrder = pieces.filter((p) => p.text.trim()).flatMap((p) => one(p.heroId, p.text))
  if (inOrder.length <= MAX_CONTRIBUTIONS) return inOrder
  // Very many small edits: one contribution per player instead
  return byPlayer(pieces, party).flatMap(({ hero, text }) => one(hero.id, text))
}

/** Each player who wrote something, with all their text, in party order. */
export function byPlayer(pieces: StoryPiece[], party: Hero[]): { hero: Hero; text: string }[] {
  return party
    .map((hero) => ({
      hero,
      text: pieces
        .filter((p) => p.heroId === hero.id && p.text.trim())
        .map((p) => p.text.trim())
        .join(' … '),
    }))
    .filter((entry) => entry.text)
}

/** What the AI may know besides the act: the title, the gamemaster's direction and the end of the earlier acts. */
export function storyContext(save: Save, earlier: StoryPiece[]) {
  const parts = [
    save.setup.title && `Story title: ${save.setup.title}.`,
    save.play?.gmDirection?.trim() && `Gamemaster's direction: ${save.play.gmDirection.trim()}`,
  ].filter(Boolean)
  const head = parts.join(' ')
  const room = MAX_CONTEXT_CHARS - head.length - 30
  const before = storyText(earlier).replace(/\s+/g, ' ').trim()
  const tail = room > 100 && before ? `Earlier acts (end): ${before.slice(-room)}` : ''
  return [head, tail].filter(Boolean).join(' ').slice(0, MAX_CONTEXT_CHARS)
}

export const isEdited = (prompt: ScenePrompt) => prompt.text !== prompt.generated

/** True when the act's text was changed after the prompt was made from it. */
export const isStale = (prompt: ScenePrompt, pieces: StoryPiece[]) => storyText(prompt.source) !== storyText(pieces)

/** Disagreements whose alternatives are still in the prompt. */
export const openConflicts = (prompt: ScenePrompt) =>
  prompt.conflicts.filter((c) => c.placeholder !== null && prompt.text.includes(c.placeholder))

/** Puts one player's version in place of a disagreement in the prompt. */
export const chooseAlternative = (text: string, conflict: PromptConflict, choice: string) =>
  conflict.placeholder ? text.replace(conflict.placeholder, choice) : text

/**
 * The prompt the drawing page draws the act from: the confirmed prompt as the players edited it,
 * never the raw text. Null while there is none, or when the act's text changed after it was confirmed.
 */
export function confirmedPrompt(save: Save): string | null {
  const prompt = promptOfAct(save)
  if (!prompt?.confirmed || !prompt.text.trim()) return null
  if (isStale(prompt, actPieces(save).current)) return null
  return prompt.text.trim()
}

/** Asks the AI for a new prompt from the act as it is now. Throws an Error with a message for the players. */
export async function summarizeAct(save: Save, story = save.play?.story ?? []): Promise<ScenePrompt> {
  const { earlier, current } = actPieces(save, story)
  const contributions = contributionsFrom(current, save.setup.party)
  if (!contributions.length) throw new Error('Write something in this act first, then the AI can summarize it.')
  const total = contributions.reduce((sum, c) => sum + c.text.length, 0)
  if (total > MAX_TOTAL_CHARS) {
    throw new Error(`The act is too long to summarize at once (${total} of ${MAX_TOTAL_CHARS} characters).`)
  }
  // No art style: every picture is drawn in one fixed look (BASE_LOOK), and the style is put on afterwards
  const summary = await summarizeContributions({ contributions, story_context: storyContext(save, earlier) })
  return {
    act: currentAct(save),
    source: current.map((p) => ({ ...p })),
    generated: summary.prompt,
    text: summary.prompt,
    conflicts: summary.conflicts,
    model: summary.model,
    confirmed: false,
  }
}

/** The pages of the flow: story -> AI prompt -> drawing */
export const storyPage = (saveId: string) => `/story?save=${encodeURIComponent(saveId)}`
export const promptPage = (saveId: string) => `/story/prompt?save=${encodeURIComponent(saveId)}`
export const drawPage = (saveId: string) => `/draw?save=${encodeURIComponent(saveId)}`
