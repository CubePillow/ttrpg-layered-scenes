import { useEffect, useState } from 'react'

/** Shown while the AI takes long: the backend is then trying again or asking another model. */
export const BUSY_HINT = 'Gemini is busy right now. Still trying, this can take up to 30 seconds…'

/** True once `active` has lasted `ms`, so a slow wait can say what is going on. */
export function useTakingLong(active: boolean, ms = 5000) {
  const [long, setLong] = useState(false)
  useEffect(() => {
    if (!active) return
    const timer = window.setTimeout(() => setLong(true), ms)
    return () => {
      window.clearTimeout(timer)
      setLong(false)
    }
  }, [active, ms])
  return active && long
}
