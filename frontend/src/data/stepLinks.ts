import type { Save } from './saves'

/** The page of each step of the act being played, or null while the act has not got that far */
export function stepLinks(save: Save | null | undefined, id: string | null | undefined): (string | null)[] {
  if (!save || !id) return [null, null, null, null]
  const at = `?save=${encodeURIComponent(id)}`
  const act = save.play?.act ?? 1
  const split = !!save.play?.acts?.some((a) => a.number === act)
  const picked = split || save.play?.picked?.act === act
  const drawn = picked || save.play?.drawn?.act === act || save.play?.actState === 'drawn'
  return [`/story${at}`, `/draw${at}`, picked ? `/layers${at}&step=split` : null, split ? `/layers${at}` : null].map(
    (link, i) => (i === 1 && !drawn && !(save.play?.story ?? []).length ? null : link),
  )
}
