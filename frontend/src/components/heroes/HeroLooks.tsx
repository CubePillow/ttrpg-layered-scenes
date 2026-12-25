import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { cutout, generateImage, pixelize, randomSeed } from '../../api/images'
import { pictureUrl, storePicture } from '../../api/pictures'
import { heroLookPrompt, LOOK_CHOICES } from '../../data/heroLook'
import HeroPortrait from '../party/HeroPortrait'
import { storeSave, type Save } from '../../data/saves'
import { useKaggleHost } from '../dock/heroTab'
import {
  forText,
  library,
  withChosenPicture,
  withoutItem,
  withoutPicture,
  withoutProp,
  withProp,
  type Asset,
} from '../../data/assets'
import { picturesFromFiles } from '../../data/importAssets'
import type { PlaySave } from '../../data/saves'
import { type Hero } from '../../data/heroes'
import styles from './HeroLooks.module.css'

/**
 * One drawn look. `plain` is the picture on its white background, kept so it can be cut again;
 * `image` is the cut-out (what is kept); `preview` is how a pixel-art story shows it.
 */
const OPEN_KEY = 'assets-panel'

type Choice = { seed: number; plain?: string; image: string | null; preview?: string }

type Props = {
  saveId: string
  save: Save
  /** The save with a newly chosen look in it */
  onChange: (save: Save) => void
  /** The act's text, on a page that has one: the assets it names are shown first */
  actText?: string
  /** Names the act's text has but the scene no longer does (their layer was deleted): not shown as in this act */
  gone?: string[]
  /** Names of the layers in the scene: an asset of that name is in this act too, whichever picture of it is used */
  inScene?: string[]
  /** The asset pictures shown in the scene: each is marked in its folder */
  scenePictures?: string[]
  /** Layers in the scene that are no folder's picture (split out of the drawing), by name: shown lit in their folder */
  sceneOnly?: { name: string; image: string; index: number }[]
  /** Keeps a layer of the scene (one of `sceneOnly`) in its folder */
  onPickLayer?: (index: number) => void
  /** Takes a layer of the scene (one of `sceneOnly`) out of its folder, leaving it in the scene */
  onDropLayer?: (index: number) => void
  /** × on an item of "In this act": the layers page takes it out of the scene, and it stays in the assets */
  onForgetInAct?: (asset: Asset) => void
  /**
   * What clicking an asset does on this page: write its name into the text, add it to the prompt, add it to the
   * scene. Dragging does the same where it is dropped (`textOf` is the text a drag carries into a text field).
   */
  onUse?: (asset: Asset) => void
  /** Says what clicking or dragging does here, e.g. "Drag into the text, or click to write it in." */
  useHint?: string
  /** The words an asset puts into a text field; its name if not given */
  textOf?: (asset: Asset) => string
  /** The asset being added, if any */
  adding?: string | null
}

/**
 * The asset library, in the Assets tab of the corner box, like the asset panel of a drawing program: what the act's
 * text names, the heroes, the kept props. Each can be dragged onto the layers page's scene (or clicked there).
 *
 * The heroes' looks are drawn and chosen here too. Originally:
 * A small window that can be folded away: each hero gets a few drawn looks on a transparent background, and the
 * players pick one. It starts by itself for heroes without a look; the drawing goes on while the window is folded.
 */
