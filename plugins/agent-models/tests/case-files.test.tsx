// CF1-CF3 (1.19.1, research/PLAN_agent_models_1_19_1.md): the shared folder's state files of two keys whose labels differ only in letter
// case stay apart where the file system ignores case (Windows): no state file name holds an upper-case letter, and a lower-case label
// keeps its file name.
import { expect, test } from 'claude-code/testing'

import { fileLabelOf, folderOf, getManual, getProbing, getReading, putReading, setManual, setProbing } from '../hooks/keys-store'
import { fresh, SHARED_DIR, useShared, worldOf } from './relogin-fixtures'

const STATE = `${SHARED_DIR}/state/`
const PAIR = [{ label: 'A@x.com', account: 'a@x', token: 'tok-upper' }, { label: 'a@x.com', account: 'a@x', token: 'tok-lower' }]
const stateNames = (files: Map<string, string>): string[] => [...files.keys()].filter(k => k.startsWith(STATE)).map(k => k.slice(STATE.length))

test('CF1 two labels that differ only in case: their reading, probing and manual files never fold to one name', async () => {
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
  expect((await getReading($, f, 'A@x.com'))?.fiveHour?.used).toBe(11)
  expect((await getReading($, f, 'a@x.com'))?.fiveHour?.used).toBe(22)
  expect(await getProbing($, f, 'A@x.com')).toBe(100)
  expect(await getProbing($, f, 'a@x.com')).toBe(200)
  expect(await getManual($, f, 'A@x.com')).toBe(true)
  expect(await getManual($, f, 'a@x.com')).toBe(false)
})

test('CF2 a label with no upper-case letter keeps its file name (the files of 1.19.0 and before are read as they are)', async () => {
  const w = worldOf()
  useShared(w)
  const $ = await fresh(w)
  const f = await folderOf($)
  w.files.set(`${STATE}reading.k1.json`, JSON.stringify({ at: 5, fiveHour: { used: 33 } }))
  w.files.set(`${STATE}manual.oleksandr.dubyna@orgmeter.com.json`, JSON.stringify({ manual: true }))
  expect((await getReading($, f, 'k1'))?.fiveHour?.used).toBe(33)
  expect(await getManual($, f, 'oleksandr.dubyna@orgmeter.com')).toBe(true)
})

test('CF3 the file form of a label: each upper-case letter is ^ and the letter; one form per label, and never a form of another label', () => {
  expect(fileLabelOf('k1')).toBe('k1')
  expect(fileLabelOf('200usd')).toBe('200usd')
  expect(fileLabelOf('K4')).toBe('^k4')
  expect(fileLabelOf('A@x.Com')).toBe('^a@x.^com')
  const labels = ['ab', 'Ab', 'aB', 'AB', 'a.b', 'A.b', 'x+Y@z']
  const forms = labels.map(fileLabelOf)
  expect(new Set(forms.map(s => s.toLowerCase())).size).toBe(labels.length)
})
