import { useState, type CSSProperties } from 'react'
import { Button } from '../ui'
import { byPlayer, chooseAlternative, isEdited, openConflicts, type ScenePrompt } from '../../data/aiPrompt'
import type { Hero } from '../../data/heroes'
import { BUSY_HINT } from '../../data/useTakingLong'
import AiKey from './AiKey'
import styles from './AiSummary.module.css'

type Props = {
  summary: ScenePrompt | null
  party: Hero[]
  /** The act's text changed after the summary was made */
  stale: boolean
  summarizing: boolean
  takingLong: boolean
  error: string | null
  /** While the painter is at work */
  locked: boolean
  onSummarize: () => void
  onEdit: (text: string) => void
}

/**
 * The AI summary of the act, on the drawing page: made with one click, edited right here like a shared document
 * (it saves by itself), with the players' disagreements to settle and a way back to the AI's own words.
 */
export default function AiSummary({
  summary,
  party,
  stale,
  summarizing,
  takingLong,
  error,
  locked,
  onSummarize,
  onEdit,
}: Props) {
  /** Asks before a new summary replaces the players' edits */
  const [asking, setAsking] = useState(false)
  const heroOf = (id: string) => party.find((h) => h.id === id)
  const status = (
    <>
      {summarizing && takingLong && (
        <p className={styles.note} role="status">
          {BUSY_HINT}
        </p>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <AiKey refused={Boolean(error && /API key/i.test(error))} onSaved={onSummarize} />
    </>
  )

  if (!summary) {
    return (
      <div className={styles.box}>
        <p className={styles.note}>
          The AI reads what everyone wrote in this act and turns it into one short prompt. You can change it before
          drawing.
        </p>
        <div>
          <Button variant="primary" onClick={onSummarize} disabled={summarizing || locked} aria-busy={summarizing}>
            {summarizing ? 'Summarizing…' : '✦ Summarize with AI'}
          </Button>
        </div>
        {status}
      </div>
    )
  }

  const edited = isEdited(summary)
  const open = openConflicts(summary)
  const again = () => {
    if (edited && !asking) return setAsking(true)
    setAsking(false)
    onSummarize()
  }

  return (
    <div className={styles.box}>
      {stale && (
        <p className={styles.warn} role="status">
          The act&apos;s text changed after this summary.{' '}
          <button type="button" className={styles.link} onClick={again} disabled={summarizing || locked}>
            Summarize again
          </button>{' '}
          to include it.
        </p>
      )}

      {open.length > 0 && (
        <div className={styles.conflicts} aria-label="Disagreements">
          {open.map((conflict, i) => (
            <div key={i} className={styles.conflict}>
              <span>Players disagree on {conflict.topic}. Choose one:</span>
              <span className={styles.choices}>
                {conflict.alternatives.map((alternative, j) => {
                  const heroes = alternative.player_ids.map(heroOf).filter((h) => h !== undefined)
                  return (
                    <button
                      key={j}
                      type="button"
                      className={styles.choice}
                      style={{ '--hero': heroes[0]?.color ?? '#6b4a24' } as CSSProperties}
                      disabled={locked}
                      onClick={() => onEdit(chooseAlternative(summary.text, conflict, alternative.text))}
                    >
                      {alternative.text}
                      {heroes.length > 0 && <small>{heroes.map((h) => h.name).join(', ')}</small>}
                    </button>
                  )
                })}
              </span>
            </div>
          ))}
        </div>
      )}

      <label htmlFor="ai-summary" className={styles.small}>
        The AI&apos;s summary. Change any word; it saves by itself.
        {edited && <span className={styles.edited}>edited</span>}
      </label>
      <textarea
        id="ai-summary"
        className={styles.field}
        value={summary.text}
        rows={4}
        maxLength={1500}
        spellCheck
        disabled={locked || summarizing}
        onChange={(e) => {
          setAsking(false)
          onEdit(e.target.value)
        }}
      />

      <div className={styles.tools}>
        {edited && (
          <button type="button" className={styles.link} onClick={() => onEdit(summary.generated)} disabled={locked}>
            ↺ Back to the AI&apos;s words
          </button>
        )}
        <button
          type="button"
          className={styles.link}
          onClick={again}
          disabled={summarizing || locked}
          aria-busy={summarizing}
        >
          {summarizing ? 'Summarizing…' : '✦ Summarize again'}
        </button>
      </div>

      {asking && (
        <div className={styles.ask} role="alertdialog" aria-label="Replace your edits?">
          <span>A new summary replaces your changes.</span>
          <button type="button" className={styles.link} onClick={again}>
            Replace them
          </button>
          <button type="button" className={styles.link} onClick={() => setAsking(false)}>
            Keep mine
          </button>
        </div>
      )}

      <details className={styles.source}>
        <summary>What everyone wrote</summary>
        <ul>
          {byPlayer(summary.source, party).map(({ hero, text }) => (
            <li key={hero.id} style={{ '--hero': hero.color } as CSSProperties}>
              <strong>{hero.name}</strong> {text}
            </li>
          ))}
        </ul>
      </details>
      {status}
    </div>
  )
}
