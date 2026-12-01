// N1 (1.15.4, todo/PLAN_agent_models_1_15_4.md): on Windows the messages list runs node by the full path WIN_NODE finds (never by
// its name: Windows looks in the current folder first). A fake `$` (the test kit's has no platform switch), cast as in restart.test.tsx.
import { expect, test } from 'claude-code/testing'
import type { EngineInterface } from 'claude-code'

import { resetPlatform } from '../hooks/platform'
import { WIN_NODE, nodeCommand, resetNodeCommand } from '../hooks/prompts'

const fakeOf = (platform: string, answer: { exitCode: number; stdout: string } | Error) => {
  const runs: string[][] = []
  const fake = {
    session: { info: async () => ({ platform }) },
    env: { get: async (n: string) => (n === 'SystemRoot' ? 'C:\\Windows' : undefined) },
    process: {
      run: async (argv: string[]) => {
        runs.push(argv)
        if (answer instanceof Error) throw answer
        return { ...answer, stderr: '' }
      },
    },
  }
  return { $: fake as unknown as EngineInterface, runs }
}
const fresh = () => {
  resetPlatform()
  resetNodeCommand()
}

test('N1 Windows: the full path from the check, found once per process; Linux: node by name with no check', async () => {
  fresh()
  const w = fakeOf('windows', { exitCode: 0, stdout: 'C:\\Program Files\\nodejs\\node.exe' })
  expect(await nodeCommand(w.$)).toBe('C:\\Program Files\\nodejs\\node.exe')
  expect(await nodeCommand(w.$)).toBe('C:\\Program Files\\nodejs\\node.exe')
  expect(w.runs).toHaveLength(1)
  expect(w.runs[0]?.[0]).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe') // PowerShell by its full path too
  expect(w.runs[0]?.at(-1)).toContain(WIN_NODE)
  fresh()
  const l = fakeOf('linux', new Error('no check on Linux'))
  expect(await nodeCommand(l.$)).toBe('node')
  expect(l.runs).toHaveLength(0)
})

test('N1 Windows: a path that is not absolute, not node.exe, no answer or a failed check is no node (the transcript road)', async () => {
  for (const answer of [{ exitCode: 0, stdout: 'node.exe' }, { exitCode: 0, stdout: '.\\node.exe' }, { exitCode: 0, stdout: 'C:\\tools\\evil.exe' }, { exitCode: 0, stdout: '' }, { exitCode: 1, stdout: 'C:\\x\\node.exe' }, new Error('timeout')]) {
    fresh()
    const w = fakeOf('windows', answer)
    expect(await nodeCommand(w.$)).toBeUndefined()
    expect(await nodeCommand(w.$)).toBeUndefined()
    expect(w.runs).toHaveLength(1) // a failure is kept for the process: no second check
  }
})
