import { useEffect, useRef, useState } from 'react'
import PixelScene from '../components/pixel-scene/PixelScene'
import { ActSteps, Button, Eyebrow, GuideHint, MusicToggle, Panel, SectionTitle, SettingsMenu } from '../components/ui'
import { GUIDANCE } from '../data/guidance'
import { roman } from '../data/roman'
import { generateImage, pixelize, randomSeed } from '../api/images'
import { actStart, loadSave, storeSave, type Save } from '../data/saves'
import { keepPicked } from '../data/picked'
import { BASE_LOOK, promptFor, promptFromSummary } from '../data/scenePrompt'
import { actPieces, isStale, promptOfAct, summarizeAct, withSummary } from '../data/aiPrompt'
import { useTakingLong } from '../data/useTakingLong'
import AiSummary from '../components/draw/AiSummary'
import DrawButton from '../components/draw/DrawButton'
import { clampVariants, settingsOf, variantsToDraw, withSettings, type Settings } from '../data/settings'
import { editStory, splitStory, storyText } from '../data/story'
import styles from './DrawPage.module.css'

/** SDXL-Turbo reads about 75 tokens, a little over 50 words; the rest of a longer prompt is cut off */
const PROMPT_WORDS = 55

/** Cards per row: 1, 2 and 3 in one row, 4 as two by two, 5 as three over two */
const columnsFor = (count: number) => (count <= 3 ? Math.max(1, count) : count === 4 ? 2 : 3)

const saveId = () => new URLSearchParams(window.location.search).get('save')
const wordCount = (text: string) => text.split(/\s+/).filter(Boolean).length

/** `image` is the plain picture the model drew, which is what gets split; `pixel` is how a pixel-art story shows it */
type Candidate = { seed: number; image: string | null; pixel?: string }

/** What the painter reads after the fixed look: the AI's summary of the act, or the act's own text */
type Source = 'ai' | 'text'

/**
 * Drawing the act: the players choose what the painter reads, the AI's summary of the act or the act's own text,
 * and can change either right here. Then the variants (three, unless the table chose another number in the
 * settings) are drawn from consecutive seeds, like the prototype, to pick one from.
 */
