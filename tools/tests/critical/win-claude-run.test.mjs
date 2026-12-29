// plugins/agent-models/bin/claude-run.ps1. It runs in the person's own shell, so what the two PowerShells do differently (JSON, arguments
// of an exe, a removed variable) is tested in both, and plain logic in Windows PowerShell 5.1 only. `claude` is a fake exe built here: a
// real process, whose parent is the shell. It records each start and, as the mod's restart button does, writes the marker for its run
// id. The tokens are test strings.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import { PLUGIN, POLICY, SYSPATH, WINPS, lc, ps, temp } from '../../win.fixture.mjs'

const RUN_PS1 = path.join(PLUGIN, 'bin', 'claude-run.ps1')
const SETUP_PS1 = path.join(PLUGIN, 'bin', 'claude-run-setup.ps1')

const found = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', '$PSHOME'], { encoding: 'utf8', timeout: 60_000 })
assert.equal(found.status, 0, 'PowerShell 7 (pwsh) is needed for these tests')
const PWSH = path.join(found.stdout.trim(), 'pwsh.exe')

// C# 5, what the compiler of Windows PowerShell 5.1 takes. The plan file holds one line per start: the marker to write (__AT__ is
// replaced by the time in ms) or "-" for none, then a space and the exit code.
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
        File.AppendAllText(Path.Combine(root, "runs"), Env("AGENT_MODELS_RUN") + "|" + Env("AGENT_MODELS_PREV_RUN") + "|" + Env("AGENT_MODELS_RESUMED") + "\n", utf8);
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

const FAKE_BIN = temp('claude-run-fake-')
{
  const source = path.join(FAKE_BIN, 'fake.cs')
  const build = path.join(FAKE_BIN, 'build.ps1')
  const exe = path.join(FAKE_BIN, 'claude.exe')
  fs.writeFileSync(source, FAKE_CS)
  // PowerShell 7 has no -OutputAssembly
  fs.writeFileSync(build, 'Add-Type -TypeDefinition ([IO.File]::ReadAllText($args[0])) -OutputType ConsoleApplication -OutputAssembly $args[1] -ReferencedAssemblies System.Management\n')
  const r = ps(WINPS, build, [source, exe])
  assert.equal(r.status, 0, `the fake claude.exe was not built: ${r.stdout}${r.stderr}`)
  fs.copyFileSync(exe, path.join(FAKE_BIN, 'claude-as.exe'))
}

const world = shell => {
  const root = temp('claude-run-')
  const work = path.join(root, 'папка Ж repo')
  fs.mkdirSync(work)
  /** Runs the starter (or a script that calls it) and returns what the fake recorded, one list entry per start. */
  const run = (args, plan, { script = RUN_PS1, env = {} } = {}) => {
    fs.writeFileSync(path.join(root, 'plan'), `${plan.join('\n')}\n`)
    for (const file of ['log', 'runs', 'logins']) fs.writeFileSync(path.join(root, file), '')
    const r = ps(shell, script, args, { cwd: root, env: { PATH: `${FAKE_BIN};${SYSPATH}`, FAKE_ROOT: root, AGENT_MODELS_RESTART_DIR: path.join(root, 'restart'), ...env } })
    const read = file => fs.readFileSync(path.join(root, file), 'utf8').split('\n').slice(0, -1)
    return { ...r, log: read('log').map(lc), runs: read('runs').map(line => line.split('|')), logins: read('logins') }
  }
  /** Runs these lines as a script of the calling shell. */
  const runIn = (lines, plan, env) => {
    const script = path.join(root, 'driver.ps1')
    fs.writeFileSync(script, `${lines.join('\r\n')}\r\n`)
    return run([], plan, { script, env })
  }
  const marker = (extra = {}) => `${JSON.stringify({ sessionId: 'abc-123', cwd: work, at: '__AT__', turns: 4, ...extra }).replace('"__AT__"', '__AT__')} 0`
  /** A keys file, with its path as the mod writes it into a marker. */
  const keys = (list, dir = root) => {
    const file = path.join(dir, 'keys.json')
    fs.writeFileSync(file, JSON.stringify({ version: 1, keys: list }))
    return file.replace(/\\/g, '/')
  }
  return { root, work, run, runIn, marker, keys }
}
const inBothShells = (title, fn) => {
  for (const [name, exe] of [['PowerShell 5.1', WINPS], ['PowerShell 7', PWSH]]) test(`${title} (${name})`, () => fn(world(exe)))
}

inBothShells('a restart resumes the session in its own folder with the kept arguments; the prompt and -c are dropped', w => {
  const r = w.run(['--model', 'opus', '-c', '--add-dir', 'proj', '--permission-mode', 'auto', 'do it'], [w.marker(), '- 0'])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(r.log, [
    `${w.root}|--model opus -c --add-dir proj --permission-mode auto do it|ok`,
    `${w.work}|--resume abc-123 --model opus --add-dir ${w.root}\\proj --permission-mode auto|ok`,
  ].map(lc))
})

inBothShells('the function that set up puts into the profile passes every flag to the starter, and a restart works through it', w => {
  const profile = path.join(w.root, 'profile.ps1')
  const setup = ps(WINPS, SETUP_PS1, [profile, RUN_PS1], { env: POLICY })
  assert.equal(setup.stdout.trim(), 'added', setup.stderr)
  const r = w.runIn(['. $env:PROFILE_UNDER_TEST', 'claude -p hello -c --model opus', '"code $LASTEXITCODE, and the shell goes on"'], [w.marker(), '- 0'], { PROFILE_UNDER_TEST: profile })
  assert.deepEqual(r.log, [`${w.root}|-p hello -c --model opus|ok`, `${w.work}|--resume abc-123 --model opus|ok`].map(lc), r.stdout + r.stderr)
  assert.equal(r.stdout.trim(), 'code 0, and the shell goes on')
})

