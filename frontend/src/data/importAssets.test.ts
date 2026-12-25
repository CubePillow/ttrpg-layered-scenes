import { describe, expect, it } from 'vitest'
import { makeZip } from './exportScene'
import { nameOfFile, picturesFromFiles, readZip, sceneFromZip } from './importAssets'

const bytes = (text: string) => new TextEncoder().encode(text)

describe('importing assets', () => {
  it('names an item after its file, without the export number', () => {
    expect(nameOfFile('02-old_tree.png')).toBe('old tree')
    expect(nameOfFile('folder/cat.webp')).toBe('cat')
    expect(nameOfFile('.png')).toBe('item')
  })

  it('reads back the files of an exported layers ZIP', async () => {
    const zip = makeZip([
      { name: '01-background.png', data: bytes('back') },
      { name: '02-tree.png', data: bytes('tree') },
    ])
    const files = await readZip(new Uint8Array(await zip.arrayBuffer()))
    expect(files.map((f) => [f.name, new TextDecoder().decode(f.data)])).toEqual([
      ['01-background.png', 'back'],
      ['02-tree.png', 'tree'],
    ])
  })

  it('makes one item per picture, opens ZIPs and leaves the background out', async () => {
    const zip = makeZip([
      { name: '01-background.png', data: bytes('back') },
      { name: '02-tree.png', data: bytes('tree') },
      { name: 'notes.txt', data: bytes('x') },
    ])
    const files = [
      new File([await zip.arrayBuffer()], 'scene-layers.zip'),
      new File(['cat'], 'cat.png', { type: 'image/png' }),
      new File(['x'], 'readme.md'),
    ]
    const trim = async (src: string) => src // jsdom has no canvas: the cut is checked in the app
    const pictures = await picturesFromFiles(files, trim)
    expect(pictures.map((p) => p.name)).toEqual(['tree', 'cat'])
    expect(pictures.every((p) => p.image.startsWith('data:image/png'))).toBe(true)
  })

  it('knows the background, heroes and full names again from the scene file of an exported ZIP', async () => {
    const at = { x: 0, y: 0, w: 1, h: 1, rotation: 0, flipped: false }
    const scene = {
      layers: [
        { file: '01-sky.png', name: 'Sky', kind: 'background', ...at },
        { file: '02-aria.png', name: 'Aria', kind: 'hero', heroId: 'h1', ...at },
        { file: '03-old-oak.png', name: 'Old Oak', kind: 'item', ...at },
      ],
    }
    const zip = makeZip([
      { name: '01-sky.png', data: bytes('sky') },
      { name: '02-aria.png', data: bytes('aria') },
      { name: '03-old-oak.png', data: bytes('oak') },
      { name: 'scene.json', data: bytes(JSON.stringify(scene)) },
    ])
    const pictures = await picturesFromFiles([new File([await zip.arrayBuffer()], 'x.zip')], async (src) => src)
    expect(pictures.map(({ name, heroId }) => ({ name, heroId }))).toEqual([
      { name: 'Aria', heroId: 'h1' },
      { name: 'Old Oak', heroId: undefined },
    ])
  })

  it('reads a scene ZIP back in its order, background and heroes marked, or by file order without a scene file', async () => {
    const at = { x: 0, y: 0, w: 1, h: 1, rotation: 0, flipped: false }
    const scene = {
      layers: [
        { file: '01-sky.png', name: 'Sky', kind: 'background', ...at },
        { file: '02-aria.png', name: 'Aria', kind: 'hero', heroId: 'h1', ...at },
      ],
    }
    const zip = makeZip([
      { name: '02-aria.png', data: bytes('aria') },
      { name: '01-sky.png', data: bytes('sky') },
      { name: 'scene.json', data: bytes(JSON.stringify(scene)) },
    ])
    const read = await sceneFromZip(new File([await zip.arrayBuffer()], 'x.zip'))
    expect(read.map(({ name, kind, heroId }) => ({ name, kind, heroId }))).toEqual([
      { name: 'Sky', kind: 'background', heroId: undefined },
      { name: 'Aria', kind: 'hero', heroId: 'h1' },
    ])
    const plain = makeZip([
      { name: '02-tree.png', data: bytes('t') },
      { name: '01-background.png', data: bytes('b') },
    ])
    const old = await sceneFromZip(new File([await plain.arrayBuffer()], 'y.zip'))
    expect(old.map((l) => [l.name, l.kind])).toEqual([
      ['background', 'background'],
      ['tree', undefined],
    ])
  })
})
