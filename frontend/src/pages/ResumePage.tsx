import { useEffect, useState } from 'react'
import { stepLinks } from '../data/stepLinks'
import { loadSave } from '../data/saves'

const STAGES = ['write', 'draw', 'split', 'layers'] as const

/** Opens a story at the step it was left at (Write, Draw, Split or Layers), or the furthest one still there */
export default function ResumePage() {
  const id = new URLSearchParams(window.location.search).get('save')
  const [missing, setMissing] = useState(!id)
  useEffect(() => {
    if (!id) return
    loadSave(id)
      .then((save) => {
        if (!save) return setMissing(true)
        const links = stepLinks(save, id)
        const at = STAGES.indexOf(save.play?.stage ?? 'write')
        const open = links.slice(0, at + 1).findLast((link) => link) ?? `/story?save=${encodeURIComponent(id)}`
        window.location.replace(open)
      })
      .catch(() => setMissing(true))
  }, [id])
  return <p style={{ padding: '2rem' }}>{missing ? 'This story could not be found.' : 'Opening the story…'}</p>
}
