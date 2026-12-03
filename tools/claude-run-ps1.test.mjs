// S2, U5 and K26 (agent-models 1.15.0, research/PLAN_agent_models_1_15_0.md): the PowerShell scripts of plugins/agent-models/bin
// (claude-run.ps1, claude-run-setup.ps1, claude-keys-sync.ps1) under Windows PowerShell 5.1 and, when it really runs, PowerShell 7.
// The tests run only on Windows (the job `mods · windows` of ci.yml); anywhere else they are skipped.
// The `claude` of every case is a FAKE claude.exe built here with Add-Type (a real process: its parent is the shell, and its
// arguments come through the command line like the real one's). It logs each start, and, as the mod's restart button would,
// writes the marker for its run id. The PATH of a case starts with the fake's folder, never the person's own PATH entry for
// Claude; no profile is loaded and no execution policy is changed (-NoProfile -ExecutionPolicy Bypass on every call).
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const WIN = process.platform === 'win32'
const SKIP = WIN ? false : 'Windows only: the PowerShell starter, set-up and keys scripts'
const HERE = path.dirname(fileURLToPath(import.meta.url))
const BIN = path.join(HERE, '..', 'plugins', 'agent-models', 'bin')
const RUN_PS1 = path.join(BIN, 'claude-run.ps1')
const SETUP_PS1 = path.join(BIN, 'claude-run-setup.ps1')
const SYNC_PS1 = path.join(BIN, 'claude-keys-sync.ps1')
const SYSROOT = process.env.SystemRoot || 'C:\\Windows'
const SYSPATH = `${path.join(SYSROOT, 'System32')};${SYSROOT}`
const WINPS = path.join(SYSROOT, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')

const roots = []
after(() => {
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true })
})
const temp = (prefix) => {
  const r = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)))
  roots.push(r)
  return r
}
const lc = (s) => s.toLowerCase() // Windows paths: the case may differ between the shell and Node

// The shells: Windows PowerShell 5.1 always; PowerShell 7 only when `pwsh` really runs (a store stub does not).
const shells = () => {
  const list = [{ name: 'powershell', exe: WINPS }]
  const r = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', '$PSHOME'], { encoding: 'utf8', timeout: 20_000, killSignal: 'SIGKILL' })
  const home = r.status === 0 ? r.stdout.trim() : ''
  if (home && fs.existsSync(path.join(home, 'pwsh.exe'))) list.push({ name: 'pwsh', exe: path.join(home, 'pwsh.exe') })
  return list
}
const SHELLS = WIN ? shells() : [{ name: 'powershell', exe: WINPS }]

// The environment of a case: the real one without anything of Claude's, PATH and the extras replaced (the keys of Windows'
// environment are case-blind, so a `Path` is removed before a `PATH` is added) and no PSModulePath of another host.
const envWith = (extra) => {
  const drop = new Set(['psmodulepath', ...Object.keys(extra).map(lc)])
  const env = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (drop.has(lc(k)) || /^(agent_models_|claude|anthropic_)/i.test(k)) continue
    env[k] = v
  }
  return { ...env, ...extra }
}

// Runs a script file in a shell: powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File <script> <args>
const ps = (shell, script, args, { env = {}, cwd } = {}) => {
  const r = spawnSync(shell.exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, ...args], {
    cwd,
    env: envWith(env),
    encoding: 'utf8',
    timeout: 120000,
  })
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' }
}

// The fake claude.exe (C# 5: what Windows PowerShell 5.1's compiler takes). It logs "<cwd>|<args>|<ok when AGENT_MODELS_RUN_PID
// is its parent's pid>" per start, and the run ids; the plan file (FAKE_ROOT\plan) holds one line per start: a marker body to
// write (__AT__ replaced by now in ms) or "-" for none, then the exit code after a space.
const FAKE_CS = String.raw`
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Management;
using System.Text;

public static class FakeClaude
{
    static int ParentPid()
    {
        int me = Process.GetCurrentProcess().Id;
        using (ManagementObject o = new ManagementObject("Win32_Process.Handle='" + me + "'"))
        {
            o.Get();
            return Convert.ToInt32(o["ParentProcessId"]);
        }
    }

    static string Env(string name)
    {
        return Environment.GetEnvironmentVariable(name) ?? "";
    }

    public static int Main(string[] args)
    {
        string root = Env("FAKE_ROOT");
        UTF8Encoding utf8 = new UTF8Encoding(false);
        string name = Path.GetFileNameWithoutExtension(Process.GetCurrentProcess().MainModule.FileName);
        string prefix = name.StartsWith("claude-as") ? "as " : "";
        string ok = Env("AGENT_MODELS_RUN_PID") == ParentPid().ToString() ? "ok" : "bad";
        File.AppendAllText(Path.Combine(root, "log"), Directory.GetCurrentDirectory() + "|" + prefix + string.Join(" ", args) + "|" + ok + "\n", utf8);
        File.AppendAllText(Path.Combine(root, "resumed"), Env("AGENT_MODELS_RESUMED") + "\n", utf8);
        File.AppendAllText(Path.Combine(root, "runs"), Env("AGENT_MODELS_RUN") + "|" + Env("AGENT_MODELS_PREV_RUN") + "\n", utf8);
        File.AppendAllText(Path.Combine(root, "logins"), Env("AGENT_MODELS_LOGIN_KEY") + "|" + Env("CLAUDE_CODE_OAUTH_TOKEN") + "|" + Env("AGENT_MODELS_GO_ON") + "\n", utf8);
        string planPath = Path.Combine(root, "plan");
        List<string> lines = new List<string>(File.ReadAllLines(planPath, utf8));
        string line = lines.Count > 0 ? lines[0] : "- 0";
        if (lines.Count > 0) lines.RemoveAt(0);
        File.WriteAllLines(planPath, lines.ToArray(), utf8);
        int sp = line.LastIndexOf(' ');
        string body = line.Substring(0, sp);
        int code = int.Parse(line.Substring(sp + 1));
        if (body != "-")
        {
            long now = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
            string dir = Env("AGENT_MODELS_RESTART_DIR");
            Directory.CreateDirectory(dir);
            File.WriteAllText(Path.Combine(dir, Env("AGENT_MODELS_RUN") + ".json"), body.Replace("__AT__", now.ToString()), utf8);
        }
        return code;
    }
}
`

