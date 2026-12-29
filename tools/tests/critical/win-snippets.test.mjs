// The PowerShell snippets inside the TypeScript of agent-models, cut out of the source and run as the mod runs them (hooks/platform.ts):
// Windows PowerShell 5.1 with the UTF-8 prefix, the data in environment variables.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'

import { PLUGIN, WINPS, lc, temp } from '../../win.fixture.mjs'

/** The value of `export const <name>` in a source file: a string, or a list of strings joined with '; '. */
const exported = (file, name) => {
  const source = fs.readFileSync(path.join(PLUGIN, 'hooks', file), 'utf8')
  const value = new RegExp(`^export const ${name} = ('.*'|\\[\\n[^]*?\\n\\]\\.join\\('; '\\))$`, 'm').exec(source)?.[1]
  assert.ok(value, `${name} was not found in hooks/${file}`)
  return Function(`return ${value}`)()
}
const PREFIX = exported('platform.ts', 'PS_UTF8')
const MODULES = `${process.env.ProgramFiles || 'C:\\Program Files'}\\WindowsPowerShell\\Modules;${path.dirname(WINPS)}\\Modules`

/** Runs a snippet; returns its output. */
const run = (file, name, env, { input, cwd } = {}) => {
  const kept = Object.entries(process.env).filter(([key]) => !['path', 'psmodulepath'].includes(lc(key)) || (lc(key) === 'path' && !('PATH' in env)))
  const r = spawnSync(WINPS, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', PREFIX + exported(file, name)], {
    env: { ...Object.fromEntries(kept), PSModulePath: MODULES, ...env },
    input,
    cwd,
    encoding: 'utf8',
    timeout: 60_000,
  })
  assert.equal(r.status, 0, `${name}: ${r.stderr}`)
  return r.stdout.trim()
}

test('a process is known by its parent and its start time, and a process that ended is gone', () => {
  const own = JSON.parse(run('procs.ts', 'WIN_PROCESS', { AM_PID: String(process.pid) }))
  assert.equal(own.parent, String(process.ppid))
  assert.match(own.start, /^\d+$/)
  const ended = spawnSync(process.execPath, ['-e', ''])
  assert.deepEqual(JSON.parse(run('procs.ts', 'WIN_PROCESS', { AM_PID: String(ended.pid) })), { gone: true })
})

test('the children of a process are a list also when there is one, without the PowerShell that asks', async () => {
  const helper = spawn(process.execPath, ['-e', `
    const child = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' })
    console.log(child.pid)
    setTimeout(() => {}, 60000)`], { stdio: ['ignore', 'pipe', 'inherit'] })
  let child
  try {
    const [line] = await once(helper.stdout, 'data', { signal: AbortSignal.timeout(20_000) })
    child = Number(line)
    const { kids } = JSON.parse(run('procs.ts', 'WIN_CHILDREN', { AM_PID: String(helper.pid) }))
    assert.ok(Array.isArray(kids), JSON.stringify(kids))
    assert.deepEqual(kids.map(kid => kid.pid), [String(child)])
  } finally {
    helper.kill()
    if (child) process.kill(child)
  }
})

test('a state file is created and then replaced, letters of any language included, and no temp file is left', () => {
  const dir = temp('win-write-')
  const file = path.join(dir, 'keys.json')
  for (const text of ['{"a":1}', '{"b":"ключ"}']) {
    run('keys-store.ts', 'WIN_WRITE', { AM_PATH: file }, { input: text })
    assert.equal(fs.readFileSync(file, 'utf8'), text)
  }
  assert.deepEqual(fs.readdirSync(dir), ['keys.json'])
})

test('the rights check names everybody else who may open the keys file, and nobody when only the owner may', () => {
  const dir = temp('win-acl-')
  const state = path.join(dir, 'state')
  const file = path.join(dir, 'keys.json')
  fs.mkdirSync(state)
  fs.writeFileSync(file, '{}')
  const opened = spawnSync('icacls', [file, '/grant', '*S-1-1-0:R'], { encoding: 'utf8' })
  assert.equal(opened.status, 0, opened.stdout + opened.stderr)
  const items = JSON.parse(run('keys-store.ts', 'WIN_ACL', { AM_DIR: dir }))
  assert.deepEqual(items.map(item => [lc(item.path), item.bad]), [[lc(dir), []], [lc(state), []], [lc(file), ['Everyone']]])
})

test('node.exe is taken from the first absolute folder of PATH that has it, never by a relative entry or from the session folder', () => {
  const root = temp('win-node-')
  const at = name => path.join(root, name)
  for (const name of ['project', 'beside', 'empty', 'trusted dir']) fs.mkdirSync(at(name))
  for (const name of ['project', 'beside', 'trusted dir']) fs.writeFileSync(path.join(at(name), 'node.exe'), name)
  // the session folder is `project`; two entries reach `beside` without naming a drive
  const PATH = ['.', '..\\beside', at('beside').slice(2), at('project'), at('empty'), `"${at('trusted dir')}"`].join(';')
  assert.equal(lc(run('prompts.ts', 'WIN_NODE', { PATH }, { cwd: at('project') })), lc(path.join(at('trusted dir'), 'node.exe')))
})
