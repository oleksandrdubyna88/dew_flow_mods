// The global wake prompts (1.20.0, research/PLAN_agent_models_1_20_0.md): a prompt that every session of this OS user has in its `wake ▾` list. They live
// in `$.store` under ONE key, `wake/global` (`$.store` belongs to one OS user, so "all sessions on the PC" is every session of this user). A session's
// own pause state of a global prompt is `global: { [id]: { isPaused, rev } }` in its own list (hooks/wake-prompts.ts); `on in all sessions` is a revision
// counter (`onRev`) on the prompt, so no other session's key is rewritten. `$.store` has no compare-and-set, so a write of `wake/global` is READ
// BACK and, when another session's write took the change away, redone once on the new value. A broken value reads as empty (as a session list does).
// Nothing here throws out of a hook; every function that takes `$` is a function declaration; updates are immutable.
import type { EngineInterface } from 'claude-code'

import type { GlobalPrompt, GlobalState, StoredGlobalPrompts, StoredWakePrompts } from '../types'
import { bounded } from './tasks'
import { joinedText, movePrompt, promptRefusal, readPrompts, WAKE_PROMPT_CHARS } from './wake-prompts'

export const GLOBAL_KEY = 'wake/global'
export const WAKE_GLOBAL_LIMIT = 20
export const GLOBAL_FULL = `The global list holds at most ${WAKE_GLOBAL_LIMIT} prompts; delete one first.`
export const GLOBAL_CONFLICT = 'Not saved: another session changed the global prompts; try again'
export const GLOBAL_GONE = 'That global prompt is gone (another session removed it); the list is read again.'
export const NO_GLOBAL: StoredGlobalPrompts = { items: [], nextId: 1 }

const isPositive = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 1

const isGlobalItem = (x: unknown): x is GlobalPrompt => {
  if (typeof x !== 'object' || x === null) return false
  const { id, text, onRev } = x as { id?: unknown; text?: unknown; onRev?: unknown }
  return isPositive(id) && typeof text === 'string' && text.trim() !== '' && text.length <= WAKE_PROMPT_CHARS && Number.isSafeInteger(onRev) && (onRev as number) >= 0
}

/** A stored value as the global list, validated at the boundary: a missing or broken value (or any item that breaks a rule of the list) is empty, as a whole. `nextId` is never below a stored id + 1. */
export const globalOf = (value: unknown): StoredGlobalPrompts => {
  if (typeof value !== 'object' || value === null) return NO_GLOBAL
  const { items, nextId } = value as { items?: unknown; nextId?: unknown }
  if (!Array.isArray(items) || items.length > WAKE_GLOBAL_LIMIT || !items.every(isGlobalItem) || !isPositive(nextId)) return NO_GLOBAL
  if (new Set(items.map(x => x.id)).size !== items.length) return NO_GLOBAL
  const kept = items.map(x => ({ id: x.id, text: x.text, onRev: x.onRev }))
  return { items: kept, nextId: Math.max(nextId, ...kept.map(x => x.id + 1)) }
}

/** The global list from the store. Rejects when the store call is refused or does not answer. */
export async function readGlobal($: EngineInterface): Promise<StoredGlobalPrompts> {
  return globalOf(await bounded($, $.store.get(GLOBAL_KEY), 'the store'))
}

/** The message a wake sends: the session's list and the global prompts joined; a refused read of the global key skips the global prompts (never guessed) and says so in `isGlobalRefused`. Rejects when the session's list cannot be read. */
export async function readWakeText($: EngineInterface, sid: string, defaultText: string): Promise<{ text: string | undefined; isGlobalRefused: boolean }> {
  const own = await readPrompts($, sid)
  let isGlobalRefused = false
  const globals = await readGlobal($).then(x => x.items, (): GlobalPrompt[] => {
    isGlobalRefused = true
    return []
  })
  return { text: joinedText(own, defaultText, globals), isGlobalRefused }
}

// --- the changes of the global list: each says what to write and how to see it in what was read back ---

/** What a change makes: the list to write and whether a value read back holds the change (a note: nothing is written). `id`: the id a new prompt got. */
export type GlobalOutcome = { next: StoredGlobalPrompts; isIn: (back: StoredGlobalPrompts) => boolean; id?: number } | { note: string }
export type GlobalSaved = { saved: StoredGlobalPrompts; id?: number } | { note: string }

const unchanged = (g: StoredGlobalPrompts): GlobalOutcome => ({ next: g, isIn: () => true })

