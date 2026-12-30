// The session's tasks list: notes the person keeps in the band, sent as a prompt (Apply), put in the prompt box (To prompt),
// edited, moved or deleted. Since 1.10.0 the notes live in `$.store` under the session's key (hooks/tasks-store.ts): they come
// back after a PC restart and a resume, and only the person's own press removes one. The `$.state` atom is the band's copy:
// it is written from what the store took, never ahead of it. Every change of the notes goes through ONE queue that reads the
// store, changes it and writes the copy; a change that touches no note (open, close, edit field, the dim line) writes only the
// atom. Every function that takes `$` is a function declaration: `claude plugin validate` refuses an arrow taking `$` once it
// is imported from another file (measured 2026-11-10).
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { StoredTasks, Task, Tasks } from '../types'
import { BUTTON_GAP, CLOSE_COLOR, reasonLine, TASKS_COLOR } from './prompts'
import { folderName, MALFORMED, otherLists, storedOf, storeKey } from './tasks-store'

export const TASK_LIMIT = 100
export const TASK_CHARS = 4000 // UTF-16 length, `text.length`
export const NO_TASKS: Tasks = { isOpen: false, items: [], nextId: 1, key: null, draft: '', isSending: false }
const tasks = atom({ plugin: 'agent-models', key: 'tasks' } as const, NO_TASKS)

// The engine's scan reads `read($, x)` only for an atom written in the same file: register.tsx reads this one through here.
export async function currentTasks($: EngineInterface): Promise<Tasks> {
  return read($, tasks)
}

const UNKNOWN = 'unknown reason'
export const NO_NOTES = 'No notes yet'
export const LOADING = 'Loading the notes…'
// $.prompt.submit from a plugin runs once the session is idle, so an Apply during a turn waits for its end
export const SENDING = 'Waits until Claude finishes this turn'
export const NOTE_EMPTY = 'A note needs some text.'
export const NOTE_FULL = `The list holds at most ${TASK_LIMIT} notes; apply or delete one first.`
export const noteTooLong = (n: number): string => `A note holds at most ${TASK_CHARS} characters; this one has ${n}.`
export const tasksLabel = (n: number): string => `tasks (${n})`
export const TASKS_UNLOADED = 'tasks (…)' // the notes are not read from the store yet: never `tasks (0)` for a list not read
export const tasksHeader = (n: number): string => `Tasks (${n})`
export const notRead = (reason: string): string => `Notes could not be read: ${reason}`
export const notSaved = (reason: string): string => `Not saved: ${reason}`
export const SESSION_CHANGED = notSaved('the session changed; your text is in the field for a new note')
export const notRemoved = (reason: string): string => `Sent, but not removed from the list: ${reason}`
const notSent = (reason: string): string => `Not sent: ${reason}`
const notFilled = (reason: string): string => `Not put in the prompt box: ${reason}`

/**
 * The button's label: the count of a loaded list, `tasks (…)` before the store was read, then the arrow (1.20.1): `▾` while the list
 * is closed, `▴` while it is open, as `wake ▾` shows its list. The account row's width counts the label with its arrow.
 */
export const taskButtonLabel = (t: Tasks): string =>
  `${typeof t.key === 'string' ? tasksLabel(t.items.length) : TASKS_UNLOADED} ${t.isOpen ? '▴' : '▾'}`

// --- pure decisions ---

/** Why a note may not be stored (the first match wins); the note is stored AS TYPED, never trimmed. */
export const noteRefusal = (text: string, count: number, isAdd: boolean): string | undefined => {
  if (text.trim() === '') return NOTE_EMPTY
  if (text.length > TASK_CHARS) return noteTooLong(text.length)
  return isAdd && count >= TASK_LIMIT ? NOTE_FULL : undefined
}

/** A new array with the note one place up or down; an unknown id or an edge gives the same order (no wrap). */
export const moveTask = (items: readonly Task[], id: number, by: -1 | 1): Task[] => {
  const from = items.findIndex(x => x.id === id)
  const to = from + by
  if (from === -1 || to < 0 || to >= items.length) return [...items]
  const next = [...items]
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}