let fakeBin = null
const fakeFolder = () => {
  if (fakeBin) return fakeBin
  const root = temp('claude-run-ps1-fake-')
  const src = path.join(root, 'fake.cs')
  const build = path.join(root, 'build.ps1')
  fakeBin = path.join(root, 'bin')
  fs.mkdirSync(fakeBin)
  fs.writeFileSync(src, FAKE_CS)
  // Windows PowerShell 5.1 always builds it: PowerShell 7 has no -OutputAssembly.
  fs.writeFileSync(
    build,
    "Add-Type -TypeDefinition ([IO.File]::ReadAllText($args[0])) -OutputType ConsoleApplication -OutputAssembly $args[1] -ReferencedAssemblies System.Management\n",
  )
  const exe = path.join(fakeBin, 'claude.exe')
  const r = ps({ exe: WINPS }, build, [src, exe])
  assert.equal(r.status, 0, `the fake claude.exe was not built: ${r.stdout}${r.stderr}`)
  fs.copyFileSync(exe, path.join(fakeBin, 'claude-as.exe'))
  return fakeBin
}

// ---------------------------------------------------------------------------------------------------------------- S2

const world = () => {
  const root = temp('claude-run-ps1-')
  const work = path.join(root, 'work')
  const restart = path.join(root, 'restart')
  fs.mkdirSync(work)
  fs.mkdirSync(restart)
  const bin = fakeFolder()
  const path_ = (...dirs) => [...dirs, SYSPATH].join(';')
  const run = (shell, args, plan, { script = RUN_PS1, bins = [bin], env = {} } = {}) => {
    fs.writeFileSync(path.join(root, 'plan'), plan.join('\n') + '\n', 'utf8')
    for (const f of ['log', 'resumed', 'runs', 'logins']) fs.rmSync(path.join(root, f), { force: true })
    const r = ps(shell, script, args, {
      cwd: root,
      env: { PATH: path_(...bins), FAKE_ROOT: root, AGENT_MODELS_RESTART_DIR: restart, ...env },
    })
    const read = (f) => {
      if (!fs.existsSync(path.join(root, f))) return []
      const lines = fs.readFileSync(path.join(root, f), 'utf8').split(/\r?\n/)
      lines.pop() // after the last line end
      return lines
    }
    return { ...r, log: read('log'), resumed: read('resumed'), runs: read('runs'), logins: read('logins') }
  }
  return { root, work, restart, run, path_ }
}
const marker = (w, extra = {}) => JSON.stringify({ sessionId: 'abc-123', cwd: w.work, at: '__AT__', turns: 4, ...extra }).replace('"__AT__"', '__AT__')
const sameLog = (actual, expected) => assert.deepEqual(actual.map(lc), expected.map(lc))

