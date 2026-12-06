// The fixed Windows PowerShell snippets of agent-models 1.15.0, run as written in the TypeScript sources:
//   WIN_PROCESS, WIN_CHILDREN   plugins/agent-models/hooks/procs.ts
//   WIN_ACL, WIN_WRITE, WIN_REMOVE   plugins/agent-models/hooks/keys-store.ts
//   WIN_NODE   plugins/agent-models/hooks/prompts.ts (1.15.4)
// Each is `export const NAME = [ '...', "...", ].join('; ')` or `export const NAME = '...'`; the text is cut out of the source by
// its export name and evaluated here, so the test runs the real text and not a copy. Data goes in AM_PID / AM_PATH / AM_DIR.
// Windows only (the job `mods · windows` of ci.yml); anywhere else the tests are skipped. Windows PowerShell 5.1 runs every case
// with -NoProfile -NonInteractive -ExecutionPolicy Bypass; no profile is read, no policy is changed.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const WIN = process.platform === 'win32'
const SKIP = WIN ? false : 'Windows only: the PowerShell snippets of the mod'
const HERE = path.dirname(fileURLToPath(import.meta.url))
const HOOKS = path.join(HERE, '..', 'plugins', 'agent-models', 'hooks')
const SYSROOT = process.env.SystemRoot || 'C:\\Windows'
const WINPS = path.join(SYSROOT, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')

// The snippet exported as `name` by a TypeScript source: an array literal joined with '; ', or one string.
const snippet = (file, name) => {
  const src = fs.readFileSync(path.join(HOOKS, file), 'utf8')
  const head = new RegExp(`export const ${name}(?:\\s*:\\s*[^=\\n]+)?\\s*=\\s*`).exec(src)
  assert.ok(head, `${name} is not exported by ${file}`)
  const rest = src.slice(head.index + head[0].length)
  if (rest.startsWith('[')) {
    const end = rest.search(/\n\]\.join\('; '\)/)
    assert.ok(end > 0, `${name}: the array does not end with ].join('; ')`)
    return Function(`return [${rest.slice(1, end)}]`)().join('; ')
  }
  const line = rest.split('\n')[0].replace(/;\s*$/, '')
  return Function(`return ${line}`)()
}

const roots = []
after(() => {
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true })
})
const temp = () => {
  const r = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'win-snippets-')))
  roots.push(r)
  return r
}

const PS51_MODULES = `${process.env.ProgramFiles || 'C:\\Program Files'}\\WindowsPowerShell\\Modules;${SYSROOT}\\System32\\WindowsPowerShell\\v1.0\\Modules`

const UTF8_PREFIX = '[Console]::InputEncoding = [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false; '

// One run: the snippet as the -Command text, the data in the environment, an optional stdin.
const run = (code, env = {}, input) => {
  const r = spawnSync(WINPS, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', code], {
    env: { ...process.env, PSModulePath: PS51_MODULES, ...env }, // as the mod runs it (platform.ts ps51Env): 5.1's own module path
    input,
    encoding: 'utf8',
    timeout: 60000,
  })
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', out: (r.stdout ?? '').trim() }
}

const asList = (v) => (Array.isArray(v) ? v : v === null || v === undefined ? [] : [v]) // 5.1 may print one object, not an array

test('WIN_PROCESS: this process has its parent and a start made of digits; a dead pid is {"gone":true}', { skip: SKIP }, () => {
  const code = snippet('procs.ts', 'WIN_PROCESS')
  const r = run(code, { AM_PID: String(process.pid) })
  assert.equal(r.status, 0, r.stderr)
  const v = JSON.parse(r.out)
  assert.equal(v.parent, String(process.ppid))
  assert.match(v.start, /^\d+$/)
  // a pid that is gone: a child that has ended
  const dead = spawnSync(process.execPath, ['-e', ''], { encoding: 'utf8' })
  assert.equal(dead.status, 0)
  const g = run(code, { AM_PID: String(dead.pid) })
  assert.equal(g.status, 0, g.stderr)
  assert.deepEqual(JSON.parse(g.out), { gone: true })
})

