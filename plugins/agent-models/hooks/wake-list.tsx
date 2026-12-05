// The `wake ▾` list (1.18.0, research/PLAN_agent_models_1_18_0.md): the button in the account row opens a list of the prompts a wake sends:
// the on/off row (what the button's press was before), the fixed default prompt (it can only be paused) and the person's own prompts
// (add, edit, up, down, delete, pause/play). The prompts live in `$.store` under `wake/prompts/<session id>` (hooks/wake-prompts.ts);
// the `$.state` atom here is the band's copy, written only after the store took a change, and every change goes through ONE queue that
// reads the store, changes it and writes the copy (the pattern of hooks/tasks.tsx). A wake reads the store itself (hooks/wake.tsx), never this copy.
// Every function that takes `$` is a function declaration (an arrow taking `$` is refused across an import).
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { StoredWakePrompts, Wake, WakeList, WakePrompt } from '../types'
import { bounded } from './tasks'
import { CLOSE_COLOR, reasonLine } from './prompts'
import { nextWakeText, toggleWake, WAKE_OFF_COLOR, WAKE_ON_COLOR, WAKE_TEXT } from './wake'
import { ALL_PAUSED_NOTE, promptsKey, movePrompt, promptRefusal, promptsOf } from './wake-prompts'

export const NO_WAKE_LIST: WakeList = { isOpen: false, items: [], nextId: 1, isDefaultPaused: false, key: null, draft: '' }
const wakeList = atom({ plugin: 'agent-models', key: 'wakeList' } as const, NO_WAKE_LIST)

// The engine's scan reads `read($, x)` only for an atom written in the same file: register.tsx reads this one through here.
export async function currentWakeList($: EngineInterface): Promise<WakeList> {
  return read($, wakeList)
}

const UNKNOWN = 'unknown reason'
export const LOADING = 'Loading the wake prompts…'
export const WAKE_LIST_HEADER = 'Wake prompts'
export const DEFAULT_PREFIX = 'default · '
const notRead = (reason: string): string => `Wake prompts could not be read: ${reason}`
const notSaved = (reason: string): string => `Not saved: ${reason}`

// --- the store: load and the change queue (none rejects) ---

let epoch = 0 // bumped by a session end: a load that began before it writes nothing
let loading: Promise<string | undefined> | undefined // the one load in flight
let queue: Promise<unknown> = Promise.resolve() // every change of the prompts, one after another

const HOLD_MS = 60_000 // a write that did not answer holds the queue this long at most
const noop = (): void => undefined

// Every change goes through this queue. A job can `holdWrite` a store write that did not answer in time: the queue then waits until that write
// has settled (or HOLD_MS passed), so a write the store takes late cannot land after a newer change and undo it. (Jobs run one at a time.)
let held: Promise<unknown> = Promise.resolve()
function holdWrite($: EngineInterface, write: Promise<unknown>): void {
  const never = (): Promise<never> => new Promise<never>(() => undefined)
  held = Promise.race([write.then(noop, noop), $.clock.sleep(HOLD_MS).then(noop, never)])
}
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job)
  queue = run.then(noop, noop).then(() => {
    const wait = held
    held = Promise.resolve()
    return wait
  })
  return run
}

// Reads the session's list into the atom when the atom holds another key (or none). A missing or broken stored value is the default.
async function loadOnce($: EngineInterface): Promise<string | undefined> {
  const mine = epoch
  try {
    const key = promptsKey(await bounded($, $.session.id(), 'the session id'))
    const t = await read($, wakeList)
    if (t.key === key) return key
    const stored = promptsOf(await bounded($, $.store.get(key), 'the store'))
    if (mine !== epoch) return undefined // a session end came between: the next load reads the session that is current now
    await update($, wakeList, x => ({ ...x, items: stored.items, nextId: stored.nextId, isDefaultPaused: stored.isDefaultPaused, key, editing: undefined, note: undefined }))
    return key
  } catch (error) {
    const note = notRead(reasonLine(error, UNKNOWN))
    const current = await read($, wakeList).catch(() => undefined)
    if (mine === epoch && current?.note !== note) await update($, wakeList, x => ({ ...x, key: null, items: [], note })).catch(() => undefined)
    return undefined
  }
}

/** The key of the session's list, read from the store first when the atom holds another one; undefined when refused. */
export async function loadWakeList($: EngineInterface): Promise<string | undefined> {
  if (loading === undefined) {
    const mine: Promise<string | undefined> = loadOnce($).finally(() => {
      if (loading === mine) loading = undefined
    })
    loading = mine
  }
  return loading
}