for (const shell of SHELLS) {
  const S = (name, fn) => test(`S2 [${shell.name}] ${name}`, { skip: SKIP }, () => fn(world()))

  S("no marker: one start, the child's code; the child's parent is the starter's shell", (w) => {
    const r = w.run(shell, ['--model', 'opus', 'hello'], ['- 7'])
    assert.equal(r.status, 7, r.stderr)
    sameLog(r.log, [`${w.root}|--model opus hello|ok`])
  })

  S('a marker resumes the session in its folder with the allowed arguments; the prompt and -p/-c/-r are dropped', (w) => {
    const r = w.run(shell, ['--model', 'opus', '-c', '--permission-mode', 'auto', 'do it'], [`${marker(w)} 0`, '- 0'])
    assert.equal(r.status, 0, r.stderr)
    sameLog(r.log, [
      `${w.root}|--model opus -c --permission-mode auto do it|ok`,
      `${w.work}|--resume abc-123 --model opus --permission-mode auto|ok`,
    ])
    assert.deepEqual(fs.readdirSync(w.restart), [], 'the marker was taken')
  })

  S('-p and -r are dropped; --dangerously-skip-permissions, --verbose and --debug stay', (w) => {
    const r = w.run(shell, ['-p', '--verbose', '-r', 'old-id', '--debug', '--dangerously-skip-permissions', 'prompt'], [`${marker(w)} 0`, '- 0'])
    assert.equal(r.status, 0, r.stderr)
    assert.equal(lc(r.log[1]), lc(`${w.work}|--resume abc-123 --verbose --debug --dangerously-skip-permissions|ok`))
  })

  S('an unknown argument keeps none; a session with no turn starts plain; a second restart drops the old --resume', (w) => {
    const r = w.run(shell, ['--strange', 'x'], [`${marker(w)} 0`, `${marker(w, { turns: 0 })} 0`, '- 0'])
    assert.equal(r.status, 0, r.stderr)
    assert.deepEqual(r.log.map((l) => l.split('|')[1]), ['--strange x', '--resume abc-123', ''])
  })

  S("a stale, broken or emptied marker ends with the child's code", (w) => {
    const stale = JSON.stringify({ sessionId: 'abc-123', cwd: w.work, at: 1000, turns: 4 })
    assert.equal(w.run(shell, [], [`${stale} 3`]).status, 3)
    assert.equal(w.run(shell, [], ['{not json} 4']).status, 4)
    assert.equal(w.run(shell, [], ['{} 5']).status, 5) // an emptied marker (a refused exit)
    assert.deepEqual(fs.readdirSync(w.restart), [], 'no marker is left')
  })

  S('a resume that fails at once stops with the session id: no loop', (w) => {
    const r = w.run(shell, [], [`${marker(w)} 0`, '- 1'])
    assert.equal(r.status, 1)
    assert.match(r.stderr, /resume of session abc-123 failed/)
    assert.equal(r.log.length, 2)
  })

  S('claude-as stays in front, before and after the restart', (w) => {
    const r = w.run(shell, ['claude-as', '200usd', '--model', 'opus'], [`${marker(w)} 0`, '- 0'])
    assert.equal(r.status, 0, r.stderr)
    sameLog(r.log, [`${w.root}|as 200usd --model opus|ok`, `${w.work}|as 200usd --resume abc-123 --model opus|ok`])
    assert.equal(w.run(shell, ['claude-as'], ['- 0']).status, 2, 'a label is needed')
  })

  S('a relative path argument is read against the launch folder after the restart moved to the session folder', (w) => {
    const r = w.run(
      shell,
      ['--add-dir', 'proj', '--settings', 'cfg\\s.json', '--plugin-dir=mods\\x', '--mcp-config', 'C:\\abs\\m.json'],
      [`${marker(w)} 0`, '- 0'],
    )
    assert.equal(r.status, 0, r.stderr)
    assert.equal(
      lc(r.log[1]),
      lc(`${w.work}|--resume abc-123 --add-dir ${w.root}\\proj --settings ${w.root}\\cfg\\s.json --plugin-dir=${w.root}\\mods\\x --mcp-config C:\\abs\\m.json|ok`),
    )
  })

  S('--resume=<id> and --session-id=<id> are dropped, not unknown; a flag with no value keeps what came before', (w) => {
    const r = w.run(shell, ['--model', 'opus', '--resume=old', '--session-id=x', '--permission-mode'], [`${marker(w)} 0`, '- 0'])
    assert.equal(r.status, 0, r.stderr)
    assert.equal(lc(r.log[1]), lc(`${w.work}|--resume abc-123 --model opus|ok`))
    const w2 = world()
    const r2 = w2.run(shell, ['--model'], [`${marker(w2)} 0`, '- 0'])
    assert.equal(lc(r2.log[1]), lc(`${w2.work}|--resume abc-123|ok`))
  })

  S('a Cyrillic folder with a space in the marker works; a folder that cannot be entered stops with the folder and the id', (w) => {
    const cyr = path.join(w.root, 'папка Ж repo')
    fs.mkdirSync(cyr)
    const r = w.run(shell, [], [`${marker(w, { cwd: cyr })} 0`, '- 0'])
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.log[1].toLowerCase(), `${cyr}|--resume abc-123|ok`.toLowerCase())
    const w2 = world()
    const gone = path.join(w2.root, 'no such dir')
    const r2 = w2.run(shell, [], [`${marker(w2, { cwd: gone })} 0`])
    assert.equal(r2.status, 0)
    assert.match(r2.stderr, /cannot go to the session folder .*no such dir.*--resume abc-123/)
    assert.equal(r2.log.length, 1)
  })

  S("the calling shell's folder and variables are as they were after a restart", (w) => {
    const driver = path.join(w.root, 'driver.ps1')
    fs.writeFileSync(
      driver,
      [
        'Set-Location -LiteralPath $env:FAKE_ROOT',
        '& $env:STARTER --model opus',
        'Write-Output "CODE=$LASTEXITCODE"',
        'Write-Output ("LOC=" + (Get-Location).ProviderPath)',
        "foreach ($v in 'AGENT_MODELS_RUN', 'AGENT_MODELS_RUN_PID', 'AGENT_MODELS_RESUMED', 'AGENT_MODELS_PREV_RUN') { Write-Output ($v + '=' + [Environment]::GetEnvironmentVariable($v)) }",
        '',
      ].join('\r\n'),
    )
    fs.writeFileSync(path.join(w.root, 'plan'), `${marker(w)} 0\n- 0\n`)
    const r = ps(shell, driver, [], { cwd: w.root, env: { PATH: w.path_(fakeFolder()), FAKE_ROOT: w.root, AGENT_MODELS_RESTART_DIR: w.restart, STARTER: RUN_PS1 } })
    const lines = r.stdout.split(/\r?\n/)
    assert.ok(lines.includes('CODE=0'), r.stdout + r.stderr)
    assert.ok(lines.map(lc).includes(lc(`LOC=${w.root}`)), `the folder: ${r.stdout}`)
    for (const v of ['AGENT_MODELS_RUN', 'AGENT_MODELS_RUN_PID', 'AGENT_MODELS_RESUMED', 'AGENT_MODELS_PREV_RUN']) assert.ok(lines.includes(`${v}=`), `${v} is removed: ${r.stdout}`)
    assert.equal(fs.readFileSync(path.join(w.root, 'log'), 'utf8').trim().split('\n').length, 2, 'it did restart')
  })

  S('the profile function passes -p, -c and the other flags to the starter (no parameter binding), and a restart works through it', (w) => {
    const profile = path.join(w.root, 'profile.ps1')
    const setup = ps(shell, SETUP_PS1, [profile, RUN_PS1], { env: { AGENT_MODELS_SETUP_POLICY: 'RemoteSigned' } })
    assert.equal(setup.stdout.trim(), 'added', setup.stderr)
    const driver = path.join(w.root, 'driver.ps1')
    fs.writeFileSync(driver, ['. $env:PROFILE_UNDER_TEST', 'claude -p hello -c --model opus', 'Write-Output "CODE=$LASTEXITCODE"', 'Write-Output "AFTER"', ''].join('\r\n'))
    fs.writeFileSync(path.join(w.root, 'plan'), `${marker(w)} 0\n- 0\n`)
    const r = ps(shell, driver, [], { cwd: w.root, env: { PATH: w.path_(fakeFolder()), FAKE_ROOT: w.root, AGENT_MODELS_RESTART_DIR: w.restart, PROFILE_UNDER_TEST: profile } })
    const log = fs.readFileSync(path.join(w.root, 'log'), 'utf8').trim().split(/\r?\n/)
    assert.deepEqual(log.map(lc), [`${w.root}|-p hello -c --model opus|ok`, `${w.work}|--resume abc-123 --model opus|ok`].map(lc), r.stdout + r.stderr)
    assert.ok(r.stdout.includes('CODE=0') && r.stdout.includes('AFTER'), `the shell goes on after the starter's exit: ${r.stdout}`)
  })

  S('the starter refuses to run itself as claude', (w) => {
    const bin = path.join(w.root, 'selfbin')
    fs.mkdirSync(bin)
    const self = path.join(bin, 'claude.ps1')
    fs.copyFileSync(RUN_PS1, self)
    const r = w.run(shell, [], ['- 0'], { script: self, bins: [bin] })
    assert.equal(r.status, 2, r.stdout + r.stderr)
    assert.match(r.stderr, /is this script itself/)
    assert.equal(r.log.length, 0)
  })

  S('a claude.cmd without a claude.exe is refused with the reason; no claude at all is 127', (w) => {
    const bin = path.join(w.root, 'cmdbin')
    fs.mkdirSync(bin)
    fs.writeFileSync(path.join(bin, 'claude.cmd'), '@echo off\r\necho cmd-claude>"%FAKE_ROOT%\\ran"\r\n')
    const r = w.run(shell, [], ['- 0'], { bins: [bin] })
    assert.equal(r.status, 2, r.stdout + r.stderr)
    assert.match(r.stderr, /not claude\.exe/)
    assert.ok(!fs.existsSync(path.join(w.root, 'ran')), 'the .cmd did not run')
    const none = path.join(w.root, 'emptybin')
    fs.mkdirSync(none)
    assert.equal(w.run(shell, [], ['- 0'], { bins: [none] }).status, 127)
  })

  S("1.13.2: a resumed launch passes the session id in AGENT_MODELS_RESUMED; the first launch and a plain restart pass none", (w) => {
    const r = w.run(shell, [], [`${marker(w)} 0`, `${marker(w, { turns: 0 })} 0`, '- 0'])
    assert.equal(r.status, 0, r.stderr)
    assert.deepEqual(r.resumed.slice(0, 3), ['', 'abc-123', ''])
  })

  S('1.13.3: every restart passes the run id before it in AGENT_MODELS_PREV_RUN; the first launch none', (w) => {
    const r = w.run(shell, [], [`${marker(w)} 0`, `${marker(w, { turns: 0 })} 0`, '- 0'])
    assert.equal(r.status, 0, r.stderr)
    const runs = r.runs.map((l) => l.split('|'))
    assert.equal(runs.length, 3)
    assert.match(runs[0][0], /^[0-9a-f]{16}$/)
    assert.deepEqual(runs.map((x) => x[1]), ['', runs[0][0], runs[1][0]])
    assert.notEqual(runs[0][0], runs[1][0])
  })

  S("a session id with a trailing line end in the marker is refused: no restart", (w) => {
    const r = w.run(shell, [], [`${marker(w, { sessionId: 'abc-123\n' })} 0`, '- 0'])
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.log.length, 1, r.log.join('\n'))
  })

  S("the four variables are given back as they were: AGENT_MODELS_RUN='x' in the calling shell is 'x' again; the others are not set again", (w) => {
    const driver = path.join(w.root, 'driver.ps1')
    fs.writeFileSync(driver, [
      "$env:AGENT_MODELS_RUN = 'x'",
      '& $env:RUN_PS1_UNDER_TEST @args',
      '"RUN=" + $env:AGENT_MODELS_RUN',
      '"PID=" + [string]($null -eq $env:AGENT_MODELS_RUN_PID)',
      '"RESUMED=" + [string]($null -eq $env:AGENT_MODELS_RESUMED)',
      '"PREV=" + [string]($null -eq $env:AGENT_MODELS_PREV_RUN)',
      '',
    ].join('\r\n'))
    const r = w.run(shell, [], [`${marker(w)} 0`, '- 0'], { script: driver, env: { RUN_PS1_UNDER_TEST: RUN_PS1 } })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.log.length, 2)
    assert.ok(!r.runs.some((l) => l.startsWith('x|')), 'the child got a run id of its own')
    assert.deepEqual(r.stdout.trim().split(/\r?\n/), ['RUN=x', 'PID=True', 'RESUMED=True', 'PREV=True'], r.stdout + r.stderr)
  })
}

