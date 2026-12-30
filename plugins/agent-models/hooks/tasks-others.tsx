// The notes of the other sessions, under the open tasks list (issue #58): a row that opens them, page by page, with a button that moves
// a note into this session's list and one that deletes it. Only the person's own press removes a note; nothing is removed by time.
// The lists are read when the tasks list or the row opens, at a page change and after a move or a delete, never by the tick. A change goes through the notes'
// one queue, reads the other list again right before its write and touches only the pressed note (its id AND its text). The store has no
// compare-and-set: two changes of one list in the same instant, from two terminals, can lose one of them.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { OtherNote, OtherNotes } from '../types'
import { BUTTON_COLOR, BUTTON_GAP, CLOSE_COLOR, reasonLine, TASKS_COLOR } from './prompts'
import { bounded, changeNotes, currentTasks, enqueue, isSaving, keyFor, notSaved, NOTE_FULL, saveList, STILL_SAVING, TASK_LIMIT, tellNotes } from './tasks'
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
export const NOTE_CHANGED = 'it was changed or removed there meanwhile.'
export const notTakenOut = (reason: string): string => `Copied here, but not taken out of the other session's list: ${reason}`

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
  const now = await bounded($, $.clock.now(), 'the clock').catch(() => undefined)
  const lists = await Promise.all(keys.map(async key => ({ key, list: storedOf(await bounded($, $.store.get(key), 'the store')) })))
  return lists
    .sort((a, b) => (b.list?.at ?? 0) - (a.list?.at ?? 0))
    .flatMap(({ key, list }) => (list?.items ?? []).map(x => ({ ...x, key, from: [list?.folder ?? 'an earlier session', list?.at === undefined || now === undefined ? undefined : daysAgo(now - list.at)].filter(p => p !== undefined).join(' · ') })))
}

async function show($: EngineInterface, own: string, change: (o: OtherNotes) => Partial<OtherNotes>, said = ''): Promise<void> {
  try {
    const all = await readOthers($, own)
    if ((await currentTasks($)).key !== own) return // another session was opened meanwhile: its own row stays
    await update($, others, o => {
      const next = { ...o, ...change(o), key: own }
      const page = next.page * OTHERS_PAGE < all.length ? next.page : 0
      return { ...next, page, count: all.length, rows: next.isOpen ? all.slice(page * OTHERS_PAGE, (page + 1) * OTHERS_PAGE) : [] }
    })
  } catch (error) {
    await tellNotes($, own, `${said}${said === '' ? '' : ' '}The notes of other sessions could not be read: ${reasonLine(error)}`)
  }
}

/** The tasks list was opened: the row starts closed, with its count. Never rejects. */
export async function openedOthers($: EngineInterface): Promise<void> {
  const t = await currentTasks($).catch(() => undefined)
  if (t?.isOpen !== true || typeof t.key !== 'string') return
  await show($, t.key, () => ({ isOpen: false, page: 0, shown: undefined }))
}

async function closeRow($: EngineInterface): Promise<void> {
  await update($, others, o => ({ ...o, isOpen: false, page: 0, rows: [], shown: undefined })).catch(() => undefined)
}

/** At a session end: a move or a delete already pressed is waited for, at most `waitMs` (a move cut in the middle leaves the note in both lists). Never rejects. */
export async function clearOthers($: EngineInterface, waitMs: number): Promise<void> {
  if (waitMs > 0) await Promise.race([line, $.clock.sleep(waitMs).catch(() => undefined)])
  await update($, others, () => NO_OTHERS).catch(() => undefined)
}

// Takes one note out of another session's list. The list stays there when it is empty: its next id is never used twice.
async function takeOut($: EngineInterface, r: OtherNote): Promise<'done' | 'gone'> {
  if (isSaving(r.key)) throw new Error(STILL_SAVING)
  const list = storedOf(await bounded($, $.store.get(r.key), 'the store'))
  if (list === undefined) throw new Error(MALFORMED)
  const at = list.items.findIndex(x => x.id === r.id && x.text === r.text)
  if (at < 0) return 'gone'
  await saveList($, r.key, { ...list, items: list.items.filter((_, i) => i !== at) })
  return 'done'
}

// The presses run one after the other. A second press on a note that is still waiting or moving does nothing: it would only say that the note is gone.
let line: Promise<unknown> = Promise.resolve()
const pressed = new Set<string>()

async function press($: EngineInterface, drawn: string | null, r: OtherNote, work: (own: string) => Promise<string | undefined>): Promise<void> {
  const id = idOf(r)
  if (pressed.has(id)) return
  pressed.add(id)
  const run = line.then(async () => {
    const own = await keyFor($, drawn)
    if (own === undefined) return
    const note = await work(own).catch(error => notSaved(reasonLine(error)))
    await tellNotes($, own, note)
    if (pressed.size === 1) await show($, own, () => ({}), note) // the last press that waits reads the lists again for all of them
  })
  line = run.catch(() => undefined) // a refused session id or state read: nothing was changed
  await line
  pressed.delete(id)
}

async function deleteOther($: EngineInterface, drawn: string | null, r: OtherNote): Promise<void> {
  await press($, drawn, r, async () => ((await enqueue(() => takeOut($, r))) === 'gone' ? NOTE_GONE : undefined))
}

async function moveHere($: EngineInterface, drawn: string | null, r: OtherNote): Promise<void> {
  await press($, drawn, r, own => moveInto($, own, r))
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
      if (isSaving(own)) {
        refusal = notSaved(STILL_SAVING)
        return { note: refusal }
      }
      if (s.items.length < TASK_LIMIT) return { next: { ...s, items: [...s.items, { id: s.nextId, text: r.text }], nextId: s.nextId + 1 } }
      refusal = NOTE_FULL
      return { note: NOTE_FULL }
    },
    reason => {
      refusal = notSaved(reason)
      return { note: refusal }
    },
  )
  if (!isSaved) return refusal ?? notSaved('the list could not be read')
  return enqueue(() => takeOut($, r)).then(end => (end === 'gone' ? notTakenOut(NOTE_CHANGED) : undefined), error => notTakenOut(reasonLine(error)))
}

// --- drawing ---

type RenderEvent = Parameters<EngineInterface['ui']['resolve']>[0]

/** The row under the open tasks list; nothing when no other session of this store keeps a note. */
export function othersView($: EngineInterface, e: RenderEvent, o: OtherNotes, own: string | null | undefined) {
  if (typeof own !== 'string' || o.key !== own || o.count === 0) return null
  const { Box, Button, Text } = $.ui.resolve(e)
  const label = othersLabel(o.count, o.isOpen)
  const first = o.page * OTHERS_PAGE
  const isLast = first + OTHERS_PAGE >= o.count
  const nextPage = isLast ? 0 : o.page + 1
  const more = `${isLast ? 'back to the first' : 'next'} ${OTHERS_PAGE} (now ${first + 1}-${first + o.rows.length} of ${o.count})`
  return (
    <Box flexDirection="column">
      <Button key="others" label={label} onPress={() => void (o.isOpen ? closeRow($) : show($, own, () => ({ isOpen: true, page: 0, shown: undefined })))}>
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
            <Box columnGap={BUTTON_GAP}>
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
      {o.isOpen && o.count > OTHERS_PAGE ? <Button key="others-next" label={more} onPress={() => void show($, own, () => ({ page: nextPage, shown: undefined }))} /> : null}
    </Box>
  )
}
