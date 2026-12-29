// The parent and the start time of a process on Linux. The fake `$` is cast to EngineInterface: the test kit's has no fs or process nouns.
import { expect, test } from 'claude-code/testing'
import type { EngineInterface } from 'claude-code'

import { resetPlatform } from '../../hooks/platform'
import { processInfo } from '../../hooks/procs'

const STAT = '4242 (claude (x) y) S 777 4242 4242 0 -1 4194560 0 0 0 0 0 0 0 0 20 0 9 0 123456 0 0'

for (const c of [
  { name: 'read directly', read: async () => STAT, runs: [] },
  { name: 'Claude Code refuses a mod the /proc entry of Claude itself: read through cat', read: async (path: string) => Promise.reject(new Error(`agent-models: $.fs.read(${path}) failed: UNHELD`)), runs: [['cat', '/proc/4242/stat']] },
]) {
  test(`the parent and the start time of Claude's process: ${c.name}`, async () => {
    resetPlatform()
    const runs: string[][] = []
    const $ = {
      session: { info: async () => ({ platform: 'linux' }) },
      fs: { read: c.read },
      process: { run: async (argv: string[]) => (runs.push(argv), { exitCode: 0, stdout: STAT, stderr: '' }) },
    } as unknown as EngineInterface
    expect(await processInfo($, '4242')).toEqual({ parent: '777', start: '123456' })
    expect(runs).toEqual(c.runs)
  })
}
