// The long-lived keys (1.11.0, todo/PLAN_agent_models_1_11_0.md). A session in `normal` mode is never touched: the engine's own
// login goes out and refreshes itself. A session with a picked key, or with `auto` on, has the `Authorization` of each engine model
// request replaced by its key's token in the `http.fetch` hook. The answer's limit headers become the key's reading in the shared
// store, and in `auto` a key at its limit is marked out and the SAME request is sent again with the next key, so the turn goes on.
//
// The shared store (`$.store`, one file the engine locks per set and reads again per call, so sessions see each other):
//   keys/mode/<session id>     KeyMode: the choice; never swept (a resume comes back in it)
//   keys/session/<session id>  SessionEntry: the key in use now, with the pid and its start time (liveness)
//   keys/reading/<label>       Reading: the last readings and an out
//   keys/probing/<label>       epoch ms: another session is probing that key
// A token is never written to the store, `$.state`, a toast or a log: it lives in this module's memory, read from the keys file.
//
// Every function that takes `$` is a function declaration (`claude plugin validate` refuses an arrow taking `$` once imported).
import { atom, read, update } from 'claude-code'
import type { EngineInterface, HttpInit } from 'claude-code'

import type { KeyReadingView, KeyRowView, KeysView } from '../types'
import {
  ageText, chooseKey, isModelRequest, mergeOther, otherName, otherWindowsOf, usedNow, isNormal, isOut, isReading, isSessionEntry, isWorthWriting, KEYS_DIR, KEYS_FILE, limitOf, MAX_PER_KEY, modeOf, NORMAL,
  parseKeys, PROBING_MS, procStart, readingText, STALE_MS, tokenHash, windowsOf, withKey,
} from './keys-rules'
import type { Key, KeyMode, Reading, SessionEntry } from './keys-rules'
import { BUTTON_COLOR, CLOSE_COLOR, LOGIN_COLOR, reasonLine } from './prompts'
import { note } from './notes'
import { windowParts } from './limits'
import type { Part } from './limits'

export const NO_KEYS: KeysView = { isOpen: false, rows: [], mode: NORMAL }
const keysView = atom({ plugin: 'agent-models', key: 'keys' } as const, NO_KEYS)

// The engine's scan reads `read($, x)` only for an atom written in the same file: register.tsx reads this one through here.
export async function currentKeys($: EngineInterface): Promise<KeysView> {
  return read($, keysView)
}

export const LIST_LABEL = 'login ▾'
export const NORMAL_ROW = 'normal login'
export const KEYS_SEPARATOR = '──────────' // between normal login, the key rows and auto (the owner, 1.11.1)
export const autoLabel = (isOn: boolean): string => `auto: ${isOn ? 'on' : 'off'}`
export const NO_FILE = 'no keys file: run /keys-sync, or write ~/.config/claude-tokens/keys.json'
export const FULL = `${MAX_PER_KEY} sessions use it`
export const GUARD = 'agent-models: the long-lived keys are not read by tools (~/.config/claude-tokens)'
export const switchFailed = (reason: string): string => `agent-models: the key switch failed: ${reason}`
export const movedText = (from: string, until: number | undefined, to: string): string =>
  `${from} is out${until === undefined ? '' : ` until ${new Date(until).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}`} → ${to}`
export const NO_KEY_LEFT = 'no key left: every key is out or has 3 sessions'
export const NORMAL_FALLBACK = 'normal login (no key has room)'

const KEY_STORE = { mode: 'keys/mode/', session: 'keys/session/', reading: 'keys/reading/', probing: 'keys/probing/' } as const
const PROBE_MODEL = 'claude-haiku-4-5'
const TOOLS_GUARDED = new Set(['Read', 'Grep', 'Glob', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'Bash', 'LS'])

// --- the keys file (tokens stay here) ---

let fileCache: { mtimeMs: number; result: { keys: Key[] } | { error: string } } | undefined

async function keysPath($: EngineInterface): Promise<string> {
  const home = await $.env.get('HOME') // the hook environment carries no HOME (the engine builds it with its own names only)
  if (home === undefined || home === '') throw new Error('HOME is not set')
  return `${home.replace(/\/$/, '')}/${KEYS_DIR}/${KEYS_FILE}`
}

/** The keys, read again when the file's mtime moved. A missing or broken file is an `error`, never an empty list. */
export async function loadKeys($: EngineInterface): Promise<{ keys: Key[] } | { error: string }> {
  try {
    const path = await keysPath($)
    const stat = await $.fs.stat(path).catch(() => undefined)
    if (stat === undefined) return { error: NO_FILE }
    if (fileCache !== undefined && fileCache.mtimeMs === stat.mtimeMs) return fileCache.result
    const result = parseKeys(String(await $.fs.read(path)))
    fileCache = { mtimeMs: stat.mtimeMs, result }
    return result
  } catch (error) {
    return { error: `keys file unreadable: ${reasonLine(error)}` }
  }
}

