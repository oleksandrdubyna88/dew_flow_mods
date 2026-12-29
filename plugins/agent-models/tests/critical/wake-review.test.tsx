// A wake reads its prompts from the store after its claim: what happens during that read decides whether it may still be sent.
import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { promptsKey } from '../../hooks/wake-prompts'
import { COMPOSER, submitOf } from '../asked-fixtures'
import { advance, gate, H, mountBand, pressWake, spin, wakeWorld } from '../wake-fixtures'
import type { Ui, WakeWorld } from '../wake-fixtures'

const meanwhile: { name: string; happens: (w: WakeWorld, ui: Ui, $: Engine) => unknown; sent: string[] }[] = [
  { name: 'another session took the place of this one', happens: w => void (w.sid = 'another-session'), sent: [] },
  { name: 'the person turned the wake off', happens: (_w, ui) => pressWake(ui), sent: [] },
  { name: 'the person sent a prompt', happens: (_w, _ui, $) => $.prompt.submit(submitOf('typed by the person', COMPOSER)), sent: ['typed by the person'] },
]
for (const c of meanwhile) {
  test(`a wake that is still reading its prompts is dropped: ${c.name}`, async ($, on) => {
    const w = await wakeWorld($, on, { isDefaultOn: true })
    const ui = await mountBand($)
    await advance(w, 2_000) // armed
    const held = gate()
    w.onGet = key => {
      if (key !== promptsKey('sess-w')) return undefined
      w.onGet = undefined // the first read only
      return held.wait
    }
    await advance(w, H) // due: the claim, then the send waits for the list
    expect(w.onGet, 'the send reads the list now').toBeUndefined()
    await c.happens(w, ui, $)
    await spin()
    held.release()
    await spin()
    expect(w.sent.map(s => s.text)).toEqual(c.sent)
    await ui.unmount()
  })
}
