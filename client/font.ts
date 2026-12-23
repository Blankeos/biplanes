// Canvas text in Press Start 2P (SIL OFL), the same typeface as the menus, as 8x8 bitmaps: one hex byte per row.
// Big text is not drawn with fatter pixels: glyphs grow with Scale2x/Scale3x, so every pixel on screen stays one size.
const GLYPHS: Record<string, string> = {
  "0": '384cc6c6c6643800',
  "1": '1838181818187e00',
  "2": '7cc60e3c78e0fe00',
  "3": '7e0c183c06c67c00',
  "4": '1c3c6cccfe0c0c00',
  "5": 'fcc0fc0606c67c00',
  "6": '3c60c0fcc6c67c00',
  "7": 'fec60c1830303000',
  "8": '78c4e4789e867c00',
  "9": '7cc6c67e060c7800',
  "A": '386cc6c6fec6c600',
  "B": 'fcc6c6fcc6c6fc00',
  "C": '3c66c0c0c0663c00',
  "D": 'f8ccc6c6c6ccf800',
  "E": 'fec0c0fcc0c0fe00',
  "F": 'fec0c0fcc0c0c000',
  "G": '3e60c0cec6663e00',
  "H": 'c6c6c6fec6c6c600',
  "I": '7e18181818187e00',
  "J": '0606060606c67c00',
  "K": 'c6ccd8f0f8dcce00',
  "L": '6060606060607e00',
  "M": 'c6eefed6d6c6c600',
  "N": 'c6e6f6decec6c600',
  "O": '7cc6c6c6c6c67c00',
  "P": 'fcc6c6c6fcc0c000',
  "Q": '7cc6c6c6decc7a00',
  "R": 'fcc6c6cef8dcce00',
  "S": '7cc6c07c06c67c00',
  "T": '7e18181818181800',
  "U": 'c6c6c6c6c6c67c00',
  "V": 'c6c6c6ee7c381000',
  "W": 'd6d6d6d6feee4400',
  "X": 'c6c66c386cc6c600',
  "Y": '6666663c18181800',
  "Z": 'fe0e1c3870e0fe00',
  "!": '3838383030003000',
  "?": '7cfec60c38003800',
  ".": '0000000000303000',
  ",": '0000000000303060',
  ":": '0030300030300000',
  "+": '0018187e18180000',
  "-": '0000007e00000000',
  "/": '0204081020408000',
  "'": '3030300000000000',
  "&": '70d8d870dacc7e00',
  "<": '0c18306030180c00',
  ">": '6030180c18306000',
  "*": '006c38fe386c0000',
  "=": '0000fe00fe000000',
  "(": '0c18303030180c00',
  ")": '6030181818306000',
}

export interface TextOpts {
  align?: 'left' | 'center'
  scale?: 1 | 2 | 3
  /** One colour, or bands from top to bottom. */
  color?: string | string[]
  /** Drawn all around the letters; `drop` adds this many more rows of it below. */
  outline?: string
  drop?: number
}

type Bits = boolean[][]

export function glyph(ch: string): Bits {
  const hex = GLYPHS[ch] ?? '0'.repeat(16)
  return Array.from({ length: 8 }, (_, y) => {
    const row = parseInt(hex.slice(y * 2, y * 2 + 2), 16)
    return Array.from({ length: 8 }, (_, x) => (row & (128 >> x)) !== 0)
  })
}

/** The classic AdvMAME pixel scalers: double or triple the size and cut the stairs back to single pixels. */
export function enlarge(src: Bits, scale: 1 | 2 | 3): Bits {
  if (scale === 1) return src
  const at = (x: number, y: number) => src[y]?.[x] ?? false
  const out: Bits = src.flatMap((r) => Array.from({ length: scale }, () => new Array<boolean>(r.length * scale).fill(false)))
  src.forEach((r, y) =>
    r.forEach((E, x) => {
      const [A, B, C] = [at(x - 1, y - 1), at(x, y - 1), at(x + 1, y - 1)]
      const [D, F] = [at(x - 1, y), at(x + 1, y)]
      const [G, H, I] = [at(x - 1, y + 1), at(x, y + 1), at(x + 1, y + 1)]
      const tl = D === B && B !== F && D !== H
      const tr = B === F && B !== D && F !== H
      const bl = D === H && D !== B && H !== F
      const br = H === F && D !== H && B !== F
      const cells =
        scale === 2
          ? [tl ? D : E, tr ? F : E, bl ? D : E, br ? F : E]
          : [
              tl ? D : E,
              (tl && E !== C) || (tr && E !== A) ? B : E,
              tr ? F : E,
              (tl && E !== G) || (bl && E !== A) ? D : E,
              E,
              (tr && E !== I) || (br && E !== C) ? F : E,
              bl ? D : E,
              (bl && E !== I) || (br && E !== G) ? H : E,
              br ? F : E,
            ]
      cells.forEach((on, i) => (out[y * scale + Math.floor(i / scale)]![x * scale + (i % scale)] = on))
    }),
  )
  return out
}

/** The font leaves the last column of a cell empty; don't count it. */
export const textWidth = (text: string, scale = 1) => (text.length * 8 - 1) * scale

/** Finished strings, ready to stamp: text is redrawn every frame but rarely changes. */
const cache = new Map<string, HTMLCanvasElement>()

function render(text: string, { scale = 1, color = '#fcfcfc', outline, drop = 0 }: TextOpts): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = text.length * 8 * scale + 2
  c.height = 8 * scale + 2 + drop
  const ctx = c.getContext('2d')!
  const bands = Array.isArray(color) ? color : [color]
  const letters = [...text].map((ch) => enlarge(glyph(ch), scale))
  const paint = (dx: number, dy: number, fill?: string) =>
    letters.forEach((bits, i) =>
      bits.forEach((row, y) =>
        row.forEach((on, x) => {
          if (!on) return
          ctx.fillStyle = fill ?? bands[Math.min(bands.length - 1, Math.floor((y / (7 * scale)) * bands.length))]!
          ctx.fillRect(1 + dx + i * 8 * scale + x, 1 + dy + y, 1, 1)
        }),
      ),
    )
  if (outline) {
    for (let dy = -1; dy <= 1 + drop; dy++) for (let dx = -1; dx <= 1; dx++) paint(dx, dy, outline)
  }
  paint(0, 0)
  return c
}

export function drawText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, opts: TextOpts = {}) {
  const key = JSON.stringify([text, opts.scale, opts.color, opts.outline, opts.drop])
  let c = cache.get(key)
  if (!c) {
    if (cache.size > 200) cache.clear()
    cache.set(key, (c = render(text, opts)))
  }
  const left = opts.align === 'center' ? x - textWidth(text, opts.scale) / 2 : x
  ctx.drawImage(c, Math.round(left) - 1, Math.round(y) - 1)
}
