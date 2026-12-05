// S1 (agent-models 1.13.0, research/PLAN_agent_models_1_13_0.md): plugins/agent-models/bin/claude-run.sh with a fake `claude` that
// records each start (its arguments and folder) and, as the mod's restart button would, writes the marker for its run id.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SCRIPT = path.join(HERE, '..', 'plugins', 'agent-models', 'bin', 'claude-run.sh')

// The fake claude: logs "<cwd>|<args joined by space>|<run pid ok>" per start; the plan file holds one line per start: a marker
// JSON body to write (with @NOW@ replaced by now in ms), or "-" for none; then the exit code after a space.
const world = (prefix = 'claude-run-') => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  const bin = path.join(root, 'bin')
  const runtime = path.join(root, 'run')
  const work = path.join(root, 'work')
  fs.mkdirSync(bin)
  fs.mkdirSync(runtime)
  fs.mkdirSync(work)
  const fake = `#!/usr/bin/env bash
log="${root}/log"; plan="${root}/plan"
echo "$(pwd)|$*|$([ "$AGENT_MODELS_RUN_PID" = "$PPID" ] && echo ok || echo bad)" >> "$log"
echo "\${AGENT_MODELS_RESUMED:-}" >> "${root}/resumed"
echo "\${AGENT_MODELS_RUN}|\${AGENT_MODELS_PREV_RUN:-}" >> "${root}/runs"
echo "\${AGENT_MODELS_LOGIN_KEY:-}|\${CLAUDE_CODE_OAUTH_TOKEN:-}" >> "${root}/logins"
echo "\${AGENT_MODELS_GO_ON:-}" >> "${root}/goon"
line=$(head -n 1 "$plan"); sed -i '1d' "$plan"
body=\${line% *}; code=\${line##* }
if [ "$body" != "-" ]; then
  now=$(($(date +%s) * 1000))
  mkdir -p "${runtime}/agent-models/restart"
  printf '%s' "\${body//@NOW@/$now}" > "${runtime}/agent-models/restart/$AGENT_MODELS_RUN.json"
fi
exit "$code"
`
  fs.writeFileSync(path.join(bin, 'claude'), fake, { mode: 0o755 })
  fs.writeFileSync(path.join(bin, 'claude-as'), fake.replace('|$*|', '|as $*|'), { mode: 0o755 })
  const run = (args, plan) => {
    fs.writeFileSync(path.join(root, 'plan'), plan.join('\n') + '\n')
    // never the real PATH: a test must not reach the real claude
    const r = spawnSync('bash', [SCRIPT, ...args], { cwd: root, env: { PATH: `${bin}:/usr/bin:/bin`, HOME: root, XDG_RUNTIME_DIR: runtime, AGENT_MODELS_SHARED_DIR: path.join(root, 'shared') }, encoding: 'utf8' })
    const log = fs.existsSync(path.join(root, 'log')) ? fs.readFileSync(path.join(root, 'log'), 'utf8').trim().split('\n') : []
    return { status: r.status, stderr: r.stderr, log }
  }
  return { root, work, run }
}
const marker = (w, extra = {}) => JSON.stringify({ sessionId: 'abc-123', cwd: w.work, pid: 1, at: '@NOW@', turns: 4, ...extra }).replace('"@NOW@"', '@NOW@')

test('S1 no marker: one start, the child\'s code', () => {
  const w = world()
  const r = w.run(['--model', 'opus', 'hello'], ['- 7'])
  assert.equal(r.status, 7)
  assert.deepEqual(r.log, [`${w.root}|--model opus hello|ok`])
})

// The fake puts the time where the marker says @NOW@; a folder name with AT in it (once the placeholder) must keep its letters (CI run 47124913590).
test('S1 a folder name with AT in it: the marker still resumes in that folder', () => {
  const w = world('claude-run-xATx-')
  const r = w.run(['--model', 'opus'], [`${marker(w)} 0`, '- 0'])
  assert.equal(r.status, 0)
  assert.equal(r.log.length, 2, r.stderr)
  assert.ok(r.log[1].startsWith(`${w.work}|`), r.log[1])
})

