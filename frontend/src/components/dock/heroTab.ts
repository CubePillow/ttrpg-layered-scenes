import { createContext, useContext } from 'react'

/** What a page puts into the Heroes tab, and what the tab says */
export type HeroTab = {
  slot: HTMLElement | null
  show: (status: string, attention: boolean) => void
  hide: () => void
  /** Opens the box on the Heroes tab (a look is being drawn that the players asked for) */
  reveal: () => void
}
export const HeroTabContext = createContext<HeroTab | null>(null)

/** In the dock a window leaves out its own fold bar: the tab does that */
export const useInDock = () => useContext(HeroTabContext) !== null
