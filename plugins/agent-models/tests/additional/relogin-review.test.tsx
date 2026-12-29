// The mark of a guarded normal login, and the labels an automatic move may choose. A fake `$` (relogin-fixtures.tsx).
import { expect, test } from 'claude-code/testing'

import { limitStop } from '../../hooks/auto-restart'
import { moveTarget, noteKeysTurn, sawEngineRequest, startKeysTurn } from '../../hooks/keys'
import { ACCOUNT, KEYS_FILE, fresh, keyLoginWorld, markerOf, reading, worldOf } from '../relogin-fixtures'
import type { World } from '../relogin-fixtures'

type Mod = Awaited<ReturnType<typeof fresh>>
const GUARDED = `keys/guarded/${ACCOUNT}`

/** A turn whose requests this mod saw, or one that was answered with none seen (a guard hides them). */
const turn = async ($: Mod, isSeen: boolean): Promise<void> => {
  startKeysTurn('t1')
  if (isSeen) await sawEngineRequest($)
  await noteKeysTurn($, { turnId: 't1', reason: 'answer', usage: {} })
}
for (const c of [
  { name: 'the normal login, hidden requests: set', world: worldOf, isMarked: false, isSeen: false, isMarkedAfter: true },
  { name: 'the normal login, seen requests: cleared', world: worldOf, isMarked: true, isSeen: true, isMarkedAfter: false },
  { name: 'a key login, hidden requests: not set', world: keyLoginWorld, isMarked: false, isSeen: false, isMarkedAfter: false },
  { name: 'a key login, seen requests: not cleared', world: keyLoginWorld, isMarked: true, isSeen: true, isMarkedAfter: true },
]) {
  // Rerun when the guarded mark, or who writes it, changes.
  test(`only a turn on the normal login changes the mark that its requests are hidden: ${c.name}`, async () => {
    const w = c.world()
    if (c.isMarked) w.store.set(GUARDED, w.now - 1000)
    const $ = await fresh(w)
    for (let i = 0; i < 60; i += 1) await Promise.resolve()
    await turn($, c.isSeen)
    expect(w.store.has(GUARDED)).toBe(c.isMarkedAfter)
  })
}

for (const c of [
  { name: 'at the limit of the normal login', move: async ($: Mod, w: World) => (await limitStop($), markerOf(w).login) },
  { name: 'by the choice of a key for a move', move: async ($: Mod) => { const to = await moveTarget($, ''); return to !== undefined && 'label' in to ? to.label : undefined } },
]) {
  // Rerun when the choice of a key for a restart or the rule for labels changes.
  test(`a key with a label the starter cannot read is never taken for a restart: ${c.name}`, async () => {
    const w = worldOf()
    w.files.set(KEYS_FILE, JSON.stringify([{ label: 'my key', account: 'a@x', token: 'tok-a' }, { label: 'k2', account: 'b@x', token: 'tok-b' }]))
    w.store.set('keys/mode/sess-l', { pick: null, auto: true })
    reading(w, 'my key', 1) // the most left
    reading(w, 'k2', 50)
    const $ = await fresh(w)
    expect(await c.move($, w)).toBe('k2')
    expect([...w.store.values()].some(v => (v as { key?: string } | undefined)?.key === 'my key'), 'no place is left taken on it').toBe(false)
  })
}
