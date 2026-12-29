// The notes of the other sessions, under the open tasks list (issue #58): a row that opens them, page by page, with a button that moves
// a note into this session's list and one that deletes it. Only the person's own press removes a note; nothing is removed by time.
// The lists are read when the tasks list or the row opens and after a press here, never by the tick. A change goes through the notes'
// one queue, reads the other list again right before its write and touches only the pressed note (its id AND its text). The store has no
// compare-and-set: two changes of one list in the same instant, from two terminals, can lose one of them.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { OtherNote, OtherNotes } from '../types'
import { BUTTON_COLOR, CLOSE_COLOR, reasonLine, TASKS_COLOR } from './prompts'
import { bounded, changeNotes, currentTasks, enqueue, keyFor, notSaved, NOTE_FULL, TASK_LIMIT, tellNotes } from './tasks'
import { daysAgo, MALFORMED, STORE_PREFIX, storedOf } from './tasks-store'

export const OTHERS_PAGE = 10
const CUT = 120
export const NO_OTHERS: OtherNotes = { key: null, isOpen: false, count: 0, page: 0, rows: [] }
const others = atom({ plugin: 'agent-models', key: 'otherNotes' } as const, NO_OTHERS)

export async function currentOthers($: EngineInterface): Promise<OtherNotes> {
  return read($, others)
}

export const othersLabel = (count: number, isOpen: boolean): string => `notes of other sessions (${count}) ${isOpen ? '▴' : '▾'}`
export const NOTE_GONE = 'That note is no longer there: its own session changed the list.'
export const notTakenOut = (reason: string): string => `Copied here, but still in the other session's list: ${reason}`

const idOf = (r: OtherNote): string => `${r.key.slice(STORE_PREFIX.length)}-${r.id}`
/** A note on one line; `isCut` when that is not its whole text (then `show all` stands beside it). */
export const oneLine = (text: string): { line: string; isCut: boolean } => {
  const flat = text.replace(/\s+/g, ' ').trim()
  const line = flat.length > CUT ? `${flat.slice(0, CUT).trimEnd()}…` : flat
  return { line, isCut: line !== text }
}

/** Reads the other sessions' lists: newest change first, those with no time last; an empty or a malformed list is left out. Rejects on a refused read. */
async function readOthers($: EngineInterface, own: string): Promise<OtherNote[]> {
  const keys = (await bounded($, $.store.keys(), 'the store')).filter(k => k.startsWith(STORE_PREFIX) && k !== own).sort()
  const now = await $.clock.now().catch(() => undefined)
  const lists = await Promise.all(keys.map(async key => ({ key, list: storedOf(await bounded($, $.store.get(key), 'the store')) })))
  return lists
    .sort((a, b) => (b.list?.at ?? 0) - (a.list?.at ?? 0))
    .flatMap(({ key, list }) => (list?.items ?? []).map(x => ({ ...x, key, from: [list?.folder ?? 'an earlier session', list?.at === undefined || now === undefined ? undefined : daysAgo(now - list.at)].filter(p => p !== undefined).join(' · ') })))
}

async function show($: EngineInterface, own: string, change: (o: OtherNotes) => Partial<OtherNotes>): Promise<void> {
  try {
    const all = await readOthers($, own)
    await update($, others, o => {
      const next = { ...o, ...change(o), key: own }
      const page = next.page * OTHERS_PAGE < all.length ? next.page : 0
      return { ...next, page, count: all.length, rows: next.isOpen ? all.slice(page * OTHERS_PAGE, (page + 1) * OTHERS_PAGE) : [] }
    })
  } catch (error) {
    await tellNotes($, own, `The notes of other sessions could not be read: ${reasonLine(error)}`)
  }
}

/** The tasks list was opened: the row starts closed, with its count. Never rejects. */
export async function openedOthers($: EngineInterface): Promise<void> {
  const t = await currentTasks($).catch(() => undefined)
  if (t?.isOpen !== true || typeof t.key !== 'string') return
  await show($, t.key, () => ({ isOpen: false, page: 0, shown: undefined }))
}

/** At a session end. Never rejects. */
export async function clearOthers($: EngineInterface): Promise<void> {
  await update($, others, () => NO_OTHERS).catch(() => undefined)
}

