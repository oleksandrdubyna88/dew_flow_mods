// plugins/agent-models/bin/claude-run.sh with a fake `claude` that records each start and, as the mod's restart button does, writes
// the marker for its run id. The tokens are test strings, and the real claude is never on the PATH of a case.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { ownedDir } from '../../lib/owned.mjs'

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../plugins/agent-models/bin/claude-run.sh')
const FIELDS = ['cwd', 'command', 'parent', 'run', 'prevRun', 'resumed', 'login', 'token', 'goOn']

// It adds one line per start to `starts` (FIELDS, tab-separated). The plan holds one line per start: the marker to write (@NOW@ is
// replaced by the time in ms) or "-" for none, then a space and the exit code.
const FAKE = `#!/usr/bin/env bash
parent=other; [ "$AGENT_MODELS_RUN_PID" = "$PPID" ] && parent=starter
command=$(basename "$0"); [ $# -eq 0 ] || command="$command $*"
printf '%s\\t' "$(pwd)" "$command" "$parent" "$AGENT_MODELS_RUN" "$AGENT_MODELS_PREV_RUN" "$AGENT_MODELS_RESUMED" \\
  "$AGENT_MODELS_LOGIN_KEY" "$CLAUDE_CODE_OAUTH_TOKEN" "$AGENT_MODELS_GO_ON" >> "$HOME/starts"
echo >> "$HOME/starts"
line=$(head -n 1 "$HOME/plan"); sed -i 1d "$HOME/plan"
body=\${line% *}
[ "$body" = - ] || printf '%s' "\${body//@NOW@/$(date +%s)000}" > "$XDG_RUNTIME_DIR/agent-models/restart/$AGENT_MODELS_RUN.json"
exit "\${line##* }"
`

const world = t => {
  const root = ownedDir(t, 'claude-run')
  const bin = path.join(root, 'bin')
  const work = path.join(root, 'my repo')
  const shared = path.join(root, 'shared')
  for (const dir of [bin, work, shared]) fs.mkdirSync(dir)
  for (const name of ['claude', 'claude-as']) fs.writeFileSync(path.join(bin, name), FAKE, { mode: 0o755 })
  const starts = path.join(root, 'starts')
  const run = (args, plan) => {
    fs.writeFileSync(path.join(root, 'plan'), `${plan.join('\n')}\n`)
    fs.writeFileSync(starts, '')
    const r = spawnSync('bash', [SCRIPT, ...args], {
      cwd: root,
      env: { PATH: `${bin}:/usr/bin:/bin`, HOME: root, XDG_RUNTIME_DIR: path.join(root, 'run'), AGENT_MODELS_SHARED_DIR: shared },
      encoding: 'utf8',
      detached: true, // a process group of its own
      timeout: 10_000,
      killSignal: 'SIGKILL',
    })
    if (r.error) process.kill(-r.pid, 'SIGKILL') // a starter that starts itself for ever must not outlive the test
    const rows = fs.readFileSync(starts, 'utf8').split('\n').slice(0, -1).map(line => line.split('\t'))
    return { status: r.status, output: r.stdout + r.stderr, starts: rows.map(row => Object.fromEntries(FIELDS.map((field, i) => [field, row[i]]))) }
  }
  const marker = (extra = {}) => `${JSON.stringify({ sessionId: 'abc-123', cwd: work, pid: 1, at: '@NOW@', turns: 4, ...extra }).replace('"@NOW@"', '@NOW@')} 0`
  return { root, bin, work, shared, run, marker }
}

test('a restart resumes the session in its own folder with the kept arguments; the prompt and -c are dropped', t => {
  const w = world(t)
  const r = w.run(['--model', 'opus', '-c', '--add-dir', 'proj', '--permission-mode', 'auto', 'do it'], [w.marker(), '- 0'])
  assert.equal(r.status, 0, r.output)
  assert.deepEqual(r.starts.map(s => [s.cwd, s.command, s.parent]), [
    [w.root, 'claude --model opus -c --add-dir proj --permission-mode auto do it', 'starter'],
    [w.work, `claude --resume abc-123 --model opus --add-dir ${w.root}/proj --permission-mode auto`, 'starter'],
  ])
})