// A draw of an open list that is not loaded starts one load (not awaited by the draw; the draw writes nothing). Never rejects.
let isDrawLoadTried = false
export async function loadWakeListOnDraw($: EngineInterface, t: WakeList): Promise<void> {
  if (!t.isOpen || typeof t.key === 'string' || isDrawLoadTried) return
  isDrawLoadTried = true
  await loadWakeList($).catch(() => undefined)
}

type View = Partial<WakeList>
type Outcome = { next: StoredWakePrompts; view?: View } | { note: string; view?: View }

// One change of the prompts under `key`: the store is read, changed and written, then the atom's copy is set from what the store took, only
// while the atom still belongs to `key`. A refused read or write leaves the copy as it was and writes `failed`. Resolves true when the store took it.
async function changePrompts($: EngineInterface, key: string, change: (s: StoredWakePrompts) => Outcome, failed: (reason: string) => View): Promise<boolean> {
  return enqueue(async () => {
    let isSaved = false
    try {
      const current = promptsOf(await bounded($, $.store.get(key), 'the store'))
      const outcome = change(current)
      if ('note' in outcome) {
        await update($, wakeList, t => (t.key === key ? { ...t, note: outcome.note, ...outcome.view } : t))
        return false
      }
      const write = $.store.set(key, outcome.next)
      try {
        await bounded($, write, 'the store')
      } catch (error) {
        holdWrite($, write) // the write may still land: the next change waits for it
        throw error
      }
      isSaved = true
      await update($, wakeList, t => (t.key === key ? { ...t, items: outcome.next.items, nextId: outcome.next.nextId, isDefaultPaused: outcome.next.isDefaultPaused, note: undefined, ...outcome.view } : t))
      return true
    } catch (error) {
      if (isSaved) return true // the store took it; only the copy's write was refused, and the next load shows it
      await update($, wakeList, t => (t.key === key ? { ...t, ...failed(reasonLine(error, UNKNOWN)) } : t)).catch(() => undefined)
      return false
    }
  })
}

/** At a session end, before the engine's end step: the band's copy is cleared at once; the store keeps the list. Never rejects. */
export async function clearWakeList($: EngineInterface): Promise<void> {
  epoch += 1
  loading = undefined
  isDrawLoadTried = false
  typed = undefined
  typedEdit = undefined
  await update($, wakeList, () => NO_WAKE_LIST).catch(() => undefined)
}

/** At a session end, beside the other clears: the changes already pressed reach the store, waited for at most `waitMs`. */
export async function settleWakeList($: EngineInterface, waitMs: number): Promise<void> {
  if (waitMs <= 0) return
  await Promise.race([queue, $.clock.sleep(waitMs).catch(() => undefined)]).catch(() => undefined)
}

// The key of the list a press was drawn from, when it is still the loaded one (an in-process `/resume` before the redraw gives
// another key: ids are counted per session). undefined: the press does nothing.
async function keyFor($: EngineInterface, drawn: string | null | undefined): Promise<string | undefined> {
  if (typeof drawn !== 'string') return undefined
  return (await loadWakeList($)) === drawn ? drawn : undefined
}

// --- the open and close ---

async function changeView($: EngineInterface, change: (t: WakeList) => WakeList): Promise<void> {
  await update($, wakeList, t => change({ ...t, note: undefined })).catch(() => undefined)
}

// What is typed in the add field, in memory only (the tasks' rule): typing writes nothing; the text reaches `draft` only when something needs it later.
let typed: string | undefined
let closes = 0 // Close presses that kept a draft: an add clears the draft only when none came after its own press
function keepTyped(text: string): void {
  typed = text
}
// The same for the edit field: the text typed so far, so a close keeps an unfinished edit (it is cleared by a save, a cancel, a delete or another edit).
let typedEdit: { id: number; text: string } | undefined
function keepEdit(id: number, text: string): void {
  typedEdit = { id, text }
}

/** The list closes (a view that is closed writes nothing). Never rejects. */
export async function closeWakeList($: EngineInterface): Promise<void> {
  try {
    if (!(await read($, wakeList)).isOpen) return
    const text = typed
    typed = undefined
    if (text !== undefined) closes += 1
    const edit = typedEdit
    await changeView($, t => ({
      ...t,
      isOpen: false,
      editing: t.editing !== undefined && edit?.id === t.editing.id ? { id: edit.id, draft: edit.text } : t.editing, // an unfinished edit stays
      ...(text === undefined ? {} : { draft: text }),
    }))
  } catch {
    // a refused read or write: the list stays as it was
  }
}

