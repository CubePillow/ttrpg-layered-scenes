import { useMemo, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import KaggleStatus from '../kaggle/KaggleStatus'
import { KaggleHostContext, type KaggleHost } from './heroTab'
import styles from './CornerDock.module.css'

/**
 * Kaggle's status. On the Write, Draw and Layers pages it is a tab of the side panel (next to Assets), so the page has
 * one panel; on other pages it is a small box in the bottom right corner that folds down to one bar.
 */
export default function CornerDock({ children }: { children: ReactNode }) {
  const [kaggle, setKaggle] = useState<{ stage: string; title: string; progress: number | null }>({
    stage: 'off',
    title: 'Kaggle',
    progress: null,
  })
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  // Folded to one bar unless opened, so it does not cover the page
  const [open, setOpen] = useState(false)

  const context = useMemo<KaggleHost>(() => ({ host: setSlot, ...kaggle }), [kaggle])
  // One KaggleStatus only, so it keeps its state when it moves
  const status = <KaggleStatus onChange={setKaggle} />

  return (
    <KaggleHostContext.Provider value={context}>
      {children}
      {slot ? (
        createPortal(status, slot)
      ) : (
        <aside className={styles.dock} aria-label="Kaggle">
          <div className={styles.view} hidden={!open}>
            {status}
          </div>
          <button
            type="button"
            className={styles.tab}
            aria-expanded={open}
            title={open ? 'Fold down' : 'Open'}
            onClick={() => setOpen(!open)}
          >
            <span className={`${styles.dot} ${styles[kaggle.stage] ?? ''}`} aria-hidden="true" />
            {kaggle.title}
            {kaggle.progress !== null && <span className={styles.percent}>{kaggle.progress}%</span>}
            <span className={styles.fold} aria-hidden="true">
              {open ? '▾' : '▴'}
            </span>
          </button>
        </aside>
      )}
    </KaggleHostContext.Provider>
  )
}
