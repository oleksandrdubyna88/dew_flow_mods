import { expect, test } from 'claude-code/testing'

import { ids, opened, script, start, tickOnce, world } from '../asked-fixtures'

// Rerun when changing `tickAsked`, `load` or `cutLines` in hooks/asked.ts and hooks/transcript.ts.
test('the tick looks at the transcript only while the list is open, and reads only the bytes added since the last read', async ($, on) => {
  const w = world(on)
  const f = script(w)
  f.typed('qA', 'первый вопрос') // two-byte characters: a count of characters is not a count of bytes
  await start($)
  const closed = { stats: w.stats, reads: w.reads.length }
  f.typed('qB', 'второй вопрос')
  await tickOnce(w)
  expect({ stats: w.stats, reads: w.reads.length }, 'the list is closed').toEqual(closed)
  const ui = await opened($)
  expect(ids(w)).toEqual(['qB', 'qA'])
  const open = { stats: w.stats, reads: w.reads.length }
  await tickOnce(w)
  expect(w.stats, 'the list is open: the tick asks for the size').toBeGreaterThan(open.stats)
  expect(w.reads, 'the file did not grow').toHaveLength(open.reads)
  const end = w.size()
  f.typed('qC', 'третий вопрос')
  await tickOnce(w)
  expect(w.reads.slice(open.reads), 'the new bytes, read once').toEqual([{ offset: end, length: w.size() - end }])
  expect(ids(w)).toEqual(['qC', 'qB', 'qA'])
  await ui.unmount()
})
