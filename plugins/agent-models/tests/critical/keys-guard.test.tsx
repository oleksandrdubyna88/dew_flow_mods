// An answered main-loop turn with no engine request seen means the organization's guard hides the requests from this mod: the session
// then gives its key's place back.
import { expect, test } from 'claude-code/testing'

import { noteKeysTurn, sawEngineRequest, startKeysTurn } from '../../hooks/keys'
import { entry, keysWorld, mode, modOf } from '../keys-fixtures'

const KEYS_REF = { plugin: 'agent-models', key: 'keys' } as const

type Step = { start: string } | { end: string; reason?: string; isUnused?: boolean } | 'request'
const turns: { name: string; steps: Step[]; hidden: boolean | undefined }[] = [
  { name: 'answered with no request seen', steps: [{ start: 't1' }, { end: 't1' }], hidden: true },
  { name: 'answered with a request seen', steps: [{ start: 't1' }, 'request', { end: 't1' }], hidden: undefined },
  { name: 'ended in an error', steps: [{ start: 't1' }, { end: 't1', reason: 'error' }], hidden: undefined },
  { name: 'aborted', steps: [{ start: 't1' }, { end: 't1', reason: 'aborted' }], hidden: undefined },
  { name: 'answered without the model (no usage)', steps: [{ start: 't1' }, { end: 't1', isUnused: true }], hidden: undefined },
  { name: 'a turn whose start was not heard (a reload)', steps: [{ start: 't1' }, { end: 't2' }, { end: 't3' }], hidden: undefined },
  { name: 'a queued turn that starts before the last one completes is decided on its own', steps: [{ start: 'A' }, 'request', { start: 'B' }, { end: 'A' }, { end: 'B' }], hidden: true },
  { name: 'a request seen later takes it back', steps: [{ start: 't1' }, { end: 't1' }, 'request'], hidden: false },
]
for (const c of turns) {
  test(`are the engine's requests hidden (${c.hidden ?? 'not decided'}): ${c.name}`, async ($, on) => {
    const w = keysWorld(on)
    mode(w, 'k1', false)
    entry(w, 'sess-1', 'k1', 100, '5000')
    const m = modOf($, w)
    for (const s of c.steps) {
      if (s === 'request') await sawEngineRequest(m)
      else if ('start' in s) startKeysTurn(s.start)
      else await noteKeysTurn(m, { turnId: s.end, reason: s.reason ?? 'answer', ...(s.isUnused === true ? {} : { usage: { input_tokens: 1 } }) })
    }
    expect((await m.state.get(KEYS_REF)).value?.hidden).toBe(c.hidden)
    expect(w.store.has('keys/session/sess-1')).toBe(c.hidden === undefined) // a hidden session holds no key's place
    expect(w.store.get('keys/mode/sess-1')).toEqual({ pick: 'k1', auto: false })
  })
}