test('S1 a marker resumes the session in its folder with the allowed arguments; the prompt and -p/-c/-r are dropped', () => {
  const w = world()
  const r = w.run(['--model', 'opus', '-c', '--permission-mode', 'auto', 'do it'], [`${marker(w)} 0`, '- 0'])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(r.log, [
    `${w.root}|--model opus -c --permission-mode auto do it|ok`,
    `${w.work}|--resume abc-123 --model opus --permission-mode auto|ok`,
  ])
  assert.deepEqual(fs.readdirSync(path.join(w.root, 'run', 'agent-models', 'restart')), [], 'the marker was taken')
})

test('S1 an unknown argument keeps none; a session with no turn starts plain; a second restart drops the old --resume', () => {
  const w = world()
  const r = w.run(['--strange', 'x'], [`${marker(w)} 0`, `${marker(w, { turns: 0 })} 0`, '- 0'])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(r.log.map(l => l.split('|')[1]), ['--strange x', '--resume abc-123', ''])
})

test('S1 a stale or broken marker ends with the child\'s code', () => {
  const w = world()
  const stale = JSON.stringify({ sessionId: 'abc-123', cwd: w.work, pid: 1, at: 1000, turns: 4 })
  assert.equal(w.run([], [`${stale} 3`]).status, 3)
  const w2 = world()
  assert.equal(w2.run([], ['{not json} 4']).status, 4)
  assert.equal(w2.run([], ['{} 5']).status, 5) // an emptied marker (a refused exit)
})

test('S1 a resume that fails at once stops with the session id: no loop', () => {
  const w = world()
  const r = w.run([], [`${marker(w)} 0`, '- 1'])
  assert.equal(r.status, 1)
  assert.match(r.stderr, /resume of session abc-123 failed/)
  assert.equal(r.log.length, 2)
})

test('S1 claude-as stays in front; the run pid the child sees is the starter\'s', () => {
  const w = world()
  const r = w.run(['claude-as', '200usd', '--model', 'opus'], [`${marker(w)} 0`, '- 0'])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(r.log, [`${w.root}|as 200usd --model opus|ok`, `${w.work}|as 200usd --resume abc-123 --model opus|ok`])
})

test('S1 a relative path argument is read against the launch folder after the restart moved to the session folder', () => {
  const w = world()
  const r = w.run(['--add-dir', 'proj', '--settings={"a":1}', '--plugin-dir=mods/x', '--mcp-config', '/abs/m.json'], [`${marker(w)} 0`, '- 0'])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.log[1], `${w.work}|--resume abc-123 --add-dir ${w.root}/proj --settings={"a":1} --plugin-dir=${w.root}/mods/x --mcp-config /abs/m.json|ok`)
})

test('S1 --resume=<id> and --session-id=<id> are dropped, not unknown; a flag with no value keeps what came before (no empty argument)', () => {
  const w = world()
  const r = w.run(['--model', 'opus', '--resume=old', '--session-id=x', '--permission-mode'], [`${marker(w)} 0`, '- 0'])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.log[1], `${w.work}|--resume abc-123 --model opus|ok`)
  const w2 = world()
  const r2 = w2.run(['--model'], [`${marker(w2)} 0`, '- 0'])
  assert.equal(r2.log[1], `${w2.work}|--resume abc-123|ok`) // not "--resume abc-123 " with an empty prompt
})

test('S1 a session folder that cannot be entered stops with the folder and the id; a folder with spaces works', () => {
  const w = world()
  const r = w.run([], [`${marker(w, { cwd: '/no/such dir' })} 0`])
  assert.equal(r.status, 0)
  assert.match(r.stderr, /cannot go to the session folder '\/no\/such dir'.*--resume abc-123/)
  assert.equal(r.log.length, 1)
  const w2 = world()
  fs.mkdirSync(path.join(w2.root, 'my repo'))
  const r2 = w2.run([], [`${marker(w2, { cwd: path.join(w2.root, 'my repo') })} 0`, '- 0'])
  assert.equal(r2.log[1], `${w2.root}/my repo|--resume abc-123|ok`)
})

