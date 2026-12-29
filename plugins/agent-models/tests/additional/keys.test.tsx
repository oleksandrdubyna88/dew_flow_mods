import { expect, test } from 'claude-code/testing'

import { limitOf, windowsOf } from '../../hooks/keys-rules'
import { LIMIT, reading } from '../keys-fixtures'

// Rerun when limitOf or windowsOf changes, or the API changes its rate-limit headers.
test('the answer headers of a key: the windows, and which refusal is a limit and until when', () => {
  expect(windowsOf(reading(0.234, 0.86))).toEqual({ fiveHour: { used: 23.4, resetsAt: 2_000_000_000_000 }, sevenDay: { used: 86, resetsAt: 2_000_600_000_000 } })
  expect(limitOf(429, LIMIT, 0)).toEqual({ isLimit: true, until: 2_000_600_000_000 })
  expect(limitOf(429, { 'anthropic-ratelimit-unified-status': 'allowed' }, 0)).toEqual({ isLimit: false }) // a throttle
  expect(limitOf(429, { 'anthropic-ratelimit-unified-status': 'rejected', 'retry-after': '30' }, 1000)).toEqual({ isLimit: true, until: 31_000 })
  expect(limitOf(429, { 'anthropic-ratelimit-unified-status': 'rejected' }, 1000)).toEqual({ isLimit: true, until: 1000 + 3_600_000 })
  expect(limitOf(200, LIMIT, 0)).toEqual({ isLimit: false })
})
