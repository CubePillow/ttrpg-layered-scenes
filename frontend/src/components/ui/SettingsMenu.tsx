import { useEffect, useRef, useState } from 'react'
import { FEATURES } from '../../data/features'
import type { Settings } from '../../data/settings'
import Button from './Button'
import { SlidersIcon } from './PixelControlIcons'
import styles from './SettingsMenu.module.css'

type Props = {
  settings: Settings
  onChange: (settings: Settings) => void
}

/** The table's settings, kept with the story: a gear in the top bar that opens one switch per optional feature. */
export default function SettingsMenu({ settings, onChange }: Props) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    const escape = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  return (
    <span ref={root} className={styles.root}>
      <Button
        className={styles.gear}
        aria-expanded={open}
        aria-haspopup="true"
        title="Table settings"
        onClick={() => setOpen(!open)}
      >
        <SlidersIcon />
        <span className={styles.sr}>Table settings</span>
      </Button>
      {open && (
        <div className={styles.menu} role="group" aria-label="Table settings">
          {FEATURES.map((feature) => {
            const on = settings.flags[feature.key]
            return (
              <button
                key={feature.key}
                type="button"
                role="switch"
                aria-checked={on}
                title={feature.tip}
                className={styles.row}
                onClick={() => onChange({ ...settings, flags: { ...settings.flags, [feature.key]: !on } })}
              >
                <span>{feature.label}</span>
                <span className={styles.switch} aria-hidden="true" />
              </button>
            )
          })}
        </div>
      )}
    </span>
  )
}