// `deny` is not in the plugin-facing PromptSubmitResult of 2.1.319, so the result is read defensively through unknown.
export const submitRefusal = (result: unknown): string | undefined => {
  if (typeof result !== 'object' || result === null) return notSent(UNKNOWN)
  const { text, drop, deny } = result as { text?: unknown; drop?: unknown; deny?: unknown }
  if (drop !== undefined) return notSent(reasonLine(drop, UNKNOWN))
  if (deny !== undefined) return notSent(reasonLine(deny, UNKNOWN))
  return typeof text === 'string' ? undefined : notSent(UNKNOWN)
}

const FILL_CAUSES: Record<string, string> = { no_composer: 'this session has no prompt box', dialog: 'a dialog is open' }
export const fillRefusal = (result: { isFilled: boolean; refusal?: string }): string | undefined =>
  result.isFilled ? undefined : notFilled(FILL_CAUSES[result.refusal ?? ''] ?? UNKNOWN)

/** The note to append: on a new line unless the box is empty or already ends in one. */
export const appendedText = (draft: string, note: string): string => (draft === '' || draft.endsWith('\n') ? note : `\n${note}`)

// The note leaves the list only while it still holds the text that was sent or put in the box.
const without = (items: readonly Task[], task: Task): Task[] => items.filter(x => !(x.id === task.id && x.text === task.text))

// --- the store: load and the change queue (none rejects) ---

let epoch = 0 // bumped by a session end: a load that began before it writes nothing
let loading: Promise<string | undefined> | undefined // the one load in flight; resolves to the loaded key, undefined if refused
let isDrawLoadTried = false // a draw starts at most one load until the next session end (the tick retries a refused one)
let queue: Promise<unknown> = Promise.resolve() // every change of the notes, one after another
// The key of the session that just ended: the engine moves to the next id only after the end step, so a load right after the
// end (a draw, a tick) still reads the old id. It is not loaded again for a few tries, until another id is read.
let endedKey: string | undefined
let endedTries = 0
const ENDED_TRIES = 5 // about 10 s of 2 s ticks

export const CALL_MS = 5000 // a store or session id call that does not answer in this time is a refusal
export const noAnswer = (what: string): string => `${what} did not answer in ${CALL_MS / 1000} s; a change may still land later`

// A `$` call bounded in time: a store call that never settles (a lock a crashed process left) must not block the load and every
// later change forever. Where the clock refuses (no timer), the call is not bounded.
export async function bounded<T>($: EngineInterface, call: Promise<T>, what: string): Promise<T> {
  const late = $.clock.sleep(CALL_MS).then(
    (): never => {
      throw new Error(noAnswer(what))
    },
    () => new Promise<never>(() => undefined),
  )
  late.catch(() => undefined) // the call won: the later timeout is nobody's error
  return Promise.race([call, late])
}

export function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job)
  queue = run.catch(() => undefined)
  return run
}

