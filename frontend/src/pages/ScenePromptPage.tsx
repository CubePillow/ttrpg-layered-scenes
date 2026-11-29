import { useEffect, useRef, useState, type CSSProperties } from 'react'
import HeroPortrait from '../components/party/HeroPortrait'
import { Button, SectionTitle } from '../components/ui'
import { goTo } from '../data/navigate'
import { loadSave, storeSave, type Save } from '../data/saves'
import {
  actPieces,
  byPlayer,
  chooseAlternative,
  currentAct,
  drawPage,
  isEdited,
  isStale,
  openConflicts,
  promptOfAct,
  storyPage,
  summarizeAct,
  type ScenePrompt,
} from '../data/aiPrompt'
import { roman } from '../data/roman'
import { BUSY_HINT, useTakingLong } from '../data/useTakingLong'
import { Frame, SparkIcon } from './StoryPage'
import storyStyles from './StoryPage.module.css'
import styles from './ScenePromptPage.module.css'

type SaveState = 'saved' | 'saving' | 'failed'

/** Asks before something would throw away work: the players' edits, or disagreements still open */
type Asking = null | 'regenerate' | 'confirm'

const saveId = () => new URLSearchParams(window.location.search).get('save')

/**
 * The prompt the AI made from everyone's contributions. The players read what each of them wrote,
 * edit the prompt freely, settle disagreements, and confirm it for the picture. Edits save on their own.
 */
