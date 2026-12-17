import { createContext, useContext } from 'react'

/** Where Kaggle's status is shown, and how it stands */
export type KaggleHost = {
  /** A side panel offers a place for Kaggle's status (null: give it back to the corner box) */
  host: (slot: HTMLElement | null) => void
  stage: string
  title: string
  /** How far connecting is, in percent; null when not connecting */
  progress: number | null
}
export const KaggleHostContext = createContext<KaggleHost | null>(null)

export const useKaggleHost = () => useContext(KaggleHostContext)
