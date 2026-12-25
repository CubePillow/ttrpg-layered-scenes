import { useEffect, useRef, useState } from 'react'
import PixelScene from '../components/pixel-scene/PixelScene'
import { ActSteps, Button, Eyebrow, GuideHint, MusicToggle, Panel, SectionTitle, SettingsMenu } from '../components/ui'
import { GUIDANCE } from '../data/guidance'
import { roman } from '../data/roman'
import { generateImage, pixelize, randomSeed } from '../api/images'
import { pictureData, storePicture } from '../api/pictures'
import { actStart, loadSave, storeSave, type Save } from '../data/saves'
import { keepPicked } from '../data/picked'
import { BASE_LOOK, promptFor, promptFromSummary } from '../data/scenePrompt'
import { actPieces, isStale, promptOfAct, summarizeAct, withSummary } from '../data/aiPrompt'
import { useTakingLong } from '../data/useTakingLong'
import AiSummary from '../components/draw/AiSummary'
import DrawButton from '../components/draw/DrawButton'
import { clampVariants, settingsOf, variantsToDraw, withSettings, type Settings } from '../data/settings'
import { editStory, splitStory, storyText } from '../data/story'
import HeroLooks from '../components/heroes/HeroLooks'
import { heroClass } from '../data/heroes'
import { assetPieces, forText, hasSceneLeft, library, NO_PEOPLE, withoutAssets, type Asset } from '../data/assets'
import styles from './DrawPage.module.css'

/** SDXL-Turbo reads about 75 tokens, a little over 50 words; the rest of a longer prompt is cut off */
const PROMPT_WORDS = 55

/** Cards per row: 1, 2 and 3 in one row, 4 as two by two, 5 as three over two */
const columnsFor = (count: number) => (count <= 3 ? Math.max(1, count) : count === 4 ? 2 : 3)

const saveId = () => new URLSearchParams(window.location.search).get('save')
const wordCount = (text: string) => text.split(/\s+/).filter(Boolean).length

