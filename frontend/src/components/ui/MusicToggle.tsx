import { useEffect, useState } from 'react'
import { isMusicMuted, playTheme, setMusicMuted, stopTheme } from '../../audio/chiptune'
import { AMBIENT_THEME } from '../../audio/heroThemes'
import Button from './Button'

/**
 * Plays the game's quiet campfire music while the page is open, with a button to mute it.
 * Browsers hold the sound back until the first click or key press on the page.
 */
/** `className` gives it the look of the page's other buttons (the layers editor's toolbar); none keeps the game's */
export default function MusicToggle({ className }: { className?: string } = {}) {
  const [muted, setMuted] = useState(isMusicMuted)

  useEffect(() => {
    playTheme(AMBIENT_THEME)
    return stopTheme
  }, [])

  const toggle = () => {
    setMusicMuted(!muted)
    setMuted(!muted)
  }

  if (className)
    return (
      <button
        type="button"
        className={className}
        aria-pressed={!muted}
        onClick={toggle}
        title={muted ? 'Turn the music on' : 'Mute the music'}
      >
        {muted ? '♪ Music on' : '♪ Mute'}
      </button>
    )
  return (
    <Button aria-pressed={!muted} onClick={toggle} title={muted ? 'Turn the music on' : 'Mute the music'}>
      {muted ? '♪ Music on' : '♪ Mute'}
    </Button>
  )
}