inBothShells('a restart uses the login its marker names, with the token only in the environment of that start', w => {
  const keysFile = w.keys([
    { label: 'one.two+x@example.com', token: 'sk-test-mail' },
    { label: 'K4', token: 'sk-test-upper' },
    { label: 'k4', account: 'a@x', token: 'sk-test-4' },
  ])
  const r = w.run([], [
    w.marker({ login: 'one.two+x@example.com', keysFile, goOn: true }),
    w.marker(),
    w.marker({ login: 'k4', keysFile }),
    w.marker({ login: 'k9', keysFile, goOn: true }), // not in the file: the normal login, and no word to go on
    '- 0',
  ])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(r.logins, ['||', 'one.two+x@example.com|sk-test-mail|1', '||', 'k4|sk-test-4|', '||'])
  assert.ok(![r.stdout, r.stderr, ...r.log].join('\n').includes('sk-test'), 'the token is in no output and no argument')
})

inBothShells('after a restart on a key the calling shell has its own folder and variables back', w => {
  const keysFile = w.keys([{ label: 'k4', token: 'sk-test-4' }])
  const names = ['AGENT_MODELS_RUN', 'CLAUDE_CODE_OAUTH_TOKEN', 'AGENT_MODELS_LOGIN_KEY', 'AGENT_MODELS_RUN_PID', 'AGENT_MODELS_RESUMED', 'AGENT_MODELS_PREV_RUN', 'AGENT_MODELS_GO_ON']
  const none = names.map(name => `${name} is not set`)
  for (const { name, before, token, after } of [
    { name: 'the shell had none of them', before: [], token: '', after: none },
    {
      name: 'the shell had its own',
      before: ["$env:AGENT_MODELS_RUN = 'x'", "$env:CLAUDE_CODE_OAUTH_TOKEN = 'pre-token'", "$env:AGENT_MODELS_LOGIN_KEY = 'pre-key'"],
      token: 'pre-token',
      after: ['AGENT_MODELS_RUN=x', 'CLAUDE_CODE_OAUTH_TOKEN=pre-token', 'AGENT_MODELS_LOGIN_KEY=pre-key', ...none.slice(3)],
    },
  ]) {
    const r = w.runIn([
      ...before,
      '& $env:STARTER',
      '(Get-Location).ProviderPath',
      `foreach ($v in '${names.join("', '")}') { $x = [Environment]::GetEnvironmentVariable($v); if ($null -eq $x) { "$v is not set" } else { "$v=$x" } }`,
    ], [w.marker({ login: 'k4', keysFile, goOn: true }), '- 0'], { STARTER: RUN_PS1 })
    assert.deepEqual(r.logins, [`|${token}|`, 'k4|sk-test-4|1'], `${name}: ${r.stderr}`)
    const [folder, ...variables] = r.stdout.trim().split(/\r?\n/)
    assert.equal(lc(folder), lc(w.root), name)
    assert.deepEqual(variables, after, name)
  }
})

test('two restarts in a row: the claude-as label stays, an unknown argument and the old --resume go, and each start knows the run before it', () => {
  const w = world(WINPS)
  const r = w.run(['claude-as', '200usd', '--strange', 'x'], [w.marker(), w.marker({ turns: 0 }), '- 0'])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(r.log.map(line => line.split('|')[1]), ['as 200usd --strange x', 'as 200usd --resume abc-123', 'as 200usd'])
  const ids = r.runs.map(([run]) => run)
  assert.equal(new Set(ids).size, 3, 'each start has its own run id')
  assert.deepEqual(r.runs.map(([, prevRun, resumed]) => [prevRun, resumed]), [['', ''], [ids[0], 'abc-123'], [ids[1], '']])
})

test('an old, broken or emptied marker starts nothing: the starter ends with the exit code of Claude', () => {
  const w = world(WINPS)
  for (const [name, plan, code] of [
    ['old', w.marker({ at: 1000 }).replace(/0$/, '3'), 3],
    ['broken', '{not json} 4', 4],
    ['emptied', '{} 5', 5],
  ]) {
    const r = w.run([], [plan, '- 0'])
    assert.equal(r.status, code, `${name}: ${r.stderr}`)
    assert.equal(r.log.length, 1, name)
  }
})

test('-Key starts on the token of that label, and an unknown label starts nothing', () => {
  const w = world(WINPS)
  w.keys([{ label: 'k4', token: 'sk-test-4' }, { label: 'k1', token: 'sk-test-1' }])
  const env = { AGENT_MODELS_SHARED_DIR: w.root }
  for (const args of [['-Key', 'k1'], ['--key=k1']]) {
    const r = w.run([...args, '--model', 'opus'], ['- 0'], { env })
    assert.equal(r.status, 0, r.stderr)
    assert.deepEqual([r.log, r.logins], [[lc(`${w.root}|--model opus|ok`)], ['k1|sk-test-1|']], args.join(' '))
    assert.ok(!(r.stdout + r.stderr).includes('sk-test'), 'the token is not printed')
  }
  const unknown = w.run(['--key', 'k9'], ['- 0'], { env })
  assert.equal(unknown.status, 2)
  assert.deepEqual(unknown.log, [])
})