// A helper node process (the one whose children are listed) with `n` children of its own, each one asleep for 30 s.
const withKids = async (n, fn) => {
  const helper = spawn(
    process.execPath,
    ['-e', `const { spawn } = require('node:child_process'); const k = []; for (let i = 0; i < ${n}; i++) k.push(spawn(process.execPath, ['-e', 'setTimeout(()=>{},30000)'], { stdio: 'ignore' }).pid); console.log(JSON.stringify(k)); setTimeout(()=>{},30000)`],
    { stdio: ['ignore', 'pipe', 'ignore'] },
  )
  let kids = []
  try {
    kids = await new Promise((resolve, reject) => {
      let buf = ''
      helper.stdout.on('data', (d) => {
        buf += d
        if (buf.includes('\n')) resolve(JSON.parse(buf.trim()))
      })
      helper.once('error', reject)
      helper.once('exit', () => reject(new Error('the helper ended early')))
      setTimeout(() => reject(new Error('the helper did not start')), 20000)
    })
    await fn(helper.pid, kids)
  } finally {
    for (const pid of kids) {
      try {
        process.kill(pid)
      } catch {
        // already gone
      }
    }
    helper.kill()
  }
}

for (const n of [0, 1, 2]) {
  test(`WIN_CHILDREN: a process with ${n} child process(es) lists ${n}; the snippet's own powershell is never listed`, { skip: SKIP }, async () => {
    const code = snippet('procs.ts', 'WIN_CHILDREN')
    await withKids(n, async (helperPid, kidPids) => {
      const r = run(code, { AM_PID: String(helperPid) })
      assert.equal(r.status, 0, r.stderr)
      const v = JSON.parse(r.out)
      const list = asList(v.kids)
      assert.equal(list.length, n, r.out)
      assert.deepEqual(list.map((k) => k.pid).sort(), kidPids.map(String).sort())
      assert.ok(list.every((k) => k.pid !== v.me), 'its own pid is not listed')
      assert.ok(list.every((k) => typeof k.age === 'number' && /node/i.test(k.name)), r.out)
    })
  })
}

test('WIN_CHILDREN: a dead pid is {"gone":true}', { skip: SKIP }, () => {
  const dead = spawnSync(process.execPath, ['-e', ''], { encoding: 'utf8' })
  const r = run(snippet('procs.ts', 'WIN_CHILDREN'), { AM_PID: String(dead.pid) })
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(JSON.parse(r.out), { gone: true })
})

test('WIN_WRITE: creates, then replaces; no temp file (starting with a dot) is left', { skip: SKIP }, () => {
  const code = snippet('keys-store.ts', 'WIN_WRITE')
  const dir = temp()
  const target = path.join(dir, 'keys.json')
  const a = run(code, { AM_PATH: target }, '{"a":1}')
  assert.equal(a.status, 0, a.stderr)
  assert.equal(fs.readFileSync(target, 'utf8'), '{"a":1}')
  const b = run(code, { AM_PATH: target }, '{"b":22}')
  assert.equal(b.status, 0, b.stderr)
  assert.equal(fs.readFileSync(target, 'utf8'), '{"b":22}')
  assert.deepEqual(fs.readdirSync(dir), ['keys.json'])
})

test('WIN_WRITE: an unwritable target is exit 1 with a message and no temp file', { skip: SKIP }, () => {
  const dir = temp()
  const r = run(snippet('keys-store.ts', 'WIN_WRITE'), { AM_PATH: path.join(dir, 'no-such-folder', 'keys.json') }, 'x')
  assert.equal(r.status, 1)
  assert.ok(r.stderr.trim() !== '', 'a message on stderr')
  assert.deepEqual(fs.readdirSync(dir), [])
})

