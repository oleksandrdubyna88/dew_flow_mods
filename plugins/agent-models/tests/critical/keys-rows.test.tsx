// What a session with no saved choice sends with: the default auto, or the normal login.
import { expect, test } from 'claude-code/testing'

import { keysFetch, setKeysInteractive } from '../../hooks/keys'
import { apiAnswer, engineRequest, keysWorld, mode, MODEL_URL, modOf } from '../keys-fixtures'
import type { KeysWorld } from '../keys-fixtures'

const defaults: { name: string; given?: (w: KeysWorld) => void; isPrint?: boolean; token: string }[] = [
  { name: 'more than one key: auto takes the key with the most left', token: 'tok-two' },
  { name: 'the person chose the normal login', given: w => mode(w, null, false), token: '[redacted]' },
  { name: 'one key only: the normal login', given: w => void (w.keysText = JSON.stringify([{ label: 'only', account: '', token: 'tok-only' }])), token: '[redacted]' },
  { name: 'a -p run: the normal login', isPrint: true, token: '[redacted]' },
]
for (const c of defaults) {
  test(`a session's default login: ${c.name}`, async ($, on) => {
    const w = keysWorld(on)
    for (const k of ['k1', 'k2', 'k3']) w.store.set(`keys/reading/${k}`, { at: w.now, sevenDay: { used: k === 'k2' ? 5 : 50 } })
    c.given?.(w)
    setKeysInteractive(c.isPrint !== true)
    try {
      await keysFetch(modOf($, w), { url: MODEL_URL, init: engineRequest }, x => apiAnswer(w, (x as { init?: { headers?: Record<string, string> } }).init))
    } finally {
      setKeysInteractive(true)
    }
    expect(w.sent).toEqual([{ token: c.token, isProbe: false }])
  })
}