/** A prompt with exactly this text already there (a retry after a half-done move, whose first write landed) is reused: nothing is added. */
export const globalAdd = (g: StoredGlobalPrompts, text: string): GlobalOutcome => {
  const same = g.items.find(x => x.text === text)
  if (same !== undefined) return { next: g, isIn: () => true, id: same.id }
  if (g.items.length >= WAKE_GLOBAL_LIMIT) return { note: GLOBAL_FULL }
  const note = promptRefusal(text, g.items.length, false)
  if (note !== undefined) return { note }
  const id = g.nextId
  return { next: { items: [...g.items, { id, text, onRev: 0 }], nextId: id + 1 }, isIn: b => b.items.some(x => x.id === id && x.text === text), id }
}

export const globalEdit = (g: StoredGlobalPrompts, id: number, text: string): GlobalOutcome => {
  if (!g.items.some(x => x.id === id)) return unchanged(g)
  const note = promptRefusal(text, g.items.length, false)
  if (note !== undefined) return { note }
  return { next: { ...g, items: g.items.map(x => (x.id === id ? { ...x, text } : x)) }, isIn: b => b.items.some(x => x.id === id && x.text === text) }
}

export const globalDelete = (g: StoredGlobalPrompts, id: number): GlobalOutcome =>
  g.items.some(x => x.id === id) ? { next: { ...g, items: g.items.filter(x => x.id !== id) }, isIn: b => !b.items.some(x => x.id === id) } : unchanged(g)

export const globalMove = (g: StoredGlobalPrompts, id: number, by: -1 | 1): GlobalOutcome => {
  const items = movePrompt(g.items, id, by)
  const from = g.items.findIndex(x => x.id === id)
  const other = g.items[from + by]
  if (other === undefined || from === -1) return unchanged(g)
  const place = (b: StoredGlobalPrompts, x: number): number => b.items.findIndex(y => y.id === x)
  return { next: { ...g, items }, isIn: b => place(b, other.id) === -1 || place(b, id) === -1 || (by === -1 ? place(b, id) < place(b, other.id) : place(b, id) > place(b, other.id)) }
}

/** `on in all sessions`: the prompt's revision goes up by one, so every session's older state stops counting (and no clock is read). */
export const globalOn = (g: StoredGlobalPrompts, id: number): GlobalOutcome => {
  const rev = (g.items.find(x => x.id === id)?.onRev ?? -1) + 1
  return rev === 0 ? unchanged(g) : { next: { ...g, items: g.items.map(x => (x.id === id ? { ...x, onRev: rev } : x)) }, isIn: b => b.items.every(x => x.id !== id || x.onRev >= rev) }
}

/**
 * One change of `wake/global`: read fresh, change, write, READ BACK. A read-back that lacks the change (another session wrote between our read and
 * our write) applies the change to the new value and writes once more; lost again, the answer says so. A write that did not answer is passed to
 * `hold` (it may still land). Rejects when the store is refused or does not answer; resolves a note for a refusal of the change itself.
 */
export async function changeGlobal($: EngineInterface, hold: (write: Promise<unknown>) => void, change: (g: StoredGlobalPrompts) => GlobalOutcome): Promise<GlobalSaved> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const current = await readGlobal($)
    const outcome = change(current)
    if ('note' in outcome) return outcome
    if (outcome.next === current) return { saved: current, id: outcome.id }
    const write = $.store.set(GLOBAL_KEY, outcome.next)
    try {
      await bounded($, write, 'the store')
    } catch (error) {
      hold(write)
      throw error
    }
    const back = await readGlobal($)
    if (outcome.isIn(back)) return { saved: back, id: outcome.id }
  }
  return { note: GLOBAL_CONFLICT }
}

// --- the session's own states of the global prompts ---

/** The states of the global prompts that still exist (an entry for an id that is no global prompt is dropped). */
export const liveStates = (states: Record<string, GlobalState> | undefined, globals: readonly GlobalPrompt[]): Record<string, GlobalState> =>
  Object.fromEntries(Object.entries(states ?? {}).filter(([id]) => globals.some(x => String(x.id) === id)))

/** A session list with `states` as its global map; an empty map is not stored (the shape of an old value). */
export const withStates = (s: StoredWakePrompts, states: Record<string, GlobalState>): StoredWakePrompts => {
  const base = { items: s.items, nextId: s.nextId, isDefaultPaused: s.isDefaultPaused }
  return Object.keys(states).length === 0 ? base : { ...base, global: states }
}
