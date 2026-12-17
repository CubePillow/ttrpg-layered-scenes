import { useContext, useEffect, useImperativeHandle, useRef, useState, type CSSProperties, type Ref } from 'react'
import InHeroTab from '../dock/InHeroTab'
import { HeroTabContext, useInDock } from '../dock/heroTab'
import { cutout, generateImage, pixelize, randomSeed } from '../../api/images'
import { pictureUrl, storePicture } from '../../api/pictures'
import { heroLookPrompt, LOOK_CHOICES } from '../../data/heroLook'
import HeroPortrait from '../party/HeroPortrait'
import { storeSave, type Save } from '../../data/saves'
import { type Hero } from '../../data/heroes'
import styles from './HeroLooks.module.css'

/**
 * One drawn look. `plain` is the picture on its white background, kept so it can be cut again;
 * `image` is the cut-out (what is kept); `preview` is how a pixel-art story shows it.
 */
type Choice = { seed: number; plain?: string; image: string | null; preview?: string }

type Props = {
  saveId: string
  save: Save
  /** The save with a newly chosen look in it */
  onChange: (save: Save) => void
  /** Lets a page ask for new looks for one hero (the asset library's ↻) */
  ref?: Ref<HeroLooksHandle>
}

export type HeroLooksHandle = { redraw: (heroId: string) => void }

/**
 * A small window that can be folded away: each hero gets a few drawn looks on a transparent background, and the
 * players pick one. It starts by itself for heroes without a look; the drawing goes on while the window is folded.
 */
export default function HeroLooks({ saveId, save, onChange, ref }: Props) {
  const party = save.setup.party
  const looks = save.play?.heroLooks ?? {}
  const missing = party.filter((h) => !looks[h.id])
  const [open, setOpen] = useState(missing.length > 0)
  const inDock = useInDock()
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

  const tab = useContext(HeroTabContext)
  useImperativeHandle(ref, () => ({
    redraw: (heroId) => {
      const hero = party.find((h) => h.id === heroId)
      if (!hero) return
      if (!choices[heroId]) draw(hero)
      setOpen(true)
      tab?.reveal()
    },
  }))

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

  const waiting = Object.values(choices)
    .flat()
    .filter((c) => !c.image).length
  const status = working ? `drawing… ${waiting} left` : missing.length ? `${missing.length} to choose` : 'ready'

  return (
    <InHeroTab status={`Heroes · ${status}`} attention={!working && missing.length > 0}>
      <aside className={styles.box} aria-label="Hero looks">
        <button
          type="button"
          className={styles.bar}
          hidden={inDock}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <span aria-hidden="true">🧍</span> Heroes · {status}
          <span className={styles.fold} aria-hidden="true">
            {open ? '▾' : '▸'}
          </span>
        </button>
        {(open || inDock) && (
          <div className={styles.body}>
            {party.map((hero) => {
              const look = looks[hero.id]
              const list = choices[hero.id]
              return (
                <section key={hero.id} className={styles.hero} style={{ '--hero': hero.color } as CSSProperties}>
                  <header className={styles.heroHead}>
                    <HeroPortrait classId={hero.classId} color={hero.color} scale={1.5} label={hero.name} />
                    <strong>{hero.name}</strong>
                    {look && !list && (
                      <button type="button" className={styles.link} onClick={() => draw(hero)}>
                        Change look
                      </button>
                    )}
                  </header>
                  {look && !list && (
                    <img className={styles.chosen} src={pictureUrl(look)} alt={`${hero.name}'s look`} />
                  )}
                  {list && (
                    <>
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
                        <span className={styles.links}>
                          <button type="button" className={styles.link} onClick={() => draw(hero)}>
                            ↻ Draw {LOOK_CHOICES} more
                          </button>
                        </span>
                      </div>
                    </>
                  )}
                </section>
              )
            })}
            {error && (
              <p className={styles.error} role="alert">
                {error}
              </p>
            )}
          </div>
        )}
      </aside>
    </InHeroTab>
  )
}
