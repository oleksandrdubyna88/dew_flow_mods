// The version mark of the restart button and the set-up of the starter, with a fake `$` (restart-fixtures.tsx).
import { expect, test } from 'claude-code/testing'
import type { EngineInterface } from 'claude-code'

import { MARKETPLACE_BIN, currentRestart, isNewer, pressSetup } from '../../hooks/restart'
import { HOME, modOf, tickMinute, worldOf } from '../restart-fixtures'

// Rerun when isNewer or the parsing of versions changes.
test('versions are compared number by number; an unknown one is never newer', () => {
  expect(isNewer('2.1.333', '2.1.332')).toBe(true)
  expect(isNewer('2.1.40', '2.1.332')).toBe(false)
  expect(isNewer('2.10.0', '2.9.9')).toBe(true)
  expect(isNewer(undefined, '1.0.0')).toBe(false)
  expect(isNewer('x', '1.0.0')).toBe(false)
})

const recordOf = (version: string): string => JSON.stringify({ plugins: { 'agent-models@dew-flow-mods': [{ version }] } })
// Rerun when the check for newer versions or the record of installed plugins changes.
test('a newer linked Claude or a newer installed mod marks the button and is told once', async () => {
  const w = worldOf()
  const $ = modOf(w)
  const record = `${HOME}/.claude/plugins/installed_plugins.json`
  const needs = async (): Promise<string | undefined> => {
    await tickMinute($)
    await tickMinute($)
    return (await currentRestart($)).view.needs
  }
  expect(await needs()).toBeUndefined()
  w.link = `${HOME}/.local/share/claude/versions/2.1.333\n`
  expect(await needs()).toBe('restart ↑ 2.1.333')
  w.link = new Error('timeout') // an unreadable link marks nothing
  w.files.set(record, recordOf('1.13.1'))
  expect(await needs()).toBe('restart ↑ mod 1.13.1')
  w.files.delete(record)
  expect(await needs()).toBeUndefined()
  expect(w.toasts).toEqual(['agent-models: Claude Code 2.1.333 is installed — press restart to load it', 'agent-models: agent-models 1.13.1 is installed — press restart to load it'])
})

// Rerun when the set-up paths or the layout of the marketplace folder change.
test('set up gives the setup script the starter of the marketplace folder (the same path after every update); without that copy nothing runs', async () => {
  const w = worldOf()
  const runs: string[][] = []
  const base = modOf(w) as unknown as Record<string, Record<string, unknown>>
  const $ = {
    ...base,
    process: { ...base.process, run: async (argv: string[]) => (runs.push(argv), { exitCode: 0, stdout: 'added\n', stderr: '' }) },
    fs: { ...base.fs, exists: async (path: string) => w.files.has(path) },
  } as unknown as EngineInterface
  const starter = `${HOME}/${MARKETPLACE_BIN}/claude-run.sh`
  await pressSetup($)
  expect(runs).toEqual([])
  w.files.set(starter, '#!')
  await pressSetup($)
  expect(runs).toEqual([['bash', '/plugin/bin/claude-run-setup.sh', `${HOME}/.bashrc`, starter]])
  w.env.set('SHELL', '/usr/bin/zsh')
  await pressSetup($)
  expect(runs.at(-1)?.[2]).toBe(`${HOME}/.zshrc`)
})