test('WIN_WRITE: non-ASCII text on stdin round-trips with the UTF-8 console prefix (without it: reported, not asserted)', { skip: SKIP }, (t) => {
  const code = snippet('keys-store.ts', 'WIN_WRITE')
  const dir = temp()
  const plain = path.join(dir, 'plain.json')
  const p = run(code, { AM_PATH: plain }, 'клю')
  t.diagnostic(`without the prefix: exit ${p.status}, ${fs.existsSync(plain) && fs.readFileSync(plain, 'utf8') === 'клю' ? 'round-trips' : 'does NOT round-trip'}`)
  const target = path.join(dir, 'utf8.json')
  const r = run(UTF8_PREFIX + code, { AM_PATH: target }, 'клю')
  assert.equal(r.status, 0, r.stderr)
  assert.equal(fs.readFileSync(target, 'utf8'), 'клю')
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith('.')), [])
})

// The one-line function exported as `name` by a TypeScript source (`export const name = (x: T): T => expr`), its types cut away, so a
// test uses the names the mod computes and never a guessed copy.
const lineFunction = (file, name) => {
  const src = fs.readFileSync(path.join(HOOKS, file), 'utf8')
  const m = new RegExp(`^export const ${name} = \\((\\w+): string\\): string => (.+)$`, 'm').exec(src)
  if (m === null) throw new Error(`${name} is not a one-line (x: string): string function in ${file}`)
  return new Function(m[1], `return ${m[2]}`)
}

// 1.19.1 (research/PLAN_agent_models_1_19_1.md): the file forms of `A@x.com` and `a@x.com` (fileLabelOf in keys-store.ts) on a real
// Windows file system: `^` stands in a name, and the two files stay apart where the old names (`A@x.com`, `a@x.com`) were one file.
test('WIN_WRITE and WIN_REMOVE: the file forms of two labels that differ only in case are two files', { skip: SKIP }, () => {
  const write = snippet('keys-store.ts', 'WIN_WRITE')
  const remove = snippet('keys-store.ts', 'WIN_REMOVE')
  const fileLabelOf = lineFunction('keys-store.ts', 'fileLabelOf')
  const dir = temp()
  const upperName = `reading.${fileLabelOf('A@x.com')}.json`
  const lowerName = `reading.${fileLabelOf('a@x.com')}.json`
  assert.notEqual(upperName.toLowerCase(), lowerName.toLowerCase())
  const upper = path.join(dir, upperName)
  const lower = path.join(dir, lowerName)
  for (const [target, text] of [[upper, '{"k":"upper"}'], [lower, '{"k":"lower"}']]) {
    const r = run(write, { AM_PATH: target }, text)
    assert.equal(r.status, 0, r.stderr)
  }
  assert.equal(fs.readFileSync(upper, 'utf8'), '{"k":"upper"}')
  assert.equal(fs.readFileSync(lower, 'utf8'), '{"k":"lower"}')
  assert.deepEqual(fs.readdirSync(dir).sort(), [upperName, lowerName].sort())
  const r = run(remove, { AM_PATH: upper })
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(fs.readdirSync(dir), [lowerName])
})

test('fileLabelOf is read from the source as the mod computes it (on every platform)', () => {
  const fileLabelOf = lineFunction('keys-store.ts', 'fileLabelOf')
  assert.equal(fileLabelOf('a@x.com'), 'a@x.com')
  assert.equal(fileLabelOf('A@x.Com'), '^a@x.^com')
})

test('WIN_REMOVE: removes the file; a missing file is exit 0', { skip: SKIP }, () => {
  const code = snippet('keys-store.ts', 'WIN_REMOVE')
  const dir = temp()
  const target = path.join(dir, 'keys.json')
  fs.writeFileSync(target, 'x')
  const a = run(code, { AM_PATH: target })
  assert.equal(a.status, 0, a.stderr)
  assert.ok(!fs.existsSync(target))
  const b = run(code, { AM_PATH: target })
  assert.equal(b.status, 0, b.stderr)
})