test('two restarts in a row: the claude-as label stays, an unknown argument and the old --resume go, and each start knows the run before it', t => {
  const w = world(t)
  const r = w.run(['claude-as', '200usd', '--strange', 'x'], [w.marker(), w.marker({ turns: 0 }), '- 0'])
  assert.equal(r.status, 0, r.output)
  assert.deepEqual(r.starts.map(s => s.command), ['claude-as 200usd --strange x', 'claude-as 200usd --resume abc-123', 'claude-as 200usd'])
  assert.deepEqual(r.starts.map(s => s.resumed), ['', 'abc-123', ''], 'a session with no turn is started new')
  const runs = r.starts.map(s => s.run)
  assert.equal(new Set(runs).size, 3, 'each start has its own run id')
  assert.deepEqual(r.starts.map(s => s.prevRun), ['', runs[0], runs[1]])
})

test('an old, broken or emptied marker starts nothing: the starter ends with the exit code of Claude', t => {
  const w = world(t)
  for (const [name, plan, code] of [
    ['old', w.marker({ at: 1000 }).replace(/0$/, '3'), 3],
    ['broken', '{not json} 4', 4],
    ['emptied', '{} 5', 5],
  ]) {
    const r = w.run([], [plan, '- 0'])
    assert.equal(r.status, code, `${name}: ${r.output}`)
    assert.equal(r.starts.length, 1, name)
  }
})

test('the starter does not start itself when `claude` on PATH is a link to it', t => {
  const w = world(t)
  fs.rmSync(path.join(w.bin, 'claude'))
  fs.symlinkSync(SCRIPT, path.join(w.bin, 'claude'))
  assert.equal(w.run([], ['- 0']).status, 2)
})

test('a restart uses the login its marker names, with the token only in the environment of that start', t => {
  const w = world(t)
  const keysFile = path.join(w.root, 'keys.json')
  fs.writeFileSync(keysFile, JSON.stringify({ version: 1, keys: [{ label: 'one.two+x@example.com', token: 'sk-secret-mail' }, { label: 'k4', account: 'a@x', token: 'sk-secret-4' }] }))
  const r = w.run([], [
    w.marker({ login: 'one.two+x@example.com', keysFile, goOn: true }),
    w.marker(),
    w.marker({ login: 'k4', keysFile }),
    w.marker({ login: 'k9', keysFile, goOn: true }), // not in the file
    '- 0',
  ])
  assert.equal(r.status, 0, r.output)
  assert.deepEqual(r.starts.map(s => [s.login, s.token, s.goOn]), [
    ['', '', ''],
    ['one.two+x@example.com', 'sk-secret-mail', '1'],
    ['', '', ''],
    ['k4', 'sk-secret-4', ''],
    ['', '', ''], // the normal login, and no word to go on
  ])
  assert.ok(![r.output, ...r.starts.map(s => s.command)].join('\n').includes('sk-secret'), 'the token is in no output and no argument')
})

test('--key starts on the token of that label, and an unknown label starts nothing', t => {
  const w = world(t)
  fs.writeFileSync(path.join(w.shared, 'keys.json'), JSON.stringify([{ label: 'k1', token: 'sk-secret-1' }, { label: 'x+y@z.com', token: 'sk-secret-plus' }]))
  for (const args of [['--key=x+y@z.com'], ['--key', 'x+y@z.com']]) {
    const r = w.run([...args, '--model', 'opus'], ['- 0'])
    assert.equal(r.status, 0, r.output)
    assert.deepEqual(r.starts.map(s => [s.command, s.login, s.token]), [['claude --model opus', 'x+y@z.com', 'sk-secret-plus']], args.join(' '))
    assert.ok(!r.output.includes('sk-secret'), 'the token is not printed')
  }
  const unknown = w.run(['--key', 'k9'], ['- 0'])
  assert.equal(unknown.status, 2)
  assert.deepEqual(unknown.starts, [])
})