test('S1 the starter refuses to run itself as claude', () => {
  const w = world()
  fs.rmSync(path.join(w.root, 'bin', 'claude'))
  fs.symlinkSync(SCRIPT, path.join(w.root, 'bin', 'claude'))
  const r = w.run([], ['- 0'])
  assert.equal(r.status, 2)
  assert.match(r.stderr, /is this script itself/)
})

test("S1 1.13.2: a resumed launch passes the session id in AGENT_MODELS_RESUMED; the first launch and a plain restart pass none", () => {
  const w = world()
  const r = w.run([], [`${marker(w)} 0`, `${marker(w, { turns: 0 })} 0`, "- 0"])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(fs.readFileSync(path.join(w.root, "resumed"), "utf8").split("\n").slice(0, 3), ["", "abc-123", ""])
})

test("S1 1.13.3: every restart passes the run id before it in AGENT_MODELS_PREV_RUN (a resume and a plain start); the first launch none", () => {
  const w = world()
  const r = w.run([], [`${marker(w)} 0`, `${marker(w, { turns: 0 })} 0`, "- 0"])
  assert.equal(r.status, 0, r.stderr)
  const runs = fs.readFileSync(path.join(w.root, "runs"), "utf8").trim().split("\n").map(l => l.split("|"))
  assert.equal(runs.length, 3)
  assert.match(runs[0][0], /^[0-9a-f]{16}$/)
  assert.deepEqual(runs.map(x => x[1]), ["", runs[0][0], runs[1][0]])
  assert.notEqual(runs[0][0], runs[1][0])
})

test('S3 1.15.1: a marker with login restarts on that key: the token only in the child\'s environment, never an argument or output; the next restart without login is the normal login', () => {
  const w = world()
  const keysFile = path.join(w.root, 'keys.json')
  fs.writeFileSync(keysFile, JSON.stringify({ version: 1, keys: [{ label: 'k4', account: 'a@x', token: 'sk-secret-4' }] }))
  const withLogin = marker(w, { login: 'k4', keysFile })
  const r = w.run([], [`${withLogin} 0`, `${marker(w)} 0`, '- 0'])
  assert.equal(r.status, 0, r.stderr)
  const logins = fs.readFileSync(path.join(w.root, 'logins'), 'utf8').trim().split('\n')
  assert.deepEqual(logins, ['|', 'k4|sk-secret-4', '|'])
  assert.ok(!r.log.join('\n').includes('sk-secret'), 'the token is in no argument')
  assert.ok(!r.stderr.includes('sk-secret'), 'the token is never printed')
  assert.match(r.stderr, /restarting on key k4/)
})

test('S3 1.15.1: a login with no token in the file (or a bad label) resumes on the normal login and says why', () => {
  const w = world()
  const keysFile = path.join(w.root, 'keys.json')
  fs.writeFileSync(keysFile, JSON.stringify([{ label: 'k1', token: 't1' }]))
  const r = w.run([], [`${marker(w, { login: 'k9', keysFile })} 0`, `${marker(w, { login: '../x', keysFile })} 0`, '- 0'])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(fs.readFileSync(path.join(w.root, 'logins'), 'utf8').trim().split('\n'), ['|', '|', '|'])
  assert.match(r.stderr, /no token for key 'k9'/)
})

