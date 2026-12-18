/**
 * Icons from Pixelarticons (MIT, © Gerrit Halfmann): 24 x 24 pixel grid, drawn in the colour of the text.
 * Same wrapper as the other pixel icons; fold this file into PixelIcons.tsx once that is on main.
 */
function PixelIcon({ d, size = 20 }: { d: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" shapeRendering="crispEdges" aria-hidden="true" fill="currentColor">
      <path d={d} />
    </svg>
  )
}

export const SlidersIcon = () => (
  <PixelIcon d="M17 4h2v10h-2V4zm0 12h-2v2h2v2h2v-2h2v-2h-4zm-4-6h-2v10h2V10zm-8 2H3v2h2v6h2v-6h2v-2H5zm8-8h-2v2H9v2h6V6h-2V4zM5 4h2v6H5V4z" />
)

export const PlusIcon = () => <PixelIcon size={16} d="M11 4h2v7h7v2h-7v7h-2v-7H4v-2h7V4z" />

export const MinusIcon = () => <PixelIcon size={16} d="M4 11h16v2H4z" />
