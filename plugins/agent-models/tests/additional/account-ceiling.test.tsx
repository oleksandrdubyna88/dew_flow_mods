import { expect, test } from 'claude-code/testing'

import { band, base, identities, identityOf, never, READ_CEILING, SEC, spin, start, statusRuns, text } from '../account-fixtures'

// Rerun when changing `readAccount`, `readOnce`, `identityOrCeiling` or `retryAccount` in hooks/prompts.ts.
test('after an account read that timed out, the account is read again within about a minute with no draw and no turn', { timeoutMs: 20_000 }, async ($, on) => {
  const clock = base(on)
  const asked = identities(on, [never, () => identityOf('again@example.com')])
  statusRuns(on, never)
  await start($)
  await clock.advance(READ_CEILING)
  await spin()
  expect(asked.n).toBe(1)
  await clock.advance(64 * SEC) // the tick counts its own ticks: one retry in 30 ticks, wherever the count stands
  await spin()
  expect(asked.n, 'the tick read again').toBe(2)
  const ui = await band($)
  expect(await text(ui, 'again@example.com')).toBeDefined()
  await ui.unmount()
})
