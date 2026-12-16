import { describe, expect, it } from 'vitest'
import {
  actPieces,
  byPlayer,
  chooseAlternative,
  chosenSummary,
  contributionsFrom,
  groupContributions,
  isEdited,
  isGroupAct,
  isStale,
  openConflicts,
  promptOfAct,
  storyContext,
  type ScenePrompt,
} from './aiPrompt'
import type { Hero } from './heroes'
import type { Save } from './saves'
import { BASE_LOOK, promptFromSummary } from './scenePrompt'
import type { StoryPiece } from './story'

const party: Hero[] = [
  { id: 'h1', classId: 'wizard', name: 'Mira', color: '#4f7fd9' },
  { id: 'h2', classId: 'ranger', name: 'Bram', color: '#5fae57' },
  { id: 'h3', classId: 'bard', name: 'Tova', color: '#d868a8' },
]

const pieces: StoryPiece[] = [
  { heroId: 'h1', text: 'A wizard on a bridge. ' },
  { heroId: 'h2', text: '  A  fox in the reeds.\n' },
  { heroId: 'h1', text: 'She holds a staff.' },
  { heroId: 'h3', text: '   ' },
]

const prompt = (changes: Partial<ScenePrompt> = {}): ScenePrompt => ({
  act: 1,
  source: pieces,
  generated: 'A [red / blue] dragon over a bridge.',
  text: 'A [red / blue] dragon over a bridge.',
  conflicts: [
    {
      topic: 'dragon colour',
      placeholder: '[red / blue]',
      alternatives: [
        { player_ids: ['h1'], text: 'red' },
        { player_ids: ['h2'], text: 'blue' },
      ],
    },
  ],
  model: 'gemini-3.5-flash-lite',
  selected: false,
  ...changes,
})

const saveWith = (scenePrompt: ScenePrompt | undefined, story = pieces, play: Partial<Save['play']> = {}): Save => ({
  version: 2,
  phase: 'playing',
  setup: { title: 'The Ashen Lantern', count: 3, party, style: 'pixel', gameId: null },
  play: { act: 1, actState: 'writing', story, scenePrompt, ...play },
})

describe('a whole-table discussion', () => {
  const talk: StoryPiece[] = [
    { heroId: 'group', text: 'ok so night in the woods\na bear, no, a wolf\n' },
    { heroId: 'h1', text: 'Mira typed this.' },
    { heroId: 'group', text: '\nand a dragon chases it' },
  ]

  it('is told apart from the players’ own texts', () => {
    expect(isGroupAct(talk)).toBe(true)
    expect(isGroupAct(pieces)).toBe(false)
    expect(isGroupAct([{ heroId: 'group', text: '  \n' }, ...pieces])).toBe(false) // Nothing was said yet
  })

  it('goes to the AI as one transcript in the order it was said, without any hero’s name', () => {
    expect(groupContributions(talk)).toEqual([
      {
        player_id: 'group',
        player_name: 'Group',
        character: '',
        text: 'ok so night in the woods a bear, no, a wolf Mira typed this. and a dragon chases it',
      },
    ])
  })

  it('is cut into parts that fit the backend', () => {
    const long = Array.from({ length: 1500 }, () => 'word').join(' ')
    const parts = groupContributions([{ heroId: 'group', text: long }])
    expect(parts.length).toBe(4)
    expect(parts.every((p) => p.text.length <= 2000 && p.player_id === 'group')).toBe(true)
    expect(parts.map((p) => p.text).join(' ')).toBe(long)
  })
})

describe('contributions', () => {
  it('keeps story order and who wrote what, and leaves out empty pieces', () => {
    expect(contributionsFrom(pieces, party)).toEqual([
      { player_id: 'h1', player_name: 'Mira', character: 'wizard', text: 'A wizard on a bridge.' },
      { player_id: 'h2', player_name: 'Bram', character: 'ranger', text: 'A fox in the reeds.' },
      { player_id: 'h1', player_name: 'Mira', character: 'wizard', text: 'She holds a staff.' },
    ])
  })

  it('cuts a very long piece at a space so each part fits the backend', () => {
    const long = Array.from({ length: 900 }, () => 'word').join(' ')
    const parts = contributionsFrom([{ heroId: 'h1', text: long }], party)
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.every((p) => p.text.length <= 2000 && !p.text.startsWith(' '))).toBe(true)
    expect(parts.map((p) => p.text).join(' ')).toBe(long)
  })

  it('groups very many small edits by player', () => {
    const many = Array.from({ length: 80 }, (_, i) => ({ heroId: i % 2 ? 'h1' : 'h2', text: `bit${i} ` }))
    expect(contributionsFrom(many, party).map((p) => p.player_id)).toEqual(['h1', 'h2'])
  })

  it('shows each player with all their text, in party order', () => {
    expect(byPlayer(pieces, party)).toEqual([
      { hero: party[0], text: 'A wizard on a bridge. … She holds a staff.' },
      { hero: party[1], text: 'A  fox in the reeds.' },
    ])
  })
})