// ---------------------------------------------------------------------------------------------------------------- P1, P2
// 1.15.3 (research/PLAN_agent_models_1_15_3.md): the key login on Windows. The tokens here are test strings, never real keys.

for (const shell of SHELLS) {
  const P = (name, fn) => test(`P [${shell.name}] ${name}`, { skip: SKIP }, () => fn(world()))
  const keysOf = (w, file = path.join(w.root, 'keys.json')) => {
    fs.writeFileSync(file, JSON.stringify({ version: 1, keys: [{ label: 'K4', token: 'sk-test-upper' }, { label: 'k4', account: 'a@x', token: 'sk-test-4' }, { label: 'k1', token: 'sk-test-1' }] }))
    return file.replace(/\\/g, '/') // as the mod writes it in the marker
  }

  P('P1 a marker with login restarts on that key (the token only in the child\'s environment); goOn reaches that start only; no login is the normal login', (w) => {
    const keysFile = keysOf(w)
    const r = w.run(shell, [], [`${marker(w, { login: 'k4', keysFile, goOn: true })} 0`, `${marker(w, { login: 'k4', keysFile })} 0`, `${marker(w)} 0`, '- 0'])
    assert.equal(r.status, 0, r.stderr)
    assert.deepEqual(r.logins, ['||', 'k4|sk-test-4|1', 'k4|sk-test-4|', '||'])
    assert.ok(![r.stdout, r.stderr, ...r.log].join('\n').includes('sk-test'), 'the token is in no argument and no output')
    assert.match(r.stderr, /restarting on key k4/)
  })

  P('P3 1.16.1: a marker with a login named by an email restarts on that key', (w) => {
    const keysFile = path.join(w.root, 'mail-keys.json')
    fs.writeFileSync(keysFile, JSON.stringify([{ label: 'one.two@example.com', token: 'sk-test-mail' }, { label: 'x+y@z.com', token: 'sk-test-plus' }]))
    const file = keysFile.replace(/\\/g, '/')
    const r = w.run(shell, [], [`${marker(w, { login: 'one.two@example.com', keysFile: file })} 0`, `${marker(w, { login: 'x+y@z.com', keysFile: file })} 0`, '- 0'])
    assert.equal(r.status, 0, r.stderr)
    assert.deepEqual(r.logins, ['||', 'one.two@example.com|sk-test-mail|', 'x+y@z.com|sk-test-plus|'])
    assert.match(r.stderr, /restarting on key one\.two@example\.com/)
  })

  P('P1 a missing or broken keys file, or an unknown label, resumes on the normal login and says so (no continue prompt)', (w) => {
    const broken = path.join(w.root, 'broken.json')
    fs.writeFileSync(broken, '{ "keys": [ { "label": "k4", ')
    const r = w.run(shell, [], [`${marker(w, { login: 'k4', keysFile: broken, goOn: true })} 0`, `${marker(w, { login: 'k9', keysFile: keysOf(w) })} 0`, `${marker(w, { login: 'k4', keysFile: path.join(w.root, 'none.json') })} 0`, '- 0'])
    assert.equal(r.status, 0, r.stderr)
    assert.deepEqual(r.logins, ['||', '||', '||', '||'])
    assert.match(r.stderr, /no token for key 'k9'/)
    assert.match(r.stderr, /no continue prompt is sent/)
  })

  P('P1 the calling shell gets its own values back: a token and a login key it had before stay, the others are removed', (w) => {
    const keysFile = keysOf(w)
    const driver = path.join(w.root, 'driver.ps1')
    fs.writeFileSync(driver, [
      "$env:CLAUDE_CODE_OAUTH_TOKEN = 'pre-token'",
      "$env:AGENT_MODELS_LOGIN_KEY = 'pre-key'",
      '& $env:RUN_UNDER_TEST',
      "foreach ($v in 'CLAUDE_CODE_OAUTH_TOKEN', 'AGENT_MODELS_LOGIN_KEY', 'AGENT_MODELS_GO_ON') { Write-Output (\"$v=\" + [Environment]::GetEnvironmentVariable($v)) }",
      '',
    ].join('\r\n'))
    fs.writeFileSync(path.join(w.root, 'plan'), `${marker(w, { login: 'k4', keysFile, goOn: true })} 0\n- 0\n`)
    const r = ps(shell, driver, [], { cwd: w.root, env: { PATH: w.path_(fakeFolder()), FAKE_ROOT: w.root, AGENT_MODELS_RESTART_DIR: w.restart, RUN_UNDER_TEST: RUN_PS1 } })
    const logins = fs.readFileSync(path.join(w.root, 'logins'), 'utf8').trim().split(/\r?\n/)
    assert.deepEqual(logins, ['|pre-token|', 'k4|sk-test-4|1'], r.stdout + r.stderr) // the first start keeps the shell's own token
    const lines = r.stdout.split(/\r?\n/)
    assert.ok(lines.includes('CLAUDE_CODE_OAUTH_TOKEN=pre-token') && lines.includes('AGENT_MODELS_LOGIN_KEY=pre-key') && lines.includes('AGENT_MODELS_GO_ON='), r.stdout)
  })

  P('P2 -Key, --key and --key= start on that key (the shared file when it can be read); through the profile function too; an unknown label exits 2', (w) => {
    const shared = path.join(w.root, 'shared')
    fs.mkdirSync(shared)
    keysOf(w, path.join(shared, 'keys.json'))
    for (const args of [['-Key', 'k1'], ['--key', 'k1'], ['--key=k1']]) {
      const r = w.run(shell, [...args, '--model', 'opus'], ['- 0'], { env: { AGENT_MODELS_SHARED_DIR: shared } })
      assert.equal(r.status, 0, r.stderr)
      assert.deepEqual(r.logins, ['k1|sk-test-1|'], args.join(' '))
      sameLog(r.log, [`${w.root}|--model opus|ok`])
      assert.match(r.stderr, /starting on key k1/)
      assert.ok(!(r.stdout + r.stderr).includes('sk-test'))
    }
    const empty = w.run(shell, ['--key='], ['- 0'], { env: { AGENT_MODELS_SHARED_DIR: shared } })
    assert.equal(empty.status, 2)
    assert.match(empty.stderr, /--key needs a label/)
    const bad = w.run(shell, ['--key', 'k9'], ['- 0'], { env: { AGENT_MODELS_SHARED_DIR: shared } })
    assert.equal(bad.status, 2)
    assert.match(bad.stderr, /no token for key 'k9'/)
    assert.deepEqual(bad.log, [], 'nothing started')
    const profile = path.join(w.root, 'profile.ps1')
    const setup = ps(shell, SETUP_PS1, [profile, RUN_PS1], { env: { AGENT_MODELS_SETUP_POLICY: 'RemoteSigned' } })
    assert.equal(setup.stdout.trim(), 'added', setup.stderr)
    const driver = path.join(w.root, 'driver.ps1')
    fs.writeFileSync(driver, ['. $env:PROFILE_UNDER_TEST', 'claude --key k1 -p hi', ''].join('\r\n'))
    fs.writeFileSync(path.join(w.root, 'plan'), '- 0\n')
    fs.rmSync(path.join(w.root, 'logins'), { force: true })
    const pr = ps(shell, driver, [], { cwd: w.root, env: { PATH: w.path_(fakeFolder()), FAKE_ROOT: w.root, AGENT_MODELS_RESTART_DIR: w.restart, PROFILE_UNDER_TEST: profile, AGENT_MODELS_SHARED_DIR: shared } })
    assert.deepEqual(fs.readFileSync(path.join(w.root, 'logins'), 'utf8').trim().split(/\r?\n/), ['k1|sk-test-1|'], pr.stdout + pr.stderr)
  })
}