/** `image` is the plain picture the model drew, which is what gets split; `pixel` is how a pixel-art story shows it */
type Candidate = { seed: number; image: string | null; pixel?: string; prompt?: string }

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
  /** Whether the newest changes are on the backend yet, for the Saved button */
  const [kept, setKept] = useState<'saved' | 'saving' | 'failed'>('saved')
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
  /**
   * Assets the act names (a hero, a kept cat) are not drawn again: the scene is drawn without them and they are put
   * in from the assets on the layers page, as they look there. A player can click one to have it drawn anyway.
   */
  // Use asset or Draw new, as chosen; by default a kept asset is used and an imported one is drawn new
  const [useChoice, setUseChoice] = useState<Record<string, boolean>>({})
  const uses = (a: Asset) => useChoice[a.id] ?? !a.imported
  const named = forText(library(save), actText)
    .filter((a) => a.mentioned)
    .map((a) => a.asset)
  const leftOut = named.filter(uses)
  const painted = (text: string) => withoutAssets(text, leftOut)
  const paintExtras = leftOut.some((a) => a.kind === 'hero') ? [...extras, NO_PEOPLE] : extras
  /** Every word the painter would read comes from the assets: there is no scene left to draw */
  const readText = source === 'ai' ? (summary?.text ?? '') : actText
  const nothingLeft = leftOut.length > 0 && readText.trim() !== '' && !hasSceneLeft(painted(readText))
  /** The prompt the painter gets; null while the AI summary is chosen but not made yet */
  const prompt =
    source === 'ai'
      ? summary?.text.trim()
        ? promptFromSummary(painted(summary.text), paintExtras)
        : null
      : promptFor(painted(actText), paintExtras)

  /** The newest save, with every change in it, and the timer that keeps it on the backend */
  const latest = useRef<Save | null>(null)
  const keepTimer = useRef<number | undefined>(undefined)

  useEffect(() => {
    if (!id) return
    loadSave(id).then((loaded) => {
      if (!loaded) return setMissing(true)
      // This is where the story was left, for Load story
      const here =
        loaded.play && loaded.play.stage !== 'draw'
          ? { ...loaded, play: { ...loaded.play, stage: 'draw' as const } }
          : loaded
      if (here !== loaded) storeSave(id, here).catch(() => undefined)
      latest.current = here
      setSave(here)
      setActText(storyText(loaded.play?.story ?? []).slice(actStart(loaded.play, loaded.play?.act ?? 1)))
      const made = promptOfAct(loaded)
      setSource(made && !made.selected ? 'text' : 'ai')
      // The pictures already drawn for this act come back, so going back here does not mean drawing again
      const drawn = loaded.play?.drawn
      if (drawn && drawn.act === (loaded.play?.act ?? 1) && drawn.pictures.length > 0) {
        const pixelLook = loaded.setup.style === 'pixel'
        setCandidates(drawn.pictures.map((p) => ({ seed: p.seed, image: null, prompt: p.prompt })))
        drawn.pictures.forEach((p, i) => {
          pictureData(p.pictureId)
            .then(async (image) => {
              const pixel = pixelLook ? (await pixelize([{ name: 'scene', image }])).layers[0].image : undefined
              setCandidates((all) => all.map((c, j) => (j === i ? { ...c, image, pixel } : c)))
            })
            .catch(() => setCandidates((all) => all.filter((_, j) => j !== i || all[j].image)))
        })
      }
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
    setKept('saving')
    keepTimer.current = window.setTimeout(() => {
      storeSave(id, next)
        .then(() => setKept((now) => (latest.current === next ? 'saved' : now)))
        .catch(() => {
          setKept('failed')
          setError('The changes could not be kept. Is the backend running?')
        })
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

  /** Adds an asset to what the painter reads: the edited summary, or the act's text */
  const addToPrompt = (asset: Asset) => {
    if (drawing) return
    const words = promptWords(asset)
    // With no summary made yet, the words go into the act's text, which the summary is made from
    if (source === 'ai' && summary) {
      const now = summary?.text.trim() ?? ''
      editSummary(now ? `${now.replace(/[.,;\s]+$/, '')}, ${words}` : words)
    } else {
      const now = actText.trimEnd()
      changeText(now ? `${now} ${words.charAt(0).toUpperCase()}${words.slice(1)}.` : `${words}.`)
    }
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
    if (!text || !actText.trim() || drawing || nothingLeft) return
    const first = randomSeed()
    const n = variants
    setError(null)
    setDrawing(true)
    setCandidates(Array.from({ length: n }, (_, i) => ({ seed: first + i, image: null, prompt: text })))
    const act = latest.current?.play?.act ?? 1
    const keep = (pictures: { seed: number; pictureId: string; prompt: string }[]) =>
      update(
        (current) => (current.play ? { ...current, play: { ...current.play, drawn: { act, pictures } } } : current),
        0,
      )
    const kept: { seed: number; pictureId: string; prompt: string }[] = []
    keep(kept)
    // The GPU takes one request at a time, so the versions come one after another
    for (let i = 0; i < n; i++) {
      try {
        const image = await generateImage(text, first + i)
        // A pixel-art story gets the pixel version straight away; the plain picture is kept for splitting
        const pixel = pixelStyle ? (await pixelize([{ name: 'scene', image }])).layers[0].image : undefined
        setCandidates((all) => all.map((c, j) => (j === i ? { ...c, image, pixel } : c)))
        // Kept on the backend as it comes, so the versions are still here after going to the layers and back
        if (id) {
          storePicture(id, image)
            .then((pictureId) => {
              kept.push({ seed: first + i, pictureId, prompt: text })
              keep([...kept].sort((a, b) => a.seed - b.seed))
            })
            .catch(() => undefined)
        }
      } catch (failure) {
        setError((failure as Error).message)
        setCandidates((all) => all.slice(0, i))
        break
      }
    }
    setDrawing(false)
  }

  /** Picking a version opens the layers page with it */
  const pick = async (c: Candidate) => {
    const drawnFrom = c.prompt ?? prompt
    if (!id || !c.image || !drawnFrom) return
    const assets = leftOut.map((a) => ({ id: a.id, pictureId: a.pictureId }))
    if (!keepPicked(id, { image: c.image, pixel: c.pixel, prompt: drawnFrom, seed: c.seed, assets })) {
      return setError('The picture could not be kept in this browser tab. Try again.')
    }
    // Kept in the save too, so the Split step opens with it from Load story or the steps
    const current = latest.current
    const act = current?.play?.act ?? 1
    const pictureId = current?.play?.drawn?.pictures.find((p) => p.seed === c.seed)?.pictureId
    if (current?.play && pictureId) {
      window.clearTimeout(keepTimer.current)
      const next = {
        ...current,
        play: {
          ...current.play,
          stage: 'split' as const,
          picked: { act, seed: c.seed, prompt: drawnFrom, pictureId, assets },
        },
      }
      latest.current = next
      await storeSave(id, next).catch(() => undefined)
    }
    window.location.assign(`/layers?save=${encodeURIComponent(id)}`)
  }

  const words = wordCount(prompt ?? '')
  /** The words that describe the scene, without the locked look the prompt starts with */
  const sceneWords = Math.max(0, words - wordCount(BASE_LOOK))
  const storyLink = id ? `/story?save=${encodeURIComponent(id)}` : '/saves'

  return (
    <div className={styles.page}>
      <PixelScene highlight={null} className={styles.scene} />
      <div className={styles.shade} />
      <main className={styles.content}>
        <div className={styles.topBar}>
          <ActSteps current={1} save={save} saveId={id} />
          <div className={styles.topActions}>
            {save && (
              <Button onClick={() => update((current) => current, 0)} disabled={kept === 'saving'} role="status">
                {{ saved: 'Saved ✓', saving: 'Saving…', failed: 'Not saved' }[kept]}
              </Button>
            )}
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
                {nothingLeft && (source === 'text' || summary?.text.trim()) && (
                  <p className={styles.nothingLeft} role="status">
                    Nothing new to draw. Write something new for the scene (e.g. "a big tree"), or pick Draw new.
                  </p>
                )}
                {leftOut.length > 0 && (source === 'text' || summary?.text.trim()) && (
                  <p className={styles.reads} aria-label="What the painter reads">
                    <span className={styles.small}>Painter reads: </span>
                    {assetPieces(source === 'ai' ? (summary?.text ?? '') : actText, leftOut).map((p, i) =>
                      p.out ? (
                        <s key={i} className={styles.gone} title="Not drawn: added from the assets">
                          {p.text}
                        </s>
                      ) : (
                        <span key={i}>{p.text}</span>
                      ),
                    )}
                  </p>
                )}
                {named.length > 0 && (
                  <div className={styles.leftOut}>
                    <span className={styles.small}>From assets:</span>
                    {named.map((a) => {
                      const use = uses(a)
                      const pick = (next: boolean) => setUseChoice((now) => ({ ...now, [a.id]: next }))
                      return (
                        <span key={a.id} className={styles.choice} role="radiogroup" aria-label={a.name}>
                          <strong>{a.name}</strong>
                          <button
                            type="button"
                            role="radio"
                            aria-checked={use}
                            disabled={drawing}
                            title="Not drawn here: added from the assets on the layers page"
                            onClick={() => pick(true)}
                          >
                            Use asset
                          </button>
                          <button
                            type="button"
                            role="radio"
                            aria-checked={!use}
                            disabled={drawing}
                            title="Drawn new, as part of this scene"
                            onClick={() => pick(false)}
                          >
                            Draw new
                          </button>
                        </span>
                      )
                    })}
                  </div>
                )}
                {prompt && (
                  <div className={styles.promptFoot}>
                    <span className={words > PROMPT_WORDS ? styles.tooLong : undefined}>
                      {sceneWords} {sceneWords === 1 ? 'word' : 'words'} for the scene · {words} of about {PROMPT_WORDS}{' '}
                      with the look
                      {words > PROMPT_WORDS && ' · the rest is not read'}
                    </span>
                  </div>
                )}
              </div>

              <div className={styles.actions}>
                <Button href={storyLink}>Back</Button>
                <DrawButton
                  disabled={!prompt || !actText.trim() || drawing || summarizing || nothingLeft}
                  title={
                    nothingLeft
                      ? 'Only assets are named: write something new for the scene, or pick Draw new'
                      : prompt
                        ? undefined
                        : 'Summarize with AI first, or draw from the act text'
                  }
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
                        <button
                          type="button"
                          className={styles.candidate}
                          onClick={() => void pick(c)}
                          title="Use this one"
                        >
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
        {/* Hero looks keep drawing here too, so a page change after the style step does not stop them */}
        {saveId() && save && (
          <HeroLooks
            saveId={saveId()!}
            save={save}
            onChange={setSave}
            actText={actText}
            useHint="Drag into the prompt, or click to add it."
            onUse={addToPrompt}
            textOf={promptWords}
          />
        )}
      </main>
    </div>
  )
}

/** How the painter is told about an asset: a hero with their class, so the look comes close to theirs */
const promptWords = (asset: Asset) =>
  asset.hero ? `${asset.name} the ${heroClass(asset.hero).name.toLowerCase()}` : `a ${asset.name}`
