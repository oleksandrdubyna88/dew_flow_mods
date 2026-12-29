import { expect, mock, test } from 'claude-code/testing'
import type { AgentInfo, AgentStatus, On } from 'claude-code'

import { band, ok, spin, start, statusRuns, text } from '../account-fixtures'
import type { Ui } from '../account-fixtures'

// The band under the prompt: the running agents with their models, the one timer that refreshes it, and the account read of a draw.

const TICK = 2_000
const agent = (id: string, status: AgentStatus = 'running'): AgentInfo => ({ id, description: `task ${id}`, type: 'Explore', status }) as AgentInfo // the fields the band reads
const SPAWN = {
  tool_use_id: 't', prompt: 'p', description: 'd', subagentType: 'Explore', provider: { plugin: 'engine', tier: 'core' },
  parentModel: 'claude-opus-5-5', background: true, fork: false,
} as const

/** A signed-out session whose agent list the test chooses. */
const session = (on: On, list: () => AgentInfo[]) => {
  const clock = mock.clock(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.identity', () => ({ value: { deny: 'not a managed mod' } }))
  on('agent.list', () => ({ value: list() }))
  return clock
}
/** The agent rows of the band: name and model. */
const rows = async (ui: Ui): Promise<string[]> => {
  const all = (await ui.findAll({ type: 'Text' })).map(x => x.text)
  return all.flatMap((t, i) => (t === ' · Explore · ' ? [`${all[i - 1]}: ${all[i + 1]}`] : []))
}

test("each running agent's row shows its own model, and a finished agent leaves the band", async ($, on) => {
  let list: AgentInfo[] = []
  const clock = session(on, () => list)
  statusRuns(on, () => ok('{"loggedIn":false}'))
  const models = ['claude-sonnet-4-6', 'claude-opus-4-1[1m]']
  let spawned = 0
  on('agent.spawn', () => {
    spawned += 1
    return { agentId: `a${spawned}`, model: models[spawned - 1] ?? '' }
  })
  await start($)
  await $.agent.spawn(SPAWN)
  await $.agent.spawn(SPAWN)
  list = [agent('a1'), agent('a2', 'waiting'), agent('a9')] // a9 was not spawned through this mod
  await clock.advance(TICK)
  const ui = await band($)
  expect(await rows(ui)).toEqual(['task a1: sonnet-4-6', 'task a2: opus-4-1 1M', 'task a9: model ?'])
  list = [agent('a1', 'completed'), agent('a2'), agent('a9')]
  await clock.advance(TICK)
  await ui.redraw()
  expect(await rows(ui)).toEqual(['task a2: opus-4-1 1M', 'task a9: model ?'])
  await ui.unmount()
})

test('one refresh timer runs, from the first draw or the session start', async ($, on) => {
  let lists = 0
  const clock = session(on, () => {
    lists += 1
    return []
  })
  statusRuns(on, () => ok('{"loggedIn":false}'))
  const ui = await band($) // a resumed session draws with no session start
  await spin()
  lists = 0
  await clock.advance(TICK)
  expect(lists, 'the draw started the timer').toBe(1)
  await start($)
  await start($)
  lists = 0
  await clock.advance(TICK)
  expect(lists, 'the session starts added no second one').toBe(1)
  await ui.unmount()
})

test('a failed account read is not started again by the draws that follow it', async ($, on) => {
  session(on, () => [])
  const runs = statusRuns(on, () => ({ ...ok(''), exitCode: 1 }))
  await start($)
  expect(runs.n).toBe(1)
  const ui = await band($)
  await ui.redraw()
  await ui.redraw()
  await spin()
  expect(runs.n).toBe(1)
  expect(await text(ui, 'account ? (claude exited 1)')).toBeDefined()
  await ui.unmount()
})