// ---------------------------------------------------------------------------------------------------------------- U5

const BEGIN = '# >>> agent-models claude-run (the restart button) >>>'
const END = '# <<< agent-models claude-run <<<'
const OK_POLICY = { AGENT_MODELS_SETUP_POLICY: 'RemoteSigned' } // the machine's own policy never decides a test

const setupWorld = (starterName = 'claude-run.ps1') => {
  const root = temp('claude-run-setup-ps1-')
  const starter = path.join(root, starterName)
  fs.mkdirSync(path.dirname(starter), { recursive: true })
  fs.writeFileSync(starter, 'Write-Output "starter $args"\r\n')
  const profile = path.join(root, 'profile.ps1')
  const setup = (shell, rcPath = profile, script = starter, env = OK_POLICY) => ps(shell, SETUP_PS1, [rcPath, script], { env: { PATH: SYSPATH, ...env } })
  // A fresh shell, no profile: it reads the profile file and runs `claude a b`: the function must reach the starter with the arguments.
  const claude = (shell, rcPath = profile) => {
    const driver = path.join(root, 'driver.ps1')
    fs.writeFileSync(driver, ['. $env:PROFILE_UNDER_TEST', '[string](Get-Command claude).CommandType', '[string](Get-Command claude-run).CommandType', 'claude a b', ''].join('\r\n'))
    return ps(shell, driver, [], { env: { PATH: SYSPATH, PROFILE_UNDER_TEST: rcPath } })
  }
  return { root, starter, profile, setup, claude }
}