describe('acts', () => {
  const story: StoryPiece[] = [
    { heroId: 'h1', text: 'Act one: they leave the city. ' },
    { heroId: 'h2', text: 'Act two: a dragon on the bridge.' },
  ]
  const act2 = { act: 2, acts: [{ number: 1, from: 0, to: 30, prompt: '', seed: 1, pictureId: 'p', layers: [] }] }

  it('takes only the act being played, and the earlier acts as context', () => {
    const save = saveWith(undefined, story, { ...act2, gmDirection: '  A storm is coming. ' })
    const { earlier, current } = actPieces(save)
    expect(current).toEqual([{ heroId: 'h2', text: 'Act two: a dragon on the bridge.' }])
    expect(storyContext(save, earlier)).toBe(
      "Story title: The Ashen Lantern. Gamemaster's direction: A storm is coming. Earlier acts (end): Act one: they leave the city.",
    )
  })

  it('keeps an AI summary to the act it was made for', () => {
    const forAct2 = prompt({ act: 2, source: [story[1]], text: 'A dragon on a bridge.', selected: true })
    expect(promptOfAct(saveWith(forAct2, story, act2))).toBe(forAct2)
    expect(chosenSummary(saveWith(forAct2, story, act2))).toBe('A dragon on a bridge.')
    // The next act does not draw from the last act's prompt
    expect(promptOfAct(saveWith(forAct2, story, { ...act2, act: 3 }))).toBeNull()
  })
})

describe('the prompt', () => {
  it('knows when it was edited and when the act changed since', () => {
    expect(isEdited(prompt())).toBe(false)
    expect(isEdited(prompt({ text: 'my own words' }))).toBe(true)
    expect(isStale(prompt(), pieces)).toBe(false)
    expect(isStale(prompt(), [...pieces, { heroId: 'h3', text: ' Lanterns glow.' }])).toBe(true)
  })

  it('puts a chosen version in place of a disagreement', () => {
    const p = prompt()
    expect(openConflicts(p)).toHaveLength(1)
    const text = chooseAlternative(p.text, p.conflicts[0], 'blue')
    expect(text).toBe('A blue dragon over a bridge.')
    expect(openConflicts({ ...p, text })).toHaveLength(0)
  })

  it('is drawn only while chosen, as the players edited it', () => {
    expect(chosenSummary(saveWith(undefined))).toBeNull()
    expect(chosenSummary(saveWith(prompt()))).toBeNull() // Made, but the act's text is chosen
    const edited = prompt({ text: '  A blue dragon, edited by the table.  ', selected: true })
    expect(chosenSummary(saveWith(edited))).toBe('A blue dragon, edited by the table.')
    // Still the players' choice after the text changed; the page only warns
    expect(chosenSummary(saveWith(edited, [...pieces, { heroId: 'h3', text: 'More.' }]))).toBe('A blue dragon, edited by the table.')
    expect(chosenSummary(saveWith(prompt({ text: '   ', selected: true })))).toBeNull()
  })

  it('reads saves from the first version, which kept "confirmed"', () => {
    const legacy = { ...prompt({ text: 'Old one.' }), selected: undefined, confirmed: true } as unknown as ScenePrompt
    expect(promptOfAct(saveWith(legacy))?.selected).toBe(true)
    expect(chosenSummary(saveWith(legacy))).toBe('Old one.')
  })

  it('goes to the picture model after the fixed look, with the repaints', () => {
    expect(promptFromSummary(' A blue dragon. ', ['tree: autumn leaves'])).toBe(`${BASE_LOOK}. A blue dragon., tree: autumn leaves`)
  })
})