export default function ScenePromptPage() {
  const [id] = useState(saveId)
  const [save, setSave] = useState<Save | null>(null)
  const [missing, setMissing] = useState(!id)
  const [prompt, setPrompt] = useState<ScenePrompt | null>(null)
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [asking, setAsking] = useState<Asking>(null)
  const [working, setWorking] = useState<null | 'regenerating' | 'confirming'>(null)
  const [error, setError] = useState<string | null>(null)
  const takingLong = useTakingLong(working === 'regenerating')
  const busy = useRef(false)
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => {
    if (!id) return
    loadSave(id).then((loaded) => {
      if (!loaded) return setMissing(true)
      setSave(loaded)
      setPrompt(promptOfAct(loaded))
    })
  }, [id])

  const withPrompt = (base: Save, next: ScenePrompt): Save => ({
    ...base,
    phase: 'playing',
    play: { ...base.play, scenePrompt: next },
  })

  /** Saves a moment after the last change, so typing does not send a save per key. */
  const keep = (next: ScenePrompt, delay = 600) => {
    if (!save || !id) return
    setSaveState('saving')
    window.clearTimeout(timer.current)
    const saveTo = id
    timer.current = window.setTimeout(async () => {
      try {
        await storeSave(saveTo, withPrompt(save, next))
        setSaveState('saved')
      } catch {
        setSaveState('failed')
      }
    }, delay)
  }

  const edit = (text: string) => {
    if (!prompt) return
    const next = { ...prompt, text, confirmed: false } // A changed prompt is confirmed again before use
    setPrompt(next)
    keep(next)
    setAsking(null)
  }

  const regenerate = async () => {
    if (!save || !id || busy.current) return
    if (prompt && isEdited(prompt) && asking !== 'regenerate') return setAsking('regenerate')
    busy.current = true
    setAsking(null)
    setError(null)
    setWorking('regenerating')
    try {
      const next = await summarizeAct(save)
      window.clearTimeout(timer.current)
      await storeSave(id, withPrompt(save, next))
      setPrompt(next)
      setSaveState('saved')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The AI summary failed. Please try again.')
    } finally {
      busy.current = false
      setWorking(null)
    }
  }

  const confirm = async () => {
    if (!save || !prompt || !id || busy.current || !prompt.text.trim()) return
    if (openConflicts(prompt).length && asking !== 'confirm') return setAsking('confirm')
    busy.current = true
    setAsking(null)
    setError(null)
    setWorking('confirming')
    window.clearTimeout(timer.current) // This save holds the newest edits
    try {
      await storeSave(id, withPrompt(save, { ...prompt, text: prompt.text.trim(), confirmed: true }))
      goTo(drawPage(id)) // On to drawing the act from this prompt
    } catch {
      setError('The prompt could not be saved. Please try again.')
      busy.current = false
      setWorking(null)
    }
  }

  if (missing) {
    return (
      <Frame>
        <p>This story could not be found.</p>
        <Button href="/saves">Load story</Button>
      </Frame>
    )
  }
  if (!save) return <Frame>Loading the prompt…</Frame>
  if (!prompt) {
    return (
      <Frame>
        <p>There is no AI prompt for this act yet.</p>
        <Button href={storyPage(id!)}>Back to the story</Button>
      </Frame>
    )
  }

  const { party } = save.setup
  const heroOf = (heroId: string) => party.find((h) => h.id === heroId)
  const contributions = byPlayer(prompt.source, party)
  const stale = isStale(prompt, actPieces(save).current)
  const open = openConflicts(prompt)
  const words = prompt.text.trim() ? prompt.text.trim().split(/\s+/).length : 0
  const act = currentAct(save)

  return (
    <Frame
      actions={
        <Button onClick={() => keep(prompt, 0)} disabled={saveState === 'saving'} role="status">
          {{ saved: 'Saved ✓', saving: 'Saving…', failed: 'Not saved' }[saveState]}
        </Button>
      }
    >
      <div className={storyStyles.titleRow}>
        <SectionTitle className={storyStyles.title}>{save.setup.title}</SectionTitle>
        <span className={storyStyles.actTag}>Act {roman(act)} · AI prompt</span>
      </div>

      <section className={styles.section} aria-labelledby="contributions">
        <span id="contributions" className={storyStyles.label}>
          What everyone wrote in act {roman(act)}
        </span>
        <ul className={styles.contributions}>
          {contributions.map(({ hero, text }) => (
            <li key={hero.id} className={styles.contribution} style={{ '--hero': hero.color } as CSSProperties}>
              <HeroPortrait classId={hero.classId} color={hero.color} scale={2} label={hero.name} />
              <div>
                <strong className={styles.name}>{hero.name}</strong>
                <p className={styles.said}>{text}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {stale && (
        <p className={storyStyles.hint} role="status">
          The act's text changed after this prompt was made. Regenerate to include the new text.
        </p>
      )}

      {prompt.conflicts.length > 0 && (
        <section className={styles.conflicts} aria-label="Disagreements">
          <span className={storyStyles.label}>The players disagree. Choose a version, or write your own in the prompt.</span>
          {prompt.conflicts.map((conflict, i) => {
            const isOpen = open.includes(conflict)
            return (
              <div key={i} className={styles.conflict} data-open={isOpen}>
                <span className={styles.topic}>
                  {conflict.topic}
                  {!isOpen && conflict.placeholder && ' ✓'}
                </span>
                <div className={styles.alternatives}>
                  {conflict.alternatives.map((alternative, j) => {
                    const heroes = alternative.player_ids.map(heroOf).filter((h) => h !== undefined)
                    return (
                      <button
                        key={j}
                        type="button"
                        className={styles.alternative}
                        style={{ '--hero': heroes[0]?.color ?? '#fff' } as CSSProperties}
                        disabled={!isOpen}
                        title={isOpen ? 'Put this version in the prompt' : undefined}
                        onClick={() => edit(chooseAlternative(prompt.text, conflict, alternative.text))}
                      >
                        {alternative.text}
                        {heroes.length > 0 && <span className={styles.who}>{heroes.map((h) => h.name).join(', ')}</span>}
                      </button>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </section>
      )}

      <section className={styles.section}>
        <label htmlFor="scene-prompt" className={storyStyles.label}>
          Prompt for the picture {isEdited(prompt) && <span className={styles.edited}>edited</span>}
        </label>
        <div className={styles.editor}>
          <textarea
            id="scene-prompt"
            className={styles.field}
            value={prompt.text}
            spellCheck
            onChange={(e) => edit(e.target.value)}
          />
          <span className={styles.total} title="The picture model reads about the first 75 words">
            {words} {words === 1 ? 'word' : 'words'}
          </span>
        </div>
      </section>

      {asking && (
        <div className={styles.ask} role="alertdialog" aria-label="Please confirm">
          <p>
            {asking === 'regenerate'
              ? 'Regenerating replaces your edited prompt with a new one from the AI.'
              : `${open.length === 1 ? 'A disagreement is' : `${open.length} disagreements are`} still open in the prompt. Use it anyway?`}
          </p>
          <div className={styles.buttons}>
            <Button variant="primary" onClick={asking === 'regenerate' ? regenerate : confirm}>
              {asking === 'regenerate' ? 'Replace my edits' : 'Use it anyway'}
            </Button>
            <Button onClick={() => setAsking(null)}>{asking === 'regenerate' ? 'Keep my edits' : 'Go back'}</Button>
          </div>
        </div>
      )}

      {takingLong && (
        <p className={storyStyles.hint} role="status">
          {BUSY_HINT}
        </p>
      )}

      {error && (
        <p className={`${storyStyles.hint} ${storyStyles.error}`} role="alert">
          {error}
        </p>
      )}

      <div className={storyStyles.drawRow}>
        <Button href={storyPage(id!)}>Back to the story</Button>
        <Button onClick={regenerate} disabled={working !== null} aria-busy={working === 'regenerating'}>
          <SparkIcon />
          {working === 'regenerating' ? 'Summarizing…' : 'Regenerate'}
        </Button>
        <Button
          variant="primary"
          onClick={confirm}
          disabled={working !== null || !prompt.text.trim()}
          aria-busy={working === 'confirming'}
        >
          {working === 'confirming' ? 'Saving…' : 'Use this prompt and draw ✓'}
        </Button>
      </div>
    </Frame>
  )
}
