// What the tests of the PowerShell scripts (win-*.test.mjs) share: temp folders, and a script file run in a shell that has nothing of
// the person's own Claude in its environment. No profile is loaded and no execution policy of the machine is changed.
import { after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SYSROOT = process.env.SystemRoot || 'C:\\Windows'
/** The PATH of a case holds these folders and what the case adds, never the person's own entries. */
export const SYSPATH = `${path.join(SYSROOT, 'System32')};${SYSROOT}`
/** Windows PowerShell 5.1. */
export const WINPS = path.join(SYSROOT, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
export const PLUGIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'agent-models')
/** The set-up script reads this in place of the machine's policy. */
export const POLICY = { AGENT_MODELS_SETUP_POLICY: 'RemoteSigned' }

const roots = []
after(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})
/** A new temp folder by its long name, removed after the tests of the file. */
export const temp = prefix => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)))
  roots.push(root)
  return root
}

/** Windows paths: the case may differ between the shell and Node. */
export const lc = text => text.toLowerCase()

/** Runs a script file; `env` replaces variables of the real environment whatever their case (`Path`, `PATH`). */
export const ps = (exe, script, args, { env = {}, cwd } = {}) => {
  const replaced = new Set(['psmodulepath', ...Object.keys(env).map(lc)]) // each shell finds its own modules
  const kept = Object.entries(process.env).filter(([name]) => !replaced.has(lc(name)) && !/^(agent_models_|claude|anthropic_)/i.test(name))
  const r = spawnSync(exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, ...args], {
    cwd,
    env: { ...Object.fromEntries(kept), ...env },
    encoding: 'utf8',
    timeout: 120_000,
  })
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' }
}

/** PowerShell 7 by its full path: the tests give a child a PATH without it. Only the files that use it ask. */
export const pwshPath = () => {
  const found = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', '$PSHOME'], { encoding: 'utf8', timeout: 60_000 })
  assert.equal(found.status, 0, 'PowerShell 7 (pwsh) is needed for these tests')
  return path.join(found.stdout.trim(), 'pwsh.exe')
}