for (const shell of SHELLS) {
  const U = (name, fn) => test(`U5 [${shell.name}] ${name}`, { skip: SKIP }, () => fn(setupWorld()))

  U('added after a backup, as UTF-8 with a BOM; the old lines stay; a fresh shell runs the starter through the function', (w) => {
    fs.writeFileSync(w.profile, '$x = 1\r\nSet-Alias ll Get-ChildItem') // no newline at the end
    const r = w.setup(shell)
    assert.equal(r.stdout.trim(), 'added', r.stderr)
    assert.equal(fs.readFileSync(`${w.profile}.agent-models-backup`, 'utf8'), '$x = 1\r\nSet-Alias ll Get-ChildItem')
    const bytes = fs.readFileSync(w.profile)
    assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'a BOM')
    const text = bytes.toString('utf8').replace(/^\ufeff/, '')
    assert.ok(text.startsWith(`$x = 1\r\nSet-Alias ll Get-ChildItem\r\n${BEGIN}\r\n`), text)
    assert.ok(text.endsWith(`${END}\r\n`), text)
    const c = w.claude(shell)
    assert.deepEqual(c.stdout.trim().split(/\r?\n/), ['Function', 'Function', 'starter a b'], c.stdout + c.stderr)
  })

  U('a second run says already and writes nothing; a missing profile (and its folder) is created', (w) => {
    const profile = path.join(w.root, 'WindowsPowerShell', 'profile.ps1')
    assert.equal(w.setup(shell, profile).stdout.trim(), 'added')
    assert.ok(!fs.existsSync(`${profile}.agent-models-backup`), 'no backup of a file that was not there')
    const before = fs.readFileSync(profile)
    assert.equal(w.setup(shell, profile).stdout.trim(), 'already')
    assert.deepEqual(fs.readFileSync(profile), before)
  })

  U("an apostrophe, a space, $ and ` in the starter path make one safe word: the function reaches the starter", (w0) => {
    const w = setupWorld("it's a $x `dir`/claude-run.ps1")
    const r = w.setup(shell)
    assert.equal(r.stdout.trim(), 'added', r.stderr)
    assert.ok(fs.readFileSync(w.profile, 'utf8').includes("it''s a $x `dir`"), 'the apostrophe is doubled')
    const c = w.claude(shell)
    assert.deepEqual(c.stdout.trim().split(/\r?\n/), ['Function', 'Function', 'starter a b'], c.stdout + c.stderr)
  })

  U('a UTF-16LE profile (what > and Out-File of Windows PowerShell 5.1 write) keeps its text: no NUL after the add; UTF-8 with a BOM', (w) => {
    const old = '# Привет\r\n$x = 1\r\n'
    fs.writeFileSync(w.profile, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(old, 'utf16le')]))
    const r = w.setup(shell)
    assert.equal(r.stdout.trim(), 'added', r.stderr)
    const bytes = fs.readFileSync(w.profile)
    assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'a UTF-8 BOM')
    const text = bytes.toString('utf8').replace(/^\ufeff/, '')
    assert.ok(!text.includes('\u0000'), 'no NUL character')
    assert.ok(text.startsWith(`${old}${BEGIN}\r\n`), text)
    assert.ok(text.endsWith(`${END}\r\n`), text)
    assert.equal(w.setup(shell).stdout.trim(), 'already')
  })

  U('a UTF-16BE profile keeps its text too', (w) => {
    const old = '$x = 1\r\n'
    fs.writeFileSync(w.profile, Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(old, 'utf16le').swap16()]))
    assert.equal(w.setup(shell).stdout.trim(), 'added')
    const text = fs.readFileSync(w.profile, 'utf8').replace(/^\ufeff/, '')
    assert.ok(text.startsWith(`${old}${BEGIN}`) && !text.includes('\u0000'), text)
  })

  U('a curly single quote in the starter path is doubled: the profile still defines the function', (w0) => {
    for (const q of ['\u2018', '\u2019', '\u201a', '\u201b']) {
      const w = setupWorld(`it${q}s/claude-run.ps1`)
      const r = w.setup(shell)
      assert.equal(r.stdout.trim(), 'added', r.stderr)
      assert.ok(fs.readFileSync(w.profile, 'utf8').includes(`it${q}${q}s`), 'the quote is doubled')
      const c = w.claude(shell)
      assert.deepEqual(c.stdout.trim().split(/\r?\n/), ['Function', 'Function', 'starter a b'], c.stdout + c.stderr)
    }
  })

  U('an old block with another path is replaced (backup first); the lines around it stay; one block at the end', (w) => {
    fs.writeFileSync(w.profile, '$a = 1\r\n')
    const old = path.join(w.root, 'old-claude-run.ps1')
    fs.writeFileSync(old, 'Write-Output "old"\r\n')
    assert.equal(w.setup(shell, w.profile, old).stdout.trim(), 'added')
    fs.appendFileSync(w.profile, '$b = 2\r\n')
    const r = w.setup(shell)
    assert.equal(r.stdout.trim(), 'updated', r.stderr)
    const text = fs.readFileSync(w.profile, 'utf8')
    assert.equal(text.split('# >>> agent-models').length, 2, 'one block')
    assert.ok(text.includes('$b = 2') && !text.includes('old-claude-run'), text)
    assert.ok(text.indexOf('$b = 2') < text.indexOf(BEGIN), 'the block is last')
    assert.equal(fs.readFileSync(`${w.profile}.agent-models-backup`, 'utf8'), '$a = 1\r\n', 'the first backup is kept')
    assert.deepEqual(fs.readdirSync(w.root).filter((f) => f.includes('.agent-models.')), [], 'no temp file is left')
    const c = w.claude(shell)
    assert.equal(c.stdout.trim().split(/\r?\n/).pop(), 'starter a b', c.stdout + c.stderr)
  })

  U('a missing starter or wrong arguments: no change', (w) => {
    fs.writeFileSync(w.profile, '$x = 1\r\n')
    const r = w.setup(shell, w.profile, path.join(w.root, 'none.ps1'))
    assert.equal(r.status, 1)
    assert.equal(fs.readFileSync(w.profile, 'utf8'), '$x = 1\r\n')
    assert.equal(ps(shell, SETUP_PS1, [w.profile], { env: OK_POLICY }).status, 2)
  })

  U('a block with no end line (missing, or with a trailing space) exits 3, changes nothing and says so', (w0) => {
    for (const end of ['', `${END} \r\n`]) {
      const w = setupWorld()
      const text = `$a = 1\r\n${BEGIN}\r\nfunction claude { & 'C:\\old' @args }\r\n${end}$after = 1\r\nSet-Alias x y\r\n`
      fs.writeFileSync(w.profile, text)
      const r = w.setup(shell)
      assert.equal(r.status, 3, r.stdout)
      assert.match(r.stderr, /fix it by hand; nothing changed/)
      assert.equal(fs.readFileSync(w.profile, 'utf8'), text)
      assert.ok(!fs.existsSync(`${w.profile}.agent-models-backup`))
    }
  })

  U('a read-only profile is refused before any change, on the add and the update path', (w) => {
    const old = path.join(w.root, 'old.ps1')
    fs.writeFileSync(old, 'Write-Output old\r\n')
    for (const first of [false, true]) {
      if (fs.existsSync(w.profile)) fs.chmodSync(w.profile, 0o666)
      fs.rmSync(`${w.profile}.agent-models-backup`, { force: true })
      fs.writeFileSync(w.profile, '$a = 1\r\n')
      if (first) assert.equal(w.setup(shell, w.profile, old).stdout.trim(), 'added')
      fs.rmSync(`${w.profile}.agent-models-backup`, { force: true })
      const before = fs.readFileSync(w.profile)
      fs.chmodSync(w.profile, 0o444) // the read-only attribute
      const r = w.setup(shell)
      fs.chmodSync(w.profile, 0o666)
      assert.equal(r.status, 1, r.stdout)
      assert.match(r.stderr, /nothing changed/)
      assert.deepEqual(fs.readFileSync(w.profile), before)
      assert.ok(!fs.existsSync(`${w.profile}.agent-models-backup`))
    }
  })

  U('a CRLF profile finds its block (already, not a second block); the first backup is kept over later changes', (w) => {
    fs.writeFileSync(w.profile, '$a = 1\r\n')
    assert.equal(w.setup(shell).stdout.trim(), 'added')
    assert.ok(fs.readFileSync(w.profile, 'utf8').includes(`${BEGIN}\r\n`), 'the block uses the file\'s line ends')
    assert.equal(w.setup(shell).stdout.trim(), 'already')
    const other = path.join(w.root, 'other.ps1')
    fs.writeFileSync(other, 'Write-Output other\r\n')
    assert.equal(w.setup(shell, w.profile, other).stdout.trim(), 'updated')
    assert.equal(w.setup(shell).stdout.trim(), 'updated')
    assert.equal(fs.readFileSync(`${w.profile}.agent-models-backup`, 'utf8'), '$a = 1\r\n', 'the file before any setup')
    assert.equal(fs.readFileSync(w.profile, 'utf8').split(BEGIN).length, 2)
  })

  U('an LF profile with a non-ASCII letter keeps it, and the block uses LF', (w) => {
    fs.writeFileSync(w.profile, '# Привет\n$a = 1\n')
    assert.equal(w.setup(shell).stdout.trim(), 'added')
    const text = fs.readFileSync(w.profile, 'utf8').replace(/^\ufeff/, '')
    assert.ok(text.startsWith(`# Привет\n$a = 1\n${BEGIN}\n`), text)
    assert.ok(!text.includes('\r'), 'no CR added')
  })

  U('a Restricted execution policy writes nothing and says why (exit 4); a Group Policy says that', (w) => {
    const r = w.setup(shell, w.profile, w.starter, { AGENT_MODELS_SETUP_POLICY: 'Restricted' })
    assert.equal(r.status, 4, r.stdout)
    assert.match(r.stderr, /PowerShell scripts are off \(Restricted\): run {2}Set-ExecutionPolicy -Scope CurrentUser RemoteSigned {2}then press set up again; nothing changed/)
    assert.ok(!fs.existsSync(w.profile), 'no profile made')
    fs.writeFileSync(w.profile, '$a = 1\r\n')
    const g = w.setup(shell, w.profile, w.starter, { AGENT_MODELS_SETUP_POLICY: 'MachinePolicy=AllSigned' })
    assert.equal(g.status, 4)
    assert.match(g.stderr, /the execution policy is set by Group Policy \(MachinePolicy=AllSigned\): profiles cannot run; nothing changed/)
    assert.equal(fs.readFileSync(w.profile, 'utf8'), '$a = 1\r\n')
    assert.ok(!fs.existsSync(`${w.profile}.agent-models-backup`), 'no backup')
    assert.equal(w.setup(shell, w.profile, w.starter, { AGENT_MODELS_SETUP_POLICY: 'AllSigned' }).status, 4)
    assert.equal(w.setup(shell, w.profile, w.starter, { AGENT_MODELS_SETUP_POLICY: 'Unrestricted' }).stdout.trim(), 'added')
  })
}

