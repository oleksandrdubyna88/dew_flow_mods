import { expect, test } from 'claude-code/testing'

import { EXTRACT, LOG_NOTE, VIEWER_NOTE } from '../../hooks/prompts'
import { band, text } from '../account-fixtures'
import { openFromStart } from '../messages-fixtures'
import { FAILURES, logRoad, SID, two } from '../transcript-fixtures'
import type { Answer } from '../transcript-fixtures'

// The message viewer pages through the prompts of the whole session log, read by node; the engine's transcript is its fallback.

const LOG = { header: 'Message 1 / 2', prompt: 'typed first', note: LOG_NOTE }
const TRANSCRIPT = { header: 'Message 1 / 3', prompt: 'first', note: VIEWER_NOTE }
const CASES: { name: string; answer: Answer; shown: typeof LOG }[] = [
  { name: 'node gives the log', answer: two(), shown: LOG },
  ...FAILURES.map(([name, answer]) => ({ name, answer, shown: TRANSCRIPT })),
]
for (const { name, answer, shown } of CASES) {
  test(`the viewer shows the session log, or the transcript when the log cannot be had: ${name}`, async ($, on) => {
    const seen = logRoad(on, () => answer)
    const ui = await band($)
    await openFromStart(ui)
    expect(seen.argvs).toEqual([['node', '-e', EXTRACT, '--', SID]])
    expect((await text(ui, /^Message /))?.text).toBe(shown.header)
    expect(await text(ui, shown.prompt)).toBeDefined()
    expect((await text(ui, /^From the /))?.text).toBe(shown.note)
    await ui.unmount()
  })
}
