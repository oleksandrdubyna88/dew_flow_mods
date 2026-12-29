import { expect, test } from 'claude-code/testing'

import { limitsFromBody } from '../../hooks/limits'
import { measured, MEASURED, RESETS_AT, scoped, WEEK_RESETS_AT, window } from '../limits-fixtures'

const none = { fiveHour: null, week: null, model: null, fiveHourResetsAt: null, weekResetsAt: null }
const all = { fiveHour: 87, week: 74, model: { label: 'Fable', left: 82 }, fiveHourResetsAt: RESETS_AT, weekResetsAt: WEEK_RESETS_AT }
const fiveHour = (utilization: unknown) => JSON.stringify(measured({ five_hour: window(utilization) }))
const models = (...limits: unknown[]) => JSON.stringify(measured({ limits }))
const bodies: { name: string; body: string; parsed: unknown }[] = [
  { name: 'the measured body gives three numbers, the label and the resets, and nothing else', body: MEASURED, parsed: all },
  { name: 'over 100 percent used leaves 0', body: fiveHour(130), parsed: { ...all, fiveHour: 0 } },
  { name: 'under 0 percent used leaves 100', body: fiveHour(-5), parsed: { ...all, fiveHour: 100 } },
  { name: 'what is left is rounded', body: fiveHour(33.4), parsed: { ...all, fiveHour: 67 } },
  { name: 'a percent sent as a string is no number', body: fiveHour('13'), parsed: { ...all, fiveHour: null } },
  { name: 'a null percent is no number', body: fiveHour(null), parsed: { ...all, fiveHour: null } },
  { name: 'the model matches in any case and keeps the spelling of the server', body: models(scoped('FABLE', 18)), parsed: { ...all, model: { label: 'FABLE', left: 82 } } },
  { name: 'no model entry', body: models(), parsed: { ...all, model: null } },
  { name: 'another model is not shown', body: models(scoped('Opus', 40)), parsed: { ...all, model: null } },
  { name: 'a model entry with no percent is no entry', body: models(scoped('Fable', null)), parsed: { ...all, model: null } },
  { name: 'an empty object is an answer with nothing in it', body: '{}', parsed: none },
  { name: 'a list is no answer', body: '[]', parsed: null },
  { name: 'null is no answer', body: 'null', parsed: null },
  { name: 'a broken text is no answer', body: '{', parsed: null },
]
// Rerun when limitsFromBody, percentLeft or modelOf changes, or the usage endpoint changes its body.
test('the usage answer is read into what is left of each window', () => {
  for (const c of bodies) expect(limitsFromBody(c.body), c.name).toEqual(c.parsed)
})
