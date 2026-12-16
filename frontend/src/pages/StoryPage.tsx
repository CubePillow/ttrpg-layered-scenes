import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import HeroPortrait from '../components/party/HeroPortrait'
import PixelScene from '../components/pixel-scene/PixelScene'
import { ActSteps, Button, GuideHint, MusicToggle, Panel, SectionTitle } from '../components/ui'
import { canDictate, useDictation } from '../audio/useDictation'
import VoiceMeter from '../components/ui/VoiceMeter'
import { actStart, loadSave, storeSave, type Save, type ActState, type InputMode } from '../data/saves'
import { editStory, GROUP_AUTHOR, splitStory, storyText, wordsByHero, type StoryPiece } from '../data/story'
import { GUIDANCE } from '../data/guidance'
import { roman } from '../data/roman'
import styles from './StoryPage.module.css'

type SaveState = 'saved' | 'saving' | 'failed'

/** What the whole table said, in a neutral colour that is no hero's */
const GROUP_COLOR = '#d9d2c3'

const saveId = () => new URLSearchParams(window.location.search).get('save')

/**
 * The shared story: every player writes in one field, like a shared document.
 * Pick who is writing, and what they type shows in their hero's colour. Changes save on their own.
 *
 * "Whole table" mode is for a group at one device: the discussion is recorded, and what the browser hears is
 * written into the same box under the Group author, to be fixed by hand afterwards. The drawing page then asks
 * the AI to keep what the group agreed on.
 */