test('S4 1.15.2: goOn in the marker passes AGENT_MODELS_GO_ON=1 to that start only; --key <label> starts on that key\'s token (never printed)', () => {
  const w = world()
  const keysFile = path.join(w.root, 'keys.json')
  fs.writeFileSync(keysFile, JSON.stringify([{ label: 'k4', token: 'sk-secret-4' }, { label: 'k1', token: 'sk-secret-1' }]))
  fs.mkdirSync(path.join(w.root, 'shared'))
  fs.copyFileSync(keysFile, path.join(w.root, 'shared', 'keys.json'))
  const r = w.run(['--key=k1'], [`${marker(w, { login: 'k4', keysFile, goOn: true })} 0`, `${marker(w, { login: 'k4', keysFile })} 0`, '- 0'])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(fs.readFileSync(path.join(w.root, 'logins'), 'utf8').trim().split('\n'), ['k1|sk-secret-1', 'k4|sk-secret-4', 'k4|sk-secret-4'])
  assert.deepEqual(fs.readFileSync(path.join(w.root, 'goon'), 'utf8').split('\n').slice(0, 3), ['', '1', ''])
  assert.ok(!r.stderr.includes('sk-secret') && !r.log.join('\n').includes('sk-secret'), 'the token is never printed or an argument')
  assert.match(r.stderr, /starting on key k1/)
  const none = world()
  const n = none.run(['--key='], ['- 0'])
  assert.equal(n.status, 2)
  assert.match(n.stderr, /--key needs a label/)
  const bad = world()
  const b = bad.run(['--key', 'k9'], ['- 0'])
  assert.equal(b.status, 2)
  assert.match(b.stderr, /no token for key 'k9'/)
})

test('S6 1.16.1: a key named by an email: a relogin marker restarts the child on it; --key starts on it', () => {
  const w = world()
  const keysFile = path.join(w.root, 'keys.json')
  fs.writeFileSync(keysFile, JSON.stringify([{ label: 'one.two@example.com', token: 'sk-secret-mail' }, { label: 'x+y@z.com', token: 'sk-secret-plus' }]))
  const r = w.run([], [`${marker(w, { login: 'one.two@example.com', keysFile })} 0`, '- 0'])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(fs.readFileSync(path.join(w.root, 'logins'), 'utf8').trim().split('\n'), ['|', 'one.two@example.com|sk-secret-mail'])
  assert.match(r.stderr, /restarting on key one\.two@example\.com/)
  fs.mkdirSync(path.join(w.root, '.config', 'claude-tokens'), { recursive: true })
  fs.copyFileSync(keysFile, path.join(w.root, '.config', 'claude-tokens', 'keys.json'))
  fs.rmSync(path.join(w.root, 'logins'))
  const k = w.run(['--key', 'x+y@z.com'], ['- 0'])
  assert.equal(k.status, 0, k.stderr)
  assert.deepEqual(fs.readFileSync(path.join(w.root, 'logins'), 'utf8').trim().split('\n'), ['x+y@z.com|sk-secret-plus'])
})

test('S5 1.16.0: a relogin marker (login and keys file, no goOn) restarts the child on that key; a second relogin moves it to another key; the marker without login brings the normal login back; no continue prompt in any of them', () => {
  const w = world()
  const keysFile = path.join(w.root, 'keys.json')
  fs.writeFileSync(keysFile, JSON.stringify([{ label: 'k1', token: 'sk-secret-1' }, { label: 'k4', token: 'sk-secret-4' }]))
  const r = w.run([], [`${marker(w, { login: 'k1', keysFile })} 0`, `${marker(w, { login: 'k4', keysFile })} 0`, `${marker(w)} 0`, '- 0'])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(fs.readFileSync(path.join(w.root, 'logins'), 'utf8').trim().split('\n'), ['|', 'k1|sk-secret-1', 'k4|sk-secret-4', '|'])
  assert.deepEqual(fs.readFileSync(path.join(w.root, 'goon'), 'utf8').split('\n').slice(0, 4), ['', '', '', ''])
  assert.deepEqual(fs.readFileSync(path.join(w.root, 'resumed'), 'utf8').split('\n').slice(0, 4), ['', 'abc-123', 'abc-123', 'abc-123']) // the same session each time
  assert.ok(!r.stderr.includes('sk-secret') && !r.log.join('\n').includes('sk-secret'), 'the token is never printed or an argument')
  assert.match(r.stderr, /restarting on key k1/)
  assert.match(r.stderr, /restarting on key k4/)
})
