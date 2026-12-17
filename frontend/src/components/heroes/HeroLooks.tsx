import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { cutout, generateImage, pixelize, randomSeed } from '../../api/images'
import { pictureUrl, storePicture } from '../../api/pictures'
import { heroLookPrompt, LOOK_CHOICES } from '../../data/heroLook'
import HeroPortrait from '../party/HeroPortrait'
import { storeSave, type Save } from '../../data/saves'
import { useKaggleHost } from '../dock/heroTab'
import { forText, library, withoutProp, type Asset } from '../../data/assets'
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
export default function HeroLooks({ saveId, save, onChange, actText, onUse, useHint, textOf, adding = null }: Props) {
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

  /** Takes a kept prop out of the library */
  const forget = async (asset: Asset) => {
    const now = latest.current
    const next: Save = { ...now, play: withoutProp(now.play, asset.id.slice('prop:'.length)) }
    try {
      await storeSave(saveId, next)
      latest.current = next
      onChange(next)
    } catch (failure) {
      setError((failure as Error).message)
    }
  }

  const waiting = Object.values(choices)
    .flat()
    .filter((c) => !c.image).length
  const status = working ? `${waiting} left` : missing.length ? `${missing.length} to choose` : null

  const all = forText(library(save), actText ?? '')
  const named = actText ? all.filter((a) => a.mentioned).map((a) => a.asset) : []
  const shownFirst = new Set(named.map((a) => a.id))
  const props = all.filter((a) => a.asset.kind === 'prop' && !shownFirst.has(a.asset.id)).map((a) => a.asset)
  const heroAsset = (hero: Hero) => all.find((a) => a.asset.hero?.id === hero.id)?.asset

  /** One asset: drag it onto the scene, or click it on the layers page; ↻ new looks for a hero, × forget a prop */
  const cell = (asset: Asset, mentioned = false) => (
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
          aria-label={`Remove ${asset.name} from the assets`}
          title="Remove from the assets"
          onClick={() => void forget(asset)}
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
            <h4 className={styles.groupHead}>Items</h4>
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
