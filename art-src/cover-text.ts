// Prints a line of text in the game's own font as rows of 0 and 1, for cover.py.
// usage: bun art-src/cover-text.ts BIPLANES 4
import { enlarge, glyph } from '../client/font'

const [text = '', scale = '1'] = process.argv.slice(2)
const letters = [...text].map((ch) => {
  const g = glyph(ch)
  return scale === '4' ? enlarge(enlarge(g, 2), 2) : enlarge(g, Number(scale) as 1 | 2 | 3)
})
console.log(letters[0]!.map((_, y) => letters.map((l) => l[y]!.map(Number).join('')).join('')).join('\n'))
