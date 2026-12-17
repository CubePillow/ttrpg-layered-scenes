import { useMemo, useRef, useState, type ReactNode } from 'react'
import KaggleStatus from '../kaggle/KaggleStatus'
import { HeroTabContext, type HeroTab } from './heroTab'
import styles from './CornerDock.module.css'

type Tab = 'heroes' | 'kaggle'
const SWIPE_PX = 40

/**
 * One box in the bottom right corner with a tab for each thing it holds: Kaggle on every page, Heroes on pages that
 * have them. The tabs slide sideways; click a tab or swipe the box. Clicking the open tab folds the box down.
 */
/** `children` is the page: its hero window can reach the Heroes tab */
export default function CornerDock({ children }: { children: ReactNode }) {
  const [kaggle, setKaggle] = useState({ stage: 'off', title: 'Kaggle' })
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const [hero, setHero] = useState<{ status: string; attention: boolean } | null>(null)
  const [tab, setTab] = useState<Tab>('kaggle')
  // Folded to one bar unless something needs the players, so it does not cover the page
  const [open, setOpen] = useState(false)
  const startX = useRef<number | null>(null)
  const shownBefore = useRef(false)

  const context = useMemo<HeroTab>(
    () => ({
      slot,
      show: (status, attention) => {
        // A page with heroes opens on the Heroes tab the first time, as they need choosing
        if (!shownBefore.current) {
          shownBefore.current = true
          setTab('heroes')
          if (attention) setOpen(true)
        }
        setHero({ status, attention })
      },
      hide: () => {
        shownBefore.current = false
        setHero(null)
      },
      reveal: () => {
        setTab('heroes')
        setOpen(true)
      },
    }),
    [slot],
  )

  const pick = (next: Tab) => {
    if (next === tab) setOpen(!open)
    else {
      setTab(next)
      setOpen(true)
    }
  }

  const swipeEnd = (x: number) => {
    if (startX.current === null || !hero) return
    const dx = x - startX.current
    startX.current = null
    if (dx <= -SWIPE_PX) setTab('kaggle')
    if (dx >= SWIPE_PX) setTab('heroes')
  }

  const shown: Tab = hero ? tab : 'kaggle'

  return (
    <HeroTabContext.Provider value={context}>
      {children}
      <aside className={styles.dock} aria-label="Heroes and Kaggle">
        <div
          className={styles.view}
          hidden={!open}
          onPointerDown={(e) => {
            if (e.pointerType !== 'mouse' || (e.target as HTMLElement).closest('button, img') === null)
              startX.current = e.clientX
          }}
          onPointerUp={(e) => swipeEnd(e.clientX)}
          onPointerCancel={() => (startX.current = null)}
        >
          <div
            className={styles.track}
            style={{ transform: shown === 'heroes' ? 'translateX(0)' : 'translateX(-50%)' }}
          >
            <section className={styles.slide} aria-hidden={shown !== 'heroes'} inert={shown !== 'heroes'}>
              <div ref={setSlot} />
            </section>
            <section className={styles.slide} aria-hidden={shown !== 'kaggle'} inert={shown !== 'kaggle'}>
              <KaggleStatus onChange={setKaggle} />
            </section>
          </div>
        </div>
        <div className={styles.tabs} role="tablist">
          {hero && (
            <button
              type="button"
              role="tab"
              aria-selected={shown === 'heroes'}
              className={styles.tab}
              onClick={() => pick('heroes')}
            >
              <span aria-hidden="true">🧍</span> {hero.status}
              {hero.attention && <span className={styles.attention} aria-label="needs you" />}
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={shown === 'kaggle'}
            className={styles.tab}
            onClick={() => pick('kaggle')}
          >
            <span className={`${styles.dot} ${styles[kaggle.stage] ?? ''}`} aria-hidden="true" />
            {hero ? 'Kaggle' : kaggle.title}
          </button>
          <button
            type="button"
            className={styles.fold}
            aria-expanded={open}
            aria-label={open ? 'Fold the box down' : 'Open the box'}
            title={open ? 'Fold down' : 'Open'}
            onClick={() => setOpen(!open)}
          >
            {open ? '▾' : '▴'}
          </button>
        </div>
      </aside>
    </HeroTabContext.Provider>
  )
}