// The button opens or closes the list. Opening closes the other views (`closeOthers`): they are never open together. Never rejects.
async function toggleWakeList($: EngineInterface, closeOthers: () => Promise<unknown>): Promise<void> {
  try {
    if ((await read($, wakeList)).isOpen) return await closeWakeList($)
    await closeOthers().catch(() => undefined)
    await changeView($, t => ({ ...t, isOpen: true }))
    await loadWakeList($)
  } catch {
    // a refused read or write: the next press tries again
  }
}

// --- the flows (none rejects) ---

// Enter hands the field's own text, which wins; the add button hands none and takes what was typed, else the stored draft. A refusal of
// any kind stores the text as the draft, so forgetting what was typed loses nothing.
async function addPrompt($: EngineInterface, drawn: string | null | undefined, text?: string): Promise<void> {
  const given = text ?? typed
  typed = undefined
  const mine = epoch
  const closed = closes
  const keep = (draft: string): View => ({ draft })
  try {
    const textToAdd = given ?? (await read($, wakeList)).draft
    const key = await keyFor($, drawn)
    if (key === undefined) {
      if (mine === epoch) await update($, wakeList, t => (t.key === drawn || typeof drawn !== 'string' ? { ...t, ...keep(textToAdd) } : t))
      return
    }
    await changePrompts(
      $,
      key,
      s => {
        const note = promptRefusal(textToAdd, s.items.length, true)
        if (note !== undefined) return { note, view: keep(textToAdd) }
        return { next: { ...s, items: [...s.items, { id: s.nextId, text: textToAdd, isPaused: false }], nextId: s.nextId + 1 }, view: closes === closed ? { draft: '' } : {} }
      },
      reason => ({ note: notSaved(reason), ...keep(textToAdd) }),
    )
  } catch {
    if (given !== undefined && mine === epoch) await update($, wakeList, t => ({ ...t, draft: given })).catch(() => undefined)
  }
}

async function saveEdit($: EngineInterface, drawn: string | null | undefined, id: number, text: string): Promise<void> {
  typedEdit = undefined // what was typed is what is saved (or refused and kept in `editing`)
  const key = await keyFor($, drawn)
  if (key === undefined) return
  const editing = { editing: { id, draft: text } }
  await changePrompts(
    $,
    key,
    s => {
      const note = promptRefusal(text, s.items.length, false)
      if (note !== undefined) return { note, view: editing }
      return { next: { ...s, items: s.items.map(x => (x.id === id ? { ...x, text } : x)) }, view: { editing: undefined } }
    },
    reason => ({ note: notSaved(reason), ...editing }),
  )
}

const ACTIONS = [['edit', 'edit'], ['up', '↑'], ['down', '↓'], ['delete', 'delete']] as const
type Action = (typeof ACTIONS)[number][0] | 'pause'

async function act($: EngineInterface, drawn: string | null | undefined, action: Action | 'default', id: number): Promise<void> {
  const key = await keyFor($, drawn)
  if (key === undefined) return
  const failed = (reason: string): View => ({ note: notSaved(reason) })
  if (action === 'default') {
    await changePrompts($, key, s => ({ next: { ...s, isDefaultPaused: !s.isDefaultPaused } }), failed)
    return
  }
  if (action === 'edit') {
    typedEdit = undefined
    await changeView($, t => {
      const prompt = t.key === key ? t.items.find(x => x.id === id) : undefined
      return prompt === undefined ? t : { ...t, editing: { id, draft: prompt.text } }
    })
    return
  }
  if (action === 'pause') {
    await changePrompts($, key, s => ({ next: { ...s, items: s.items.map(x => (x.id === id ? { ...x, isPaused: !x.isPaused } : x)) } }), failed)
    return
  }
  if (action === 'delete') {
    if (typedEdit?.id === id) typedEdit = undefined
    await changePrompts($, key, s => ({ next: { ...s, items: s.items.filter(x => x.id !== id) } }), failed)
    await update($, wakeList, t => (t.key === key && t.editing?.id === id && !t.items.some(x => x.id === id) ? { ...t, editing: undefined } : t)).catch(() => undefined)
    return
  }
  await changePrompts($, key, s => ({ next: { ...s, items: movePrompt(s.items, id, action === 'up' ? -1 : 1) } }), failed)
}

// --- drawing ---

type RenderEvent = Parameters<EngineInterface['ui']['resolve']>[0]

