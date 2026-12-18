import { describe, expect, it } from 'vitest'
import {
  forText,
  library,
  textWords,
  withoutProp,
  withProp,
  withChosenPicture,
  withoutItem,
  withoutPicture,
  withoutAssets,
  assetPieces,
  hasSceneLeft,
  type Asset,
} from './assets'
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
  it('keeps each item with its own id, in the folder of its name', () => {
    const once = withProp({ assets: [{ id: 'a1', name: 'Cat', pictureId: 'old' }] }, 'cat', 'new', 'a2')
    expect(once.assets).toEqual([
      { id: 'a1', name: 'Cat', pictureId: 'old' },
      { id: 'a2', name: 'cat', pictureId: 'new' },
    ])
    const [cat] = library(save(once)).filter((a) => a.kind === 'prop')
    // One folder: the newest is its cover
    expect(cat).toMatchObject({ id: 'prop:a1', pictureId: 'new', pictures: ['old', 'new'] })
    expect(cat.items?.map((x) => x.id)).toEqual(['a1', 'a2'])
  })

  it('chooses the cover of a folder, and removes items one at a time until the folder goes', () => {
    const play = {
      assets: [
        { id: 'a1', name: 'tree', pictureId: 't1' },
        { id: 'a2', name: 'tree', pictureId: 't2' },
        { id: 'a3', name: 'tree', pictureId: 't3' },
        { id: 'b1', name: 'cat', pictureId: 'c1' },
      ],
    }
    expect(withChosenPicture(play, 'a1', 't1').assets?.map((x) => x.id)).toEqual(['a2', 'a3', 'b1', 'a1'])
    const less = withoutPicture(play, 'a1', 't2') // Only that item: the others and the cat stay
    expect(less.assets?.map((x) => x.id)).toEqual(['a1', 'a3', 'b1'])
    expect(withoutPicture(withoutPicture(less, 'a1', 't1'), 'a3', 't3').assets?.map((x) => x.id)).toEqual(['b1'])
  })

  it('removes one item by its own id, even when two items have the same picture', () => {
    const play = {
      assets: [
        { id: 'a1', name: 'tree', pictureId: 't1' },
        { id: 'a2', name: 'tree', pictureId: 't1' },
        { id: 'a3', name: 'tree', pictureId: 't2' },
      ],
    }
    expect(withoutItem(play, 'a1').assets?.map((x) => x.id)).toEqual(['a2', 'a3'])
  })

  it('reads an older folder entry as one item per picture', () => {
    const old = { assets: [{ id: 'a1', name: 'tree', pictureId: 't2', pictures: ['t1', 't2', 't3'] }] }
    const [tree] = library(save(old))
    expect(tree.pictures).toEqual(['t1', 't3', 't2'])
    expect(withoutPicture(old, 'a1', 't3').assets).toEqual([
      { id: 'a1', name: 'tree', pictureId: 't1' },
      { id: 'a1-t2', name: 'tree', pictureId: 't2' },
    ])
  })

  it('reads a save from before folders as a folder of one', () => {
    const one = library(save({ assets: [{ id: 'a1', name: 'cat', pictureId: 'p' }] }))
    expect(one[0].pictures).toEqual(['p'])
  })

  it('removes a prop', () => {
    expect(withoutProp({ assets: [{ id: 'a1', name: 'cat', pictureId: 'p' }] }, 'a1').assets).toEqual([])
  })
})

describe('withoutAssets', () => {
  const felando = {
    id: 'hero:f',
    kind: 'hero',
    name: 'Felando',
    pictureId: 'p',
    pictures: ['p'],
    words: ['felando', 'wizard'],
  } satisfies Asset
  const cat = {
    id: 'prop:c',
    kind: 'prop',
    name: 'cat',
    pictureId: 'q',
    pictures: ['q'],
    words: ['cat'],
  } satisfies Asset

  it('leaves a hero out, so only the rest is drawn', () => {
    expect(withoutAssets('Felando sits under a tree.', [felando])).toBe('sits under a tree.')
  })

  it('takes "the", plurals and "\'s" with the name, and tidies what is left', () => {
    expect(withoutAssets("A big tree. The cats sleep, Felando's staff glows.", [cat, felando])).toBe(
      'A big tree. sleep, staff glows.',
    )
    expect(withoutAssets('The wizard and the cat rest by the river.', [cat, felando])).toBe('rest by the river.')
  })

  it('marks the names, so a page can grey them', () => {
    expect(assetPieces('Felando sits by the cat.', [cat, felando])).toEqual([
      { text: 'Felando', out: true },
      { text: ' sits by ', out: false },
      { text: 'the cat', out: true },
      { text: '.', out: false },
    ])
  })

  it('keeps words that only start like a name', () => {
    expect(withoutAssets('A category of trees.', [cat])).toBe('A category of trees.')
  })
})

describe('hasSceneLeft', () => {
  it('sees nothing to draw when only verbs and little words are left', () => {
    expect(hasSceneLeft('sits.')).toBe(false)
    expect(hasSceneLeft('and is sitting quietly')).toBe(false)
    expect(hasSceneLeft('')).toBe(false)
  })

  it('sees a scene when a thing or a place is left', () => {
    expect(hasSceneLeft('sits under a big tree')).toBe(true)
    expect(hasSceneLeft('a river at night')).toBe(true)
  })
})
