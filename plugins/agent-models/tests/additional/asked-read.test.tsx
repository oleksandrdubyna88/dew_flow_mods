import { expect, test } from 'claude-code/testing'

import { FALLBACK_TOAST } from '../../hooks/asked'
import { ids, MIB, script, start, turnStart, world } from '../asked-fixtures'

// The questions of the `from the end` list are read from the session's transcript file, whose format is the engine's own.

// Rerun when changing hooks/transcript.ts or hooks/questions.ts, or when Claude Code changes its transcript lines.
test('only the questions the person typed on the live branch since the last compaction are listed', async ($, on) => {
  const w = world(on)
  const f = script(w)
  f.typed('old', 'a question from before the compaction')
  f.boundary('mark')
  f.summary('s1', 'This session is being continued from a previous conversation that ran out of context.')
  f.typed('qA', 'first invented question')
  f.assistant('a1')
  f.typed('left', 'a question on a branch that was left')
  f.assistant('a2')
  f.at('a1') // a rewind: the next line hangs on the first answer
  f.toolResult('r1')
  f.queued('qB', 'second one, typed while it worked')
  f.assistant('a3')
  f.meta('m1', 'a meta prompt')
  f.slash('c1', '/clear')
  f.notification('n1')
  f.peer('p1')
  f.peerWrapped('p2')
  // a note sent with Apply: a user line whose origin is this mod
  w.append({
    uuid: 'w1', parentUuid: f.head(), isSidechain: false, type: 'user', message: { role: 'user', content: 'a note sent with Apply' },
    origin: { kind: 'plugin', name: 'agent-models', asUser: true },
  })
  f.at('w1')
  f.typed('w2', 'продолжай автономно') // the words of the wake
  f.assistant('a4')
  f.side('x1', 'a sidechain line')
  await start($)
  expect(ids(w), 'newest first, each by the id of its own line').toEqual(['qB', 'qA']) // two of the three places: a wrong line would show
})

// Rerun when changing WINDOW, DEEP, `load` or `walked` in hooks/asked.ts.
test('when the end of a long file holds too few questions, one deeper read finds the older ones', async ($, on) => {
  const w = world(on)
  const f = script(w)
  const answers = (from: number, n: number) => {
    for (let i = from; i < from + n; i += 1) f.big(`big${i}`, 100_000)
  }
  answers(0, 20)
  f.typed('qA', 'far one')
  f.typed('qB', 'far two')
  f.typed('qC', 'far three')
  answers(20, 25)
  const size = w.size()
  const deep = 4 * MIB - 16 // the engine refuses an answer over 4 MiB, and a character cut at an edge makes the text longer
  expect(size, 'longer than the deeper read').toBeGreaterThan(deep)
  await start($)
  expect(w.reads).toEqual([{ offset: size - MIB, length: MIB }, { offset: size - deep, length: deep }])
  expect(ids(w)).toEqual(['qC', 'qB', 'qA'])
})

// Rerun when changing `look`, `isFormatMiss` or `fallbackList` in hooks/asked.ts.
test("a transcript whose typed prompts are not recognised shows the engine's own list, with one toast", async ($, on) => {
  const w = world(on)
  const f = script(w)
  f.sent('l1', 'an invented question of an older file') // a user line with no origin
  f.assistant('la1')
  f.sent('l2', 'another invented question')
  f.assistant('la2')
  w.messages = [
    { role: 'user', text: 'an invented question of an older file', toolUses: [], uuid: 'l1' },
    { role: 'assistant', text: 'an answer', toolUses: [], uuid: 'la1' },
    { role: 'user', text: 'another invented question', toolUses: [], uuid: 'l2' },
    { role: 'user', text: '', toolUses: [], uuid: 'r9', toolResults: [{ tool_use_id: 't', text: 'done', isError: false }] },
  ]
  await start($)
  expect(ids(w), 'newest first').toEqual(['l2', 'l1'])
  expect(w.toasts).toEqual([FALLBACK_TOAST])
  await turnStart($)
  expect(w.toasts, 'one toast per session').toEqual([FALLBACK_TOAST])
})
