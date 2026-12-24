import { describe, expect, it } from 'vitest'
import { makeZip } from './exportScene'
import { nameOfFile, picturesFromFiles, readZip } from './importAssets'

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
})
