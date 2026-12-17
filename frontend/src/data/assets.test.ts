import { describe, expect, it } from 'vitest'
import { forText, library, textWords, withoutProp, withProp } from './assets'
import type { Save } from './saves'

const save = (play: Save['play']): Save => ({
  version: 2,
  phase: 'playing',
  setup: {
    title: 'Test',
    count: 2,
    party: [
      { id: 'h1', classId: 'fighter', name: 'Bram', color: '#c33' },
      { id: 'h2', classId: 'wizard', name: 'Ilsa', color: '#33c' },
    ],
    style: 'cartoon',
    gameId: null,
  },
  play,
})

describe('the asset library', () => {
  it('has the heroes with a chosen look, then the kept props', () => {
    const all = library(
      save({ heroLooks: { h2: 'p-ilsa' }, assets: [{ id: 'a1', name: 'old oak tree', pictureId: 'p-tree' }] }),
    )
    expect(all.map((a) => [a.id, a.kind, a.name, a.pictureId])).toEqual([
      ['hero:h2', 'hero', 'Ilsa', 'p-ilsa'],
      ['prop:a1', 'prop', 'old oak tree', 'p-tree'],
    ])
  })

  it('is empty without a save or without looks and props', () => {
    expect(library(null)).toEqual([])
    expect(library(save(null))).toEqual([])
  })
})

describe('finding assets in the act text', () => {
  const all = library(
    save({
      heroLooks: { h1: 'p-bram', h2: 'p-ilsa' },
      assets: [
        { id: 'a1', name: 'cat', pictureId: 'p-cat' },
        { id: 'a2', name: 'fox', pictureId: 'p-fox' },
      ],
    }),
  )
  const found = (text: string) =>
    forText(all, text)
      .filter((m) => m.mentioned)
      .map((m) => m.asset.name)

  it('finds a hero by name, also with an ending', () => {
    expect(found("Bram's sword shines.")).toEqual(['Bram'])
  })

  it('finds a hero by class', () => {
    expect(found('The wizard raises her staff.')).toEqual(['Ilsa'])
  })

  it('finds props, plurals included, in any letter case', () => {
    expect(found('Two CATS and some foxes')).toEqual(['cat', 'fox'])
  })

  it('does not match part of a word', () => {
    expect(found('A category of brambles')).toEqual([])
  })

  it('puts the named assets first, the rest after in their own order', () => {
    expect(forText(all, 'the fox watches Ilsa').map((m) => [m.asset.name, m.mentioned])).toEqual([
      ['Ilsa', true],
      ['fox', true],
      ['Bram', false],
      ['cat', false],
    ])
  })

  it('reads words without plural endings', () => {
    expect([...textWords('boxes cats is')]).toEqual(expect.arrayContaining(['boxes', 'box', 'cats', 'cat', 'is']))
  })
})

describe('keeping props', () => {
  it('adds a prop, replacing one with the same name', () => {
    const once = withProp({ assets: [{ id: 'a1', name: 'Cat', pictureId: 'old' }] }, 'cat', 'new', 'a2')
    expect(once.assets).toEqual([{ id: 'a2', name: 'cat', pictureId: 'new' }])
  })

  it('removes a prop', () => {
    expect(withoutProp({ assets: [{ id: 'a1', name: 'cat', pictureId: 'p' }] }, 'a1').assets).toEqual([])
  })
})