// Reads the session's list into the atom when the atom holds another key (or none). An atom that 1.9.0 stored (no `key`
// field) gives its notes to the store once, when the store holds nothing for the key. A refused read writes only the dim line.
async function loadOnce($: EngineInterface): Promise<string | undefined> {
  const mine = epoch
  let key: string | undefined
  try {
    key = storeKey(await bounded($, $.session.id(), 'the session id'))
    if (key === endedKey && endedTries > 0) {
      endedTries -= 1
      return undefined // still the ended session's id: the next try reads the new one
    }
    endedKey = undefined
    const t = await read($, tasks)
    if (t.key === key) return key
    const raw = await bounded($, $.store.get(key), 'the store')
    let stored = storedOf(raw)
    if (stored === undefined) throw new Error(MALFORMED)
    if (raw === undefined && !('key' in t) && t.items.length > 0) {
      stored = storedOf({ items: t.items, nextId: t.nextId }) ?? stored
      await bounded($, $.store.set(key, stored), 'the store')
    }
    const loaded = stored
    if (mine !== epoch) return undefined // a session end came between: the tick loads the session that is current now
    const loadedKey = key
    await update($, tasks, x => ({ ...x, items: loaded.items, nextId: loaded.nextId, key: loadedKey, editing: undefined, note: undefined, ...sendingOf(loadedKey) }))
    return key
  } catch (error) {
    // A copy of ANOTHER session (or of an id that could not be read) is never shown as this one's: it is cleared.
    const note = notRead(reasonLine(error, UNKNOWN))
    const isOther = (x: Tasks): boolean => typeof x.key === 'string' && x.key !== key
    // The tick retries every 2 s: a refusal that changes nothing on screen writes nothing (no redraw per tick).
    const current = await read($, tasks).catch(() => undefined)
    const isSame = current !== undefined && current.note === note && !isOther(current)
    if (mine === epoch && !isSame) {
      await update($, tasks, x => (isOther(x) ? { ...x, items: [], key: null, editing: undefined, isSending: false, sendingId: undefined, note } : { ...x, note })).catch(() => undefined)
    }
    return undefined
  }
}

/** The key of the session's list, read from the store first when the atom holds another one; undefined when refused. */
export async function loadTasks($: EngineInterface): Promise<string | undefined> {
  if (loading === undefined) {
    const mine: Promise<string | undefined> = loadOnce($).finally(() => {
      if (loading === mine) loading = undefined // a late, dropped load never clears the newer one
    })
    loading = mine
  }
  return loading
}

/** A draw of a list that is not loaded starts one load (not awaited by the draw; the draw writes nothing). Never rejects. */
export async function loadTasksOnDraw($: EngineInterface, t: Tasks): Promise<void> {
  if (typeof t.key === 'string' || isDrawLoadTried) return
  isDrawLoadTried = true
  await loadTasks($).catch(() => undefined)
}

type View = Partial<Tasks> | ((t: Tasks) => Partial<Tasks>)
type Outcome = { next: StoredTasks; view?: View } | { note: string; view?: View }
const viewOf = (view: View | undefined, t: Tasks): Partial<Tasks> => (typeof view === 'function' ? view(t) : (view ?? {}))

// When and where the list was changed, for the row that shows the notes of other sessions. What is refused is left out, never a reason to refuse the change.
async function stampOf($: EngineInterface): Promise<Pick<StoredTasks, 'at' | 'folder'>> {
  const [at, root] = await Promise.all([bounded($, $.clock.now(), 'the clock').catch(() => undefined), bounded($, $.session.root(), 'the session').catch(() => '')])
  const folder = folderName(root)
  return { ...(at === undefined ? {} : { at }), ...(folder === undefined ? {} : { folder }) }
}

// The lists with a write that has not settled. One that ends after its time limit would undo a later change of that list, so no note is moved
// into it or out of it before (hooks/tasks-others.tsx). The own notes stay changeable: a save that never ends must not lock them.
const saving = new Set<string>()
export const isSaving = (key: string): boolean => saving.has(key)
export const STILL_SAVING = 'an earlier change of that list is still being saved'

export async function saveList($: EngineInterface, key: string, list: StoredTasks): Promise<void> {
  const write = $.store.set(key, list)
  saving.add(key)
  const settled = () => void saving.delete(key)
  write.then(settled, settled)
  await bounded($, write, 'the store')
}

/** The one dim line of the notes list, for the row under it (hooks/tasks-others.tsx); undefined clears it. Never rejects. */
export async function tellNotes($: EngineInterface, key: string, note: string | undefined): Promise<void> {
  await update($, tasks, t => (t.key === key ? { ...t, note } : t)).catch(() => undefined)
}

