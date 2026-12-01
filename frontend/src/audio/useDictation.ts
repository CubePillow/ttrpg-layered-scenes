import { useEffect, useRef, useState } from 'react'

/** The parts of the browser's speech recognition this uses (Chrome and Edge have it; Firefox does not). */
type Recognition = {
  lang: string
  continuous: boolean
  interimResults: boolean
  start: () => void
  stop: () => void
  onresult:
    | ((event: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void)
    | null
  onend: (() => void) | null
  onerror: ((event: { error: string }) => void) | null
}

type RecognitionClass = new () => Recognition

const Speech = window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass }
const RecognitionImpl = Speech.SpeechRecognition ?? Speech.webkitSpeechRecognition

export const canDictate = RecognitionImpl !== undefined

/** Why the microphone could not be opened (getUserMedia's error names) */
const MIC_PROBLEMS: Record<string, string> = {
  NotAllowedError:
    'The microphone is blocked in this browser. Allow it with the lock icon next to the address, or open the app in Chrome or Edge (the built-in browser pane of the Claude app does not allow it)',
  NotFoundError: 'No microphone was found: plug one in or choose it in the Windows sound settings',
  NotReadableError: 'Another program is using the microphone (a call or recording?): close it and try again',
  SecurityError: 'The microphone only works on http://localhost or https pages',
}

/** What went wrong, in words the players can act on (the browser's error codes: Web Speech API) */
const PROBLEMS: Record<string, string> = {
  'not-allowed': 'Microphone access was blocked: allow it with the lock icon next to the address, then try again',
  'service-not-allowed': 'This browser does not allow voice input here: use Chrome or Edge',
  'audio-capture': 'No microphone was found: plug one in or choose it in the Windows sound settings',
  network: 'Voice input needs an internet connection (the browser turns speech into text online)',
  'no-speech': 'Nothing was heard: speak a little louder or closer to the microphone',
  'language-not-supported': 'This browser cannot listen in English',
}

/**
 * Voice input. While listening, each finished phrase goes to `onPhrase`; `heard` is the phrase still being spoken.
 * The browser sends the audio to its own speech service to turn it into text.
 */
// English, whatever the browser's own language: the story and the picture prompts are in English
export function useDictation(onPhrase: (text: string) => void, lang = 'en-US') {
  const [listening, setListening] = useState(false)
  const [heard, setHeard] = useState('')
  const [error, setError] = useState<string | null>(null)
  /** Waiting for the browser's "allow the microphone?" answer */
  const [asking, setAsking] = useState(false)
  const recognition = useRef<Recognition | null>(null)
  const latest = useRef(onPhrase)

  useEffect(() => {
    latest.current = onPhrase
  })

  useEffect(() => () => recognition.current?.stop(), [])

  /**
   * Asks for the microphone first: the speech service gets silence when the microphone is blocked or missing,
   * and would only say "nothing was heard". This also brings up the browser's own "allow microphone" question.
   */
  const start = async () => {
    if (!RecognitionImpl || recognition.current || listening || asking) return
    setError(null)
    setAsking(true)
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: true })
      media.getTracks().forEach((track) => track.stop())
    } catch (failure) {
      const name = failure instanceof DOMException ? failure.name : ''
      setError(MIC_PROBLEMS[name] ?? 'The microphone could not be used')
      return
    } finally {
      setAsking(false)
    }
    const r = new RecognitionImpl()
    r.lang = lang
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
      // Stopping on purpose is not a problem
      if (event.error === 'aborted') return
      setError(PROBLEMS[event.error] ?? `Voice input stopped (${event.error})`)
    }
    r.onend = () => {
      recognition.current = null
      setListening(false)
      setHeard('')
    }
    recognition.current = r
    setError(null)
    setListening(true)
    try {
      r.start()
    } catch {
      // Already listening elsewhere on the page, or the browser refused to start
      recognition.current = null
      setListening(false)
      setError('Voice input could not start: wait a moment and press Speak again')
    }
  }

  const stop = () => recognition.current?.stop()

  return { listening, asking, heard, error, start, stop }
}