test('WIN_ACL: the folder, its state folder and keys.json each give a path, an owner and the list of entries that let others in', { skip: SKIP }, () => {
  const code = snippet('keys-store.ts', 'WIN_ACL')
  const dir = temp()
  fs.mkdirSync(path.join(dir, 'state'))
  fs.writeFileSync(path.join(dir, 'keys.json'), '{}')
  const r = run(code, { AM_DIR: dir })
  assert.equal(r.status, 0, r.stderr)
  const items = asList(JSON.parse(r.out)) // one item may print as an object, not an array
  assert.deepEqual(
    items.map((it) => it.path.toLowerCase()),
    [dir, path.join(dir, 'state'), path.join(dir, 'keys.json')].map((p) => p.toLowerCase()),
  )
  for (const it of items) {
    assert.match(it.owner, /^S-1-/, r.out)
    assert.ok(asList(it.bad).every((n) => typeof n === 'string'), r.out)
  }
  // only the folder: one item, the others are skipped
  const alone = temp()
  const a = run(code, { AM_DIR: alone })
  assert.equal(a.status, 0, a.stderr)
  assert.equal(asList(JSON.parse(a.out)).length, 1, a.out)
})

test('WIN_ACL: a missing folder gives nothing to check ([]) or exit 1; never a false item', { skip: SKIP }, () => {
  const m = run(snippet('keys-store.ts', 'WIN_ACL'), { AM_DIR: path.join(temp(), 'missing') })
  if (m.status === 0) assert.deepEqual(asList(JSON.parse(m.out)), [], m.out)
  else assert.equal(m.status, 1, m.stderr)
})

test('WIN_NODE: the first absolute PATH folder with node.exe; a decoy node.exe in the current folder and a relative PATH entry are never taken', { skip: SKIP }, () => {
  const code = snippet('prompts.ts', 'WIN_NODE')
  const root = temp()
  const work = path.join(root, 'project')
  const trusted = path.join(root, 'trusted dir')
  const empty = path.join(root, 'empty')
  for (const d of [work, trusted, empty]) fs.mkdirSync(d)
  fs.writeFileSync(path.join(work, 'node.exe'), 'decoy')
  fs.writeFileSync(path.join(trusted, 'node.exe'), 'trusted')
  // the session folder is `project` (the decoy's): `.` and `..\\project` reach the decoy and are relative; the trusted folder is outside it
  const PATH = ['.', '..\\project', empty, `"${trusted}"`, SYSROOT].join(';')
  const r = spawnSync(WINPS, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', code], { cwd: work, env: { ...process.env, PATH, PSModulePath: PS51_MODULES }, encoding: 'utf8', timeout: 60000 })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout.trim().toLowerCase(), path.join(trusted, 'node.exe').toLowerCase())
  const none = spawnSync(WINPS, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', code], { cwd: work, env: { ...process.env, PATH: ['.', empty].join(';'), PSModulePath: PS51_MODULES }, encoding: 'utf8', timeout: 60000 })
  assert.equal(none.status, 0, none.stderr)
  assert.equal(none.stdout.trim(), '', 'the decoy in the current folder is not found')
  const drive = root.slice(0, 2) // C:
  const rooted = spawnSync(WINPS, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', code], { cwd: root, env: { ...process.env, PATH: [`${root.slice(2)}\\project`, `${drive}project`, empty].join(';'), PSModulePath: PS51_MODULES }, encoding: 'utf8', timeout: 60000 })
  assert.equal(rooted.status, 0, rooted.stderr)
  assert.equal(rooted.stdout.trim(), '', '\\project and C:project (drive- or root-relative) are refused')
  const own = spawnSync(WINPS, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', code], { cwd: work, env: { ...process.env, PATH: [work, `${work}\\`, trusted].join(';'), PSModulePath: PS51_MODULES }, encoding: 'utf8', timeout: 60000 })
  assert.equal(own.status, 0, own.stderr)
  assert.equal(own.stdout.trim().toLowerCase(), path.join(trusted, 'node.exe').toLowerCase(), 'the session folder is skipped also as an absolute entry')
})