// One change of the notes under `key`: the store is read, changed and written, then the atom's notes are set from what the
// store took, only while the atom still belongs to `key`. Only the notes, `note` and the outcome's own fields are written:
// `isOpen`, `draft` and `editing` that other presses wrote meanwhile are kept. A refused read or write leaves the notes as they
// were and writes `failed` with the reason line. Resolves true when the store took the change.
export async function changeNotes(
  $: EngineInterface,
  key: string,
  change: (s: StoredTasks) => Outcome,
  failed: (reason: string) => Partial<Tasks>,
): Promise<boolean> {
  return enqueue(async () => {
    let isSaved = false
    try {
      const current = storedOf(await bounded($, $.store.get(key), 'the store'))
      if (current === undefined) throw new Error(MALFORMED)
      const outcome = change(current)
      if ('note' in outcome) {
        await update($, tasks, t => (t.key === key ? { ...t, note: outcome.note, ...viewOf(outcome.view, t) } : t))
        return false
      }
      await saveList($, key, { items: outcome.next.items, nextId: outcome.next.nextId, ...(await stampOf($)) })
      isSaved = true
      await update($, tasks, t => (t.key === key ? { ...t, items: outcome.next.items, nextId: outcome.next.nextId, note: undefined, ...viewOf(outcome.view, t) } : t))
      return true
    } catch (error) {
      if (isSaved) return true // the store took it; only the copy's write was refused, and the next load shows it
      const others = await bounded($, $.store.keys(), 'the store').then(keys => otherLists(keys, key)).catch(() => 0)
      const reason = reasonLine(error, UNKNOWN) + (others > 0 ? " (other sessions' notes take space too)" : '')
      await update($, tasks, t => (t.key === key ? { ...t, ...failed(reason) } : t)).catch(() => undefined)
      return false
    }
  })
}

/**
 * At a session end, before the engine's end step: the band's copy is cleared (`key: null`) at once; the store keeps the list.
 * Changes still queued keep their own key, and their atom writes are guarded by it. Never rejects.
 */
export async function clearTasks($: EngineInterface, endedId?: string): Promise<void> {
  epoch += 1
  loading = undefined // a load still in flight (or hung) belongs to the ended session
  isDrawLoadTried = false
  endedKey = endedId === undefined ? undefined : storeKey(endedId)
  endedTries = ENDED_TRIES
  typed = undefined
  await update($, tasks, () => NO_TASKS).catch(() => undefined)
}

/** At a session end, beside the other clears: the changes already pressed reach the store, waited for at most `waitMs`. */
export async function settleTasks($: EngineInterface, waitMs: number): Promise<void> {
  if (waitMs <= 0) return
  await Promise.race([queue, $.clock.sleep(waitMs).catch(() => undefined)]).catch(() => undefined)
}

// The key of the list a press was drawn from, when it is still the loaded one (an in-process `/resume` before the redraw
// gives another key: ids are counted per session, so the same id there is another note). undefined: the press does nothing.
export async function keyFor($: EngineInterface, drawn: string | null | undefined): Promise<string | undefined> {
  if (typeof drawn !== 'string') return undefined
  const key = await loadTasks($)
  return key === drawn ? key : undefined
}

// --- flows: none rejects ---

// The single flight of every Apply: per session (its store key), the note being sent. All buttons of that note are dim and do nothing
// until its submit settles; a submit held over a `/clear` blocks nothing in the session that comes after.
const applying = new Map<string, number>()
/** What the band shows of the sending: always read from the flights, so a press or a load that lands in between is never undone. */
const sendingOf = (key: string): Pick<Tasks, 'isSending' | 'sendingId'> => ({ isSending: applying.has(key), sendingId: applying.get(key) })
let isFilling = false // the single flight of every To prompt

// A change that touches no note: the atom alone. The next action clears the dim line (and never touches the sending state:
// `applyTask` owns it).
async function changeTasks($: EngineInterface, change: (t: Tasks) => Tasks): Promise<void> {
  await update($, tasks, t => change({ ...t, note: undefined })).catch(() => undefined)
}

