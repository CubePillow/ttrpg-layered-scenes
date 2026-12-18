import type { Save } from '../../data/saves'
import { stepLinks } from '../../data/stepLinks'
import styles from './ActSteps.module.css'
import StepTrail from './StepTrail'

const STEPS = ['Write', 'Draw', 'Split', 'Layers']

/**
 * Where the act is: written, drawn, split into layers, or being arranged in layers. Sits beside the page's
 * buttons, on one line. With the save, every step the act has reached opens its page.
 */
export default function ActSteps({
  current,
  save,
  saveId,
}: {
  current: 0 | 1 | 2 | 3
  save?: Save | null
  saveId?: string | null
}) {
  return (
    <div className={styles.steps}>
      <StepTrail steps={STEPS} current={current} links={stepLinks(save, saveId)} />
    </div>
  )
}
