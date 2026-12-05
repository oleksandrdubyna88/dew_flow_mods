// The wake prompts (1.18.0, research/PLAN_agent_models_1_18_0.md): what a session's wake sends, as a list. The fixed default prompt
// (`WAKE_TEXT`, wake.tsx) can only be paused; the person's own prompts can be added, edited, moved, deleted and paused. They live
// in `$.store` under `wake/prompts/<session id>` (like the tasks), and a wake reads them from there, never from the band's copy. This
// file also keeps the last texts a wake sent (`wake/sent/<session id>`), so the list of questions still knows a transcript line was a wake
// after a restart of the mod or an edit of the list. Every function that takes `$` is a function declaration.
import type { EngineInterface } from 'claude-code'

import type { GlobalPrompt, GlobalState, StoredWakePrompts, WakePrompt } from '../types'
import { bounded } from './tasks'

export const WAKE_PROMPT_LIMIT = 20
export const WAKE_PROMPT_CHARS = 4000 // UTF-16 length, `text.length`
export const ALL_PAUSED_NOTE = 'all prompts paused: a wake sends nothing'
export const PROMPT_EMPTY = 'A wake prompt needs some text.'
export const PROMPT_FULL = `The list holds at most ${WAKE_PROMPT_LIMIT} prompts; delete one first.`
export const promptTooLong = (n: number): string => `A wake prompt holds at most ${WAKE_PROMPT_CHARS} characters; this one has ${n}.`
export const LIST_PREFIX = 'wake/prompts/'
export const SENT_PREFIX = 'wake/sent/'
export const SENT_KEEP = 50
export const NO_PROMPTS: StoredWakePrompts = { items: [], nextId: 1, isDefaultPaused: false }

export const promptsKey = (sessionId: string): string => `${LIST_PREFIX}${sessionId}`
export const sentKey = (sessionId: string): string => `${SENT_PREFIX}${sessionId}`

const isPositive = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 1

const isPrompt = (x: unknown): x is WakePrompt => {
  if (typeof x !== 'object' || x === null) return false
  const { id, text, isPaused } = x as { id?: unknown; text?: unknown; isPaused?: unknown }
  return Number.isSafeInteger(id) && typeof text === 'string' && typeof isPaused === 'boolean'
}

const isState = (x: unknown): x is GlobalState => {
  if (typeof x !== 'object' || x === null) return false
  const { isPaused, rev } = x as { isPaused?: unknown; rev?: unknown }
  return typeof isPaused === 'boolean' && Number.isSafeInteger(rev) && (rev as number) >= 0
}

/** The session's own states of global prompts (1.20.0), validated: a missing or broken value is an empty map; an entry that is no `{ isPaused, rev }` under a positive integer id is dropped. */
export const statesOf = (value: unknown): Record<string, GlobalState> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const kept = Object.entries(value).filter(([id, x]) => /^[1-9]\d{0,14}$/.test(id) && isState(x))
  return Object.fromEntries(kept.map(([id, x]) => [id, { isPaused: (x as GlobalState).isPaused, rev: (x as GlobalState).rev }]))
}

/**
 * A stored value as the list, validated at the boundary: a missing or broken value is the default (the default prompt active, no prompts of
 * the person), and so is a list that breaks any rule of the list, as a whole: an empty or too long text, more than the limit of prompts, a
 * repeated id, an id or a `nextId` that is not a positive safe integer. `nextId` is never below a stored id + 1.
 */
export const promptsOf = (value: unknown): StoredWakePrompts => {
  if (typeof value !== 'object' || value === null) return NO_PROMPTS
  const { items, nextId, isDefaultPaused } = value as { items?: unknown; nextId?: unknown; isDefaultPaused?: unknown }
  if (!Array.isArray(items) || typeof isDefaultPaused !== 'boolean' || items.length > WAKE_PROMPT_LIMIT || !items.every(isPrompt)) return NO_PROMPTS
  if (!isPositive(nextId) || new Set(items.map(x => x.id)).size !== items.length) return NO_PROMPTS
  if (!items.every(x => isPositive(x.id) && x.text.trim() !== '' && x.text.length <= WAKE_PROMPT_CHARS)) return NO_PROMPTS
  const kept = items.map(x => ({ id: x.id, text: x.text, isPaused: x.isPaused }))
  const states = statesOf((value as { global?: unknown }).global) // 1.20.0: an old (1.19) value has none; an empty map is not kept in the value
  const base = { items: kept, nextId: Math.max(nextId, ...kept.map(x => x.id + 1)), isDefaultPaused }
  return Object.keys(states).length === 0 ? base : { ...base, global: states }
}

/** Why a prompt may not be stored (the first match wins); the text is stored AS TYPED, never trimmed. */
export const promptRefusal = (text: string, count: number, isAdd: boolean): string | undefined => {
  if (text.trim() === '') return PROMPT_EMPTY
  if (text.length > WAKE_PROMPT_CHARS) return promptTooLong(text.length)
  return isAdd && count >= WAKE_PROMPT_LIMIT ? PROMPT_FULL : undefined
}

