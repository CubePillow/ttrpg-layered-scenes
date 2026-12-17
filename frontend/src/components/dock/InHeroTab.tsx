import { useContext, useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { HeroTabContext } from './heroTab'

/**
 * Puts a page's hero window into the Heroes tab of the corner dock. `status` is the short text on the tab;
 * `attention` puts a dot on it (looks are waiting to be chosen). Without a dock the window is shown where it stands.
 */
export default function InHeroTab({
  status,
  attention,
  children,
}: {
  status: string
  attention: boolean
  children: ReactNode
}) {
  const tab = useContext(HeroTabContext)
  useEffect(() => {
    tab?.show(status, attention)
  }, [tab, status, attention])
  useEffect(() => () => tab?.hide(), [tab])
  if (!tab) return <>{children}</>
  return tab.slot ? createPortal(children, tab.slot) : null
}