export async function openTasks($: EngineInterface, closeViewer: () => Promise<unknown>): Promise<void> {
  await closeViewer().catch(() => undefined) // the two views are never open together
  await changeTasks($, t => ({ ...t, isOpen: true }))
  await loadTasks($)
}

// What is typed in the add field, in memory only (1.3.2). A state write per key redraws the band, and a redraw for key k that lands
// after key k+1 would put the older text back into the field. So typing writes nothing; the text reaches `tasks.draft` only when
// something needs it later: a refusal (the refused text stays), Close (the draft is kept), a remount. `undefined`: nothing typed
// since the last add, Close or reload, and the stored draft stands. A module variable is lost by a hot reload; the draft is not.
let typed: string | undefined
let closes = 0 // Close presses that kept a draft: an add clears the draft only when none came after its own press

function keepTyped(text: string): void {
  typed = text
}

// The button opens and closes the list (1.20.1). The flag is read at the press, not taken from the draw, which can be a draw old. A
// refused read opens, as every press did before 1.20.1 (opening an open list changes nothing).
async function toggleTasks($: EngineInterface, closeViewer: () => Promise<unknown>, opened: () => Promise<unknown>): Promise<void> {
  const isOpen = await read($, tasks).then(t => t.isOpen === true, () => false)
  if (isOpen) return closeTasks($)
  await openTasks($, closeViewer)
  await opened()
}

export async function closeTasks($: EngineInterface): Promise<void> {
  const text = typed
  typed = undefined
  if (text !== undefined) closes += 1
  await changeTasks($, t => ({ ...t, isOpen: false, editing: undefined, ...(text === undefined ? {} : { draft: text }) })) // the add field's draft is kept
}

// The text of an add or an edit whose list is no longer the loaded one: it goes to the add field with the reason, never to a list the
// person did not press in. While the drawn list is still the band's, the text stays in its own field (`own`) and the note says why.
async function keepText($: EngineInterface, drawn: string | null | undefined, own: Partial<Tasks>, text: string): Promise<void> {
  if (text.trim() === '') return
  const joined = (draft: string): string => (text.includes(draft) ? text : `${draft} ${text}`)
  await update($, tasks, t => {
    if (t.key === drawn) return { ...t, ...own }
    return { ...t, draft: joined(t.draft), ...(typeof drawn === 'string' && typeof t.key === 'string' ? { note: SESSION_CHANGED } : {}) } // no list was or is loaded: its own line says why
  }).catch(() => undefined)
}

// Enter hands the field's own text, which wins; the add button hands none and takes what was typed, else the stored draft. A
// refusal of any kind (the text, a refused load, a refused save) stores the text as the draft, so forgetting what was typed loses
// nothing.
async function addTask($: EngineInterface, drawn: string | null | undefined, text?: string): Promise<void> {
  const given = text ?? typed
  typed = undefined
  const mine = epoch
  const closed = closes
  const keep = (draft: string): Partial<Tasks> => ({ draft })
  try {
    const textToAdd = given ?? (await read($, tasks)).draft
    const key = await keyFor($, drawn)
    if (key === undefined) {
      await keepText($, drawn, keep(textToAdd), textToAdd)
      return
    }
    await changeNotes(
      $,
      key,
      s => {
        const note = noteRefusal(textToAdd, s.items.length, true)
        if (note !== undefined) return { note, view: keep(textToAdd) }
        return { next: { items: [...s.items, { id: s.nextId, text: textToAdd }], nextId: s.nextId + 1 }, view: () => (closes === closed ? { draft: '' } : {}) } // a draft Close kept meanwhile stays
      },
      reason => ({ note: notSaved(reason), ...keep(textToAdd) }),
    )
  } catch {
    // a refused state read: nothing was stored
    if (given !== undefined && mine === epoch) await update($, tasks, t => ({ ...t, draft: given })).catch(() => undefined)
  }
}

