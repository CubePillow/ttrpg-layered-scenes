import type { CSSProperties, ReactNode } from 'react'
import { pictureUrl } from '../../api/pictures'
import type { Asset } from '../../data/assets'
import type { Hero } from '../../data/heroes'
import styles from './AssetLibrary.module.css'

type Props = {
  /** The library, mentioned ones first (forText) */
  assets: { asset: Asset; mentioned: boolean }[]
  party: Hero[]
  /** The asset being added, if any */
  adding: string | null
  onAdd: (asset: Asset) => void
  onForget: (asset: Asset) => void
  /** New looks for a hero, drawn in the Heroes tab */
  onRedraw: (hero: Hero) => void
}

/**
 * One library for everything that can go into a scene, in groups: what this act's text names first, then the heroes,
 * then the kept props. Each is clicked or dragged in the same way; a hero has ↻ for new looks, a prop × to forget it.
 */
export default function AssetLibrary({ assets, party, adding, onAdd, onForget, onRedraw }: Props) {
  const named = assets.filter((a) => a.mentioned).map((a) => a.asset)
  const rest = assets.filter((a) => !a.mentioned).map((a) => a.asset)
  const heroes = rest.filter((a) => a.kind === 'hero')
  const props = rest.filter((a) => a.kind === 'prop')
  const withLook = new Set(assets.map((a) => a.asset.hero?.id))
  const lookless = party.filter((h) => !withLook.has(h.id))

  const cell = (asset: Asset, mentioned: boolean) => (
    <div key={asset.id} className={styles.cell}>
      <button
        type="button"
        className={`${styles.item} ${mentioned ? styles.mentioned : ''}`}
        draggable
        title={`Add ${asset.name} to the scene (or drag onto it)${mentioned ? ' · named in this act' : ''}`}
        disabled={adding !== null}
        onDragStart={(event) => event.dataTransfer.setData('text/asset-id', asset.id)}
        onClick={() => onAdd(asset)}
      >
        <img src={pictureUrl(asset.pictureId)} alt="" draggable={false} />
        <span>{adding === asset.id ? 'Adding…' : asset.name}</span>
      </button>
      {asset.hero ? (
        <button
          type="button"
          className={styles.corner}
          aria-label={`Draw new looks for ${asset.name}`}
          title="Draw new looks (in the Heroes tab)"
          onClick={() => onRedraw(asset.hero!)}
        >
          ↻
        </button>
      ) : (
        <button
          type="button"
          className={styles.corner}
          aria-label={`Remove ${asset.name} from the assets`}
          title="Remove from the assets"
          onClick={() => onForget(asset)}
        >
          ×
        </button>
      )}
    </div>
  )

  const group = (title: string, children: ReactNode, note?: string) => (
    <section className={styles.group} aria-label={title}>
      <h4 className={styles.groupHead}>
        {title} {note && <small>{note}</small>}
      </h4>
      <div className={styles.list}>{children}</div>
    </section>
  )

  return (
    <div className={styles.library}>
      {named.length > 0 &&
        group(
          '★ In this act',
          named.map((a) => cell(a, true)),
          'named in the text',
        )}
      {(heroes.length > 0 || lookless.length > 0) &&
        group(
          'Heroes',
          <>
            {heroes.map((a) => cell(a, false))}
            {lookless.map((h) => (
              <button
                key={h.id}
                type="button"
                className={`${styles.item} ${styles.lookless}`}
                style={{ '--hero': h.color } as CSSProperties}
                title={`${h.name} has no look yet: choose one in the Heroes tab`}
                onClick={() => onRedraw(h)}
              >
                <span className={styles.noLook} aria-hidden="true">
                  ?
                </span>
                <span>{h.name}</span>
              </button>
            ))}
          </>,
        )}
      {group(
        'Props',
        props.length > 0 ? (
          props.map((a) => cell(a, false))
        ) : (
          <p className={styles.hint}>Select a layer and press "Keep in assets" to use it in other acts.</p>
        ),
      )}
    </div>
  )
}