// Takes one note out of another session's list. The list stays there when it is empty: its next id is never used twice.
async function takeOut($: EngineInterface, r: OtherNote): Promise<'done' | 'gone'> {
  const list = storedOf(await bounded($, $.store.get(r.key), 'the store'))
  if (list === undefined) throw new Error(MALFORMED)
  const items = list.items.filter(x => !(x.id === r.id && x.text === r.text))
  if (items.length === list.items.length) return 'gone'
  await bounded($, $.store.set(r.key, { ...list, items }), 'the store')
  return 'done'
}

let isBusy = false // one press at a time: a second one while a note moves would copy it twice

async function press($: EngineInterface, drawn: string | null, work: (own: string) => Promise<string | undefined>): Promise<void> {
  if (isBusy) return
  isBusy = true
  try {
    const own = await keyFor($, drawn)
    if (own === undefined) return
    const note = await work(own).catch(error => notSaved(reasonLine(error)))
    await show($, own, () => ({}))
    if (note !== undefined) await tellNotes($, own, note)
  } catch {
    // a refused session id or state read: nothing was changed
  } finally {
    isBusy = false
  }
}

async function deleteOther($: EngineInterface, drawn: string | null, r: OtherNote): Promise<void> {
  await press($, drawn, async () => ((await enqueue(() => takeOut($, r))) === 'gone' ? NOTE_GONE : undefined))
}

async function moveHere($: EngineInterface, drawn: string | null, r: OtherNote): Promise<void> {
  await press($, drawn, own => moveInto($, own, r))
}

// Written here FIRST, then taken out there: a failure between the two leaves the note in both lists, never in none. Gives what to say, if anything.
async function moveInto($: EngineInterface, own: string, r: OtherNote): Promise<string | undefined> {
  const there = storedOf(await bounded($, $.store.get(r.key), 'the store'))
  if (there?.items.some(x => x.id === r.id && x.text === r.text) !== true) return NOTE_GONE
  let refusal: string | undefined
  const isSaved = await changeNotes(
    $,
    own,
    s => {
      if (s.items.length < TASK_LIMIT) return { next: { ...s, items: [...s.items, { id: s.nextId, text: r.text }], nextId: s.nextId + 1 } }
      refusal = NOTE_FULL
      return { note: NOTE_FULL }
    },
    reason => {
      refusal = notSaved(reason)
      return { note: refusal }
    },
  )
  if (!isSaved) return refusal
  return enqueue(() => takeOut($, r)).then(() => undefined, error => notTakenOut(reasonLine(error)))
}

// --- drawing ---

type RenderEvent = Parameters<EngineInterface['ui']['resolve']>[0]

/** The row under the open tasks list; nothing when no other session of this store keeps a note. */
export function othersView($: EngineInterface, e: RenderEvent, o: OtherNotes, own: string | null | undefined) {
  if (typeof own !== 'string' || o.key !== own || o.count === 0) return null
  const { Box, Button, Text } = $.ui.resolve(e)
  const label = othersLabel(o.count, o.isOpen)
  const first = o.page * OTHERS_PAGE
  const more = `next ${OTHERS_PAGE} (now ${first + 1}-${first + o.rows.length} of ${o.count})`
  return (
    <Box flexDirection="column">
      <Button key="others" label={label} onPress={() => void show($, own, x => ({ isOpen: !x.isOpen, page: 0, shown: undefined }))}>
        <Text color={TASKS_COLOR}>{label}</Text>
      </Button>
      {o.rows.map((r, i) => {
        const id = idOf(r)
        const { line, isCut } = oneLine(r.text)
        const isWhole = o.shown === id
        const whole = isWhole ? 'show less' : 'show all'
        return (
          <Box key={`other-${id}`} flexDirection="column">
            {o.rows[i - 1]?.key === r.key ? null : <Text dimColor>{r.from}</Text>}
            <Text wrap="wrap">{isWhole ? r.text : line}</Text>
            <Box>
              {isCut ? <Button key={`other-all-${id}`} label={whole} onPress={() => void update($, others, x => ({ ...x, shown: isWhole ? undefined : id })).catch(() => undefined)} /> : null}
              <Button key={`other-move-${id}`} label="move here" onPress={() => void moveHere($, own, r)}>
                <Text color={BUTTON_COLOR}>move here</Text>
              </Button>
              <Button key={`other-delete-${id}`} label="delete" onPress={() => void deleteOther($, own, r)}>
                <Text color={CLOSE_COLOR}>delete</Text>
              </Button>
            </Box>
          </Box>
        )
      })}
      {o.isOpen && o.count > OTHERS_PAGE ? <Button key="others-next" label={more} onPress={() => void show($, own, x => ({ page: x.page + 1, shown: undefined }))} /> : null}
    </Box>
  )
}
