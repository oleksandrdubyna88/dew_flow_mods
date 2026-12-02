// P1, P2 (1.15.6, todo/PLAN_agent_models_1_15_6.md): Claude Code 2.1.334 refuses a mod's `$.fs` call on a /proc path of the Claude
// process itself (`failed: UNHELD`); `processInfo` then reads the same `stat` through `cat`. The fake `$` is cast to
// EngineInterface as in restart.test.tsx (the test kit's engine `$` has no fs or process nouns).
import { expect, test } from 'claude-code/testing'
import type { EngineInterface } from 'claude-code'

import { resetPlatform } from '../hooks/platform'
import { parentPid, procStart, processInfo } from '../hooks/procs'

const STAT = '4242 (claude (x) y) S 777 4242 4242 0 -1 4194560 0 0 0 0 0 0 0 0 20 0 9 0 123456 0 0'
const UNHELD = (path: string) => new Error(`agent-models: $.fs.read(${path}) failed: UNHELD`)

type Answer = { exitCode: number; stdout: string; stderr: string } | Error
const linuxOf = (read: (path: string) => Promise<string>, answer: Answer) => {
  resetPlatform()
  const runs: string[][] = []
  const $ = {
    session: { info: async () => ({ platform: 'linux' }) },
    fs: { read },
    process: { run: async (argv: string[]) => (runs.push(argv), answer instanceof Error ? Promise.reject(answer) : answer) },
  } as unknown as EngineInterface
  return { $, runs }
}

test('P1 the own /proc entry refused as UNHELD: the parent and the start come from cat, parsed as the same text read directly', async () => {
  const p = linuxOf(path => Promise.reject(UNHELD(path)), { exitCode: 0, stdout: STAT, stderr: '' })
  expect(await processInfo(p.$, '4242')).toEqual({ parent: parentPid(STAT), start: procStart(STAT) })
  expect(parentPid(STAT)).toBe('777')
  expect(procStart(STAT)).toBe('123456')
  expect(p.runs).toEqual([['cat', '/proc/4242/stat']])
  const direct = linuxOf(async () => STAT, new Error('cat must not run'))
  expect(await processInfo(direct.$, 4242)).toEqual({ parent: '777', start: '123456' }) // an older Claude: the direct read, no cat
  expect(direct.runs).toEqual([])
})

test('P2 after UNHELD: a missing file is gone, any other cat failure is not known; another read error and a non-digit pid never start cat', async () => {
  const gone = linuxOf(path => Promise.reject(UNHELD(path)), { exitCode: 1, stdout: '', stderr: 'cat: /proc/4242/stat: No such file or directory\n' })
  expect(await processInfo(gone.$, '4242')).toBeUndefined()
  for (const answer of [
    { exitCode: 1, stdout: '', stderr: 'cat: /proc/4242/stat: Permission denied\n' },
    { exitCode: 0, stdout: '  \n', stderr: '' },
    { exitCode: 143, stdout: '', stderr: '' }, // killed at the timeout
    new Error('the call was refused'),
  ]) {
    const p = linuxOf(path => Promise.reject(UNHELD(path)), answer)
    await expect(processInfo(p.$, '4242')).rejects.toThrow()
  }
  const eacces = linuxOf(() => Promise.reject(new Error('agent-models: $.fs.read(/proc/9/stat) failed: EACCES')), { exitCode: 0, stdout: STAT, stderr: '' })
  await expect(processInfo(eacces.$, '9')).rejects.toThrow(/EACCES/)
  expect(eacces.runs).toEqual([])
  const odd = linuxOf(path => Promise.reject(UNHELD(path)), { exitCode: 0, stdout: STAT, stderr: '' })
  await expect(processInfo(odd.$, '1/../self')).rejects.toThrow()
  expect(odd.runs).toEqual([])
  resetPlatform()
})
