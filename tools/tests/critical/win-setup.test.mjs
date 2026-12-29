// plugins/agent-models/bin/claude-run-setup.ps1 against profile files in a temp folder, never the person's own. In Windows PowerShell 5.1,
// and the main case also in PowerShell 7: the mod starts the script for each profile with the host that reads it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import { PLUGIN, POLICY, SYSPATH, WINPS, ps, pwshPath, temp } from '../../win.fixture.mjs'

const SETUP_PS1 = path.join(PLUGIN, 'bin', 'claude-run-setup.ps1')
const BEGIN = '# >>> agent-models claude-run (the restart button) >>>'
const END = '# <<< agent-models claude-run <<<'

const world = (starterName = 'claude-run.ps1', host = WINPS) => {
  const root = temp('claude-run-setup-')
  const starter = path.join(root, starterName)
  fs.mkdirSync(path.dirname(starter), { recursive: true })
  fs.writeFileSync(starter, 'Write-Output "starter $args"\r\n')
  const profile = path.join(root, 'profile.ps1')
  const setup = (script = starter) => ps(host, SETUP_PS1, [profile, script], { env: { PATH: SYSPATH, ...POLICY } })
  /** What a fresh shell that reads the profile prints for `claude a b`. */
  const claude = () => {
    const driver = path.join(root, 'driver.ps1')
    fs.writeFileSync(driver, '. $env:PROFILE_UNDER_TEST\r\nclaude a b\r\n')
    const r = ps(host, driver, [], { env: { PATH: SYSPATH, PROFILE_UNDER_TEST: profile } })
    return (r.stdout + r.stderr).trim()
  }
  /** The profile's text without its byte order mark. */
  const text = () => fs.readFileSync(profile, 'utf8').replace(/^\ufeff/, '')
  return { root, profile, backup: `${profile}.agent-models-backup`, setup, claude, text }
}

for (const [name, host] of [['Windows PowerShell 5.1', WINPS], ['PowerShell 7', pwshPath()]]) {
  test(`${name}: set up keeps the old lines and a backup, claude then runs the starter by its exact path, and a second set up changes nothing`, () => {
    const w = world("it's a $x Ж/claude-run.ps1", host)
    const old = '$x = 1\r\nSet-Alias ll Get-ChildItem' // no line end
    fs.writeFileSync(w.profile, old)
    const r = w.setup()
    assert.equal(r.stdout.trim(), 'added', r.stderr)
    assert.equal(fs.readFileSync(w.backup, 'utf8'), old)
    assert.ok(w.text().startsWith(`${old}\r\n${BEGIN}\r\n`), w.text())
    assert.equal(w.claude(), 'starter a b')
    const bytes = fs.readFileSync(w.profile)
    assert.equal(w.setup().stdout.trim(), 'already')
    assert.deepEqual(fs.readFileSync(w.profile), bytes)
  })
}

test('set up keeps the text of a UTF-16 profile and of a UTF-8 profile with no byte order mark', () => {
  const old = '# Привет\r\n$x = 1\r\n'
  for (const [name, bytes] of [
    ['UTF-16, as > writes it in 5.1', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(old, 'utf16le')])],
    ['UTF-8, no byte order mark', Buffer.from(old, 'utf8')],
  ]) {
    const w = world()
    fs.writeFileSync(w.profile, bytes)
    const r = w.setup()
    assert.equal(r.stdout.trim(), 'added', `${name}: ${r.stderr}`)
    assert.ok(w.text().startsWith(`${old}${BEGIN}\r\n`), `${name}: ${w.text()}`)
    assert.ok(!w.text().includes('\0'), name)
  }
})

test('a new starter path replaces the old block only: the lines around it and the first backup stay', () => {
  const w = world()
  fs.writeFileSync(w.profile, '$a = 1\r\n')
  const old = path.join(w.root, 'old-claude-run.ps1')
  fs.writeFileSync(old, 'Write-Output "old"\r\n')
  assert.equal(w.setup(old).stdout.trim(), 'added')
  fs.appendFileSync(w.profile, '$b = 2\r\n')
  const r = w.setup()
  assert.equal(r.stdout.trim(), 'updated', r.stderr)
  assert.ok(w.text().startsWith(`$a = 1\r\n$b = 2\r\n${BEGIN}\r\n`), w.text())
  assert.equal(w.text().split(BEGIN).length, 2, 'one block')
  assert.equal(fs.readFileSync(w.backup, 'utf8'), '$a = 1\r\n', 'the file before any set up')
  assert.equal(w.claude(), 'starter a b')
})

test('a block whose end line is missing or changed is refused, and the profile is not touched', () => {
  for (const end of ['', `${END} \r\n`]) {
    const w = world()
    const text = `$a = 1\r\n${BEGIN}\r\nfunction claude { & 'C:\\old' @args }\r\n${end}$after = 1\r\nSet-Alias x y\r\n`
    fs.writeFileSync(w.profile, text)
    assert.equal(w.setup().status, 3)
    assert.equal(fs.readFileSync(w.profile, 'utf8'), text)
  }
})