// --- the shared store ---

async function readingOf($: EngineInterface, label: string): Promise<Reading | undefined> {
  const r = await $.store.get(KEY_STORE.reading + label)
  return isReading(r) ? r : undefined
}

/**
 * This session's mode: the one the person chose, or (1.12.0, the owner) `auto: on` by default when the keys file holds more than one
 * key; with one key or none, the normal login. A choice the person made (normal login, a key, auto off) always wins.
 */
async function modeFor($: EngineInterface, sid: string): Promise<KeyMode> {
  const stored = await $.store.get(KEY_STORE.mode + sid)
  if (stored !== undefined) return modeOf(stored)
  if (!isKeysInteractive) return NORMAL // a `-p` run keeps the normal login unless a choice was saved
  const file = await loadKeys($)
  return 'keys' in file && file.keys.length > 1 ? { pick: null, auto: true } : NORMAL
}

let isKeysInteractive = true

/** From session.start: a `-p` run gets no default auto. */
export function setKeysInteractive(value: boolean): void {
  isKeysInteractive = value
}

let self: { pid: number; pidStart: string } | undefined

async function selfProc($: EngineInterface): Promise<{ pid: number; pidStart: string }> {
  if (self !== undefined) return self
  const pid = Number((await $.process.hookEnv()).CLAUDE_PID)
  if (!Number.isSafeInteger(pid)) throw new Error('CLAUDE_PID is not set')
  const start = procStart(String(await $.fs.read(`/proc/${pid}/stat`)))
  if (start === undefined) throw new Error('no start time in /proc')
  self = { pid, pidStart: start }
  return self
}

async function isAlive($: EngineInterface, e: SessionEntry): Promise<boolean> {
  try {
    return procStart(String(await $.fs.read(`/proc/${e.pid}/stat`))) === e.pidStart
  } catch (error) {
    return !/ENOENT/.test(String(error)) // only a missing /proc entry means gone; another read error keeps the session counted
  }
}

/** The live sessions per key, without `sid`; the dead entries are deleted on the way. */
async function liveCounts($: EngineInterface, sid: string): Promise<Record<string, number>> {
  const counts: Record<string, number> = {}
  for (const k of await $.store.keys()) {
    if (!k.startsWith(KEY_STORE.session) || k === KEY_STORE.session + sid) continue
    const e = await $.store.get(k)
    if (!isSessionEntry(e)) continue
    if (await isAlive($, e)) counts[e.key] = (counts[e.key] ?? 0) + 1
    else await $.store.delete(k).catch(() => undefined)
  }
  return counts
}

/** Takes `label` for this session: the entry is written first, then counted again; the 4th session gives it back. */
async function takeKey($: EngineInterface, sid: string, label: string): Promise<boolean> {
  const me = await selfProc($)
  const before = await $.store.get(KEY_STORE.session + sid)
  const mine = { ...me, key: label, at: await $.clock.now() }
  await $.store.set(KEY_STORE.session + sid, mine)
  if (((await liveCounts($, sid))[label] ?? 0) < MAX_PER_KEY) return true
  // the 4th: the session keeps what it had (its old key stays counted), or no entry; only while the entry is still the one
  // written here (another request of this session may have taken a key meanwhile)
  const now = await $.store.get(KEY_STORE.session + sid)
  if (!isSessionEntry(now) || now.key !== mine.key || now.at !== mine.at) return false
  if (isSessionEntry(before)) await $.store.set(KEY_STORE.session + sid, before).catch(() => undefined)
  else await $.store.delete(KEY_STORE.session + sid).catch(() => undefined)
  return false
}

/** Whether this session's entry is its own live one (a resume or a crash leaves an entry of another process). */
async function isMine($: EngineInterface, entry: unknown, label: string): Promise<boolean> {
  if (!isSessionEntry(entry) || entry.key !== label) return false
  const me = await selfProc($)
  return entry.pid === me.pid && entry.pidStart === me.pidStart
}

async function writeReading($: EngineInterface, label: string, change: (prev: Reading | undefined, now: number) => Reading, force = false): Promise<Reading> {
  const prev = await readingOf($, label)
  const next = change(prev, await $.clock.now())
  if (force || isWorthWriting(prev, next)) await $.store.set(KEY_STORE.reading + label, next)
  return next
}