/** A new array with the prompt one place up or down; an unknown id or an edge gives the same order (no wrap). */
export const movePrompt = <T extends { id: number }>(items: readonly T[], id: number, by: -1 | 1): T[] => {
  const from = items.findIndex(x => x.id === id)
  const to = from + by
  if (from === -1 || to < 0 || to >= items.length) return [...items]
  const next = [...items]
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}

/**
 * Whether a global prompt is active in the session whose own states are `states` (1.20.0): its state counts only while its `rev` is not below the
 * prompt's `onRev`, and then says it; otherwise (no state, or one older than the last `on in all sessions`) the prompt is active when `onRev` is above 0.
 * No clock is in this rule.
 */
export const isGlobalActive = (g: GlobalPrompt, states: Record<string, GlobalState> | undefined): boolean => {
  const own = states?.[String(g.id)]
  return own !== undefined && own.rev >= g.onRev ? !own.isPaused : g.onRev > 0
}

/** The texts a wake sends now, in order: the default (unless paused), the active prompts of the person, then the active global ones; each distinct text once, at its first place. */
export const activeTexts = (s: StoredWakePrompts, defaultText: string, globals: readonly GlobalPrompt[] = []): string[] => [
  ...new Set([
    ...(s.isDefaultPaused ? [] : [defaultText]),
    ...s.items.filter(x => !x.isPaused).map(x => x.text),
    ...globals.filter(x => isGlobalActive(x, s.global)).map(x => x.text),
  ]),
]

/** One message: the active texts joined with a blank line; undefined when every prompt is paused (a wake sends nothing). */
export const joinedText = (s: StoredWakePrompts, defaultText: string, globals: readonly GlobalPrompt[] = []): string | undefined => {
  const texts = activeTexts(s, defaultText, globals)
  return texts.length === 0 ? undefined : texts.join('\n\n')
}

/** The session's list from the store; a missing or broken value is the default. Rejects when the store call is refused or does not answer. */
export async function readPrompts($: EngineInterface, sessionId: string): Promise<StoredWakePrompts> {
  return promptsOf(await bounded($, $.store.get(promptsKey(sessionId)), 'the store'))
}

// --- the texts a wake sent ---

let sent: { sid: string; texts: string[] } | undefined // in memory for the questions' filter (which is synchronous); the store holds the last SENT_KEEP
const inFlight: { sid: string; text: string }[] = [] // the wakes submitted and not yet settled, with their session: their transcript line may be there before the store knows them
let activeSid: string | undefined // the session id last seen here: only its markers count

const textsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string').slice(-SENT_KEEP) : [])
const normal = (text: string): string => text.replace(/\r\n/g, '\n').trim()

/** Reads the session's sent texts into memory when memory holds another session's (or none). Never rejects. */
export async function loadSentTexts($: EngineInterface): Promise<void> {
  try {
    const sid = await bounded($, $.session.id(), 'the session id')
    activeSid = sid
    if (sent?.sid === sid) return
    const texts = textsOf(await bounded($, $.store.get(sentKey(sid)), 'the store'))
    if (sent?.sid === sid) return // a send of this session came meanwhile
    sent = { sid, texts }
  } catch {
    // a refused id or store: the first-line check of the wake texts still holds
  }
}

/** A wake is about to submit `text`: its line may reach the transcript before the engine answers, so the question list knows it from now on (memory only). */
export function markWakeInFlight(sid: string, text: string): void {
  activeSid = sid
  inFlight.push({ sid, text })
}

/** The submission of `text` is declared lost (the engine never answered): its marker goes, as the marker of a refused one does. */
export function dropWakeInFlight(sid: string, text: string): void {
  const at = inFlight.findIndex(x => x.sid === sid && x.text === text)
  if (at !== -1) inFlight.splice(at, 1)
}

/**
 * The submit of `text` settled: the marker goes. Only an ACCEPTED wake is kept (in memory first, then in the store, the last fifty); a
 * refused one leaves no trace. A store that cannot be read or written never loses the text from memory. Never rejects.
 */
export async function settleWakeSent($: EngineInterface, sid: string, text: string, isAccepted: boolean): Promise<void> {
  dropWakeInFlight(sid, text)
  if (!isAccepted) return
  let before: string[] = sent?.sid === sid ? sent.texts : []
  if (sent?.sid !== sid) {
    try {
      before = textsOf(await bounded($, $.store.get(sentKey(sid)), 'the store'))
    } catch {
      before = [] // an unreadable store: this text is still kept
    }
  }
  const texts = [...before.filter(x => x !== text), text].slice(-SENT_KEEP)
  sent = { sid, texts } // BEFORE the write: a refused or late write does not lose it
  try {
    await bounded($, $.store.set(sentKey(sid), texts), 'the store')
  } catch {
    // the memory still knows it for this process
  }
}

/** At a session end: the memory and the markers are dropped (the next session id reads its own). */
export function forgetSentTexts(): void {
  sent = undefined
  inFlight.length = 0 // the submits of the ended session never count again
  activeSid = undefined
}

/** Whether a prompt row of the transcript (clean text) is the whole text a wake sent, or is sending. */
export const isSentWakeText = (clean: string): boolean => {
  const text = normal(clean)
  return text !== '' && (inFlight.some(x => x.sid === activeSid && normal(x.text) === text) || (sent?.texts.some(x => normal(x) === text) ?? false))
}
