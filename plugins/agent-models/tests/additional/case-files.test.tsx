import { expect, test } from 'claude-code/testing'

import { folderOf, getManual, getProbing, getReading, putReading, setManual, setProbing } from '../../hooks/keys-store'
import { fresh, SHARED_DIR, useShared, worldOf } from '../relogin-fixtures'

const STATE = `${SHARED_DIR}/state/`
const PAIR = [{ label: 'A@x.com', account: 'a@x', token: 'tok-upper' }, { label: 'a@x.com', account: 'a@x', token: 'tok-lower' }]
const stateNames = (files: Map<string, string>): string[] => [...files.keys()].filter(k => k.startsWith(STATE)).map(k => k.slice(STATE.length))

// Rerun when fileLabelOf, labelPath or any state file name changes.
test('two labels that differ only in case: their reading, probing and manual files never fold to one name', async () => {
  const w = worldOf()
  useShared(w)
  w.files.set(`${SHARED_DIR}/keys.json`, JSON.stringify(PAIR))
  const $ = await fresh(w)
  const f = await folderOf($)
  expect(f.kind).toBe('shared')
  await putReading($, f, 'A@x.com', { at: 1, fiveHour: { used: 11 } })
  await putReading($, f, 'a@x.com', { at: 2, fiveHour: { used: 22 } })
  await setProbing($, f, 'A@x.com', 100)
  await setProbing($, f, 'a@x.com', 200)
  await setManual($, f, 'A@x.com', true)
  const names = stateNames(w.files)
  expect(names).toHaveLength(5)
  expect(new Set(names.map(n => n.toLowerCase())).size).toBe(5) // a case-blind file system keeps five files
  expect(names.filter(n => /[A-Z]/.test(n))).toEqual([])
  expect(names).toContain('reading.a@x.com.json') // a lower-case label keeps its plain name, so older files are still read
  expect((await getReading($, f, 'A@x.com'))?.fiveHour?.used).toBe(11)
  expect((await getReading($, f, 'a@x.com'))?.fiveHour?.used).toBe(22)
  expect(await getProbing($, f, 'A@x.com')).toBe(100)
  expect(await getProbing($, f, 'a@x.com')).toBe(200)
  expect(await getManual($, f, 'A@x.com')).toBe(true)
  expect(await getManual($, f, 'a@x.com')).toBe(false)
})