async function saveEdit($: EngineInterface, drawn: string | null | undefined, id: number, text: string): Promise<void> {
  const key = await keyFor($, drawn)
  const editing = { editing: { id, draft: text } }
  if (key === undefined) return keepText($, drawn, editing, text)
  await changeNotes(
    $,
    key,
    s => {
      const note = noteRefusal(text, s.items.length, false)
      if (note !== undefined) return { note, view: editing }
      return { next: { ...s, items: s.items.map(x => (x.id === id ? { id, text } : x)) }, view: { editing: undefined } }
    },
    reason => ({ note: notSaved(reason), ...editing }),
  )
}

// Takes the flight and shows it first (before any read), and ends the flight BEFORE the final write. The store key is taken at
// the PRESS: a `/clear` or `/resume` during a long submit never removes a note of the session that comes after.
async function applyTask($: EngineInterface, drawn: string | null | undefined, id: number): Promise<void> {
  if (typeof drawn !== 'string' || applying.has(drawn)) return
  applying.set(drawn, id)
  let isHeld = true
  try {
    await update($, tasks, t => (t.key === drawn ? { ...t, note: undefined, ...sendingOf(drawn) } : t))
    const key = await keyFor($, drawn)
    const now = key === undefined ? undefined : await read($, tasks)
    const task = now?.key === key ? now?.items.find(x => x.id === id) : undefined // never a note of another session's copy
    let note: string | undefined
    if (task !== undefined) {
      try {
        // the note is the person's own words: submitted bare, as a typed prompt is (the transcript still names the plugin)
        note = submitRefusal(await $.prompt.submit({ text: task.text, asUser: true }))
      } catch (error) {
        note = notSent(reasonLine(error, UNKNOWN))
      }
    }
    applying.delete(drawn)
    isHeld = false
    await update($, tasks, t => (t.key === drawn ? { ...t, ...sendingOf(drawn), ...(key === undefined ? {} : { note }) } : t))
    if (key !== undefined && task !== undefined && note === undefined) {
      await changeNotes($, key, s => ({ next: { ...s, items: without(s.items, task) } }), reason => ({ note: notRemoved(reason) }))
    }
  } catch {
    // a refused state read or write: the note stays; the sending state is taken off if it can be
    if (isHeld) applying.delete(drawn)
    await update($, tasks, t => (t.key === drawn ? { ...t, ...sendingOf(drawn) } : t)).catch(() => undefined)
  }
}

async function toPrompt($: EngineInterface, drawn: string | null | undefined, id: number): Promise<void> {
  if (isFilling) return
  isFilling = true
  try {
    const key = await keyFor($, drawn)
    if (key === undefined) return
    const now = await read($, tasks)
    const task = now.key === key ? now.items.find(x => x.id === id) : undefined // never a note of another session's copy
    if (task === undefined) return
    let note: string | undefined
    try {
      const box = await $.prompt.read()
      note = fillRefusal(await $.prompt.fill({ text: appendedText(box.text, task.text), mode: 'append' }))
    } catch (error) {
      note = notFilled(reasonLine(error, UNKNOWN))
    }
    if (note !== undefined) {
      await changeTasks($, t => (t.key === key ? { ...t, note } : t))
      return
    }
    await changeNotes($, key, s => ({ next: { ...s, items: without(s.items, task) } }), reason => ({ note: notRemoved(reason) }))
  } catch {
    // a refused state read: the note stays
  } finally {
    isFilling = false
  }
}

const ACTIONS = [['apply', 'apply'], ['prompt', 'to prompt'], ['edit', 'edit'], ['up', '↑'], ['down', '↓'], ['delete', 'delete']] as const
type Action = (typeof ACTIONS)[number][0]

