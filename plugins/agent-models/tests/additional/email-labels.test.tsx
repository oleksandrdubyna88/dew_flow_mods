import { expect, test } from 'claude-code/testing'

import { isFileLabel } from '../../hooks/keys-store'

// Rerun when isFileLabel changes, or the label rule in bin/claude-run.sh or bin/claude-run.ps1.
test('the label rule takes an email and still refuses names that cannot be a file name or an argument', () => {
  for (const ok of ['one.two@example.com', 'x+y@z.com', 'k1', '200usd']) expect(isFileLabel(ok)).toBe(true)
  for (const bad of ['my key', '../x', 'a/b', 'a\\b', '-x', '@x', '.x', 'a"b', 'a\nb', '', 'a'.repeat(65)]) expect(isFileLabel(bad)).toBe(false)
})