export default function StoryPage() {
  const id = useRef(saveId())
  const [save, setSave] = useState<Save | null>(null)
  const [missing, setMissing] = useState(false)
  const [gmDirection, setGmDirection] = useState('')
  /** The whole story, every act */
  const [story, setStory] = useState<StoryPiece[]>([])
  const [writer, setWriter] = useState<string | null>(null)
  const [mode, setMode] = useState<InputMode>('players')
  const group = mode === 'group'
  /** Who new text belongs to: the chosen hero, or the whole table */
  const author = group ? GROUP_AUTHOR : writer
  const [saveState, setSaveState] = useState<SaveState>('saved')
  /** The box holds only the act being written; earlier acts are shown apart, under "Story so far" */
  const { earlier, current: pieces } = splitStory(story, actStart(save?.play, save?.play?.act ?? 1))
  const mirror = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  /** Where the cursor is, so the writer's portrait can follow it */
  const [caret, setCaret] = useState(0)
  const [focused, setFocused] = useState(false)
  const [typing, setTyping] = useState(false)
  const typingTimer = useRef<number | undefined>(undefined)
  /** The portrait flag fades once the writer has been still for a moment */
  const [active, setActive] = useState(true)
  const activeTimer = useRef<number | undefined>(undefined)
  const wake = () => {
    setActive(true)
    window.clearTimeout(activeTimer.current)
    activeTimer.current = window.setTimeout(() => setActive(false), 1500)
  }
  const timer = useRef<number | undefined>(undefined)
  /** On the first line there is no room above the cursor, so the bubble goes below it instead */
  const marker = useRef<HTMLSpanElement>(null)
  const [below, setBelow] = useState(false)
  const [scrolled, setScrolled] = useState(0)
  useLayoutEffect(() => {
    if (!marker.current || !mirror.current) return
    setBelow(marker.current.offsetTop - mirror.current.scrollTop < 36)
  }, [caret, pieces, focused, writer, scrolled])

  useEffect(() => {
    if (!id.current) {
      setMissing(true)
      return
    }
    loadSave(id.current).then((loaded) => {
      if (!loaded) return setMissing(true)
      setSave(loaded)
      setGmDirection(loaded.play?.gmDirection ?? '')
      setStory(loaded.play?.story ?? [])
      setWriter(loaded.setup.party[0]?.id ?? null)
      setMode(loaded.play?.inputMode ?? 'players')
    })
  }, [])

  /** Saves a moment after the last change, so typing does not send a save per key. */
  const keep = (next: StoryPiece[], delay = 600, direction = gmDirection, inputMode = mode) => {
    if (!save || !id.current) return
    setSaveState('saving')
    window.clearTimeout(timer.current)
    const saveTo = id.current
    timer.current = window.setTimeout(async () => {
      try {
        await storeSave(saveTo, {
          ...save,
          phase: 'playing',
          play: {
            ...save.play,
            act: save.play?.act ?? 1,
            actState: save.play?.actState ?? 'writing',
            gmDirection: direction,
            inputMode,
            story: next,
          },
        })
        setSaveState('saved')
      } catch {
        setSaveState('failed')
      }
    }, delay)
  }

  const type = (text: string) => {
    if (!author) return
    const next = [...earlier, ...editStory(pieces, text, author)]
    setStory(next)
    keep(next)
    setTyping(true)
    window.clearTimeout(typingTimer.current)
    typingTimer.current = window.setTimeout(() => setTyping(false), 350)
    wake()
  }

  /** A spoken phrase from one player goes in where the cursor is. */
  const sayAtCursor = (text: string, phrase: string) => {
    const at = field.current?.selectionEnd ?? text.length
    const spaced = at > 0 && !/\s/.test(text[at - 1]) && /^\w/.test(phrase) ? ` ${phrase}` : phrase
    type(text.slice(0, at) + spaced + text.slice(at))
    setCaret(at + spaced.length) // The field may not have focus while speaking, so move the drawn cursor too
    requestAnimationFrame(() => field.current?.setSelectionRange(at + spaced.length, at + spaced.length))
  }

  /**
   * A spoken phrase goes in where the cursor is, from whoever is writing. The whole table's discussion goes
   * at the end instead, one phrase per line, so the transcript reads in the order it was said.
   */
  const dictation = useDictation(
    (phrase) => {
      if (!phrase) return
      const text = storyText(pieces)
      if (group) {
        const joined = text && !text.endsWith('\n') ? `${text}\n${phrase}` : text + phrase
        type(joined)
        setCaret(joined.length)
        return
      }
      sayAtCursor(text, phrase)
    },
    { keepGoing: group },
  )


  /** Each player on their own, or the whole table at once. Switching stops any recording. */
  const switchMode = (next: InputMode) => {
    if (next === mode) return
    if (dictation.listening) dictation.stop()
    setMode(next)
    keep(story, 0, gmDirection, next)
  }

  if (missing) {
    return (
      <Frame>
        <p>This story could not be found.</p>
        <Button href="/saves">Load story</Button>
      </Frame>
    )
  }
  if (!save) return <Frame>Loading the story…</Frame>

  const { party } = save.setup
  const color = (heroId: string) =>
    heroId === GROUP_AUTHOR ? GROUP_COLOR : (party.find((h) => h.id === heroId)?.color ?? 'inherit')
  const text = storyText(pieces)
  const counts = wordsByHero(pieces)
  const totalWords = Object.values(counts).reduce((sum, n) => sum + n, 0)
  const gmWordCount = gmDirection.trim() ? gmDirection.trim().split(/\s+/).length : 0

  /** The act being played; it moves on once drawing is built */
  const now: { number: number; state: ActState } = {
    number: save.play?.act ?? 1,
    state: save.play?.actState ?? 'writing',
  }

  /** Draws pieces in their writers' colours */
  const paint = (list: StoryPiece[], key: string) =>
    list.map((piece, i) => (
      <span key={`${key}${i}`} style={{ color: color(piece.heroId) }}>
        {piece.text}
      </span>
    ))

  /** The acts already drawn, each with its own part of the story, oldest first */
  const history = (save.play?.acts ?? [])
    .filter((a) => a.number < now.number)
    .sort((a, b) => a.number - b.number)
    .map((a) => ({ number: a.number, pieces: splitStory(splitStory(story, a.to).earlier, a.from).current }))

  /** Saves what is written right away, then opens the drawing page */
  const openDraw = async () => {
    if (!id.current) return
    window.clearTimeout(timer.current)
    setSaveState('saving')
    try {
      await storeSave(id.current, {
        ...save,
        phase: 'playing',
        play: {
          ...save.play,
          act: save.play?.act ?? 1,
          actState: save.play?.actState ?? 'writing',
          inputMode: mode,
          story,
        },
      })
    } catch {
      return setSaveState('failed')
    }
    window.location.href = `/draw?save=${encodeURIComponent(id.current)}`
  }

  const writing = group ? undefined : party.find((h) => h.id === writer)
  const groupWords = counts[GROUP_AUTHOR] ?? 0

  /** Our own cursor: a bar in the writer's colour with their portrait as a flag on top, like a shared document */
  const showCursor = writing !== undefined && (focused || dictation.listening)

  return (
    <Frame
      actions={
        <Button onClick={() => keep(story, 0)} disabled={saveState === 'saving'} role="status">
          {{ saved: 'Saved ✓', saving: 'Saving…', failed: 'Not saved' }[saveState]}
        </Button>
      }
    >
      <div className={styles.titleRow}>
        <SectionTitle className={styles.title}>{save.setup.title}</SectionTitle>
        <span className={styles.actTag} data-state={now.state}>
          Act {now.number} · {now.state === 'drawn' ? 'Drawn' : 'Writing'}
        </span>
      </div>
      <GuideHint>{text.trim() ? GUIDANCE.story.written : GUIDANCE.story.empty}</GuideHint>
      {history.length > 0 && (
        <details className={styles.history} open>
          <summary>
            Story so far · {history.length} {history.length === 1 ? 'act' : 'acts'}
          </summary>
          <div className={styles.historyActs}>
            {history.map((a) => (
              <section key={a.number} className={styles.historyAct}>
                <h3>
                  Act {roman(a.number)}
                  <a
                    className={styles.openAct}
                    href={`/layers?save=${encodeURIComponent(saveId() ?? '')}&act=${a.number}`}
                  >
                    🖼 Layers
                  </a>
                </h3>
                <p>{paint(a.pieces, `h${a.number}-`)}</p>
              </section>
            ))}
          </div>
        </details>
      )}
      <div className={styles.direction}>
        <label className={styles.directionLabel} htmlFor="gm-direction">
          Gamemaster&apos;s direction
        </label>
        <p className={styles.directionHint}>Set a story beat or mood for the players to build on.</p>
        <div className={styles.directionEditor}>
          <textarea
            id="gm-direction"
            className={styles.directionField}
            value={gmDirection}
            placeholder="What should happen next?"
            spellCheck={false}
            onChange={(event) => {
              const direction = event.target.value
              setGmDirection(direction)
              keep(pieces, 600, direction)
            }}
          />
          <span className={styles.directionTotal}>
            {gmWordCount} {gmWordCount === 1 ? 'word' : 'words'}
          </span>
        </div>
      </div>
      <div className={styles.toolbar} style={{ '--writer': writing?.color } as CSSProperties}>
        <div className={styles.modes} role="radiogroup" aria-label="How you describe the scene">
          {(
            [
              ['players', 'Each player'],
              ['group', 'Whole table'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={mode === value}
              className={styles.mode}
              onClick={() => switchMode(value)}
            >
              {label}
            </button>
          ))}
        </div>
        {group ? (
          <RecordButton
            listening={dictation.listening}
            words={groupWords}
            onStart={dictation.start}
            onStop={dictation.stop}
          />
        ) : (
          <>
            <span className={styles.label}>Writing as</span>
            <div className={styles.writers} role="radiogroup" aria-label="Who is writing">
              {party.map((hero) => (
                <button
                  key={hero.id}
                  type="button"
                  role="radio"
                  aria-checked={writer === hero.id}
                  className={styles.writer}
                  style={{ '--hero': hero.color } as CSSProperties}
                  onClick={() => setWriter(hero.id)}
                >
                  <HeroPortrait classId={hero.classId} color={hero.color} scale={2} label={hero.name} />
                  <span>{hero.name}</span>
                  <span className={styles.count} title={`${counts[hero.id] ?? 0} words written`}>
                    {counts[hero.id] ?? 0}
                  </span>
                </button>
              ))}
            </div>
            {canDictate && (
              <button
                type="button"
                className={dictation.listening ? `${styles.mic} ${styles.micOn}` : styles.mic}
                aria-pressed={dictation.listening}
                onClick={dictation.listening ? dictation.stop : dictation.start}
              >
                {dictation.listening ? (
                  <>
                    <VoiceMeter />
                    <span>Listening</span>
                    <span className={styles.stop} aria-label="Stop">
                      ■
                    </span>
                  </>
                ) : (
                  '🎤 Speak'
                )}
              </button>
            )}
          </>
        )}
      </div>
      {/* Shown only when something is going on; the field's placeholder already says how to write */}
      {(dictation.error || dictation.listening) && (
        <p className={dictation.listening ? `${styles.hint} ${styles.listening}` : styles.hint} role="status">
          {dictation.error
            ? `${dictation.error}. You can still type in the box.`
            : dictation.heard ||
              (group
                ? 'Recording the whole table… talk the scene through, then press ■ Stop.'
                : `Listening to ${writing?.name ?? 'you'}… speak now, then press ■ to finish.`)}
        </p>
      )}
      {group && !dictation.listening && !dictation.error && groupWords > 0 && (
        <p className={styles.hint} role="status">
          Fix any misheard words in the box. The AI keeps what the table agreed on and leaves out the rest.
        </p>
      )}
      <div
        className={dictation.listening ? `${styles.editor} ${styles.editorListening}` : styles.editor}
        style={{ '--writer': writing?.color } as CSSProperties}
      >
        <div ref={mirror} className={styles.mirror} aria-hidden="true">
          {paint(piecesAround(pieces, caret).before, 'b')}
          {showCursor && writing && (
            <span ref={marker} className={below ? `${styles.marker} ${styles.below}` : styles.marker}>
              <span
                key={writing.id}
                className={[
                  styles.follower,
                  (typing || dictation.heard) && styles.busy,
                  !active && !dictation.listening && styles.idle,
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                <HeroPortrait classId={writing.classId} color={writing.color} scale={1.4} label={writing.name} />
              </span>
            </span>
          )}
          {paint(piecesAround(pieces, caret).after, 'a')}
          {/* Keeps a last empty line the same height as in the field */}
          {'​'}
        </div>
        <span className={styles.total}>
          {totalWords} {totalWords === 1 ? 'word' : 'words'}
        </span>
        <textarea
          ref={field}
          className={styles.field}
          value={text}
          placeholder={
            group
              ? `${canDictate ? 'Press ● Record discussion and talk the scene through together, or type' : 'Type'} what the table agreed on…`
              : `${writing ? `${writing.name}: ` : ''}type what happens next${canDictate ? ', or press 🎤 Speak' : ''}…`
          }
          spellCheck={false}
          style={{ caretColor: showCursor ? 'transparent' : undefined }}
          onChange={(e) => {
            type(e.target.value)
            setCaret(e.target.selectionEnd)
          }}
          onSelect={(e) => {
            setCaret(e.currentTarget.selectionEnd)
            wake()
          }}
          onKeyUp={(e) => setCaret(e.currentTarget.selectionEnd)}
          onClick={(e) => setCaret(e.currentTarget.selectionEnd)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onScroll={(e) => {
            if (mirror.current) mirror.current.scrollTop = e.currentTarget.scrollTop
            setScrolled(e.currentTarget.scrollTop)
          }}
        />
      </div>
      <div className={styles.drawRow}>
        <Button
          variant="primary"
          disabled={!text.trim() || saveState === 'saving'}
          title={text.trim() ? undefined : `Write act ${now.number} first`}
          onClick={openDraw}
        >
          <BrushIcon />
          Draw this scene
        </Button>
      </div>
    </Frame>
  )
}

/** The one big button of "Whole table" mode: records the discussion until it is pressed again. */
function RecordButton({
  listening,
  words,
  onStart,
  onStop,
}: {
  listening: boolean
  words: number
  onStart: () => void
  onStop: () => void
}) {
  if (!canDictate) {
    return (
      <p className={styles.recordMissing}>Recording needs Chrome or Edge. You can type what the table agreed on.</p>
    )
  }
  return (
    <button
      type="button"
      className={listening ? `${styles.record} ${styles.recordOn}` : styles.record}
      aria-pressed={listening}
      onClick={listening ? onStop : onStart}
    >
      {listening ? (
        <>
          <VoiceMeter />
          <span>Recording discussion</span>
          <span className={styles.stop} aria-label="Stop">
            ■
          </span>
        </>
      ) : (
        <>
          <span className={styles.recordDot} aria-hidden="true" />
          {words > 0 ? 'Record more discussion' : 'Record discussion'}
        </>
      )}
    </button>
  )
}

/** The pieces split at a place in the text, so something can be put there. */
function piecesAround(pieces: StoryPiece[], at: number) {
  const before: StoryPiece[] = []
  const after: StoryPiece[] = []
  let from = 0
  for (const piece of pieces) {
    const cut = Math.min(Math.max(at - from, 0), piece.text.length)
    if (cut > 0) before.push({ heroId: piece.heroId, text: piece.text.slice(0, cut) })
    if (cut < piece.text.length) after.push({ heroId: piece.heroId, text: piece.text.slice(cut) })
    from += piece.text.length
  }
  return { before, after }
}

/** A small pixel paintbrush. */
function BrushIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 8 8"
      shapeRendering="crispEdges"
      aria-hidden="true"
      fill="currentColor"
      className={styles.icon}
    >
      <rect x="6" y="0" width="2" height="1" />
      <rect x="5" y="1" width="2" height="1" />
      <rect x="4" y="2" width="2" height="1" />
      <rect x="3" y="3" width="2" height="1" />
      <rect x="1" y="4" width="3" height="1" />
      <rect x="0" y="5" width="3" height="2" />
      <rect x="0" y="7" width="2" height="1" />
    </svg>
  )
}

function Frame({ actions, children }: { actions?: ReactNode; children: ReactNode }) {
  return (
    <div className={styles.page}>
      <PixelScene highlight={null} className={styles.scene} />
      <div className={styles.shade} />
      <main className={styles.content}>
        <div className={styles.topBar}>
          <ActSteps current={0} />
          <div className={styles.topActions}>
            <Button href="/">Home</Button>
            <MusicToggle />
            {actions}
          </div>
        </div>
        <Panel className={styles.panel}>{children}</Panel>
      </main>
    </div>
  )
}