async function act($: EngineInterface, drawn: string | null | undefined, action: Action, id: number): Promise<void> {
  if (typeof drawn === 'string' && applying.get(drawn) === id) return // the note being sent
  if (action === 'apply') return applyTask($, drawn, id)
  if (action === 'prompt') return toPrompt($, drawn, id)
  const key = await keyFor($, drawn)
  if (key === undefined) return
  if (action === 'edit') {
    await changeTasks($, t => {
      const task = t.key === key ? t.items.find(x => x.id === id) : undefined
      return task === undefined ? t : { ...t, editing: { id, draft: task.text } }
    })
    return
  }
  const failed = (reason: string): Partial<Tasks> => ({ note: notSaved(reason) })
  if (action === 'delete') {
    await changeNotes($, key, s => ({ next: { ...s, items: s.items.filter(x => x.id !== id) } }), failed)
    await update($, tasks, t => (t.key === key && t.editing?.id === id && !t.items.some(x => x.id === id) ? { ...t, editing: undefined } : t)).catch(() => undefined)
    return
  }
  await changeNotes($, key, s => ({ next: { ...s, items: moveTask(s.items, id, action === 'up' ? -1 : 1) } }), failed)
}

// --- drawing ---

type RenderEvent = Parameters<EngineInterface['ui']['resolve']>[0]

export function tasksButton($: EngineInterface, e: RenderEvent, t: Tasks, closeViewer: () => Promise<unknown>, opened: () => Promise<unknown>) {
  const { Button, Text } = $.ui.resolve(e)
  const label = taskButtonLabel(t)
  return (
    <Button key="my-tasks" label={label} onPress={() => void toggleTasks($, closeViewer, opened)}>
      <Text color={TASKS_COLOR}>{label}</Text>
    </Button>
  )
}

function taskRow($: EngineInterface, e: RenderEvent, t: Tasks, task: Task, i: number) {
  const { Box, Button, Input, Text } = $.ui.resolve(e)
  if (t.editing?.id === task.id) {
    return (
      <Box key={`task-${task.id}`} columnGap={BUTTON_GAP}>
        <Input key="task-editing" label={`${i}. `} value={t.editing.draft} submitLabel="save" onSubmit={v => void saveEdit($, t.key, task.id, v)} />
        <Button key="task-cancel" label="cancel" onPress={() => void changeTasks($, x => ({ ...x, editing: undefined }))} />
      </Box>
    )
  }
  return (
    <Box key={`task-${task.id}`} flexDirection="column">
      <Text wrap="wrap">{`${i}. ${task.text}`}</Text>
      <Box columnGap={BUTTON_GAP}>
        {ACTIONS.map(([action, label]) => (
          <Button key={`task-${action}-${task.id}`} label={label} dimColor={t.sendingId === task.id || (action === 'apply' && t.isSending)} onPress={() => void act($, t.key, action, task.id)} />
        ))}
      </Box>
    </Box>
  )
}

export function tasksView($: EngineInterface, e: RenderEvent, t: Tasks) {
  const { Box, Button, Input, Text } = $.ui.resolve(e)
  const isLoaded = typeof t.key === 'string'
  return (
    <Box flexDirection="column">
      <Text bold color={TASKS_COLOR}>{isLoaded ? tasksHeader(t.items.length) : TASKS_UNLOADED}</Text>
      {isLoaded && t.items.length === 0 && <Text dimColor>{NO_NOTES}</Text>}
      {!isLoaded && t.note === undefined && <Text dimColor>{LOADING}</Text>}
      {isLoaded && t.items.map((task, i) => taskRow($, e, t, task, i + 1))}
      {t.isSending && <Text dimColor>{SENDING}</Text>}
      {t.note !== undefined && <Text dimColor>{t.note}</Text>}
      <Box columnGap={BUTTON_GAP}>
        <Input key={`task-add-${t.nextId}`} placeholder="a new note" submitLabel="add" value={t.draft} onInput={keepTyped} onSubmit={v => void addTask($, t.key, v)} />
        <Button key="tasks-add" label="add" onPress={() => void addTask($, t.key)} />
        <Button key="tasks-close" label="Close" role="dismiss" onPress={() => void closeTasks($)}>
          <Text color={CLOSE_COLOR}>Close</Text>
        </Button>
      </Box>
    </Box>
  )
}