// --------------------------------------------------------------------------------------------------------------- K26

const VAULT = JSON.stringify({ tokens: [{ label: 'a', account: 'a@example.com', token: ' tok-a ' }, { label: 'b', token: 'tok-b' }] })
const CREDS_CMD = [
  '@echo off',
  'set /p k=',
  'if not "%k%"=="code-access-key" goto bad',
  'if defined FAKE_FAIL goto bad',
  'type "%FAKE_VAULT%"',
  'exit /b 0',
  ':bad',
  'echo vault locked 1>&2',
  'exit /b 1',
  '',
].join('\r\n')

const keysWorld = (vault = VAULT, { hasKey = true } = {}) => {
  const root = temp('keys-sync-ps1-')
  const dir = path.join(root, 'tokens')
  const bin = path.join(root, 'bin')
  fs.mkdirSync(dir)
  fs.mkdirSync(bin)
  if (hasKey) fs.writeFileSync(path.join(dir, 'key'), 'code-access-key')
  fs.writeFileSync(path.join(bin, 'creds.cmd'), CREDS_CMD)
  fs.writeFileSync(path.join(root, 'vault.json'), vault)
  const run = (shell, { env = {}, withCreds = true } = {}) =>
    ps(shell, SYNC_PS1, [], {
      env: { PATH: withCreds ? `${bin};${SYSPATH}` : SYSPATH, USERPROFILE: root, CLAUDE_TOKENS_DIR: dir, FAKE_VAULT: path.join(root, 'vault.json'), ...env },
    })
  return { root, dir, run }
}

