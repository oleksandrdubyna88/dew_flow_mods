// M1 (1.13.2, research/PLAN_agent_models_1_13_2.md): the update message, told once per OS user. A fake `$` (the test kit's engine `$`
// has no store noun), cast to EngineInterface as in keys-fixtures.tsx.
import { expect, test } from 'claude-code/testing'
import type { EngineInterface } from 'claude-code'

import { MOD_VERSION, NOTE_MS, resetNotes, tellUpdate, updateText } from '../hooks/notes'

const worldOf = (seen?: unknown, isToastRefused = false) => {
  const store = new Map<string, unknown>(seen === undefined ? [] : [['notes/seenVersion', seen]])
  const toasts: { text: string; timeoutMs?: number }[] = []
  const $ = {
    store: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => void store.set(k, v) },
    ui: {
      toast: (text: string, options?: { timeoutMs?: number }) => {
        if (isToastRefused) throw new Error('no toast here')
        toasts.push({ text, timeoutMs: options?.timeoutMs })
      },
    },
  } as unknown as EngineInterface
  return { $, store, toasts }
}

test('M1 updateText: the header and the versions between, newest first, at most four', () => {
  expect(updateText('1.11.2', '1.13.2').split('\n')).toEqual([
    'agent-models updated 1.11.2 → 1.13.2',
    expect.stringMatching(/^1\.13\.2: /),
    expect.stringMatching(/^1\.13\.1: /),
    expect.stringMatching(/^1\.13\.0: /),
    expect.stringMatching(/^1\.12\.0: /),
  ])
  expect(updateText('1.13.1', '1.13.2').split('\n')).toHaveLength(2)
  expect(updateText(undefined, '1.13.2').split('\n')).toEqual(['agent-models 1.13.2', expect.stringMatching(/^1\.13\.2: /)]) // nothing recorded: its own line only
})

test('M1 a newer version is told once for 15 s and recorded; the next start, the same version, a -p run tell nothing', async () => {
  resetNotes()
  const w = worldOf('1.11.2')
  await tellUpdate(w.$, true, '1.13.2')
  expect(w.toasts).toHaveLength(1)
  expect(w.toasts[0]).toEqual({ text: updateText('1.11.2', '1.13.2'), timeoutMs: NOTE_MS })
  expect(w.store.get('notes/seenVersion')).toBe('1.13.2')
  await tellUpdate(w.$, true, '1.13.2') // the same process
  resetNotes()
  await tellUpdate(w.$, true, '1.13.2') // a new process, already seen
  expect(w.toasts).toHaveLength(1)
  resetNotes()
  const p = worldOf('1.11.2')
  await tellUpdate(p.$, false, '1.13.2')
  expect(p.toasts).toEqual([])
  expect(p.store.get('notes/seenVersion')).toBe('1.11.2')
  resetNotes()
  const fresh = worldOf()
  await tellUpdate(fresh.$, true)
  expect(fresh.toasts[0]?.text.split('\n')[0]).toBe(`agent-models ${MOD_VERSION}`)
  resetNotes()
})

test('M1 a refused message records nothing: a later session tells it again', async () => {
  resetNotes()
  const w = worldOf('1.11.2', true)
  await tellUpdate(w.$, true, '1.13.2')
  expect(w.store.get('notes/seenVersion')).toBe('1.11.2')
  resetNotes()
})
