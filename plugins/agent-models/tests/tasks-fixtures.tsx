import type { On } from 'claude-code'
import type { Engine, Mounted } from 'claude-code/testing'

import type { StoredTasks } from '../types'
import { storeKey } from '../hooks/tasks-store'
import { settle } from './asked-fixtures'

// The helpers of the notes tests (tasks-kept, tasks-send, tasks-race): the store and the session id under the notes list, the band
// with the list open, and the add field. Not a test file.

type Ui = Mounted<'terminal' | 'desktop', 'AbovePrompt'>

const BAND = {
  plugin: 'agent-models',
  component: 'AbovePrompt',
  requestId: 'band',
  surface: 'terminal',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 40, bodyColumns: 80, scroll: { offset: 0, bodyRows: 39 }, view: {} },
} as const

// --- the add field: its key carries the id the next note takes (`task-add-<nextId>`), so it is looked up each time ---

export const addField = async (ui: Ui) => (await ui.findAll({ type: 'Input' })).find(x => x.key?.startsWith('task-add'))
const keyOf = async (ui: Ui) => (await addField(ui))?.key ?? 'task-add'
export const add = async (ui: Ui, t: string) => ui.input({ key: await keyOf(ui), text: t }) // Enter, with the field's own text
export const type = async (ui: Ui, t: string) => ui.input({ key: await keyOf(ui), text: t, kind: 'change' }) // one edit: onInput, not Enter
export const draw = async (ui: Ui) => (await addField(ui))?.props.value // what the add field draws

// --- the store: the notes live in `$.store` under `tasks/<session id>` ---

export const S1 = '11111111-2222-4333-8444-555555555555'
export const K1 = storeKey(S1)

/**
 * A store in memory (its value per key, every set recorded) and a session id the test can switch; each store call can be held (a
 * Promise) or refused (`{ deny }`) by the test's own answer.
 */
export type NotesWorld = {
  store: Map<string, unknown>
  sets: { key: string; value: unknown }[]
  sid: string
  onGet?: (key: string) => undefined | Promise<void> | { deny: string }
  onSet?: (key: string, value: unknown) => undefined | Promise<void> | { deny: string }
}

/** The engine under the notes: no agents, a session that starts and ends, the store holding `entries`. */
export const notesWorld = (on: On, entries: Readonly<Record<string, unknown>> = {}): NotesWorld => {
  const w: NotesWorld = { store: new Map(Object.entries(entries)), sets: [], sid: S1 }
  on('agent.list', () => ({ value: [] }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('session.id', () => ({ value: w.sid }))
  on('store.get', async (_, e) => {
    const r = w.onGet?.(e.key)
    if (r instanceof Promise) await r
    else if (r !== undefined) return r
    return { value: w.store.get(e.key) }
  })
  on('store.set', async (_, e) => {
    const r = w.onSet?.(e.key, e.value)
    if (r instanceof Promise) await r
    else if (r !== undefined) return r
    const value = JSON.parse(JSON.stringify(e.value)) as unknown
    w.store.set(e.key, value)
    w.sets.push({ key: e.key, value })
    return { value: undefined }
  })
  on('store.keys', () => ({ value: [...w.store.keys()] }))
  return w
}

export const notes = (...texts: string[]): StoredTasks => ({ items: texts.map((text, i) => ({ id: i + 1, text })), nextId: texts.length + 1 })
/** The stored list without the time and the folder of its last change (those only name it for other sessions). */
export const stored = (w: NotesWorld, key: string): StoredTasks | undefined => {
  const list = w.store.get(key) as StoredTasks | undefined
  return list === undefined ? undefined : { items: list.items, nextId: list.nextId }
}
export const texts = (w: NotesWorld, key: string) => stored(w, key)?.items.map(x => x.text)

// --- the band ---

/** A press, then time for its work and a new draw. */
export const press = async (ui: Ui, key: string): Promise<void> => {
  await ui.press({ key })
  await settle()
  await ui.redraw()
}
/** The band with the notes list open and read. */
export const opened = async ($: Engine): Promise<Ui> => {
  const ui = await $.ui.mount(BAND)
  await settle()
  await ui.redraw()
  await press(ui, 'my-tasks')
  return ui
}
/** The count on the notes button, `tasks (2)`, without its arrow. */
export const label = async (ui: Ui) => ((await ui.find({ type: 'Button', key: 'my-tasks' }))?.props.label as string | undefined)?.replace(/ [▾▴]$/, '')
export const text = (ui: Ui, t: string | RegExp) => ui.find({ type: 'Text', text: t })
export const end = async ($: Engine, sid: string): Promise<void> => {
  await $.session.end({ reason: 'clear', sessionId: sid, resume: { id: sid } })
  await settle()
}
