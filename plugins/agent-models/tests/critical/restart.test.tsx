// The restart button, with a fake `$` (restart-fixtures.tsx).
import { expect, test } from 'claude-code/testing'

import { AFTER_TURN, NO_STARTER, agentsRunning, detectStarter, pressRestart, setRestartBusy } from '../../hooks/restart'
import { HOME, MARKER, RUN, RUNTIME, modOf, stat, worldOf } from '../restart-fixtures'
import type { World } from '../restart-fixtures'

for (const c of [
  { name: 'the runtime folder is set', runtime: RUNTIME, marker: MARKER },
  { name: 'the runtime folder is empty: the cache folder, as in the starter', runtime: '', marker: `${HOME}/.cache/agent-models/restart/${RUN}.json` },
]) {
  test(`a press writes the marker where the starter looks for it, then ends Claude: ${c.name}`, async () => {
    const w = worldOf()
    w.env.set('XDG_RUNTIME_DIR', c.runtime)
    const $ = modOf(w)
    await detectStarter($)
    expect([...w.env.keys()].filter(k => k.startsWith('AGENT_MODELS_')), 'no process Claude starts inherits the run').toEqual([])
    await pressRestart($)
    expect(w.commands).toEqual(['exit'])
    expect(w.writes.at(-1)?.path).toBe(c.marker)
    expect(JSON.parse(w.writes.at(-1)?.text ?? 'null'), 'the project root, not a folder the shell went to').toEqual({ sessionId: 'sess-r', cwd: '/work/repo', pid: 4242, at: w.now, turns: 3 })
  })
}

const blocked: { name: string; world?: Partial<World>; parent?: number; isBusy?: boolean; told: string }[] = [
  { name: 'another process started Claude (nobody would start it again)', parent: 1, told: NO_STARTER },
  { name: 'a turn runs', isBusy: true, told: AFTER_TURN },
  { name: 'agents run', world: { agents: [{ status: 'running' }, { status: 'completed' }, { status: 'waiting' }] }, told: agentsRunning(2) },
  { name: 'the agent list is refused', world: { agents: new Error('the list is not known') }, told: 'the list is not known' },
]
for (const c of blocked) {
  test(`a press ends nothing and says why: ${c.name}`, async () => {
    const w = worldOf(c.world)
    if (c.parent !== undefined) w.files.set('/proc/4242/stat', stat(c.parent))
    const $ = modOf(w)
    await detectStarter($)
    setRestartBusy(c.isBusy === true)
    await pressRestart($)
    setRestartBusy(false)
    expect(w.commands).toEqual([])
    expect(w.writes).toEqual([])
    expect(w.toasts.at(-1)).toContain(c.told)
  })
}

test('running agents: only a second press within 10 s ends them', async () => {
  const w = worldOf({ agents: [{ status: 'running' }] })
  const $ = modOf(w)
  await detectStarter($)
  await pressRestart($)
  w.now += 11_000
  await pressRestart($) // too late: it asks again
  expect(w.commands).toEqual([])
  w.now += 3_000
  await pressRestart($)
  expect(w.commands).toEqual(['exit'])
})