/** One request of the key alone (1 output token) for its headers. The status; a 200 or 429 writes the reading. Never logs the token. */
async function probe($: EngineInterface, key: Key): Promise<number | undefined> {
  const now = await $.clock.now()
  const mark = await $.store.get(KEY_STORE.probing + key.label)
  if (typeof mark === 'number' && now - mark < PROBING_MS) return undefined // another session is on it
  await $.store.set(KEY_STORE.probing + key.label, now)
  try {
    const r = await $.http.fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: withKey({ 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, key.token),
      body: JSON.stringify({ model: PROBE_MODEL, max_tokens: 1, messages: [{ role: 'user', content: 'hi' }] }),
    })
    if (r.status === 200 || r.status === 429) await noteAnswer($, key, r.status, r.headers, true, now)
    return r.status
  } catch {
    return undefined // a failed probe is no reading, never an out
  } finally {
    await $.store.delete(KEY_STORE.probing + key.label).catch(() => undefined)
  }
}

/**
 * An answer of `key` as its reading: the windows, an out at a used-up window. A 200 clears an out only when its request started
 * after the out was written (`since`): a long request begun before another session's 429 must not bring a used-up key back.
 */
async function noteAnswer($: EngineInterface, key: Key, status: number, headers: Readonly<Record<string, string>>, force = false, startedAt = 0): Promise<Reading> {
  const hash = tokenHash(key.token)
  return writeReading($, key.label, (prev, now) => {
    const limit = limitOf(status, headers, now)
    const windows = windowsOf(headers)
    const other = mergeOther(prev?.other, otherWindowsOf(headers, now), now)
    const isCleared = status === 200 && prev?.out !== undefined && startedAt > (prev.out.since ?? 0)
    const out = limit.isLimit ? { reason: 'rate_limit' as const, until: limit.until, tokenHash: hash, since: now } : isCleared ? undefined : prev?.out
    return { at: now, ...(prev?.fiveHour === undefined ? {} : { fiveHour: prev.fiveHour }), ...(prev?.sevenDay === undefined ? {} : { sevenDay: prev.sevenDay }), ...windows, ...(other === undefined ? {} : { other }), ...(out === undefined ? {} : { out }) }
  }, force || limitOf(status, headers, 0).isLimit)
}

async function markAuthOut($: EngineInterface, key: Key): Promise<void> {
  await writeReading($, key.label, (prev, now) => ({ ...(prev ?? {}), at: now, out: { reason: 'auth', tokenHash: tokenHash(key.token), since: now } }), true)
}

/**
 * 1.13.2: tells this session's key once per change (a message at the top right): `key: <label>` first, then `key: <old> → <new>`,
 * or the given text (a limit's `<old> is out until … → <new>`). Never in a `-p` run; never a token.
 */
function tellKey($: EngineInterface, sid: string, label: string, text?: string): void {
  if (!isKeysInteractive) return
  const last = toldKey.get(sid) ?? clearedTold // a /clear's new id goes on from the key last told
  clearedTold = undefined
  if (last === label) {
    toldKey = new Map([...toldKey, [sid, label]])
    return
  }
  if (note($, text ?? (last === undefined ? `key: ${label}` : `key: ${last} → ${label}`))) toldKey = new Map([...toldKey, [sid, label]]) // a refused message is told again later
}

/** The next key for this session in `auto`: probes the stale candidates first (once across sessions), then takes one. */
async function nextKey($: EngineInterface, sid: string, keys: readonly Key[], exclude: ReadonlySet<string>): Promise<Key | undefined> {
  const now = await $.clock.now()
  for (const k of keys) {
    if (exclude.has(k.label)) continue
    const r = await readingOf($, k.label)
    if (!isOut(r, now, tokenHash(k.token)) && (r === undefined || now - r.at > STALE_MS)) await probe($, k)
  }
  const tried = new Set(exclude)
  for (;;) {
    const readings: Record<string, Reading | undefined> = {}
    for (const k of keys) readings[k.label] = await readingOf($, k.label)
    const label = chooseKey({ keys, readings, counts: await liveCounts($, sid), now: await $.clock.now(), exclude: tried })
    if (label === undefined) return undefined
    if (await takeKey($, sid, label)) return keys.find(k => k.label === label)
    tried.add(label) // a 4th session at the same moment: try the next one
  }
}

// --- /clear: the mode follows the session to its new id ---

let carried: { from: string; mode: KeyMode } | undefined

/** At a session end: this session's key entry goes (the mode stays for a resume); a `/clear` carries the mode to the next id. */
export async function endKeysSession($: EngineInterface, sid: string, reason: string): Promise<void> {
  clearedTold = reason === 'clear' ? toldKey.get(sid) : undefined
  toldKey = new Map([...toldKey].filter(([k]) => k !== sid))
  try {
    await $.store.delete(KEY_STORE.session + sid)
    const stored = await $.store.get(KEY_STORE.mode + sid)
    carried = reason === 'clear' && stored !== undefined ? { from: sid, mode: modeOf(stored) } : undefined // a saved choice, the normal login too
    await update($, keysView, v => ({ ...v, current: undefined }))
  } catch {
    // the store or the state refused: the dead entry is swept by the next count
  }
}