export default function HeroLooks({
  saveId,
  save,
  onChange,
  actText,
  gone,
  inScene,
  scenePictures,
  sceneOnly,
  onPickLayer,
  onDropLayer,
  onForgetInAct,
  onUse,
  useHint,
  textOf,
  adding = null,
}: Props) {
  const party = save.setup.party
  const looks = save.play?.heroLooks ?? {}
  const missing = party.filter((h) => !looks[h.id])
  // The panel stays as the players left it, on every page; it opens by itself while a hero needs a look
  const [open, setOpenState] = useState(() => missing.length > 0 || localStorage.getItem(OPEN_KEY) !== 'no')
  // Kaggle's status moves from the corner box into this panel's status bar, at its foot, while the panel is here;
  // the bar is one line until it is opened (its steps, log, Connect and Stop)
  const [kaggleOpen, setKaggleOpen] = useState(false)
  const kaggle = useKaggleHost()
  const [kaggleSlot, setKaggleSlot] = useState<HTMLDivElement | null>(null)
  const host = kaggle?.host
  useEffect(() => {
    if (!host || !kaggleSlot) return
    host(kaggleSlot)
    return () => host(null)
  }, [host, kaggleSlot])
  const setOpen = (next: boolean) => {
    setOpenState(next)
    localStorage.setItem(OPEN_KEY, next ? 'yes' : 'no')
  }
  const [choices, setChoices] = useState<Record<string, Choice[]>>({})
  const [working, setWorking] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState<string | null>(null)
  const latest = useRef(save)
  useEffect(() => {
    latest.current = save
  }, [save])
  /** One picture at a time: the GPU takes one request at a time */
  const queue = useRef<Promise<void>>(Promise.resolve())
  const started = useRef(false)
  const pixelStyle = save.setup.style === 'pixel'

  /** The cut-out, and in a pixel-art story its pixel version to show */
  const finish = async (image: string) =>
    pixelStyle ? { image, preview: (await pixelize([{ name: 'hero', image }])).layers[0].image } : { image }

  const draw = (hero: Hero) => {
    const first = randomSeed()
    setChoices((all) => ({
      ...all,
      [hero.id]: Array.from({ length: LOOK_CHOICES }, (_, i) => ({ seed: first + i, image: null })),
    }))
    queue.current = queue.current.then(async () => {
      setWorking(hero.id)
      setError(null)
      for (let i = 0; i < LOOK_CHOICES; i++) {
        try {
          const plain = await generateImage(heroLookPrompt(hero), first + i)
          const done = await finish(await cutout(plain))
          setChoices((all) => ({
            ...all,
            [hero.id]: (all[hero.id] ?? []).map((c) => (c.seed === first + i ? { ...c, plain, ...done } : c)),
          }))
        } catch (failure) {
          setError((failure as Error).message)
          setChoices((all) => ({ ...all, [hero.id]: (all[hero.id] ?? []).filter((c) => c.image) }))
          break
        }
      }
      setWorking(null)
    })
  }

  // Heroes without a look get choices drawn as soon as a page with heroes opens (right after the style step: the
  // story page), and again on any page a hero is still missing one, so the drawing goes on in the background
  useEffect(() => {
    if (started.current) return
    started.current = true
    missing.forEach(draw)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** Stores a look for a hero in the latest save (a clean cut can arrive after other changes) */
  const keepLook = async (hero: Hero, image: string) => {
    const pictureId = await storePicture(saveId, image)
    const now = latest.current
    const play = now.play ?? {}
    const next: Save = { ...now, play: { ...play, heroLooks: { ...(play.heroLooks ?? {}), [hero.id]: pictureId } } }
    await storeSave(saveId, next)
    latest.current = next
    onChange(next)
  }

  /** The cut-out is made without AI (backend/cutout.py); what it leaves, the eraser on the layers page takes away */
  const choose = async (hero: Hero, c: Choice) => {
    setSaving(hero.id)
    setError(null)
    try {
      await keepLook(hero, c.image!)
      setChoices((all) => {
        const rest = { ...all }
        delete rest[hero.id]
        return rest
      })
    } catch (failure) {
      setError((failure as Error).message)
    }
    setSaving(null)
  }

  /** Folders opened or shut by hand; one the act names opens by itself */
  const [folders, setFolders] = useState<Record<string, boolean>>({})

  /** Keeps a change to the props */
  const changeProps = async (change: (play: PlaySave | null, id: string) => PlaySave, asset: Asset) => {
    const now = latest.current
    const next: Save = { ...now, play: change(now.play, asset.id.slice('prop:'.length)) }
    try {
      await storeSave(saveId, next)
      latest.current = next
      onChange(next)
    } catch (failure) {
      setError((failure as Error).message)
    }
  }

  /** Pictures from the computer (single pictures, or a layers ZIP exported earlier) become items, one each */
  const [importing, setImporting] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const importFiles = async (files: File[]) => {
    if (files.length === 0) return
    setImporting(true)
    setError(null)
    try {
      const pictures = await picturesFromFiles(files)
      if (pictures.length === 0) throw new Error('No picture found: choose PNG, JPEG or WebP files, or a layers ZIP.')
      let play = latest.current.play
      for (const p of pictures) {
        const pictureId = await storePicture(saveId, p.image)
        // A picture named after a hero of the party becomes that hero's look, not an item
        const party = latest.current.setup.party
        const hero =
          party.find((h) => h.id === p.heroId) ??
          party.find((h) => h.name.trim().toLowerCase() === p.name.trim().toLowerCase())
        play = hero
          ? { ...(play ?? {}), heroLooks: { ...(play?.heroLooks ?? {}), [hero.id]: pictureId } }
          : withProp(play, p.name, pictureId, crypto.randomUUID(), true)
      }
      const next: Save = { ...latest.current, play }
      await storeSave(saveId, next)
      latest.current = next
      onChange(next)
    } catch (failure) {
      setError((failure as Error).message)
    }
    setImporting(false)
  }

  /** Takes a kept prop, its whole folder, out of the library */
  const forget = (asset: Asset) => changeProps(withoutProp, asset)

  const waiting = Object.values(choices)
    .flat()
    .filter((c) => !c.image).length
  const status = working ? `${waiting} left` : missing.length ? `${missing.length} to choose` : null

  const all = forText(library(save), actText ?? '')
  const named = actText
    ? all
        .filter(
          (a) =>
            (a.mentioned && !gone?.includes(a.asset.name.toLowerCase())) ||
            inScene?.includes(a.asset.name.toLowerCase()),
        )
        .map((a) => a.asset)
    : []
  const shownFirst = new Set(named.map((a) => a.id))
  const props = all.filter((a) => a.asset.kind === 'prop' && !shownFirst.has(a.asset.id)).map((a) => a.asset)
  const heroAsset = (hero: Hero) => all.find((a) => a.asset.hero?.id === hero.id)?.asset

  /** One asset: drag it onto the scene, or click it on the layers page; ↻ new looks for a hero, × forget a prop */
  const cell = (asset: Asset, mentioned = false) => {
    const extra =
      asset.kind === 'prop' ? (sceneOnly ?? []).filter((l) => l.name.toLowerCase() === asset.name.toLowerCase()) : []
    const many = asset.pictures.length + extra.length > 1
    // A folder opened by hand stays open down to its last picture, so each can be removed there; removing the last
    // removes the folder
    const shown = folders[asset.id] ?? (many && mentioned)
    return [
      cover(asset, mentioned, many, shown, extra),
      shown && (
        <div
          key={`${asset.id}-folder`}
          className={`${styles.folder} ${mentioned ? styles.mentionedFolder : ''}`}
          role="group"
          aria-label={`${asset.name}: every picture`}
        >
          {asset.pictures.map((picture, i) => (
            <span key={picture} className={styles.cell}>
              <button
                type="button"
                className={`${styles.thumb} ${picture === asset.pictureId ? styles.inUse : ''} ${scenePictures?.includes(picture) ? styles.onStage : ''}`}
                draggable
                aria-pressed={picture === asset.pictureId}
                aria-label={`${asset.name} ${i + 1}`}
                title={`${asset.name} ${i + 1}${scenePictures?.includes(picture) ? ' · in the scene' : ''} · click to use this one${useHint ? ' · or drag it in' : ''}`}
                onDragStart={(event) => {
                  event.dataTransfer.setData('text/asset-id', asset.id)
                  event.dataTransfer.setData('text/asset-picture', picture)
                  event.dataTransfer.setData('text/plain', textOf ? textOf(asset) : asset.name)
                }}
                onClick={() => void changeProps((play, id) => withChosenPicture(play, id, picture), asset)}
              >
                <img src={pictureUrl(picture)} alt="" draggable={false} />
              </button>
              <button
                type="button"
                className={`${styles.corner} ${styles.small}`}
                aria-label={`Remove ${asset.name} ${i + 1}`}
                title="Remove this picture"
                onClick={() => {
                  // That item alone, by its own id
                  const item = asset.items?.[i]?.id
                  void changeProps(
                    (play, id) => (item ? withoutItem(play, item) : withoutPicture(play, id, picture)),
                    asset,
                  )
                }}
              >
                ×
              </button>
            </span>
          ))}
          {extra.map((l) => (
            // In the scene, split out of the drawing, but not kept in this folder (yet)
            <span key={`layer-${l.index}`} className={styles.cell}>
              <button
                key={`layer-${l.index}`}
                type="button"
                className={`${styles.thumb} ${styles.onStage} ${styles.notKept}`}
                aria-label={`${asset.name} in the scene, not kept`}
                title={`${asset.name} in the scene (split from the drawing) · click to add it to the folder`}
                onClick={() => onPickLayer?.(l.index)}
              >
                <img src={l.image} alt="" draggable={false} />
              </button>
              <button
                type="button"
                className={`${styles.corner} ${styles.small}`}
                aria-label={`Take ${asset.name} in the scene out of the folder`}
                title="Not for the assets: take it out of the folder (it stays in the scene)"
                onClick={() => onDropLayer?.(l.index)}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      ),
    ]
  }

  /** The folder's cover: the picture in use, with how many there are */
  const cover = (asset: Asset, mentioned: boolean, many: boolean, shown: boolean, extra: unknown[] = []) => (
    <div key={asset.id} className={styles.cell}>
      <button
        type="button"
        className={`${styles.item} ${mentioned ? styles.mentioned : ''}`}
        draggable
        title={`${asset.name}${mentioned ? ' · named in this act' : ''}${useHint ? ` · ${useHint}` : ''}`}
        disabled={adding !== null}
        onDragStart={(event) => {
          event.dataTransfer.setData('text/asset-id', asset.id)
          event.dataTransfer.setData('text/plain', textOf ? textOf(asset) : asset.name)
        }}
        onClick={() => onUse?.(asset)}
      >
        <img src={pictureUrl(asset.pictureId)} alt={asset.name} draggable={false} />
        <span>{adding === asset.id ? 'Adding…' : asset.name}</span>
      </button>
      {(many || shown) && (
        <button
          type="button"
          className={styles.count}
          aria-expanded={shown}
          aria-label={`${shown ? 'Close' : 'Open'} ${asset.name}: ${asset.pictures.length + extra.length} pictures`}
          title={shown ? 'Close the folder' : `${asset.pictures.length + extra.length} pictures: open to choose`}
          onClick={() => setFolders((all) => ({ ...all, [asset.id]: !shown }))}
        >
          {shown ? '▾' : '▸'} {asset.pictures.length + extra.length}
        </button>
      )}
      {asset.hero ? (
        <button
          type="button"
          className={styles.corner}
          aria-label={`Draw new looks for ${asset.name}`}
          title="Draw new looks"
          disabled={!!choices[asset.hero.id]}
          onClick={() => draw(asset.hero!)}
        >
          ↻
        </button>
      ) : (
        <button
          type="button"
          className={styles.corner}
          // On the layers page, × of an item in this act only takes it out of the scene: the asset stays in the library
          aria-label={
            mentioned && onForgetInAct ? `Take ${asset.name} out of the scene` : `Remove ${asset.name} from the assets`
          }
          title={
            mentioned && onForgetInAct
              ? 'Take it out of the scene (it stays in the assets)'
              : many
                ? 'Remove the folder and all its pictures'
                : 'Remove from the assets'
          }
          onClick={() => (mentioned && onForgetInAct ? onForgetInAct(asset) : void forget(asset))}
        >
          ×
        </button>
      )}
    </div>
  )

  /** Looks being drawn for a hero, to choose from */
  const picker = (hero: Hero, list: Choice[]) => (
    <div key={`${hero.id}-choices`} className={styles.hero} style={{ '--hero': hero.color } as CSSProperties}>
      <header className={styles.heroHead}>
        <HeroPortrait classId={hero.classId} color={hero.color} scale={1.5} label={hero.name} />
        <strong>{hero.name}</strong>
        {looks[hero.id] && (
          <button
            type="button"
            className={styles.link}
            disabled={working === hero.id}
            onClick={() =>
              setChoices((now) => {
                const rest = { ...now }
                delete rest[hero.id]
                return rest
              })
            }
          >
            Keep the old look
          </button>
        )}
      </header>
      <div className={styles.choices}>
        {list.map((c) =>
          c.image ? (
            <button
              key={c.seed}
              type="button"
              className={styles.choice}
              title={`Choose this look for ${hero.name}`}
              disabled={saving !== null}
              onClick={() => choose(hero, c)}
            >
              <img
                src={c.preview ?? c.image}
                alt={`${hero.name}, choice`}
                className={c.preview ? styles.pixel : undefined}
              />
            </button>
          ) : (
            <span key={c.seed} className={styles.waiting} aria-label="Being drawn" />
          ),
        )}
      </div>
      <div className={styles.tools}>
        <span>{saving === hero.id ? 'Saving…' : 'Click the one you like'}</span>
        <button type="button" className={styles.link} onClick={() => draw(hero)}>
          ↻ Draw {LOOK_CHOICES} more
        </button>
      </div>
    </div>
  )

  return (
    <aside className={`${styles.panel} ${open ? styles.open : ''}`} aria-label="Assets">
      <div className={styles.tabs}>
        <button
          type="button"
          className={styles.tab}
          aria-selected={open}
          title={open ? 'Assets' : 'Open the assets'}
          onClick={() => setOpen(true)}
        >
          <ChestIcon />
          <span className={styles.barText} title={status ?? undefined}>
            Assets{status ? ` · ${status}` : ''}
          </span>
          {!working && missing.length > 0 && <span className={styles.attention} aria-label="needs you" />}
        </button>
        <button
          type="button"
          className={styles.fold}
          aria-expanded={open}
          aria-label={open ? 'Fold the panel away' : 'Open the panel'}
          title={open ? 'Fold away' : 'Open'}
          onClick={() => setOpen(!open)}
        >
          {open ? '▸' : '◂'}
        </button>
      </div>
      {open && (
        <div className={styles.body}>
          {named.length > 0 && (
            <section className={styles.group} aria-label="In this act">
              <h4 className={styles.groupHead}>★ In this act</h4>
              <div className={styles.list}>{named.map((a) => cell(a, true))}</div>
            </section>
          )}
          <section className={styles.group} aria-label="Heroes">
            <h4 className={styles.groupHead}>Heroes</h4>
            <div className={styles.list}>
              {party.map((hero) => {
                const asset = heroAsset(hero)
                if (asset) return shownFirst.has(asset.id) ? null : cell(asset)
                return (
                  <span
                    key={hero.id}
                    className={`${styles.item} ${styles.lookless}`}
                    style={{ '--hero': hero.color } as CSSProperties}
                    title={`${hero.name}: choose a look below`}
                  >
                    <span className={styles.noLook} aria-hidden="true">
                      ?
                    </span>
                    <span>{hero.name}</span>
                  </span>
                )
              })}
            </div>
            {party.map((hero) => choices[hero.id] && picker(hero, choices[hero.id]))}
          </section>
          <section className={styles.group} aria-label="Items">
            <h4 className={styles.groupHead}>
              Items
              <button
                type="button"
                className={styles.importButton}
                onClick={() => fileInput.current?.click()}
                disabled={importing}
                title="Import pictures from your computer (PNG, JPEG, WebP) or a layers ZIP: each one becomes an item"
              >
                {importing ? 'Importing…' : '+ Import'}
              </button>
              <input
                ref={fileInput}
                type="file"
                accept=".png,.jpg,.jpeg,.webp,.zip,image/png,image/jpeg,image/webp,application/zip"
                multiple
                hidden
                aria-label="Import items"
                onChange={(event) => {
                  const chosen = [...(event.target.files ?? [])]
                  event.target.value = '' // The same file can be chosen again
                  void importFiles(chosen)
                }}
              />
            </h4>
            {props.length > 0 && <div className={styles.list}>{props.map((a) => cell(a))}</div>}
            {/* How to keep one, in as few words as possible */}
            <p className={styles.note}>
              {onUse && !textOf ? 'Select a layer → ★ Keep' : 'Layers page: ★ Keep a layer'}
            </p>
          </section>
          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
        </div>
      )}
      {kaggle && (
        <div className={styles.status}>
          {/* Kept on the page even when shut, so Kaggle's status goes on */}
          <div ref={setKaggleSlot} className={styles.kaggle} hidden={!open || !kaggleOpen} />
          <button
            type="button"
            className={styles.statusBar}
            aria-expanded={open && kaggleOpen}
            title={kaggleOpen && open ? 'Hide the Kaggle details' : 'Kaggle details, Connect and Stop'}
            onClick={() => {
              if (!open) setOpen(true)
              setKaggleOpen(!open || !kaggleOpen)
            }}
          >
            <span className={`${styles.dot} ${styles[kaggle.stage] ?? ''}`} aria-hidden="true" />
            <span className={styles.barText}>
              {kaggle.title}
              {kaggle.progress !== null && <span className={styles.percent}> · {kaggle.progress}%</span>}
            </span>
            <span className={styles.statusFold} aria-hidden="true">
              {open && kaggleOpen ? '▾' : '▴'}
            </span>
          </button>
        </div>
      )}
    </aside>
  )
}

/** The assets' pixel icon: a small chest, drawn like the app's other pixel icons */
function ChestIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 8 8"
      shapeRendering="crispEdges"
      aria-hidden="true"
      className={styles.icon}
    >
      {/* lid */}
      <rect x="1" y="1" width="6" height="1" fill="#c98a3c" />
      <rect x="0" y="2" width="8" height="2" fill="#a8672a" />
      {/* box */}
      <rect x="0" y="4" width="8" height="3" fill="#8a4f1e" />
      {/* metal bands and lock */}
      <rect x="0" y="3" width="8" height="1" fill="#e8c35a" />
      <rect x="3" y="3" width="2" height="2" fill="#f2dc7a" />
      <rect x="0" y="7" width="8" height="1" fill="#5a3214" />
    </svg>
  )
}
