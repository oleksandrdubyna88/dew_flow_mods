// The tasks list on disk (1.10.0): the store key of a session's list and what a stored value may be. Pure: no `$`, no state.
// The notes live in `$.store` under `tasks/<session id>` (the engine's id is the transcript file's name, which a resume keeps),
// so they outlive a PC restart, a new process and a session end. The engine's `$.store.set` locks the file, reads it again
// and changes only its one key (measured in 2.1.332), so two sessions never undo each other's lists.
import type { StoredTasks, Task } from '../types'

export const STORE_PREFIX = 'tasks/'
export const NO_STORED: StoredTasks = { items: [], nextId: 1 }
export const MALFORMED = 'the stored list is malformed'

export const storeKey = (sessionId: string): string => `${STORE_PREFIX}${sessionId}`

const isTask = (x: unknown): x is Task => {
  if (typeof x !== 'object' || x === null) return false
  const { id, text } = x as { id?: unknown; text?: unknown }
  return Number.isSafeInteger(id) && typeof text === 'string'
}

/**
 * A stored value as the list, or undefined when it is not one (never treated as empty: a list that cannot be read is never
 * written over). `undefined` itself (nothing stored) is the empty list. `nextId` is never below a stored note's id + 1.
 */
export const storedOf = (value: unknown): StoredTasks | undefined => {
  if (value === undefined) return NO_STORED
  if (typeof value !== 'object' || value === null) return undefined
  const { items, nextId, at, folder } = value as { items?: unknown; nextId?: unknown; at?: unknown; folder?: unknown }
  if (!Array.isArray(items) || !Number.isSafeInteger(nextId) || !items.every(isTask)) return undefined
  const kept = items.map(x => ({ id: x.id, text: x.text }))
  return { items: kept, nextId: Math.max(nextId as number, 1, ...kept.map(x => x.id + 1)), ...(Number.isFinite(at) ? { at: at as number } : {}), ...(typeof folder === 'string' && folder !== '' ? { folder } : {}) }
}

/** The last part of a folder's path, for the list's `folder`; undefined when there is none. */
export const folderName = (root: string): string | undefined => root.replace(/[\\/]+$/, '').split(/[\\/]/).pop()?.slice(0, 60) || undefined

/** `now`, `5 min ago`, `3 h ago`, `12 d ago`. */
export const daysAgo = (ms: number): string => {
  const min = Math.floor(ms / 60_000)
  if (min < 1) return 'now'
  if (min < 60) return `${min} min ago`
  return min < 24 * 60 ? `${Math.floor(min / 60)} h ago` : `${Math.floor(min / (24 * 60))} d ago`
}

/** How many other sessions keep a list (`$.store.keys()`), for the line of a refused save. */
export const otherLists = (keys: readonly string[], key: string): number => keys.filter(k => k.startsWith(STORE_PREFIX) && k !== key).length