async function carryClear($: EngineInterface, sid: string): Promise<void> {
  if (carried === undefined || carried.from === sid) return
  const { mode } = carried
  carried = undefined
  if ((await $.store.get(KEY_STORE.mode + sid)) === undefined) await $.store.set(KEY_STORE.mode + sid, mode) // no choice of its own yet (1.12.0: not the default)
}

// --- the hook ---

let isFileToldOf = false // the toast of a broken keys file, once until the file is good again
let toldKey: ReadonlyMap<string, string> = new Map() // 1.13.2: per session id, the key (or normal login) last told
let clearedTold: string | undefined // a /clear: the key last told for the old id, for the new one
let lastDeny = { text: '', at: 0 } // the last refusal's toast: the same one at most every DENY_TOAST_MS
const DENY_TOAST_MS = 30_000

type Answer = { value: { status: number; headers: Record<string, string> } }
const isAnswer = (x: unknown): x is Answer =>
  typeof x === 'object' && x !== null && 'value' in x && typeof (x as Answer).value?.status === 'number'

/** The soonest end of an out among the keys, for the "no key left" line; undefined when none ends by time. */
async function soonestReset($: EngineInterface, keys: readonly Key[]): Promise<number | undefined> {
  let soonest: number | undefined
  const now = await $.clock.now()
  for (const k of keys) {
    const r = await readingOf($, k.label)
    const until = isOut(r, now, tokenHash(k.token)) ? r?.out?.until : undefined // an out that counts now, of this token
    if (until !== undefined && (soonest === undefined || until < soonest)) soonest = until
  }
  return soonest
}

export const noKeyLeft = (soonest: number | undefined): string =>
  soonest === undefined ? NO_KEY_LEFT : `${NO_KEY_LEFT}; the soonest reset is ${new Date(soonest).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}`
export const pickGone = (label: string): string => `agent-models: the key ${label} is not in the keys file; pick another key or the normal login`
export const pickFull = (label: string): string => `agent-models: ${label}: ${FULL}; pick another key or turn auto on`

/**
 * The key this request goes out with; `{ deny }` when the session is on keys but none may be used (the request never goes out on
 * the base login unseen). Every session takes its key through `takeKey`, also after a resume or a crash, so the count holds.
 */
async function keyForRequest($: EngineInterface, sid: string, mode: KeyMode, keys: readonly Key[]): Promise<Key | { deny: string }> {
  const entry = await $.store.get(KEY_STORE.session + sid)
  const inUse = isSessionEntry(entry) ? entry.key : undefined
  const byLabel = (label: string | null | undefined) => (label === null || label === undefined ? undefined : keys.find(k => k.label === label))
  if (!mode.auto) {
    const picked = byLabel(mode.pick)
    if (picked === undefined) {
      await update($, keysView, v => ({ ...v, current: undefined })).catch(() => undefined)
      return { deny: pickGone(mode.pick ?? '') }
    }
    if (!(await isMine($, entry, picked.label)) && !(await takeKey($, sid, picked.label))) return { deny: pickFull(picked.label) }
    return picked
  }
  const now = await $.clock.now()
  const current = byLabel(inUse) ?? byLabel(mode.pick)
  if (current !== undefined && !isOut(await readingOf($, current.label), now, tokenHash(current.token))) {
    if ((await isMine($, entry, current.label)) || (await takeKey($, sid, current.label))) return current
  }
  const next = await nextKey($, sid, keys, new Set(current === undefined ? [] : [current.label]))
  return next ?? { deny: `agent-models: ${noKeyLeft(await soonestReset($, keys))}` }
}

/** A reading as numbers for the draw: `left` per window (a passed reset is 100% left), or the out that counts now. */
export const readingView = (r: Reading | undefined, now: number, hash: string): KeyReadingView => {
  if (isOut(r, now, hash)) return { out: { reason: r?.out?.reason ?? 'rate_limit', ...(r?.out?.until === undefined ? {} : { until: r.out.until }) } }
  const win = (w: { used: number; resetsAt?: number } | undefined) => {
    const used = usedNow(w, now)
    return used === undefined ? undefined : { left: Math.round(100 - used), ...(w?.resetsAt === undefined || w.resetsAt <= now ? {} : { resetsAt: w.resetsAt }) }
  }
  const fiveHour = win(r?.fiveHour)
  const week = win(r?.sevenDay)
  const others = Object.entries(mergeOther(r?.other, {}, now) ?? {}).map(([tag, w]) => ({ name: otherName(tag), left: Math.max(0, Math.min(100, Math.round(100 - w.used))) }))
  return { ...(fiveHour === undefined ? {} : { fiveHour }), ...(week === undefined ? {} : { week }), ...(others.length === 0 ? {} : { others }) }
}

async function isInUse($: EngineInterface, sid: string, label: string): Promise<boolean> {
  const entry = await $.store.get(KEY_STORE.session + sid)
  return isSessionEntry(entry) && entry.key === label
}

