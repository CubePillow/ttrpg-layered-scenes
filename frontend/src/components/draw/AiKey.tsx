import { useEffect, useState, type FormEvent } from 'react'
import { Button } from '../ui'
import { hasAiKey, saveAiKey } from '../../api/prompts'
import styles from './AiSummary.module.css'

type Props = {
  /** Shown even with a key, when the AI just refused it */
  refused: boolean
  /** A key was saved: the summary can be asked for at once */
  onSaved: () => void
}

/**
 * Each person's own Gemini key, typed once on their computer. It goes to their own backend, which keeps it in
 * backend/.env (never committed); it is not shown again and not sent anywhere but to Google.
 */
export default function AiKey({ refused, onSaved }: Props) {
  const [missing, setMissing] = useState(false)
  const [key, setKey] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    hasAiKey()
      .then((set) => setMissing(!set))
      .catch(() => setMissing(true))
  }, [])

  if (!missing && !refused) return null

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (!key.trim() || saving) return
    setSaving(true)
    setError(null)
    try {
      await saveAiKey(key.trim())
      setKey('')
      setMissing(false)
      onSaved()
    } catch (failure) {
      setError((failure as Error).message)
    }
    setSaving(false)
  }

  return (
    <form className={styles.keyBox} onSubmit={save}>
      <label htmlFor="ai-key" className={styles.small}>
        {refused ? 'Paste a new Gemini API key' : 'To use the AI summary, paste your own Gemini API key'} (free,{' '}
        <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">
          get one here
        </a>
        ). It stays on this computer.
      </label>
      <div className={styles.keyRow}>
        <input
          id="ai-key"
          className={styles.keyField}
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder="AIza…"
          value={key}
          maxLength={2000}
          onChange={(e) => setKey(e.target.value)}
        />
        <Button type="submit" disabled={!key.trim() || saving}>
          {saving ? 'Saving…' : 'Save key'}
        </Button>
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </form>
  )
}
