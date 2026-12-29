import { expect, test } from 'claude-code/testing'

import { GLOBAL_CONFLICT, GLOBAL_KEY } from '../../hooks/wake-global'
import { promptsKey } from '../../hooks/wake-prompts'
import { hasText, mountBand, openList, pressKey, wakeWorld } from '../wake-fixtures'
import type { WakeWorld } from '../wake-fixtures'

const LIST_KEY = promptsKey('sess-w')
const textsIn = (w: WakeWorld, key: string): string[] => (w.store.get(key) as { items: { text: string }[] } | undefined)?.items.map(x => x.text) ?? []
const theirs = { items: [{ id: 1, text: 'from another session', onRev: 0 }], nextId: 2 }

for (const c of [
  { name: 'once: the prompt is written again beside the other one', losses: 1, global: ['from another session', 'alpha'], local: [], isTold: false },
  { name: 'twice: the prompt stays local and the person is told', losses: 2, global: ['from another session'], local: ['alpha'], isTold: true },
]) {
  // Rerun when the write of `wake/global` or its read-back changes.
  test(`another session overwrites the global list right after our write, ${c.name}`, async ($, on) => {
    const w = await wakeWorld($, on, { isDefaultOn: true })
    w.store.set(LIST_KEY, { items: [{ id: 1, text: 'alpha', isPaused: false }], nextId: 2, isDefaultPaused: false })
    const ui = await mountBand($)
    await openList(ui)
    let losses = 0
    w.onGet = key => {
      if (key !== GLOBAL_KEY || losses === c.losses || !textsIn(w, GLOBAL_KEY).includes('alpha')) return undefined
      losses += 1 // the read-back of our write: the other session's write is there instead
      w.store.set(GLOBAL_KEY, theirs)
      return undefined
    }
    await pressKey(ui, 'wake-global-1')
    w.onGet = undefined
    expect(losses).toBe(c.losses)
    expect(textsIn(w, GLOBAL_KEY)).toEqual(c.global)
    expect(textsIn(w, LIST_KEY)).toEqual(c.local)
    expect(await hasText(ui, GLOBAL_CONFLICT)).toBe(c.isTold)
    await ui.unmount()
  })
}
