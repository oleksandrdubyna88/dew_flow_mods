// The commands that start node and Claude: on Windows a full path, because Windows looks for a plain name in the current folder first (a project's own
// node.exe would run). A fake `$` (the test kit's has no platform switch).
import { expect, test } from 'claude-code/testing'
import type { EngineInterface } from 'claude-code'

import { resetPlatform } from '../../hooks/platform'
import { nodeCommand, resetNodeCommand, runStatus, STATUS_ARGV } from '../../hooks/prompts'

const NODE = 'C:\\Program Files\\nodejs\\node.exe'
const cases: { name: string; platform?: string; answer: string | Error; node: string | undefined }[] = [
  { name: 'Windows, a full path', answer: NODE, node: NODE },
  { name: 'Windows, a plain name', answer: 'node.exe', node: undefined },
  { name: 'Windows, a path in the current folder', answer: '.\\node.exe', node: undefined },
  { name: 'Windows, another program', answer: 'C:\\tools\\evil.exe', node: undefined },
  { name: 'Windows, nothing found', answer: '', node: undefined },
  { name: 'Windows, the look-up failed', answer: new Error('timeout'), node: undefined },
  { name: 'Linux, by name with no look-up', platform: 'linux', answer: NODE, node: 'node' },
]
for (const c of cases) {
  test(`on Windows node is started by its full path or not at all: ${c.name}`, async () => {
    resetPlatform()
    resetNodeCommand()
    const programs: (string | undefined)[] = []
    const $ = {
      session: { info: async () => ({ platform: c.platform ?? 'windows' }) },
      env: { get: async (n: string) => (n === 'SystemRoot' ? 'C:\\Windows' : undefined) },
      process: {
        run: async (argv: string[]) => {
          programs.push(argv[0])
          if (c.answer instanceof Error) throw c.answer
          return { exitCode: 0, stdout: c.answer, stderr: '' }
        },
      },
    } as unknown as EngineInterface
    expect(await nodeCommand($)).toBe(c.node)
    expect(programs, 'PowerShell by its full path too').toEqual(c.platform === 'linux' ? [] : ['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'])
  })
}

for (const c of [
  { name: 'Windows, through PowerShell by its full path', platform: 'windows', program: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe' },
  { name: 'Linux, by name', platform: 'linux', program: STATUS_ARGV[0] },
]) {
  test(`the account is read through the fixed look-up on Windows, where exit 127 is a missing Claude, and by name on Linux: ${c.name}`, async () => {
    resetPlatform()
    let answer = { exitCode: 0, stdout: '{}', stderr: '' }
    const programs: (string | undefined)[] = []
    const $ = {
      session: { info: async () => ({ platform: c.platform }) },
      env: { get: async (n: string) => (n === 'SystemRoot' ? 'C:\\Windows' : undefined) },
      process: { run: async (argv: string[]) => (programs.push(argv[0]), answer) },
    } as unknown as EngineInterface
    expect(await runStatus($)).toEqual(answer)
    answer = { exitCode: 127, stdout: '', stderr: '' }
    if (c.platform === 'windows') expect(await runStatus($).catch((e: unknown) => String(e))).toContain('ENOENT') // the band: `claude not on PATH`
    expect(new Set(programs)).toEqual(new Set([c.program]))
  })
}
