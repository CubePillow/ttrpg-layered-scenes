/**
 * Pictures from the player's computer for the asset library (#44): single pictures (PNG, JPEG, WebP), or a layers
 * ZIP exported earlier ("Export layers": `01-background.png`, `02-tree.png`, …). Each picture becomes one item,
 * named after its file and cut to what it shows. The scene's background is left out: it is no item.
 */

import { SCENE_FILE, type SceneEntry } from './exportScene'

/** `heroId`: the hero it was in the exported scene, as its scene file says */
export type ImportedPicture = { name: string; image: string; heroId?: string }

const PICTURE = /\.(png|jpe?g|webp)$/i

/** "02-old tree.png" -> "old tree": the export's number and the file type go */
export function nameOfFile(file: string): string {
  const base = file.split(/[\\/]/).pop() ?? file
  return (
    base
      .replace(/\.[^.]+$/, '')
      .replace(/^\d+[-_ ]+/, '')
      .replace(/[-_]+/g, ' ')
      .trim() || 'item'
  )
}

const typeOf = (name: string) =>
  /\.png$/i.test(name) ? 'image/png' : /\.webp$/i.test(name) ? 'image/webp' : 'image/jpeg'

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/** The files in a ZIP: stored ones (as the export writes them) and compressed ones (as other tools do) */
export async function readZip(zip: Uint8Array): Promise<{ name: string; data: Uint8Array }[]> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  // The central directory lists every file; its end record sits in the last 64 KB
  let end = -1
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65_557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i
      break
    }
  }
  if (end < 0) throw new Error('This is not a ZIP file.')
  const count = view.getUint16(end + 10, true)
  let at = view.getUint32(end + 16, true)
  const decoder = new TextDecoder()
  const files: { name: string; data: Uint8Array }[] = []
  for (let n = 0; n < count; n++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('This ZIP file is damaged.')
    const method = view.getUint16(at + 10, true)
    const size = view.getUint32(at + 20, true)
    const nameLength = view.getUint16(at + 28, true)
    const extraLength = view.getUint16(at + 30, true)
    const commentLength = view.getUint16(at + 32, true)
    const local = view.getUint32(at + 42, true)
    const name = decoder.decode(zip.subarray(at + 46, at + 46 + nameLength))
    at += 46 + nameLength + extraLength + commentLength
    if (name.endsWith('/')) continue // A folder
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
    const raw = zip.subarray(start, start + size)
    if (method === 0) files.push({ name, data: raw })
    else if (method === 8) files.push({ name, data: await inflate(raw) })
    // Other ways of packing are left out
  }
  return files
}

const dataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('A file could not be read.'))
    reader.readAsDataURL(blob)
  })

/** The picture cut to what it shows (its see-through border goes); an empty picture gives null */
async function trimmed(src: string): Promise<string | null> {
  const picture = new Image()
  picture.src = src
  await picture.decode()
  const { width: W, height: H } = picture
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const context = canvas.getContext('2d')!
  context.drawImage(picture, 0, 0)
  const alpha = context.getImageData(0, 0, W, H).data
  let left = W
  let top = H
  let right = -1
  let bottom = -1
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      if (alpha[(y * W + x) * 4 + 3] > 127) {
        if (x < left) left = x
        if (x > right) right = x
        if (y < top) top = y
        if (y > bottom) bottom = y
      }
  if (right < 0) return null
  const cut = document.createElement('canvas')
  cut.width = right - left + 1
  cut.height = bottom - top + 1
  cut.getContext('2d')!.drawImage(canvas, -left, -top)
  return cut.toDataURL('image/png')
}

/** Every picture in the chosen files, ZIPs opened, the background left out, each cut to what it shows */
export async function picturesFromFiles(
  files: File[],
  trim: (src: string) => Promise<string | null> = trimmed,
): Promise<ImportedPicture[]> {
  const found: { name: string; blob: Blob; entry?: SceneEntry }[] = []
  for (const file of files) {
    if (/\.zip$/i.test(file.name)) {
      const inside = await readZip(new Uint8Array(await file.arrayBuffer()))
      // A ZIP exported by this app says what each layer is: its full name, and whether it is the background or a hero
      const scene = inside.find((f) => f.name.split('/').pop() === SCENE_FILE)
      const entries = new Map<string, SceneEntry>()
      try {
        if (scene) for (const e of JSON.parse(new TextDecoder().decode(scene.data)).layers ?? []) entries.set(e.file, e)
      } catch {
        // An unreadable scene file: the pictures are still named after their files
      }
      for (const inner of inside)
        if (PICTURE.test(inner.name))
          found.push({
            name: inner.name,
            blob: new Blob([inner.data as BlobPart], { type: typeOf(inner.name) }),
            entry: entries.get(inner.name.split('/').pop()!),
          })
    } else if (PICTURE.test(file.name)) found.push({ name: file.name, blob: file })
  }
  const out: ImportedPicture[] = []
  for (const { name, blob, entry } of found) {
    const item = entry?.name ?? nameOfFile(name)
    if (entry ? entry.kind === 'background' : item.toLowerCase() === 'background') continue
    const image = await trim(await dataUrl(blob))
    if (image)
      out.push({ name: item, image, ...(entry?.kind === 'hero' && entry.heroId ? { heroId: entry.heroId } : {}) })
  }
  return out
}

/** A layer of an exported scene, read back whole (full picture size, so it lines up where it was) */
export type SceneLayer = { name: string; image: string; kind?: 'background' | 'hero' | 'item'; heroId?: string }

/**
 * The layers of a layers ZIP exported by this app, back to front, each its full-size picture: stacked again they
 * make the scene as it was exported. The scene file gives names and kinds; without one, file names and their order do
 */
export async function sceneFromZip(file: File): Promise<SceneLayer[]> {
  const inside = await readZip(new Uint8Array(await file.arrayBuffer()))
  const byName = new Map(inside.map((f) => [f.name.split('/').pop()!, f]))
  const scene = byName.get(SCENE_FILE)
  let entries: SceneEntry[] = []
  try {
    if (scene) entries = JSON.parse(new TextDecoder().decode(scene.data)).layers ?? []
  } catch {
    entries = []
  }
  const order =
    entries.length > 0
      ? entries.filter((e) => byName.has(e.file))
      : [...byName.keys()]
          .filter((n) => PICTURE.test(n))
          .sort()
          .map((n): SceneEntry => ({
            file: n,
            name: nameOfFile(n),
            x: 0,
            y: 0,
            w: 1,
            h: 1,
            rotation: 0,
            flipped: false,
          }))
  const out: SceneLayer[] = []
  for (const e of order) {
    const data = byName.get(e.file)!.data
    const image = await dataUrl(new Blob([data as BlobPart], { type: typeOf(e.file) }))
    const kind = e.kind ?? (e.name.toLowerCase() === 'background' ? 'background' : undefined)
    out.push({ name: e.name, image, ...(kind ? { kind } : {}), ...(e.heroId ? { heroId: e.heroId } : {}) })
  }
  return out
}
