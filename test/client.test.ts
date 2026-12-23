import { expect, test } from 'bun:test'
import { enlarge } from '../client/font'
import { cleanCode } from '../client/room'

const bits = (...rows: string[]) => rows.map((r) => [...r].map((c) => c === '#'))
const show = (b: boolean[][]) => b.map((r) => r.map((on) => (on ? '#' : '.')).join(''))

test('big text rounds corners and stairs with single pixels', () => {
  const block = show(enlarge(bits('....', '.##.', '.##.', '....'), 2))
  expect(block.slice(2, 6)).toEqual(['...##...', '..####..', '..####..', '...##...'])
  const stair = show(enlarge(bits('#..', '.#.', '..#'), 3))
  expect(stair).toHaveLength(9)
  // The gap between two diagonal pixels is bridged by single ones, not left as a corner touch.
  expect(stair[2]!.slice(0, 5)).toMatch(/#{3,}/)
})

test('a room code can be typed, or pasted as a link', () => {
  expect(cleanCode(' ab-cd ')).toBe('ABCD')
  expect(cleanCode('https://example.com/?r=WXYZ')).toBe('WXYZ')
  expect(cleanCode('toolong')).toBe('TOOL')
})