for (const shell of SHELLS) {
  const K = (name, fn) => test(`K26 [${shell.name}] ${name}`, { skip: SKIP }, () => fn(keysWorld()))

  K('sync writes the keys file with trimmed tokens and prints only the labels', (w) => {
    const r = w.run(shell)
    assert.equal(r.status, 0, r.stdout + r.stderr)
    assert.equal(lc(r.stdout.trim()), lc(`synced 2 keys into ${w.dir}: a, b`))
    assert.ok(!r.stdout.includes('tok-') && !r.stderr.includes('tok-'), 'no token in the output')
    const file = path.join(w.dir, 'keys.json')
    const bytes = fs.readFileSync(file)
    assert.notEqual(bytes[0], 0xef, 'no BOM')
    assert.deepEqual(JSON.parse(bytes.toString('utf8')), [
      { label: 'a', account: 'a@example.com', token: 'tok-a' },
      { label: 'b', account: '', token: 'tok-b' },
    ])
    assert.deepEqual(fs.readdirSync(w.dir).sort(), ['key', 'keys.json'], 'no temp file is left')
  })

  K('a second sync replaces the file; one key still gives a JSON array', (w) => {
    assert.equal(w.run(shell).status, 0)
    fs.writeFileSync(path.join(w.root, 'vault.json'), JSON.stringify({ deep: { more: [{ label: ' only ', token: 'tok-1', account: 'x@y' }] } }))
    const r = w.run(shell)
    assert.equal(r.status, 0, r.stderr)
    assert.equal(lc(r.stdout.trim()), lc(`synced 1 keys into ${w.dir}: only`))
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(w.dir, 'keys.json'), 'utf8')), [{ label: 'only', account: 'x@y', token: 'tok-1' }])
    assert.deepEqual(fs.readdirSync(w.dir).sort(), ['key', 'keys.json'])
  })

  K('CLAUDE_KEYS_OUT: the keys file goes to the shared folder; the vault key stays personal; a missing folder is refused', (w) => {
    const shared = path.join(w.root, 'shared')
    fs.mkdirSync(shared)
    const r = w.run(shell, { env: { CLAUDE_KEYS_OUT: shared } })
    assert.equal(r.status, 0, r.stdout + r.stderr)
    assert.equal(lc(r.stdout.trim()), lc(`synced 2 keys into ${shared}: a, b`))
    assert.deepEqual(fs.readdirSync(shared), ['keys.json'], 'no temp file is left')
    assert.ok(!fs.existsSync(path.join(w.dir, 'keys.json')), 'the personal file is not written')
    const r2 = w.run(shell, { env: { CLAUDE_KEYS_OUT: path.join(w.root, 'no-such-folder') } })
    assert.equal(r2.status, 2)
    assert.match(r2.stderr, /cannot write .*the shared keys folder/)
  })

  K('no creds on PATH: exit 2 with the reason and where to copy keys.json; nothing is written', (w) => {
    const r = w.run(shell, { withCreds: false })
    assert.equal(r.status, 2, r.stdout)
    assert.match(r.stderr, /creds is not installed: copy keys\.json by hand into /)
    assert.ok(!fs.existsSync(path.join(w.dir, 'keys.json')))
  })

  K('a refused read leaves the old file as it was, and says why', (w) => {
    fs.writeFileSync(path.join(w.dir, 'keys.json'), '[{"label":"old","token":"t"}]\n')
    const r = w.run(shell, { env: { FAKE_FAIL: '1' } })
    assert.equal(r.status, 2)
    assert.match(r.stderr, /creds could not read the entry/)
    assert.equal(fs.readFileSync(path.join(w.dir, 'keys.json'), 'utf8'), '[{"label":"old","token":"t"}]\n')
  })

  test(`K26 [${shell.name}] no vault key, or an entry with no key, writes nothing`, { skip: SKIP }, () => {
    const noKey = keysWorld('[]', { hasKey: false })
    const r1 = noKey.run(shell)
    assert.equal(r1.status, 2)
    assert.match(r1.stderr, /no vault key/)
    const empty = keysWorld('{"tokens": []}')
    const r2 = empty.run(shell)
    assert.equal(r2.status, 2)
    assert.match(r2.stderr, /holds no key/)
    assert.ok(!fs.existsSync(path.join(empty.dir, 'keys.json')))
    const text = keysWorld('this is not json')
    const r3 = text.run(shell)
    assert.equal(r3.status, 2)
    assert.match(r3.stderr, /the entry is not JSON/)
  })
}
