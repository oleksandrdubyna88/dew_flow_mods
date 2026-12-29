import { expect, test } from 'claude-code/testing'
import type { CommandRunResult } from 'claude-code'

import { gate } from '../asked-fixtures'
import { band, base, ok, spin, start, statusRuns, text } from '../account-fixtures'

// The account of the band comes from `claude auth status`, and the `normal login` row of the `login ▾` list runs /login.

const STATUS = { loggedIn: true, email: 'dev@example.com' }

test('the secrets of a status answer never reach the stored state, the band or a log', async ($, on) => {
  base(on)
  on('session.identity', () => ({ value: { deny: 'not a managed mod' } }))
  statusRuns(on, () =>
    ok(JSON.stringify({ ...STATUS, accessToken: 'sk-ant-SECRET-1', refreshToken: 'rt-SECRET-2', orgId: 'org-SECRET-3', loginExpiresAt: '2027-01-01T00:00:00Z' })),
  )
  const writes: string[] = []
  let logs = 0
  on('state.set', (_, e, next) => {
    writes.push(JSON.stringify(e))
    return next(e)
  })
  on('ui.log', () => {
    logs += 1
    return { value: undefined }
  })
  await start($)
  const ui = await band($)
  expect(writes.some(w => w.includes(STATUS.email)), 'the scan sees real writes').toBe(true)
  expect(await text(ui, STATUS.email), 'and a real drawing').toBeDefined()
  for (const seen of [...writes, JSON.stringify(await ui.drawn())]) {
    expect(seen).not.toContain('SECRET')
    expect(seen).not.toContain('2027-01-01')
  }
  expect(logs).toBe(0)
  await ui.unmount()
})

test('repeated presses on normal login run /login once, and the band then shows the new account', async ($, on) => {
  base(on)
  on('session.identity', () => ({ value: { deny: 'not a managed mod' } }))
  let email = 'old@example.com'
  statusRuns(on, () => ok(JSON.stringify({ ...STATUS, email })))
  const login = gate()
  let logins = 0
  on('command.run', { command: 'login' }, async (): Promise<CommandRunResult> => {
    logins += 1
    await login.wait
    return { text: '' }
  })
  await start($)
  const ui = await band($)
  await ui.press({ key: 'login' })
  await ui.redraw()
  expect(await text(ui, 'old@example.com')).toBeDefined()
  const pressed = [ui.press({ key: 'keys-normal' }), ui.press({ key: 'keys-normal' })] // no await between: both start before either wrote state
  await spin()
  await ui.redraw()
  await ui.press({ key: 'keys-normal' }) // a third one while the login is pending
  await spin()
  expect(logins).toBe(1)
  email = 'new@example.com'
  login.release()
  await Promise.all(pressed)
  await spin()
  await ui.redraw()
  expect(logins).toBe(1)
  expect(await text(ui, 'new@example.com')).toBeDefined()
  await ui.unmount()
})
