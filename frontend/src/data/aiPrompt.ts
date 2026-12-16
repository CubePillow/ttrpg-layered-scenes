/**
 * The AI summary on the drawing page: the AI combines what every player wrote in the act into one short picture
 * prompt, the players edit it in place, and choose whether the painter draws from it or from the act's own text.
 * Either way the fixed look (BASE_LOOK in scenePrompt.ts) goes in front.
 */
import { summarizeContributions, type Contribution, type PromptConflict } from '../api/prompts'
import { heroClass, type Hero } from './heroes'
import { actStart, type Save } from './saves'
import { GROUP_AUTHOR, splitStory, storyText, type StoryPiece } from './story'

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
  /** True while the players chose to draw from this summary instead of the act's text */
  selected: boolean
}

/** What the backend accepts (backend/prompt_summary.py) */
export const MAX_PIECE_CHARS = 2000
export const MAX_TOTAL_CHARS = 6000
/** A spoken discussion of the whole table is longer */
export const MAX_GROUP_CHARS = 12000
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
  if (!prompt || (prompt.act ?? 1) !== currentAct(save)) return null
  // Saves from the first version of this page kept "confirmed" instead of "selected"
  const legacy = (prompt as { confirmed?: boolean }).confirmed
  return prompt.selected === undefined && legacy !== undefined ? { ...prompt, selected: legacy } : prompt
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

/** True when the act holds the whole table's recorded discussion ("Whole table" mode on the story page). */
export const isGroupAct = (pieces: StoryPiece[]) => pieces.some((p) => p.heroId === GROUP_AUTHOR && p.text.trim())

/**
 * A group discussion as the backend wants it: the act's whole text in the order it was said, cut into parts.
 * Anything a single player typed into the act goes in at its place, without their name.
 */
export function groupContributions(pieces: StoryPiece[]): Contribution[] {
  return chunks(storyText(pieces).replace(/\s+/g, ' ').trim(), MAX_PIECE_CHARS).map((text) => ({
    player_id: GROUP_AUTHOR,
    player_name: 'Group',
    character: '',
    text,
  }))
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
 * The summary the painter draws from, as the players edited it: only when they chose it for this act.
 * Null means the act's own text is drawn. A summary made before the act's text changed is still used
 * when chosen; the page says so, and the players decide whether to summarize again.
 */
export function chosenSummary(save: Save): string | null {
  const prompt = promptOfAct(save)
  return prompt?.selected && prompt.text.trim() ? prompt.text.trim() : null
}

/** The act's summary with changes, for the save. */
export const withSummary = (save: Save, prompt: ScenePrompt): Save => ({
  ...save,
  play: { ...save.play, scenePrompt: prompt },
})

/** Asks the AI for a new prompt from the act as it is now. Throws an Error with a message for the players. */
export async function summarizeAct(save: Save, story = save.play?.story ?? []): Promise<ScenePrompt> {
  const { earlier, current } = actPieces(save, story)
  const group = isGroupAct(current)
  const contributions = group ? groupContributions(current) : contributionsFrom(current, save.setup.party)
  if (!contributions.length) throw new Error('Write something in this act first, then the AI can summarize it.')
  const total = contributions.reduce((sum, c) => sum + c.text.length, 0)
  const limit = group ? MAX_GROUP_CHARS : MAX_TOTAL_CHARS
  if (total > limit) {
    throw new Error(`The act is too long to summarize at once (${total} of ${limit} characters).`)
  }
  // No art style: every picture is drawn in one fixed look (BASE_LOOK), and the style is put on afterwards
  const summary = await summarizeContributions({
    contributions,
    story_context: storyContext(save, earlier),
    ...(group && { mode: 'group' as const }),
  })
  return {
    act: currentAct(save),
    source: current.map((p) => ({ ...p })),
    generated: summary.prompt,
    text: summary.prompt,
    conflicts: summary.conflicts,
    model: summary.model,
    selected: true, // Asked for, so it is what the players want drawn
  }
}
