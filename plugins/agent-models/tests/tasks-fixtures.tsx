import type { On } from 'claude-code'
import type { Mounted } from 'claude-code/testing'

// The add field of the tasks view, for tasks.test.tsx, tasks-race.test.tsx and tasks-send.test.tsx. Its key carries the id the
// next note takes (`task-add-<nextId>`, 1.3.2): a note that was added draws a NEW, empty field, so the key is looked up each
// time. Not a test file: it adds no test child.

type Ui = Mounted<'terminal' | 'desktop', 'AbovePrompt'>

export const addField = async (ui: Ui) => (await ui.findAll({ type: 'Input' })).find(x => x.key?.startsWith('task-add'))
const keyOf = async (ui: Ui) => (await addField(ui))?.key ?? 'task-add'
export const add = async (ui: Ui, t: string) => ui.input({ key: await keyOf(ui), text: t }) // Enter, with the field's own text
export const type = async (ui: Ui, t: string) => ui.input({ key: await keyOf(ui), text: t, kind: 'change' }) // one edit: onInput, not Enter
export const draw = async (ui: Ui) => (await addField(ui))?.props.value // what the add field draws

// --- 1.10.0: the notes live in `$.store` under `tasks/<session id>` ---

export const KEPT_SID = '11111111-2222-4333-8444-555555555555'

/**
 * The store and the session id under the tasks list: a store in memory (its value per key, every set recorded), the session id
 * a variable the test can switch, and each call can be held (a Promise) or refused (`{ deny }`) by the test's own answer.
 */
export type KeptWorld = {
  store: Map<string, unknown>
  sets: { key: string; value: unknown }[]
  sid: string
  onGet?: (key: string) => undefined | Promise<void> | { deny: string }
  onSet?: (key: string, value: unknown) => undefined | Promise<void> | { deny: string }
  onId?: () => undefined | { deny: string }
}

export const kept = (on: On, entries: Readonly<Record<string, unknown>> = {}, sid: string = KEPT_SID): KeptWorld => {
  const w: KeptWorld = { store: new Map(Object.entries(entries)), sets: [], sid }
  on('session.id', () => {
    const refused = w.onId?.()
    return refused ?? { value: w.sid }
  })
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