/** The button in the account row; `label` is the one `wakeLabel` made for this draw, so the row cells count what is drawn. */
export function wakeButton($: EngineInterface, e: RenderEvent, label: string, isOn: boolean, closeOthers: () => Promise<unknown>) {
  const { Button, Text } = $.ui.resolve(e)
  return (
    <Button key="wake" label={label} onPress={() => void toggleWakeList($, closeOthers)}>
      <Text color={isOn ? WAKE_ON_COLOR : WAKE_OFF_COLOR}>{label}</Text>
    </Button>
  )
}

const pauseLabel = (isPaused: boolean): string => (isPaused ? '▶' : '⏸')
const GAP = '  ' // 1.19.2: the text never touches the pause button's bracket

function promptRow($: EngineInterface, e: RenderEvent, t: WakeList, prompt: WakePrompt) {
  const { Box, Button, Input, Text } = $.ui.resolve(e)
  if (t.editing?.id === prompt.id) {
    return (
      <Box key={`wake-row-${prompt.id}`}>
        <Input key="wake-editing" label="" value={t.editing.draft} submitLabel="save" onInput={v => keepEdit(prompt.id, v)} onSubmit={v => void saveEdit($, t.key, prompt.id, v)} />
        <Button key="wake-cancel" label="cancel" onPress={() => { typedEdit = undefined; void changeView($, x => ({ ...x, editing: undefined })) }} />
      </Box>
    )
  }
  return (
    <Box key={`wake-row-${prompt.id}`} flexDirection="column">
      <Box>
        <Button key={`wake-pause-${prompt.id}`} label={pauseLabel(prompt.isPaused)} onPress={() => void act($, t.key, 'pause', prompt.id)} />
        <Text>{GAP}</Text>
        <Text dimColor={prompt.isPaused} wrap="wrap">{prompt.text}</Text>
      </Box>
      <Box>
        {ACTIONS.map(([action, label]) => (
          <Button key={`wake-${action}-${prompt.id}`} label={label} onPress={() => void act($, t.key, action, prompt.id)} />
        ))}
      </Box>
    </Box>
  )
}

/** The list under the account row. `wake` and `now` give the next wake's time on the on/off row (null: off or no clock). */
export function wakeListView($: EngineInterface, e: RenderEvent, t: WakeList, wake: Wake, now: number | null) {
  const { Box, Button, Input, Text } = $.ui.resolve(e)
  const isLoaded = typeof t.key === 'string'
  const isOn = wake !== null
  const next = nextWakeText(wake, now)
  const toggle = `${isOn ? '● ' : ''}wake: ${isOn ? 'on' : 'off'}`
  return (
    <Box flexDirection="column">
      <Text bold color={WAKE_ON_COLOR}>{WAKE_LIST_HEADER}</Text>
      <Box>
        <Button key="wake-toggle" label={toggle} onPress={() => void toggleWake($)}>
          <Text color={isOn ? WAKE_ON_COLOR : WAKE_OFF_COLOR}>{toggle}</Text>
        </Button>
        {next === undefined ? null : <Text dimColor>{`  ${next}`}</Text>}
      </Box>
      {!isLoaded && t.note === undefined && <Text dimColor>{LOADING}</Text>}
      {isLoaded && (
        <Box>
          <Button key="wake-pause-default" label={pauseLabel(t.isDefaultPaused)} onPress={() => void act($, t.key, 'default', 0)} />
          <Text>{GAP}</Text>
          <Text dimColor={t.isDefaultPaused} wrap="wrap">{`${DEFAULT_PREFIX}${WAKE_TEXT}`}</Text>
        </Box>
      )}
      {isLoaded && t.items.map(prompt => promptRow($, e, t, prompt))}
      {isLoaded && t.isDefaultPaused && t.items.every(x => x.isPaused) && <Text dimColor>{ALL_PAUSED_NOTE}</Text>}
      {t.note !== undefined && <Text dimColor>{t.note}</Text>}
      <Box>
        {isLoaded ? (
          <Input key={`wake-add-${t.nextId}`} placeholder="a new wake prompt" submitLabel="add" value={t.draft} onInput={keepTyped} onSubmit={v => void addPrompt($, t.key, v)} />
        ) : (
          <Text dimColor>{t.note === undefined ? 'loading…' : 'not read'}</Text> // an add before the list is read could not be placed
        )}
        <Button key="wake-add" label="add" dimColor={!isLoaded} onPress={() => (isLoaded ? void addPrompt($, t.key) : undefined)} />
        <Button key="wake-close" label="Close" role="dismiss" onPress={() => void closeWakeList($)}>
          <Text color={CLOSE_COLOR}>Close</Text>
        </Button>
      </Box>
    </Box>
  )
}