async function showCurrent($: EngineInterface, key: Key, reading: Reading | undefined): Promise<void> {
  const now = await $.clock.now()
  const hash = tokenHash(key.token)
  await update($, keysView, v => ({ ...v, current: { label: key.label, account: key.account, text: readingText(reading, now, hash), age: ageText(reading, now), reading: readingView(reading, now, hash) } }))
}

// --- the organization's guard (1.11.1): seen engine requests, one main-loop turn at a time ---

export const GUARD_HIDDEN = "the organization's guard hides model requests from this mod: keys cannot be used in this session (log in with a personal account to use them)"
let turn: { id: string; sawEngine: boolean } | undefined // the main-loop turn this module heard start

/** The main loop's turn starts: nothing seen in it yet. */
export function startKeysTurn(turnId: string): void {
  turn = { id: turnId, sawEngine: false }
}

/** An engine request reached this mod: the turn saw one, and a `hidden` state goes back to false. Never rejects. */
export async function sawEngineRequest($: EngineInterface): Promise<void> {
  if (turn !== undefined) turn.sawEngine = true
  try {
    if ((await read($, keysView)).hidden === true) await update($, keysView, v => ({ ...v, hidden: false }))
  } catch {
    // the state refused: the next request tries again
  }
}

/**
 * The main loop's turn completed. A turn this module heard start, answered by a real model request (`usage`), with no engine
 * request seen: the guard hides them. The list says so, and this session is no longer counted on a key it cannot use; its mode
 * stays. Never rejects.
 */
export async function noteKeysTurn($: EngineInterface, e: { turnId: string; reason: string; usage?: unknown }): Promise<void> {
  const heard = turn
  if (heard === undefined || heard.id !== e.turnId) return // a turn this module did not hear start (or a newer one already started)
  turn = undefined
  if (e.reason !== 'answer' || e.usage === undefined || heard.sawEngine) return
  try {
    await update($, keysView, v => ({ ...v, hidden: true, current: undefined }))
    await $.store.delete(KEY_STORE.session + (await $.session.id()))
  } catch {
    // the state or the store refused: the next turn decides again
  }
}

/**
 * The `http.fetch` hook body. Before the send, a failure in a key session refuses the request (it must never go out on the base
 * login unseen); after an answer came back, the answer is always returned and the bookkeeping has its own guard.
 */
export async function keysFetch($: EngineInterface, e: { url: string; init?: HttpInit }, next: (e: unknown) => Promise<unknown>): Promise<unknown> {
  if (!isModelRequest(e.url)) return next(e)
  let isKeyed = false
  let isSending = false // from here on a failure is the request's own, never retried or refused by this hook
  let last: unknown
  const send = async (x: unknown): Promise<unknown> => {
    isSending = true
    const answer = await next(x)
    isSending = false
    return answer
  }
  try {
    const sid = await $.session.id()
    await carryClear($, sid)
    const mode = await modeFor($, sid)
    if (isNormal(mode)) return await send(e)
    const file = await loadKeys($)
    if ('error' in file) {
      if (!isFileToldOf) $.ui.toast(`agent-models: ${file.error}; requests use the normal login`)
      isFileToldOf = true
      return await send(e)
    }
    isFileToldOf = false
    isKeyed = true
    const chosen = await keyForRequest($, sid, mode, file.keys)
    if ('deny' in chosen && (await $.store.get(KEY_STORE.mode + sid)) === undefined) {
      tellKey($, sid, NORMAL_FALLBACK)
      return await send(e) // only a saved choice refuses; the default falls back to the normal login
    }
    if ('deny' in chosen) {
      const at = await $.clock.now()
      if (chosen.deny !== lastDeny.text || at - lastDeny.at > DENY_TOAST_MS) $.ui.toast(chosen.deny) // side requests and subagents too: once per half minute
      lastDeny = { text: chosen.deny, at }
      return chosen
    }
    let key = chosen
    tellKey($, sid, key.label) // 1.13.2: the first key, a pick, or a key another request of this session moved to
    const tried = new Set<string>()
    for (;;) {
      tried.add(key.label)
      const startedAt = await $.clock.now()
      last = await send({ ...e, init: { ...e.init, headers: withKey(e.init?.headers, key.token) } })
      if (!isAnswer(last)) return last
      const { status, headers } = last.value
      const sent: Key = key
      const reading = await noteAnswer($, sent, status, headers, false, startedAt).catch(() => undefined)
      // only for the key this session uses now: an older request's answer after a pick never puts the old key back
      if (await isInUse($, sid, sent.label).catch(() => false)) await showCurrent($, sent, reading).catch(() => undefined)
      const limit = limitOf(status, headers, await $.clock.now())
      let isRefused = limit.isLimit
      if (!limit.isLimit && status === 401) {
        isRefused = (await probe($, sent).catch(() => undefined)) === 401 // a 401 of the request itself must not empty the pool
        if (isRefused) await markAuthOut($, sent).catch(() => undefined)
      }
      if (!isRefused) return last
      if (!mode.auto) {
        $.ui.toast(`agent-models: ${movedText(sent.label, limit.isLimit ? limit.until : undefined, 'no switch (auto is off)')}`) // 4 s: once per limited request
        return last
      }
      const entry = await $.store.get(KEY_STORE.session + sid)
      const now = await $.clock.now()
      const moved = isSessionEntry(entry) && entry.key !== sent.label ? file.keys.find(k => k.label === entry.key) : undefined
      const nextUp = moved !== undefined && !tried.has(moved.label) && !isOut(await readingOf($, moved.label), now, tokenHash(moved.token))
        ? moved // a parallel request of this session already switched: follow it, choose nothing
        : await nextKey($, sid, file.keys, tried)
      if (nextUp === undefined) {
        const line = noKeyLeft(await soonestReset($, file.keys).catch(() => undefined))
        $.ui.toast(`agent-models: ${line}`) // 4 s: once per limited request
        await update($, keysView, v => ({ ...v, note: line })).catch(() => undefined)
        return last
      }
      tellKey($, sid, nextUp.label, `agent-models: ${movedText(sent.label, limit.isLimit ? limit.until : undefined, nextUp.label)}`)
      await update($, keysView, v => ({ ...v, note: movedText(sent.label, limit.isLimit ? limit.until : undefined, nextUp.label) })).catch(() => undefined)
      key = nextUp
    }
  } catch (error) {
    if (isSending) throw error // the send itself failed: the engine handles it as any failed request; never sent twice
    if (last !== undefined) return last // an answer already came: never turn it into a refusal
    if (isKeyed) return { deny: switchFailed(reasonLine(error)) }
    return next(e)
  }
}

