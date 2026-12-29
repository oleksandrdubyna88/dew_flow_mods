import { expect, test } from 'claude-code/testing'

import { cutLines } from '../../hooks/transcript'

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const lines = ['вопрос один', 'вопрос два, подлиннее', 'третий', 'четвёртый'].map((text, i) => JSON.stringify({ type: 'user', uuid: `u${i}`, message: { role: 'user', content: text } }))
const bytes = encoder.encode(`${lines.join('\n')}\n`)
let end = 0
const ends = lines.map(line => (end += encoder.encode(`${line}\n`).length)) // the byte end of every line in the file

// Rerun when the cut of a window into lines or the reading of the window changes.
test('a window of a Cyrillic transcript is cut at the byte ends of the file: whole lines only, wherever it starts or stops', () => {
  const endsIn = (from: number, to = bytes.length): number[] => cutLines(decoder.decode(bytes.slice(from, to)), from, to).map(l => l.end)
  expect(endsIn(0), 'from the start of the file: every line').toEqual(ends)
  for (let from = 1; from < (ends[0] ?? 0) + 20; from += 1) {
    const cutLine = ends.find(e => e > from) ?? 0 // the line that holds byte `from` is cut, so it is dropped
    expect(endsIn(from), `from byte ${from}`).toEqual(ends.filter(e => e > cutLine))
  }
  expect(endsIn(0, bytes.length - 1), 'the last line is still being written').toEqual(ends.slice(0, -1))
})