export default function DrawPage() {
  const id = saveId()
  const [save, setSave] = useState<Save | null>(null)
  const [missing, setMissing] = useState(!id)
  /** The act's own text: the same words as on the story page, so a change here changes the story too */
  const [actText, setActText] = useState('')
  const [candidates, setCandidates] = useState<Candidate[]>([])
  const [drawing, setDrawing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** What is drawn. A new act starts on the AI summary, so the table summarizes first; the text is one click away */
  const [source, setSource] = useState<Source>('ai')
  const [summarizing, setSummarizing] = useState(false)
  const [summaryError, setSummaryError] = useState<string | null>(null)
  const takingLong = useTakingLong(summarizing)
  const busy = useRef(false)

  const pixelStyle = save?.setup.style === 'pixel'
  const settings = settingsOf(save)
  /** How many variants the next draw makes */
  const variants = variantsToDraw(settings)
  const act = save?.play?.act ?? 1
  const start = save ? actStart(save.play, act) : 0
  /** Repaints already made on this act's layers; they stay in the prompt */
  const extras =
    save?.play?.acts
      ?.find((a) => a.number === act)
      ?.layers.flatMap((l) => [
        ...(l.edits ?? []).map((e) => `${l.name}: ${e}`),
        ...(l.removed ?? []).map((name) => `${name}: removed`),
      ]) ?? []
  const summary = save ? promptOfAct(save) : null
  /** The prompt the painter gets; null while the AI summary is chosen but not made yet */
  const prompt =
    source === 'ai'
      ? summary?.text.trim()
        ? promptFromSummary(summary.text, extras)
        : null
      : promptFor(actText, extras)

  /** The newest save, with every change in it, and the timer that keeps it on the backend */
  const latest = useRef<Save | null>(null)
  const keepTimer = useRef<number | undefined>(undefined)

  useEffect(() => {
    if (!id) return
    loadSave(id).then((loaded) => {
      if (!loaded) return setMissing(true)
      latest.current = loaded
      setSave(loaded)
      setActText(storyText(loaded.play?.story ?? []).slice(actStart(loaded.play, loaded.play?.act ?? 1)))
      const made = promptOfAct(loaded)
      setSource(made && !made.selected ? 'text' : 'ai')
    })
  }, [id])

  /**
   * Every change goes into the newest save at once and is kept a moment after the last one, so a change to the
   * act's text and one to the summary never overwrite each other.
   */
  const update = (change: (current: Save) => Save, delay = 600) => {
    if (!id || !latest.current) return
    const next = change(latest.current)
    latest.current = next
    setSave(next)
    window.clearTimeout(keepTimer.current)
    keepTimer.current = window.setTimeout(() => {
      storeSave(id, next).catch(() => setError('The changes could not be kept. Is the backend running?'))
    }, delay)
  }

  /** The table's settings are kept with the story, at once */
  const changeSettings = (next: Settings) => update((current) => withSettings(current, next), 0)

  /** The act's text, changed here: the story changes too */
  const changeText = (text: string) => {
    setActText(text)
    update((current) => {
      const play = current.play ?? {}
      const { earlier, current: inAct } = splitStory(play.story ?? [], start)
      // New words count for whoever wrote last in this act
      const writer = inAct.at(-1)?.heroId ?? current.setup.party[0]?.id ?? ''
      const story = [...earlier, ...editStory(inAct, text, writer)]
      return {
        ...current,
        play: {
          ...play,
          story,
          draft: undefined,
          acts: play.acts?.map((a) => (a.number === act ? { ...a, to: storyText(story).length } : a)),
        },
      }
    })
  }

  /** Chooses what the painter reads. Both versions are kept, so the players can switch back and forth */
  const choose = (next: Source) => {
    setSource(next)
    update((current) => {
      const made = promptOfAct(current)
      return made ? withSummary(current, { ...made, selected: next === 'ai' }) : current
    }, 0)
  }

  /** Asks the AI for a summary of the act as it is now, one request at a time */
  const summarize = async () => {
    if (!latest.current || busy.current) return
    busy.current = true
    setSummarizing(true)
    setSummaryError(null)
    try {
      const made = await summarizeAct(latest.current)
      update((current) => withSummary(current, made), 0)
      setSource('ai')
    } catch (failure) {
      setSummaryError(failure instanceof Error ? failure.message : 'The AI summary failed. Please try again.')
    } finally {
      busy.current = false
      setSummarizing(false)
    }
  }

  /** The players' own changes to the summary */
  const editSummary = (text: string) =>
    update((current) => {
      const made = promptOfAct(current)
      return made ? withSummary(current, { ...made, text, selected: true }) : current
    })

  const draw = async () => {
    const text = prompt
    if (!text || !actText.trim() || drawing) return
    const first = randomSeed()
    const n = variants
    setError(null)
    setDrawing(true)
    setCandidates(Array.from({ length: n }, (_, i) => ({ seed: first + i, image: null })))
    // The GPU takes one request at a time, so the versions come one after another
    for (let i = 0; i < n; i++) {
      try {
        const image = await generateImage(text, first + i)
        // A pixel-art story gets the pixel version straight away; the plain picture is kept for splitting
        const pixel = pixelStyle ? (await pixelize([{ name: 'scene', image }])).layers[0].image : undefined
        setCandidates((all) => all.map((c, j) => (j === i ? { ...c, image, pixel } : c)))
      } catch (failure) {
        setError((failure as Error).message)
        setCandidates((all) => all.slice(0, i))
        break
      }
    }
    setDrawing(false)
  }

  /** Picking a version opens the layers page with it */
  const pick = (c: Candidate) => {
    if (!id || !c.image || !prompt) return
    if (!keepPicked(id, { image: c.image, pixel: c.pixel, prompt, seed: c.seed })) {
      return setError('The picture could not be kept in this browser tab. Try again.')
    }
    window.location.assign(`/layers?save=${encodeURIComponent(id)}`)
  }

  const words = wordCount(prompt ?? '')
  const storyLink = id ? `/story?save=${encodeURIComponent(id)}` : '/saves'

  return (
    <div className={styles.page}>
      <PixelScene highlight={null} className={styles.scene} />
      <div className={styles.shade} />
      <main className={styles.content}>
        <div className={styles.topBar}>
          <ActSteps current={1} />
          <div className={styles.topActions}>
            <Button href="/">Home</Button>
            <MusicToggle />
            {save && <SettingsMenu settings={settings} onChange={changeSettings} />}
          </div>
        </div>
        <Panel className={styles.panel}>
          {missing ? (
            <>
              <p>This story could not be found.</p>
              <Button href="/saves">Load story</Button>
            </>
          ) : !save ? (
            <p>Loading the story…</p>
          ) : (
            <>
              <header className={styles.header}>
                <div>
                  <Eyebrow>Act {roman(save.play?.act ?? 1)}</Eyebrow>
                  <SectionTitle className={styles.title}>{save.setup.title}</SectionTitle>
                </div>
              </header>
              <GuideHint>
                {drawing
                  ? GUIDANCE.draw.drawing
                  : candidates.some((c) => c.image)
                    ? GUIDANCE.draw.choose
                    : GUIDANCE.draw.ready}
              </GuideHint>

              <div className={styles.scroll}>
                <span className={styles.label}>
                  ✦ What the painter will draw <small>prompt for SDXL-Turbo</small>
                </span>
                <p className={styles.fixed} title="The look every picture is drawn in; it splits cleanly into layers">
                  <span aria-hidden="true">🔒</span> {BASE_LOOK}
                </p>
                <div className={styles.sources} role="radiogroup" aria-label="Draw from">
                  <span className={styles.sourcesLabel}>then draw from</span>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={source === 'ai'}
                    className={styles.source}
                    disabled={drawing}
                    onClick={() => choose('ai')}
                  >
                    ✦ AI summary
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={source === 'text'}
                    className={styles.source}
                    disabled={drawing}
                    onClick={() => choose('text')}
                  >
                    Act {roman(act)}&apos;s text
                  </button>
                </div>
                {source === 'ai' ? (
                  <AiSummary
                    summary={summary}
                    party={save.setup.party}
                    stale={summary !== null && isStale(summary, actPieces(save).current)}
                    summarizing={summarizing}
                    takingLong={takingLong}
                    error={summaryError}
                    locked={drawing}
                    onSummarize={summarize}
                    onEdit={editSummary}
                  />
                ) : (
                  <>
                    <label htmlFor="act-text" className={styles.small}>
                      Act {roman(act)}&apos;s text. Changing it here changes the story too.
                    </label>
                    <textarea
                      id="act-text"
                      className={styles.prompt}
                      value={actText}
                      rows={4}
                      maxLength={4000}
                      disabled={drawing}
                      onChange={(e) => changeText(e.target.value)}
                    />
                  </>
                )}
                {extras.length > 0 && <p className={styles.small}>Repaints, added at the end: {extras.join(', ')}</p>}
                {prompt && (
                  <div className={styles.promptFoot}>
                    <span className={words > PROMPT_WORDS ? styles.tooLong : undefined}>
                      {words} words in all
                      {words > PROMPT_WORDS && ` · the model only reads about the first ${PROMPT_WORDS}`}
                    </span>
                  </div>
                )}
              </div>

              <div className={styles.actions}>
                <Button href={storyLink}>Back</Button>
                <DrawButton
                  disabled={!prompt || !actText.trim() || drawing || summarizing}
                  title={prompt ? undefined : 'Summarize with AI first, or draw from the act text'}
                  onClick={draw}
                  variants={
                    settings.flags.variantCount
                      ? {
                          value: variants,
                          locked: drawing,
                          onChange: (value) => changeSettings({ ...settings, variants: clampVariants(value) }),
                        }
                      : undefined
                  }
                >
                  <span className={drawing ? styles.rolling : undefined} aria-hidden="true">
                    🎲
                  </span>{' '}
                  {drawing
                    ? 'Drawing…'
                    : candidates.length
                      ? `Draw ${variants} again`
                      : `Draw ${variants} ${variants === 1 ? 'variant' : 'variants'}`}
                </DrawButton>
              </div>

              {error && (
                <p className={styles.error} role="alert">
                  {error}
                </p>
              )}

              {candidates.length > 0 && <p className={styles.choose}>Choose the picture for this act</p>}
              {candidates.length > 0 && (
                <div
                  className={styles.candidates}
                  aria-label="Pick a variant"
                  style={{ ['--columns' as string]: columnsFor(candidates.length) }}
                >
                  {candidates.map((c, i) => (
                    <figure key={c.seed} className={styles.figure}>
                      <span className={styles.banner}>{roman(i + 1)}</span>
                      {c.image ? (
                        <button type="button" className={styles.candidate} onClick={() => pick(c)} title="Use this one">
                          {c.pixel ? (
                            <img src={c.pixel} alt={`Variant ${i + 1}, pixel art`} className={styles.pixel} />
                          ) : (
                            <img src={c.image} alt={`Variant ${i + 1}`} />
                          )}
                        </button>
                      ) : (
                        <div className={styles.waiting}>
                          {drawing && (
                            <>
                              <span className={styles.die} aria-hidden="true">
                                🎲
                              </span>
                              Drawing {i + 1} of {candidates.length}…
                            </>
                          )}
                        </div>
                      )}
                      <figcaption>seed {c.seed}</figcaption>
                    </figure>
                  ))}
                </div>
              )}
            </>
          )}
        </Panel>
      </main>
    </div>
  )
}