// --- the tool guard ---

/**
 * Tools never read the keys folder. Refused: a call whose input names it (also cut short, `claude-tok*`), a search for a token
 * (`sk-ant-oat`), and a Grep or Glob over a folder that holds it (`~`, `~/.config`, a home folder, `/`). A process of the same
 * user can still read the file: the remaining risk the plan names.
 */
export const isGuardedCall = (tool: string, input: unknown): boolean => {
  if (!TOOLS_GUARDED.has(tool)) return false
  const field = (name: string): string | undefined => {
    const v = (input as Record<string, unknown> | null)?.[name]
    return typeof v === 'string' ? v : undefined
  }
  // a path that is the keys folder or under it (a name cut short with a glob too); never the text a tool writes or edits
  const isKeysPath = (x: string | undefined) => x !== undefined && /(^|\/)\.config\/claude[^/]*(\/|$)|claude-tok/.test(x.replace(/\/\.\//g, '/'))
  if (['file_path', 'notebook_path', 'path'].some(name => isKeysPath(field(name)))) return true
  if (tool === 'Bash') return /(\.config\/claude|claude-tok|sk-ant-oat)/.test(field('command') ?? '')
  if (tool !== 'Grep' && tool !== 'Glob') return false
  if (/sk-ant-oat/.test(field('pattern') ?? '')) return true // a search for a token
  const path = field('path')?.replace(/\/\.\//g, '/').replace(/\/+$/, '')
  return path !== undefined && /^(~|\/|\/home(\/[^/]+)?|~\/\.config|\/home\/[^/]+\/\.config|\/root(\/\.config)?)?$/.test(path)
}

// --- the list ---

/** Reads the store into the list's state: the rows, this session's mode and key. Starts probes of stale keys when `isOpening`. */
export async function refreshKeys($: EngineInterface, isOpening = false): Promise<void> {
  try {
    const sid = await $.session.id()
    const mode = await modeFor($, sid)
    const file = await loadKeys($)
    if ('error' in file) {
      await update($, keysView, v => ({ ...v, mode, rows: [], fileNote: file.error }))
      return
    }
    const now = await $.clock.now()
    const counts = await liveCounts($, sid)
    const entry = await $.store.get(KEY_STORE.session + sid)
    const inUse = isSessionEntry(entry) ? entry.key : undefined
    const stale: Key[] = []
    const rows: KeyRowView[] = []
    for (const k of file.keys) {
      const r = await readingOf($, k.label)
      const hash = tokenHash(k.token)
      const out = isOut(r, now, hash)
      if (isOpening && !out && (r === undefined || now - r.at > STALE_MS)) stale.push(k)
      const count = counts[k.label] ?? 0
      const isFull = count >= MAX_PER_KEY && inUse !== k.label
      rows.push({
        label: k.label,
        account: k.account,
        text: readingText(r, now, hash),
        reading: readingView(r, now, hash),
        count: count + (inUse === k.label ? 1 : 0),
        isDim: out || isFull,
        ...(isFull ? { reason: FULL } : out ? { reason: readingText(r, now, hash) } : {}),
        isCurrent: mode.pick === k.label || (mode.auto && inUse === k.label),
        isProbing: stale.includes(k),
      })
    }
    await update($, keysView, v => ({ ...v, mode, rows, fileNote: undefined }))
    if (stale.length > 0) {
      for (const k of stale) await probe($, k)
      await refreshKeys($)
    }
  } catch (error) {
    await update($, keysView, v => ({ ...v, note: reasonLine(error) })).catch(() => undefined)
  }
}

export async function toggleKeysList($: EngineInterface, closeOthers: () => Promise<unknown>): Promise<void> {
  try {
    const isOpen = (await read($, keysView)).isOpen
    if (!isOpen) await closeOthers().catch(() => undefined)
    await update($, keysView, v => ({ ...v, isOpen: !isOpen, note: undefined }))
    if (!isOpen) await refreshKeys($, true)
  } catch {
    // a refused read or write: the list stays as it was
  }
}

export async function closeKeysList($: EngineInterface): Promise<void> {
  await update($, keysView, v => (v.isOpen ? { ...v, isOpen: false } : v)).catch(() => undefined)
}

async function setMode($: EngineInterface, change: (m: KeyMode) => KeyMode): Promise<void> {
  try {
    const sid = await $.session.id()
    const mode = change(await modeFor($, sid))
    await $.store.set(KEY_STORE.mode + sid, mode)
    if (isNormal(mode)) {
      await $.store.delete(KEY_STORE.session + sid).catch(() => undefined)
      await update($, keysView, v => ({ ...v, current: undefined }))
    }
    await refreshKeys($)
  } catch (error) {
    await update($, keysView, v => ({ ...v, note: reasonLine(error) })).catch(() => undefined)
  }
}

/** `auto` on or off. Off keeps the key in use now as the pick (not an older pick that may be out, and not the normal login). */
async function toggleAuto($: EngineInterface): Promise<void> {
  if (await isHiddenNow($)) return
  let inUse: string | undefined
  try {
    const entry = await $.store.get(KEY_STORE.session + (await $.session.id()))
    inUse = isSessionEntry(entry) ? entry.key : undefined
  } catch {
    inUse = undefined
  }
  await setMode($, m => (m.auto ? { pick: inUse ?? m.pick, auto: false } : { ...m, auto: true }))
}

/** A key row: this session uses that key from its next request (a full key is refused under the count, not only dimmed). */
/** Whether the key line or the key list is shown, so the 2 s tick writes the minute their reset times count down by. Never rejects. */
export async function isKeyClockShown($: EngineInterface): Promise<boolean> {
  const v = await read($, keysView).catch(() => undefined)
  return v !== undefined && (v.isOpen || keyAccountText(v) !== undefined)
}

/** Whether the guard hides the requests (the state, never a module variable); a press then only says why. */
async function isHiddenNow($: EngineInterface): Promise<boolean> {
  const hidden = (await read($, keysView).catch(() => undefined))?.hidden === true
  if (hidden) await update($, keysView, v => ({ ...v, note: GUARD_HIDDEN })).catch(() => undefined)
  return hidden
}

async function pickKey($: EngineInterface, label: string): Promise<void> {
  if (await isHiddenNow($)) return
  try {
    const sid = await $.session.id()
    if (!(await takeKey($, sid, label))) {
      await update($, keysView, v => ({ ...v, note: `${label}: ${FULL}` }))
      await refreshKeys($)
      return
    }
  } catch (error) {
    await update($, keysView, v => ({ ...v, note: reasonLine(error) })).catch(() => undefined)
    return
  }
  await setMode($, m => ({ ...m, pick: label }))
  // 1.11.2: the account row shows the picked key at once, with its last reading, not one answer later
  try {
    const file = await loadKeys($)
    const key = 'keys' in file ? file.keys.find(k => k.label === label) : undefined
    if (key !== undefined && (await isInUse($, await $.session.id(), label))) await showCurrent($, key, await readingOf($, label))
  } catch {
    // the row shows it after the next answer
  }
}

async function pressNormal($: EngineInterface, isNormalNow: boolean, startLogin: () => Promise<unknown>): Promise<void> {
  if (isNormalNow) {
    await startLogin().catch(() => undefined) // already on the normal login: the press logs in again, as the login button did
    return
  }
  await setMode($, () => NORMAL)
}

// --- drawing ---

type RenderEvent = Parameters<EngineInterface['ui']['resolve']>[0]

export function keysButton($: EngineInterface, e: RenderEvent, isPending: boolean, closeOthers: () => Promise<unknown>) {
  const { Button, Text } = $.ui.resolve(e)
  return (
    <Button key="login" label={LIST_LABEL} dimColor={isPending} onPress={() => void toggleKeysList($, closeOthers)}>
      <Text color={LOGIN_COLOR}>{LIST_LABEL}</Text>
    </Button>
  )
}

/** The account line of a session on a key: `<label> · <account>` and its reading, in place of the email. */
export function keyAccountText(v: KeysView): string | undefined {
  return v.current === undefined || isNormal(v.mode) || v.hidden === true ? undefined : `${v.current.label}${v.current.account === '' ? '' : ` · ${v.current.account}`}`
}

/** The parts of a reading in the limits line's colors: the windows, an out in red, or a dim `no reading`. */
export const readingParts = (r: KeyReadingView | undefined, now: number | null): Part[] => {
  if (r?.out !== undefined) {
    const until = r.out.until === undefined ? undefined : new Date(r.out.until).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
    return [{ text: r.out.reason === 'auth' ? 'out: the key was refused' : `out until ${until ?? '—'}`, isValue: true, color: CLOSE_COLOR }]
  }
  if (r?.fiveHour === undefined && r?.week === undefined && (r?.others ?? []).length === 0) return [{ text: 'no reading' }]
  return windowParts(r?.fiveHour, r?.week, now, r?.others)
}

export function keyReadingLine(v: KeysView): string | undefined {
  return v.current === undefined || isNormal(v.mode) || v.hidden === true ? undefined : `${v.current.text}${v.current.age === '' ? '' : ` (${v.current.age})`}`
}

/** A reading drawn as one Text with its values colored, as the limits line draws them (`now`: the draw's clock, null if refused). */
export function coloredReading($: EngineInterface, e: RenderEvent, r: KeyReadingView | undefined, now: number | null, isDim = false) {
  const { Text } = $.ui.resolve(e)
  const parts = readingParts(r, now)
  return <Text dimColor={isDim || (r?.fiveHour === undefined && r?.week === undefined && r?.out === undefined && (r?.others ?? []).length === 0)}>{parts.map(p => (p.isValue === undefined ? p.text : <Text color={isDim ? undefined : p.color}>{p.text}</Text>))}</Text>
}

export function keysList($: EngineInterface, e: RenderEvent, v: KeysView, startLogin: () => Promise<unknown>, now: number | null) {
  const { Box, Button, Text } = $.ui.resolve(e)
  const isNormalNow = isNormal(v.mode)
  const isHidden = v.hidden === true
  const mark = (on: boolean) => (on ? '● ' : '  ')
  return (
    <Box flexDirection="column">
      {isHidden && <Text dimColor>{GUARD_HIDDEN}</Text>}
      <Button key="keys-normal" label={`${mark(isNormalNow)}${NORMAL_ROW}`} onPress={() => void pressNormal($, isNormalNow, startLogin)}>
        <Text color={LOGIN_COLOR}>{`${mark(isNormalNow)}${NORMAL_ROW}`}</Text>
      </Button>
      <Text key="keys-sep-1" dimColor>{KEYS_SEPARATOR}</Text>
      {v.fileNote !== undefined && <Text dimColor>{v.fileNote}</Text>}
      {v.rows.map(r => {
        const isDim = r.isDim || isHidden
        const isOutRow = r.reading?.out !== undefined && !isHidden // an out row is dim to press, its `out until …` stays red
        const reason = isHidden ? undefined : r.isDim && !isOutRow ? r.reason : undefined
        const readingLine = r.isProbing ? 'reading…' : readingParts(r.reading, now).map(p => p.text).join('')
        const head = `${mark(r.isCurrent && !isHidden)}${r.label}${r.account === '' ? '' : ` · ${r.account}`} · `
        const tail = ` · ${r.count}/${MAX_PER_KEY}${reason === undefined ? '' : ` (${reason})`}`
        return (
          <Button
            key={`keys-${r.label}`}
            label={`${head}${readingLine}${tail}`}
            dimColor={isDim}
            onPress={() => void (isDim ? undefined : pickKey($, r.label))}
          >
            <Text dimColor={isDim}>
              {head}
              {r.isProbing ? <Text dimColor>reading…</Text> : coloredReading($, e, r.reading, now, isDim && !isOutRow)}
              {tail}
            </Text>
          </Button>
        )
      })}
      {v.fileNote === undefined && <Text key="keys-sep-2" dimColor>{KEYS_SEPARATOR}</Text>}
      {v.fileNote === undefined && (
        <Button key="keys-auto" label={`${mark(v.mode.auto)}${autoLabel(v.mode.auto)}`} dimColor={isHidden} onPress={() => void toggleAuto($)}>
          <Text color={isHidden ? undefined : BUTTON_COLOR} dimColor={isHidden}>{`${mark(v.mode.auto)}${autoLabel(v.mode.auto)}`}</Text>
        </Button>
      )}
      {v.note !== undefined && <Text dimColor>{v.note}</Text>}
    </Box>
  )
}
