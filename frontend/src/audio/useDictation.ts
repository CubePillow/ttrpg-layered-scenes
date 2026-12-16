import { useEffect, useRef, useState } from 'react'

/** The parts of the browser's speech recognition this uses (Chrome and Edge have it; Firefox does not). */
type Recognition = {
  lang: string
  continuous: boolean
  interimResults: boolean
  start: () => void
  stop: () => void
  onresult: ((event: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null
  onstart: (() => void) | null
  onend: (() => void) | null
  onerror: ((event: { error: string }) => void) | null
}

type RecognitionClass = new () => Recognition

const Speech = (window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass })
const RecognitionImpl = Speech.SpeechRecognition ?? Speech.webkitSpeechRecognition

export const canDictate = RecognitionImpl !== undefined

/** Errors after which listening again would fail the same way */
const FINAL_ERRORS = new Set(['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported'])

/**
 * Voice input. While listening, each finished phrase goes to `onPhrase`; `heard` is the phrase still being spoken.
 * The browser sends the audio to its own speech service to turn it into text.
 *
 * The browser ends listening by itself after a pause or a network hiccup. With `keepGoing` it starts again at once
 * until `stop` is pressed, so a long discussion is heard to the end.
 */
export function useDictation(
  onPhrase: (text: string) => void,
  { lang = navigator.language || 'en-US', keepGoing = false }: { lang?: string; keepGoing?: boolean } = {},
) {
  const [listening, setListening] = useState(false)
  const [heard, setHeard] = useState('')
  const [error, setError] = useState<string | null>(null)
  const recognition = useRef<Recognition | null>(null)
  const latest = useRef(onPhrase)
  /** True from start until the player presses stop (or an error that would only repeat) */
  const wanted = useRef(false)
  const options = useRef({ lang, keepGoing })
  const startedAt = useRef(0)
  const quickEnds = useRef(0)

  useEffect(() => {
    latest.current = onPhrase
    options.current = { lang, keepGoing }
  })

  useEffect(
    () => () => {
      wanted.current = false
      recognition.current?.stop()
    },
    [],
  )

  const listen = () => {
    if (!RecognitionImpl) return
    const r = new RecognitionImpl()
    r.lang = options.current.lang
    r.continuous = true
    r.interimResults = true
    r.onresult = (event) => {
      let pending = ''
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i]
        if (result.isFinal) latest.current(result[0].transcript.trim())
        else pending += result[0].transcript
      }
      setHeard(pending)
    }
    r.onerror = (event) => {
      // A pause or a hiccup in a long discussion is no reason to stop: it starts again when it ends
      if (options.current.keepGoing && !FINAL_ERRORS.has(event.error)) return
      wanted.current = false
      setError(event.error === 'not-allowed' ? 'Microphone access was blocked' : 'Voice input stopped')
    }
    r.onend = () => {
      recognition.current = null
      setHeard('')
      // A browser that ends listening at once again and again (offline, for example) is not asked forever
      const quick = Date.now() - startedAt.current < 1000
      quickEnds.current = quick ? quickEnds.current + 1 : 0
      if (wanted.current && options.current.keepGoing && quickEnds.current < 3) {
        try {
          return listen()
        } catch {
          wanted.current = false
        }
      }
      if (wanted.current && options.current.keepGoing) setError('Voice input stopped')
      wanted.current = false
      setListening(false)
    }
    r.onstart = () => {
      startedAt.current = Date.now()
    }
    recognition.current = r
    r.start()
  }

  const start = () => {
    if (!RecognitionImpl || recognition.current) return
    wanted.current = true
    quickEnds.current = 0
    setError(null)
    setListening(true)
    try {
      listen()
    } catch {
      wanted.current = false
      recognition.current = null
      setListening(false)
      setError('Voice input stopped')
    }
  }

  const stop = () => {
    wanted.current = false
    recognition.current?.stop()
  }

  return { listening, heard, error, start, stop }
}
