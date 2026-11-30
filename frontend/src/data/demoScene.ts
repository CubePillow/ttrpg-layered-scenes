const svg = (content: string) =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">${content}</svg>`)}`

const palettes = [
  { sky: '#9ed8e8', sun: '#ffe28a', hills: '#7fa76a', grass: '#8fbd71', roof: '#81523a', fox: '#df7538' },
  { sky: '#e9a47e', sun: '#fff0b0', hills: '#946a63', grass: '#a67b60', roof: '#704b50', fox: '#d9683d' },
  { sky: '#273653', sun: '#f4e3a1', hills: '#354d49', grass: '#4c694e', roof: '#493b51', fox: '#e38a4a' },
] as const

const background = (palette: (typeof palettes)[number]) =>
  `<rect width="512" height="512" fill="${palette.sky}"/><circle cx="408" cy="86" r="38" fill="${palette.sun}"/><path d="M0 285 Q115 222 224 286 T512 258 V512 H0Z" fill="${palette.hills}"/><path d="M0 356 Q142 316 262 358 T512 335 V512 H0Z" fill="${palette.grass}"/><path d="M175 512 Q206 407 277 358 Q336 405 380 512Z" fill="#d2bd8c"/>`

const cottage = (palette: (typeof palettes)[number]) =>
  `<path d="M116 260 254 145 390 260Z" fill="${palette.roof}" stroke="#493529" stroke-width="8"/><rect x="142" y="255" width="224" height="158" rx="8" fill="#e9d39d" stroke="#493529" stroke-width="8"/><rect x="225" y="325" width="54" height="88" rx="24" fill="#76513a"/><rect x="166" y="286" width="42" height="42" fill="#a9d8df" stroke="#493529" stroke-width="6"/><rect x="302" y="286" width="42" height="42" fill="#a9d8df" stroke="#493529" stroke-width="6"/><rect x="165" y="184" width="34" height="58" fill="#9c6748" stroke="#493529" stroke-width="6"/>`

const tree = () =>
  `<path d="M72 390 Q105 284 96 190 L146 190 Q135 290 174 390Z" fill="#714c34"/><circle cx="94" cy="178" r="67" fill="#55784e"/><circle cx="146" cy="151" r="61" fill="#688d57"/><circle cx="58" cy="139" r="45" fill="#789c5d"/><circle cx="111" cy="109" r="40" fill="#86a96a"/>`

const fox = (color: string) =>
  `<path d="M341 420 Q390 371 438 404 Q477 428 447 460 Q418 443 392 449 Q365 463 337 449Z" fill="${color}" stroke="#493529" stroke-width="6"/><path d="M333 418 345 375 374 398 396 374 407 425Z" fill="${color}" stroke="#493529" stroke-width="6"/><path d="M345 414 Q369 429 394 416 L386 450 Q364 462 343 447Z" fill="#f3e5c7"/><circle cx="371" cy="408" r="4" fill="#29252d"/><path d="M337 445 334 473 M389 446 394 473" stroke="#493529" stroke-width="9" stroke-linecap="round"/>`

export const DEMO_PROMPT = 'A storybook cottage, leafy tree and curious fox in a quiet clearing.'
export const DEMO_NAMES = ['cottage', 'tree', 'fox']

export const DEMO_IMAGES = palettes.map((palette) =>
  svg(`${background(palette)}${tree()}${cottage(palette)}${fox(palette.fox)}`),
)

/** Returns a ready-made local background and matching object images in the order chosen on the layer page. */
export function demoLayers(names: string[], seed: number) {
  const palette = palettes[(seed - 1 + palettes.length) % palettes.length]
  const parts = [cottage(palette), tree(), fox(palette.fox)]
  return [
    { name: 'Background', image: svg(background(palette)) },
    ...names.map((name, index) => ({ name, image: svg(parts[index % parts.length]) })),
  ]
}

/** Gives demo repainting a visible local colour change without calling the image model. */
export function repaintDemoLayer(image: string, instruction: string) {
  const prefix = 'data:image/svg+xml;charset=utf-8,'
  if (!image.startsWith(prefix)) throw new Error('The demo layer image is not a local SVG.')
  const shift = [...instruction].reduce((total, char) => total + char.charCodeAt(0), 0) % 360
  const source = decodeURIComponent(image.slice(prefix.length))
  return svg(source.replace('<svg ', `<svg style="filter:hue-rotate(${shift}deg)" `))
}
