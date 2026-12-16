import type { ReactNode } from 'react'
import { MAX_VARIANTS, MIN_VARIANTS } from '../../data/settings'
import Button from '../ui/Button'
import { MinusIcon, PlusIcon } from '../ui/PixelControlIcons'
import styles from './DrawButton.module.css'

type Props = {
  children: ReactNode
  onClick: () => void
  disabled: boolean
  title?: string
  /** With the "Choose how many pictures to draw" feature on: how many variants a draw makes, and `−` / `+` to change it */
  variants?: { value: number; onChange: (value: number) => void; locked: boolean }
}

/** The draw button. With a count, a `−` and a `+` sit to the right of its text, inside the same frame. */
export default function DrawButton({ children, onClick, disabled, title, variants }: Props) {
  if (!variants) {
    return (
      <Button variant="primary" disabled={disabled} title={title} onClick={onClick}>
        {children}
      </Button>
    )
  }
  const { value, onChange, locked } = variants
  return (
    <span className={styles.group}>
      <button type="button" className={styles.main} disabled={disabled} title={title} onClick={onClick}>
        {children}
      </button>
      <button
        type="button"
        className={styles.step}
        aria-label="Fewer variants"
        title="Fewer variants"
        disabled={locked || value <= MIN_VARIANTS}
        onClick={() => onChange(value - 1)}
      >
        <MinusIcon />
      </button>
      <button
        type="button"
        className={styles.step}
        aria-label="More variants"
        title="More variants"
        disabled={locked || value >= MAX_VARIANTS}
        onClick={() => onChange(value + 1)}
      >
        <PlusIcon />
      </button>
    </span>
  )
}
