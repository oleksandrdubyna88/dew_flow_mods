// The long-lived keys (1.11.0, research/PLAN_agent_models_1_11_0.md). A session in `normal` mode is never touched: the engine's own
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

import type { KeyReadingView, KeyRowView, KeysView, KeysFolderView } from '../types'
import {
  ageText, chooseKey, isModelRequest, mergeOther, otherName, otherWindowsOf, usedNow, isNormal, isOut, isReading, isSessionEntry, isWorthWriting, isLow, KEYS_FILE, LOW_LEFT, leftOf, limitOf, MAX_PER_KEY, ROOM_PER_KEY, capOf, countOf, modeOf, NORMAL,
  OUT_FALLBACK_MS, parseKeys, PROBING_MS, procStart, readingText, STALE_MS, tokenHash, windowsOf, withKey,
} from './keys-rules'
import { clearGuarded, clearProbing, deleteSession, folderOf, getProbing, getReading, getSession, isFileLabel, isGuardMarked, liveCounts as countLive, markGuarded, putReading, putSession, selfOf, setProbing, switchFolder } from './keys-store'
import { isWindows } from './platform'
import { processInfo } from './procs'
import type { Folder } from './keys-store'
import type { Key, KeyMode, Reading, SessionEntry } from './keys-rules'
import { BUTTON_COLOR, CLOSE_COLOR, currentAccount, LOGIN_COLOR, reasonLine } from './prompts'
import { note } from './notes'
import { emailOf, windowParts } from './limits'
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
export const FULL = `${ROOM_PER_KEY} sessions use it` // 1.14.0: while any key has room
export const fullText = (cap: number): string => `${cap} sessions use it`
export const GUARD = 'agent-models: the long-lived keys are not read by tools (~/.config/claude-tokens)'
export const switchFailed = (reason: string): string => `agent-models: the key switch failed: ${reason}`
export const movedText = (from: string, until: number | undefined, to: string): string =>
  `${from} is out${until === undefined ? '' : ` until ${new Date(until).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}`} → ${to}`
export const NO_KEY_LEFT = `no key left: every key is out or has ${MAX_PER_KEY} sessions`
export const NORMAL_FALLBACK = 'normal login (no key has room)'

const KEY_STORE = { mode: 'keys/mode/' } as const // 1.14.0: the sessions, readings and probe marks live in keys-store.ts (by folder)
const PROBE_MODEL = 'claude-haiku-4-5'
const TOOLS_GUARDED = new Set(['Read', 'Grep', 'Glob', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'Bash', 'LS', 'PowerShell']) // 1.15.0: the PowerShell tool like Bash

// --- the keys file (tokens stay here) ---

let fileCache: { path: string; mtimeMs: number; result: { keys: Key[] } | { error: string } } | undefined

/** 1.14.0: the folder in use now (the shared one by default when it can be used), asked again at most every 2 s. */
let folderCache: { at: number; folder: Folder } | undefined
async function folderNow($: EngineInterface): Promise<Folder> {
  const now = await $.clock.now()
  if (folderCache !== undefined && now - folderCache.at < 2000 && now >= folderCache.at) return folderCache.folder
  const folder = await folderOf($) // HOME from the env: the hook environment carries no HOME
  folderCache = { at: now, folder }
  return folder
}

async function keysPath($: EngineInterface): Promise<string> {
  return `${(await folderNow($)).dir}/${KEYS_FILE}`
}

/** The keys, read again when the file's mtime moved. A missing or broken file is an `error`, never an empty list. */
export async function loadKeys($: EngineInterface): Promise<{ keys: Key[] } | { error: string }> {
  try {
    const path = await keysPath($)
    const stat = await $.fs.stat(path).catch(() => undefined)
    if (stat === undefined) return { error: NO_FILE }
    if (fileCache !== undefined && fileCache.path === path && fileCache.mtimeMs === stat.mtimeMs) return fileCache.result
    const result = parseKeys(String(await $.fs.read(path)))
    fileCache = { path, mtimeMs: stat.mtimeMs, result }
    return result
  } catch (error) {
    return { error: `keys file unreadable: ${reasonLine(error)}` }
  }
}

// --- the shared store ---

async function readingOf($: EngineInterface, label: string): Promise<Reading | undefined> {
  return getReading($, await folderNow($), label)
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

/** The live sessions per key in the folder in use, without `sid`; dead entries are removed on the way. */
async function liveCounts($: EngineInterface, sid: string): Promise<Record<string, number>> {
  return countLive($, await folderNow($), sid)
}

/** 1.14.0: the keys a cap is computed over: all but the ones this folder cannot use (a label unfit for a file name in the shared one). */
const baseExclude = (f: Folder, keys: readonly Key[]): ReadonlySet<string> => new Set(f.kind === 'shared' ? keys.filter(k => !isFileLabel(k.label)).map(k => k.label) : [])

async function readingsOf($: EngineInterface, keys: readonly Key[]): Promise<Record<string, Reading | undefined>> {
  const readings: Record<string, Reading | undefined> = {}
  for (const k of keys) readings[k.label] = await readingOf($, k.label).catch(() => undefined) // a reading only sets the cap: an unread one never refuses
  return readings
}

/** The cap a take of `label` is held to now (3, or 6 while no usable key has room), from the live counts without this session. */
async function capFor($: EngineInterface, sid: string, keys: readonly Key[], counts?: Record<string, number>): Promise<number> {
  const f = await folderNow($)
  return capOf({ keys, readings: await readingsOf($, keys), counts: counts ?? (await liveCounts($, sid)), now: await $.clock.now(), exclude: baseExclude(f, keys) })
}

/**
 * Takes `label` for this session: the entry is written first, then the others are counted again and the cap is computed from that
 * count (a key that got room meanwhile brings it back to 3); over it, the session gives the key back. Returns the cap it was held to
 * when refused, true when taken.
 */
async function takeKey($: EngineInterface, sid: string, label: string, keys: readonly Key[]): Promise<true | { cap: number }> {
  const f = await folderNow($)
  if (f.kind === 'shared' && !isFileLabel(label)) return { cap: 0 }
  const me = await selfOf($)
  const before = await getSession($, f, sid)
  const mine = { pid: me.pid, pidStart: me.pidStart, key: label, at: await $.clock.now(), ...(f.kind === 'shared' ? { user: me.user, ...(me.host === undefined ? {} : { host: me.host }) } : {}) }
  await putSession($, f, sid, mine)
  const counts = await liveCounts($, sid)
  const cap = await capFor($, sid, keys, counts)
  if (countOf(counts, label) < cap) return true
  // the 4th: the session keeps what it had (its old key stays counted), or no entry; only while the entry is still the one
  // written here (another request of this session may have taken a key meanwhile)
  const now = await getSession($, f, sid)
  if (!isSessionEntry(now) || now.key !== mine.key || now.at !== mine.at) return { cap }
  if (isSessionEntry(before)) await putSession($, f, sid, before).catch(() => undefined)
  else await deleteSession($, f, sid).catch(() => undefined)
  return { cap }
}

/** Whether this session's entry is its own live one (a resume or a crash leaves an entry of another process). */
async function isMine($: EngineInterface, entry: unknown, label: string): Promise<boolean> {
  if (!isSessionEntry(entry) || entry.key !== label) return false
  const me = await selfOf($)
  return entry.pid === me.pid && entry.pidStart === me.pidStart
}

async function writeReading($: EngineInterface, label: string, change: (prev: Reading | undefined, now: number) => Reading, force = false): Promise<Reading> {
  const f = await folderNow($)
  const prev = await getReading($, f, label)
  const next = change(prev, await $.clock.now())
  if (!(force || isWorthWriting(prev, next))) return next
  // 1.14.0: another user may have written an out since the read: the newer out stays (a stale read never clears it)
  const cur = f.kind === 'shared' ? await getReading($, f, label) : prev
  const theirs = cur?.out !== undefined && (prev?.out === undefined || (cur.out.since ?? 0) > (prev.out.since ?? 0)) ? cur.out : undefined
  const kept = theirs !== undefined && (next.out === undefined || (next.out.since ?? 0) < (theirs.since ?? 0)) ? { ...next, out: theirs } : next
  await putReading($, f, label, kept)
  return kept
}

/** One request of the key alone (1 output token) for its headers. The status; a 200 or 429 writes the reading. Never logs the token. */
async function probe($: EngineInterface, key: Key): Promise<number | undefined> {
  const now = await $.clock.now()
  const f = await folderNow($)
  const mark = await getProbing($, f, key.label)
  if (mark !== undefined && now - mark < PROBING_MS) return undefined // another session is on it (a hint: a double probe costs one tiny request)
  await setProbing($, f, key.label, now)
  try {
    const r = await $.http.fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: withKey({ 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, key.token),
      body: JSON.stringify({ model: PROBE_MODEL, max_tokens: 1, messages: [{ role: 'user', content: 'hi' }] }),
    })
    probeFailed = r.status !== 200 && r.status !== 429 // 1.15.2: a refusal (a 403) is told once by the 5% move
    if (r.status === 200 || r.status === 429) await noteAnswer($, key, r.status, r.headers, true, now)
    return r.status
  } catch {
    probeFailed = true // 1.15.2: told once by the 5% move of a key login
    return undefined // a failed probe is no reading, never an out
  } finally {
    await clearProbing($, f, key.label).catch(() => undefined)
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
async function probeStale($: EngineInterface, keys: readonly Key[], exclude: ReadonlySet<string>): Promise<void> {
  const now = await $.clock.now()
  const fp = await folderNow($)
  for (const k of keys) {
    if (exclude.has(k.label) || (fp.kind === 'shared' && !isFileLabel(k.label))) continue // 1.14.0: never a state file for a bad label
    const r = await readingOf($, k.label)
    if (!isOut(r, now, tokenHash(k.token)) && (r === undefined || now - r.at > STALE_MS)) await probe($, k)
  }
}

async function nextKey($: EngineInterface, sid: string, keys: readonly Key[], exclude: ReadonlySet<string>): Promise<Key | undefined> {
  await probeStale($, keys, exclude)
  const f = await folderNow($)
  const base = baseExclude(f, keys)
  const tried = new Set([...exclude, ...base])
  for (;;) {
    const readings: Record<string, Reading | undefined> = {}
    for (const k of keys) readings[k.label] = await readingOf($, k.label)
    const counts = await liveCounts($, sid)
    const now = await $.clock.now()
    const cap = capOf({ keys, readings, counts, now, exclude: base }) // never from `tried`: a lost race must not raise the cap to 6
    const label = chooseKey({ keys, readings, counts, now, exclude: tried }, cap)
    if (label === undefined) return undefined
    if ((await takeKey($, sid, label, keys)) === true) return keys.find(k => k.label === label)
    tried.add(label) // a race for the last place: try the next one
  }
}

// --- /clear: the mode follows the session to its new id ---

let carried: { from: string; mode: KeyMode } | undefined

/** At a session end: this session's key entry goes (the mode stays for a resume); a `/clear` carries the mode to the next id. */
export async function endKeysSession($: EngineInterface, sid: string, reason: string): Promise<void> {
  clearedTold = reason === 'clear' ? toldKey.get(sid) : undefined
  toldKey = new Map([...toldKey].filter(([k]) => k !== sid))
  try {
    const folder = usedFolder.get(sid) ?? (await folderNow($))
    if (!(await isHandedOver($, folder, sid))) await deleteSession($, folder, sid) // 1.16.0: a place handed to the starter outlives the exit
    usedFolder = new Map([...usedFolder].filter(([k]) => k !== sid))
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
let usedFolder: ReadonlyMap<string, Folder> = new Map() // 1.14.0: per session id, the folder its key was taken in
const LEASE_RENEW_MS = 2 * 60_000 // a session whose own entry is older than this (a paused process) takes its key again
const LEASE_TICKS = 30 // the 2 s tick: the lease is written every minute, counted without asking the clock
let leaseTicks = LEASE_TICKS - 1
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
export const BAD_LABEL = 'label not usable in a file name'

/** 1.14.0: the folder row's text: the folder in use, and why the shared one is not used. */
export const folderText = (f: KeysFolderView): string =>
  f.kind === 'shared' ? `keys: shared ${f.dir}` : `keys: personal ~/${f.dir.split('/').slice(-2).join('/')}${f.sharedReason === undefined ? '' : ` (shared: ${f.sharedReason})`}`

const folderView = (f: Folder): KeysFolderView => ({ kind: f.kind, dir: f.dir, ...(f.sharedReason === undefined ? {} : { sharedReason: f.sharedReason }) })

/** The press on the folder row: the other folder for this OS user; this session's key in the old folder is given back. Never rejects. */
async function pressFolder($: EngineInterface): Promise<void> {
  try {
    const sid = await $.session.id()
    const old = await folderNow($)
    const now = await switchFolder($)
    folderCache = undefined
    if (now.kind !== old.kind) await deleteSession($, old, sid).catch(() => undefined)
    if (!usedFolder.has(sid)) usedFolder = new Map([...usedFolder, [sid, old]]) // the next request sees the switch (a missing pick goes to auto)
    await update($, keysView, v => ({ ...v, current: undefined, note: undefined }))
    await refreshKeys($)
  } catch (error) {
    await update($, keysView, v => ({ ...v, note: `shared folder: ${reasonLine(error)}` })).catch(() => undefined)
  }
}

/**
 * 1.14.0, the 2 s tick: in the shared folder a session on a key writes its entry's `at` again every minute (its lease: other users
 * and hosts count it while it is fresh). Never rejects.
 */
export async function keysTick($: EngineInterface): Promise<void> {
  try {
    leaseTicks += 1
    if (leaseTicks < LEASE_TICKS) return
    leaseTicks = 0
    await keepLoginKey($) // 1.15.2: a key login holds its key's place (taken again when its entry is missing)
    await showLogin($) // 1.16.0: the login's reading for the account row
    const isWin = await isWindows($) // 1.15.0: on Windows every entry lives by its lease, the personal ones too
    if (usedFolder.size === 0 || (!isWin && ![...usedFolder.values()].some(x => x.kind === 'shared'))) return // nothing to renew, no clock
    const now = await $.clock.now()
    const f = await folderNow($)
    if (f.kind !== 'shared' && !isWin) return
    const sid = await $.session.id()
    const entry = await getSession($, f, sid)
    if (!isSessionEntry(entry)) return
    const me = await selfOf($)
    if (entry.pid !== me.pid || entry.pidStart !== me.pidStart) return // another process's (a resume): its own lease
    if (now - entry.at > LEASE_RENEW_MS) return // lapsed (a paused process): others may have filled the key; the next request takes it again
    const again = await getSession($, f, sid) // a request may have moved the key meanwhile: never write an old one back
    if (!isSessionEntry(again) || again.key !== entry.key || again.at !== entry.at) return
    await putSession($, f, sid, { ...entry, at: now })
  } catch {
    // a refused write: the next minute tries again; a request after 2 minutes takes the key again
  }
}

/** For the tests: a new process (the module's caches start over). */
export function resetKeysProcess(): void {
  turn = undefined
  lastTurnSawEngine = undefined
  everSawEngine = false
  lastModelStatus = 'none'
  loginHeld = undefined
  probeFailed = false
  probeTold = false
  folderCache = undefined
  usedFolder = new Map()
  fileCache = undefined
  leaseTicks = LEASE_TICKS - 1
  isFileToldOf = false
  toldKey = new Map()
  armedLogin = false
  handed = undefined
  isGuardClearedOnce = false
}

export const pickGone = (label: string): string => `agent-models: the key ${label} is not in the keys file; pick another key or the normal login`
export const pickFull = (label: string, cap = ROOM_PER_KEY): string => `agent-models: ${label}: ${cap === 0 ? BAD_LABEL : fullText(cap)}; pick another key or turn auto on`

/**
 * The key this request goes out with; `{ deny }` when the session is on keys but none may be used (the request never goes out on
 * the base login unseen). Every session takes its key through `takeKey`, also after a resume or a crash, so the count holds.
 */
async function keyForRequest($: EngineInterface, sid: string, chosenMode: KeyMode, keys: readonly Key[]): Promise<Key | { deny: string }> {
  let mode = chosenMode
  const f = await folderNow($)
  const was = usedFolder.get(sid)
  if (was !== undefined && was.kind !== f.kind) await deleteSession($, was, sid).catch(() => undefined) // 1.14.0: a folder switch gives the old key back
  usedFolder = new Map([...usedFolder, [sid, f]])
  const entry = await getSession($, f, sid)
  const isLeased = f.kind !== 'shared' || !isSessionEntry(entry) || (await $.clock.now()) - entry.at <= LEASE_RENEW_MS // a paused process takes its key again
  const inUse = isSessionEntry(entry) ? entry.key : undefined
  const byLabel = (label: string | null | undefined) => (label === null || label === undefined ? undefined : keys.find(k => k.label === label))
  if (!mode.auto && byLabel(mode.pick) === undefined && was !== undefined && was.kind !== f.kind) {
    mode = { pick: null, auto: true } // 1.14.0: the pick is not in the new folder: auto there
    await $.store.set(KEY_STORE.mode + sid, mode).catch(() => undefined)
  }
  if (!mode.auto) {
    const picked = byLabel(mode.pick)
    if (picked === undefined) {
      await update($, keysView, v => ({ ...v, current: undefined })).catch(() => undefined)
      return { deny: pickGone(mode.pick ?? '') }
    }
    if (isLeased && (await isMine($, entry, picked.label))) return picked
    const taken = await takeKey($, sid, picked.label, keys)
    return taken === true ? picked : { deny: pickFull(picked.label, taken.cap) }
  }
  const now = await $.clock.now()
  const current = byLabel(inUse) ?? byLabel(mode.pick)
  const currentReading = current === undefined ? undefined : await readingOf($, current.label)
  if (current !== undefined && isLow(currentReading, now) && (await hasHighKey($, keys, current.label))) {
    // 1.15.1, the owner: under 5% left, move now to a key with more (never wait for the wall: the engine's own check stops at it)
    // only keys not known to be low: a low key is never taken and given back (no extra writes, no low-to-low move)
    // only keys whose reading shows 5% or more (a low key or one with no reading is never taken and given back)
    const notConfirmed: string[] = []
    for (const k of keys) if (!(await isConfirmedHigh($, k.label))) notConfirmed.push(k.label)
    const higher = await nextKey($, sid, keys, new Set([current.label, ...notConfirmed]))
    if (higher !== undefined && (await isConfirmedHigh($, higher.label))) {
      await update($, keysView, v => ({ ...v, note: lowText(current.label, currentReading, now, higher.label) })).catch(() => undefined)
      return higher
    }
    // the probe showed the other key low too (or none could be taken): stay on the current key, and hold it again
    if (higher !== undefined) await takeKey($, sid, current.label, keys)
  }
  if (current !== undefined && !isOut(currentReading, now, tokenHash(current.token))) {
    if ((isLeased && (await isMine($, entry, current.label))) || (await takeKey($, sid, current.label, keys)) === true) return current
  }
  const next = await nextKey($, sid, keys, new Set(current === undefined ? [] : [current.label]))
  return next ?? { deny: `agent-models: ${noKeyLeft(await soonestReset($, keys))}` }
}

/** 1.15.1: the key's reading reads, has a window, and shows LOW_LEFT % or more left (no reading or a failed read: not confirmed). */
async function isConfirmedHigh($: EngineInterface, label: string): Promise<boolean> {
  try {
    const r = await readingOf($, label)
    const now = await $.clock.now()
    return leftOf(r, now) !== undefined && !isLow(r, now)
  } catch {
    return false // not confirmed: the session stays on its key
  }
}

/** 1.15.1: whether another key has LOW_LEFT % or more left and is not out (then a low key is left for it). */
async function hasHighKey($: EngineInterface, keys: readonly Key[], except: string): Promise<boolean> {
  const now = await $.clock.now()
  const f = await folderNow($)
  for (const k of keys) {
    if (k.label === except || (f.kind === 'shared' && !isFileLabel(k.label))) continue
    let r: Reading | undefined
    try {
      r = await readingOf($, k.label)
    } catch {
      continue // a reading that cannot be read never counts as a key with more left
    }
    if (!isOut(r, now, tokenHash(k.token)) && !isLow(r, now)) return true
  }
  return false
}

export const lowText = (from: string, r: Reading | undefined, now: number, to: string): string =>
  `${from} has ${Math.max(0, Math.round(leftOf(r, now) ?? 0))}% left (under ${LOW_LEFT}%) → ${to}`

/**
 * 1.15.1, epoch 2 (the owner): the key a session on keys would log in with when Claude's own limit stops its normal login — the
 * session's key, else one chosen and taken by the usual rules — and the keys file it is in (the starter reads the token there).
 * undefined: not on keys, no keys file, or no key can be used.
 */
export async function keyLoginTarget($: EngineInterface): Promise<{ label: string; keysFile: string } | undefined> {
  const sid = await $.session.id()
  const mode = await modeFor($, sid)
  if (isNormal(mode)) return undefined
  const file = await loadKeys($)
  if ('error' in file) return undefined
  const chosen = await keyForRequest($, sid, mode, file.keys)
  if ('deny' in chosen || !isFileLabel(chosen.label)) return undefined
  return { label: chosen.label, keysFile: await keysPath($) }
}

// --- 1.15.2: a key login (the starter logged this process in with a key) ---

let loginHeld: string | undefined // the key this process is logged in with (the starter's AGENT_MODELS_LOGIN_KEY)
let probeFailed = false // the last probe was refused or failed
let probeTold = false
export const PROBE_REFUSED = 'agent-models: a key probe was refused in this session — the 5% move of a key login cannot read the keys'
export const loginKeyHeld = (): string | undefined => loginHeld

/** The starter logged this process in with `label`: the session holds that key's place (the cap counts it although the mod sees no request). Never rejects. */
export async function holdLoginKey($: EngineInterface, label: string): Promise<void> {
  loginHeld = label
  try {
    const file = await loadKeys($)
    if (!('error' in file) && !file.keys.some(k => k.label === label)) note($, loginNotInFile(label, await keysPath($))) // 1.15.3: the starter read another file
  } catch {
    // the keys file is told by the login list
  }
  await keepLoginKey($)
  await showLogin($)
}

export const loginNotInFile = (label: string, file: string): string =>
  `agent-models: this session is logged in with key ${label}, which is not in ${file} — the moves to another key cannot follow it`

/** Takes the held login key again when this process's own entry is not on it (a failed take, a lapse, a move held back). Never rejects. */
export async function keepLoginKey($: EngineInterface): Promise<void> {
  try {
    if (loginHeld === undefined || everSawEngine || armedLogin) return // requests seen: the keys take them (no hold that flips with them); 1.16.0: a relogin is armed (its place is the new key's)
    const sid = await $.session.id()
    const f = await folderNow($)
    usedFolder = new Map([...usedFolder, [sid, f]]) // the tick renews its lease
    if (await isMine($, await getSession($, f, sid), loginHeld)) return
    const file = await loadKeys($)
    if ('error' in file) return
    await takeKey($, sid, loginHeld, file.keys) // over the cap: the session still runs on it; tried again each minute
  } catch {
    // the next minute tries again
  }
}

// --- 1.16.0: relogin (research/PLAN_agent_models_1_16_0.md): a place on a key that outlives the exit, and the login's account row ---

let armedLogin = false // a relogin (or a move) holds its new key's place: keepLoginKey must not put the old key back
let handed: { key: string; pid: number } | undefined // the place this process handed to the starter (its pid) before the exit
let isGuardClearedOnce = false // the guarded mark was cleared in this process (a request of the account was seen)

/** Whether this session's entry is the one handed to the starter: the session end keeps it (the new process takes it over). */
async function isHandedOver($: EngineInterface, folder: Folder, sid: string): Promise<boolean> {
  if (handed === undefined) return false
  const entry = await getSession($, folder, sid).catch(() => undefined)
  return isSessionEntry(entry) && entry.key === handed.key && entry.pid === handed.pid
}

/** A place on a key taken for a restart: `handOver` gives the entry to the starter (it lives across the exit), `restore` gives the place back. */
export type LoginPlace = {
  handOver: (starterPid: string | undefined) => Promise<void>
  restore: () => Promise<void>
}

/**
 * The entry on `label` written by this process becomes the starter's (its pid and start): a live process across the restart (Windows: the
 * lease). Best effort: with no starter pid or no start time the entry stays this process's own (the session end then removes it).
 */
async function handOverTo($: EngineInterface, label: string, starterPid: string | undefined): Promise<SessionEntry | undefined> {
  if (starterPid === undefined || !/^\d+$/.test(starterPid)) return undefined
  const start = (await processInfo($, starterPid).catch(() => undefined))?.start
  if (start === undefined) return undefined
  const f = await folderNow($)
  const sid = await $.session.id()
  const me = await selfOf($)
  const cur = await getSession($, f, sid)
  if (!isSessionEntry(cur) || cur.key !== label || cur.pid !== me.pid) return undefined // another request moved the key meanwhile
  const next: SessionEntry = { ...cur, pid: Number(starterPid), pidStart: start, at: await $.clock.now() }
  await putSession($, f, sid, next)
  handed = { key: label, pid: next.pid }
  return next
}

function loginPlace($: EngineInterface, label: string, wrote: SessionEntry | undefined, restoreOld: (mine: boolean) => Promise<void>): LoginPlace {
  armedLogin = true
  let current = wrote
  return {
    handOver: async starterPid => {
      current = (await handOverTo($, label, starterPid)) ?? current
    },
    restore: async () => {
      try {
        const f = await folderNow($)
        const entry = await getSession($, f, await $.session.id())
        const isOurs = isSessionEntry(entry) && entry.key === label && (current === undefined || entry.at === current.at) // only the entry this call wrote
        await restoreOld(isOurs)
      } catch {
        // the store refused: the next count sweeps a dead entry, the minute tick takes the login key again
      } finally {
        handed = undefined
        armedLogin = false
      }
    },
  }
}

export const BAD_START_LABEL = 'the starter cannot read this label (letters, digits, . _ - only)'

/**
 * The place on `label` for a relogin: the key is read again (out, no room or a label the starter cannot read: the reason), its place
 * is taken (`takeKey`: written first, counted again; two takes at once leave a key short, never over). Armed until `restore`.
 */
export async function takeLoginPlace($: EngineInterface, label: string): Promise<LoginPlace | { reason: string }> {
  const file = await loadKeys($)
  if ('error' in file) return { reason: file.error }
  const key = file.keys.find(k => k.label === label)
  if (key === undefined) return { reason: `the key ${label} is not in the keys file` }
  const now = await $.clock.now()
  const hash = tokenHash(key.token)
  const r = await readingOf($, label).catch(() => undefined)
  if (isOut(r, now, hash)) return { reason: readingText(r, now, hash) }
  if (!isFileLabel(label)) return { reason: BAD_START_LABEL }
  const f = await folderNow($)
  const sid = await $.session.id()
  const before = await getSession($, f, sid)
  const taken = await takeKey($, sid, label, file.keys)
  if (taken !== true) return { reason: taken.cap === 0 ? BAD_LABEL : fullText(taken.cap) }
  const wrote = await getSession($, f, sid)
  return loginPlace($, label, isSessionEntry(wrote) ? wrote : undefined, async isOurs => {
    if (!isOurs) return
    if (isSessionEntry(before)) await putSession($, f, sid, before)
    else await deleteSession($, f, sid)
  })
}

/** A place already taken (a move's `nextKey`): the same hand-over; `restore` removes it, or holds the login key again. */
export function heldPlace($: EngineInterface, label: string): LoginPlace {
  return loginPlace($, label, undefined, async isOurs => {
    armedLogin = false
    if (loginHeld !== undefined) await keepLoginKey($)
    else if (isOurs) await deleteSession($, await folderNow($), await $.session.id())
  })
}

/** The login's row data for the account line: its key, account and shared reading (drawn while the guard hides the requests). Never rejects. */
export async function showLogin($: EngineInterface): Promise<void> {
  try {
    if (loginHeld === undefined) return
    const file = await loadKeys($)
    const key = 'keys' in file ? file.keys.find(k => k.label === loginHeld) : undefined
    if (key === undefined) return
    const now = await $.clock.now()
    const login = { label: key.label, account: key.account, reading: readingView(await readingOf($, key.label), now, tokenHash(key.token)) }
    if (JSON.stringify((await read($, keysView)).login) !== JSON.stringify(login)) await update($, keysView, v => ({ ...v, login }))
  } catch {
    // the next minute tries again
  }
}

/** A relogin that came back on the normal login: the place handed to the starter belongs to no session. Removes this session's entry when it is not this process's. Never rejects. */
export async function dropForeignEntry($: EngineInterface): Promise<void> {
  try {
    const f = await folderNow($)
    const sid = await $.session.id()
    const entry = await getSession($, f, sid)
    if (isSessionEntry(entry) && entry.pid !== (await selfOf($)).pid) await deleteSession($, f, sid)
  } catch {
    // the count sweeps it when the starter ends
  }
}

/** Whether the guard hides this session's requests now (the state). Never rejects. */
export async function isGuardHidden($: EngineInterface): Promise<boolean> {
  return (await read($, keysView).catch(() => undefined))?.hidden === true
}

async function accountOf($: EngineInterface): Promise<string | undefined> {
  return emailOf(await currentAccount($))
}

async function markGuardedAccount($: EngineInterface): Promise<void> {
  const account = await accountOf($)
  if (account !== undefined) await markGuarded($, account, await $.clock.now())
}

async function clearGuardedAccount($: EngineInterface): Promise<void> {
  const account = await accountOf($)
  if (account !== undefined) await clearGuarded($, account)
}

/** The login is guarded: this process saw the guard hide its requests, or an earlier process of this account did (the stored mark). Never rejects. */
export async function isGuardedLogin($: EngineInterface): Promise<boolean> {
  try {
    if (await isGuardHidden($)) return true
    const account = await accountOf($)
    return account !== undefined && (await isGuardMarked($, account))
  } catch {
    return false
  }
}

/** Whether another key than `except` has 5% or more left by a reading, is not out and has room (no take, no probe). Never rejects. */
export async function hasKeyWithRoom($: EngineInterface, except?: string): Promise<boolean> {
  try {
    const file = await loadKeys($)
    if ('error' in file) return false
    const f = await folderNow($)
    const now = await $.clock.now()
    const base = baseExclude(f, file.keys)
    const readings = await readingsOf($, file.keys)
    const skip = new Set(base)
    if (except !== undefined) skip.add(except)
    for (const k of file.keys) if (!isFileLabel(k.label) || !(await isConfirmedHigh($, k.label))) skip.add(k.label)
    const counts = await liveCounts($, await $.session.id())
    const cap = capOf({ keys: file.keys, readings, counts, now, exclude: base })
    return chooseKey({ keys: file.keys, readings, counts, now, exclude: skip }, cap) !== undefined
  } catch {
    return false
  }
}

/** A line under the key list (the reason of a dim button, the sent request). Never rejects. */
export async function setKeysNote($: EngineInterface, text: string | undefined): Promise<void> {
  await update($, keysView, v => ({ ...v, note: text })).catch(() => undefined)
}

/** The stopped login key is out: until `until` (the transcript's reset), else as one probe of it says (a 429's headers), else for an hour. Never rejects. */
export async function markKeyOut($: EngineInterface, label: string, until?: number): Promise<void> {
  try {
    const file = await loadKeys($)
    if ('error' in file) return
    const key = file.keys.find(k => k.label === label)
    if (key === undefined) return
    const now = await $.clock.now()
    const isKnown = until !== undefined && until > now
    if (!isKnown && (await probe($, key)) === 429) return // its headers wrote the out with the reset
    const end = isKnown ? until : now + OUT_FALLBACK_MS
    await writeReading($, label, (prev, at) => ({ ...(prev ?? {}), at, out: { reason: 'rate_limit' as const, until: end, tokenHash: tokenHash(key.token), since: at } }), true)
  } catch {
    // no out written: the move still never chooses this key (it is excluded)
  }
}

/**
 * The key a key login moves to: never `from`; chosen and taken by the usual rules (stale candidates probed first). `onlyHigh` (the
 * 5% move): only a key whose reading shows 5% or more. `none`: why no key can be used.
 */
export async function moveTarget($: EngineInterface, from: string, onlyHigh = false): Promise<{ label: string; keysFile: string } | { none: string }> {
  const sid = await $.session.id()
  const file = await loadKeys($)
  if ('error' in file) return { none: file.error }
  await probeStale($, file.keys, new Set([from]))
  const kept: string[] = []
  for (const k of file.keys) {
    const r = await readingOf($, k.label).catch(() => undefined)
    if (r?.out !== undefined) kept.push(k.label) // an out (also a passed one) with no fresh answer after it: a 200 clears it
    else if (onlyHigh && !(await isConfirmedHigh($, k.label))) kept.push(k.label)
  }
  const next = await nextKey($, sid, file.keys, new Set([from, ...kept]))
  if (next === undefined || !isFileLabel(next.label)) return { none: noKeyLeft(await soonestReset($, file.keys)) }
  return { label: next.label, keysFile: await keysPath($) }
}

/** Whether the login key has under 5% left (its reading probed when over 10 minutes old, from any session); undefined: not known. Never rejects. */
export async function isLoginKeyLow($: EngineInterface, label: string): Promise<boolean | undefined> {
  try {
    const file = await loadKeys($)
    if ('error' in file) return undefined
    const key = file.keys.find(k => k.label === label)
    if (key === undefined) return undefined
    let r = await readingOf($, label)
    if (r === undefined || (await $.clock.now()) - r.at > STALE_MS) {
      await probe($, key)
      if (probeFailed && !probeTold) probeTold = note($, PROBE_REFUSED)
      r = await readingOf($, label)
    }
    const now = await $.clock.now()
    return leftOf(r, now) === undefined ? undefined : isLow(r, now)
  } catch {
    return undefined
  }
}

/** Whether this session's requests are hidden from the mod and its login list is on auto (the 5% move of a key login acts only then). */
export async function isHiddenAuto($: EngineInterface): Promise<boolean> {
  try {
    if ((await read($, keysView)).hidden !== true) return false
    return (await modeFor($, await $.session.id())).auto === true
  } catch {
    return false
  }
}

/** Whether the main turn now (or the last one) saw a model request reach this mod; undefined when no turn was heard. */
export const turnSawModelRequest = (): boolean | undefined => turn?.sawEngine ?? lastTurnSawEngine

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
  const entry = await getSession($, await folderNow($), sid)
  return isSessionEntry(entry) && entry.key === label
}

async function showCurrent($: EngineInterface, key: Key, reading: Reading | undefined): Promise<void> {
  const now = await $.clock.now()
  const hash = tokenHash(key.token)
  await update($, keysView, v => ({ ...v, current: { label: key.label, account: key.account, text: readingText(reading, now, hash), age: ageText(reading, now), reading: readingView(reading, now, hash) } }))
}

// --- the organization's guard (1.11.1): seen engine requests, one main-loop turn at a time ---

const GUARD_BASE = "the organization's guard hides model requests from this mod: keys cannot switch inside this session"
/** 1.16.0: the list's note while the guard hides the requests: without the starter, how to get relogin; with it, where to press. */
export const GUARD_HIDDEN = `${GUARD_BASE} — start Claude with claude-run, then relogin on a key restarts it on that key`
export const GUARD_HIDDEN_STARTER = `${GUARD_BASE} — press relogin on a key to restart this session on it`
export const guardNote = (hasStarter: boolean): string => (hasStarter ? GUARD_HIDDEN_STARTER : GUARD_HIDDEN)
let turn: { id: string; sawEngine: boolean } | undefined // the main-loop turn this module heard start
let lastTurnSawEngine: boolean | undefined // 1.15.1: the last finished main turn's
let everSawEngine = false // 1.15.1: this process sent a model request (it may have started background work)

let lastModelStatus: number | 'none' = 'none' // 1.15.1: the status of the last model answer this mod gave the engine

/** 1.15.1, from the http.fetch hook: what the engine got for a model request (a 429: the keys' own limit, handled by the keys). */
export function noteModelAnswer(r: unknown): void {
  lastModelStatus = isAnswer(r) ? r.value.status : 'none'
}

/** 1.15.1: the status of the last model answer the engine got through this mod ('none': none, or a refusal or failure). */
export const lastModelAnswer = (): number | 'none' => lastModelStatus

/** 1.15.1: the keys file of the folder in use (a restart on a key keeps naming it). */
export async function currentKeysFile($: EngineInterface): Promise<string> {
  return keysPath($)
}

/** 1.15.1: whether this process ever sent a model request (none: it cannot have started background work). */
export const everSawModelRequest = (): boolean => everSawEngine

/** The main loop's turn starts: nothing seen in it yet. */
export function startKeysTurn(turnId: string): void {
  turn = { id: turnId, sawEngine: false }
}

/** An engine request reached this mod: the turn saw one, and a `hidden` state goes back to false. Never rejects. */
export async function sawEngineRequest($: EngineInterface): Promise<void> {
  if (turn !== undefined) turn.sawEngine = true
  everSawEngine = true
  try {
    if ((await read($, keysView)).hidden === true) await update($, keysView, v => ({ ...v, hidden: false }))
    if (!isGuardClearedOnce) {
      isGuardClearedOnce = true // once per process (a later hidden turn sets the mark again)
      await clearGuardedAccount($).catch(() => undefined) // 1.16.0: a request of this account was seen: the guard does not hide them
    }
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
  lastTurnSawEngine = heard.sawEngine // 1.15.1: a StopFailure after the turn still knows whether a request went out
  if (e.reason !== 'answer' || e.usage === undefined || heard.sawEngine) return
  try {
    await update($, keysView, v => ({ ...v, hidden: true, current: undefined }))
    isGuardClearedOnce = false
    await markGuardedAccount($).catch(() => undefined) // 1.16.0: a fresh process of this account knows the guard hides its requests
    const sid = await $.session.id()
    if (loginHeld === undefined) await deleteSession($, usedFolder.get(sid) ?? (await folderNow($)), sid) // 1.15.2: a key login keeps its key's place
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
      const entry = await getSession($, await folderNow($), sid)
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
/** 1.14.0: the shared keys folder as a path (`/home/claude-keys`, also cut short by a glob), never `claude-keys-sync.sh`. */
const SHARED_PATH = /claude-ke(ys(?![-\w])|ys?[?*[]|[?*[])|claude-k[?*[]|claude-[?*[]/i // 1.15.0: case-blind (Windows paths)
/** The personal folder in a path or a command, `/` or `\` (1.15.0), case-blind. */
const PERSONAL_PATH = /(^|[\\/])\.config[\\/]claude[^\\/]*([\\/]|$)|claude-tok/i
const PERSONAL_TEXT = /(\.config[\\/]claude|claude-tok|sk-ant-oat)/i

export const isGuardedCall = (tool: string, input: unknown): boolean => {
  if (!TOOLS_GUARDED.has(tool)) return false
  const field = (name: string): string | undefined => {
    const v = (input as Record<string, unknown> | null)?.[name]
    return typeof v === 'string' ? v : undefined
  }
  // a path that is the keys folder or under it (a name cut short with a glob too); never the text a tool writes or edits
  const isKeysPath = (x: string | undefined) => x !== undefined && (PERSONAL_PATH.test(x.replace(/[\\/]\.[\\/]/g, '/')) || SHARED_PATH.test(x))
  if (['file_path', 'notebook_path', 'path'].some(name => isKeysPath(field(name)))) return true
  if (tool === 'Bash' || tool === 'PowerShell') return PERSONAL_TEXT.test(field('command') ?? '') || SHARED_PATH.test(field('command') ?? '')
  if (tool !== 'Grep' && tool !== 'Glob') return false
  if (/sk-ant-oat/.test(field('pattern') ?? '')) return true // a search for a token
  const path = field('path')?.replace(/\\/g, '/').replace(/\/\.\//g, '/').replace(/\/+$/, '')
  // a folder that holds a keys folder: Linux roots and homes; 1.15.0 Windows: a drive root, C:\Users, a user's home, ProgramData
  return path !== undefined && (/^(~|\/|\/home(\/[^/]+)?|~\/\.config|\/home\/[^/]+\/\.config|\/root(\/\.config)?)?$/.test(path) || /^[a-z]:(\/|\/users(\/[^/]+(\/\.config)?)?|\/programdata)?$/i.test(path))
}

// --- the list ---

/** Reads the store into the list's state: the rows, this session's mode and key. Starts probes of stale keys when `isOpening`. */
export async function refreshKeys($: EngineInterface, isOpening = false): Promise<void> {
  try {
    const sid = await $.session.id()
    const mode = await modeFor($, sid)
    const file = await loadKeys($)
    if ('error' in file) {
      const folder = folderView(await folderNow($))
      await update($, keysView, v => ({ ...v, mode, rows: [], fileNote: file.error, folder }))
      return
    }
    const now = await $.clock.now()
    const f = await folderNow($)
    const counts = await liveCounts($, sid)
    const entry = await getSession($, f, sid)
    const inUse = isSessionEntry(entry) ? entry.key : undefined
    const readingsNow: Record<string, Reading | undefined> = {}
    for (const k of file.keys) readingsNow[k.label] = await readingOf($, k.label)
    const cap = capOf({ keys: file.keys, readings: readingsNow, counts, now, exclude: baseExclude(f, file.keys) })
    const stale: Key[] = []
    const rows: KeyRowView[] = []
    for (const k of file.keys) {
      const r = readingsNow[k.label]
      const hash = tokenHash(k.token)
      const out = isOut(r, now, hash)
      const isBadLabel = f.kind === 'shared' && !isFileLabel(k.label)
      if (isOpening && !out && !isBadLabel && (r === undefined || now - r.at > STALE_MS)) stale.push(k)
      const count = countOf(counts, k.label)
      const isFull = count >= cap && inUse !== k.label
      rows.push({
        label: k.label,
        account: k.account,
        text: readingText(r, now, hash),
        reading: readingView(r, now, hash),
        count: count + (inUse === k.label ? 1 : 0),
        isDim: out || isFull || isBadLabel,
        ...(isBadLabel ? { reason: BAD_LABEL } : isFull ? { reason: fullText(cap) } : out ? { reason: readingText(r, now, hash) } : {}),
        cap,
        isCurrent: mode.pick === k.label || (mode.auto && inUse === k.label),
        isProbing: stale.includes(k),
      })
    }
    await update($, keysView, v => ({ ...v, mode, rows, fileNote: undefined, folder: folderView(f) }))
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
      await deleteSession($, usedFolder.get(sid) ?? (await folderNow($)), sid).catch(() => undefined)
      await update($, keysView, v => ({ ...v, current: undefined }))
    }
    await refreshKeys($)
  } catch (error) {
    await update($, keysView, v => ({ ...v, note: reasonLine(error) })).catch(() => undefined)
  }
}

/** `auto` on or off. Off keeps the key in use now as the pick (not an older pick that may be out, and not the normal login). */
async function toggleAuto($: EngineInterface, guardText: string): Promise<void> {
  if (await isHiddenNow($, guardText)) return
  let inUse: string | undefined
  try {
    const entry = await getSession($, await folderNow($), await $.session.id())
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
async function isHiddenNow($: EngineInterface, guardText: string): Promise<boolean> {
  const hidden = (await read($, keysView).catch(() => undefined))?.hidden === true
  if (hidden) await update($, keysView, v => ({ ...v, note: guardText })).catch(() => undefined)
  return hidden
}

async function pickKey($: EngineInterface, label: string, guardText: string): Promise<void> {
  if (await isHiddenNow($, guardText)) return
  try {
    const sid = await $.session.id()
    const file = await loadKeys($)
    const keys = 'keys' in file ? file.keys : []
    const taken = await takeKey($, sid, label, keys)
    if (taken !== true) {
      await update($, keysView, v => ({ ...v, note: `${label}: ${taken.cap === 0 ? BAD_LABEL : fullText(taken.cap)}` }))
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
  if (v.hidden === true && v.login !== undefined) return `key login · ${v.login.label}${v.login.account === '' ? '' : ` · ${v.login.account}`}` // 1.16.0: the starter's key login, while the guard hides the requests
  return v.current === undefined || isNormal(v.mode) || v.hidden === true ? undefined : `${v.current.label}${v.current.account === '' ? '' : ` · ${v.current.account}`}`
}

/** 1.16.0: the reading the account row draws: the key login's while the guard hides the requests, else the key in use's. */
export const shownReading = (v: KeysView): KeyReadingView | undefined => (v.hidden === true && v.login !== undefined ? v.login.reading : v.current?.reading)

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

function folderRow($: EngineInterface, e: RenderEvent, f: KeysFolderView) {
  const { Button, Text } = $.ui.resolve(e)
  const text = folderText(f)
  return (
    <Button key="keys-folder" label={text} onPress={() => void pressFolder($)}>
      <Text color={BUTTON_COLOR}>{text}</Text>
    </Button>
  )
}

export const RELOGIN_LABEL = 'relogin'
export const RELOGIN_ALL_LABEL = 'relogin all idle sessions onto keys'

/** 1.16.0: what the list needs of the restart side (keys.tsx cannot import restart.tsx): the starter, the login, and the presses. */
export type ReloginUi = {
  hasStarter: boolean
  isKeyLogin: boolean // this session's login is a key: the normal login row gets its relogin
  reasonOf: (target: string, row?: KeyRowView) => string | undefined // why relogin on `target` is dim (undefined: it can be pressed)
  press: (target: string) => Promise<void>
  pressAll: () => Promise<void>
}

/** One `relogin` button (before a row's text): dim with a reason, a press then says the reason; else it relogs in. */
function reloginButton($: EngineInterface, e: RenderEvent, relogin: ReloginUi, target: string, row?: KeyRowView) {
  const { Button, Text } = $.ui.resolve(e)
  const reason = relogin.reasonOf(target, row)
  return (
    <Button key={`relogin-${row === undefined ? 'normal' : `key-${target}`}`} label={RELOGIN_LABEL} dimColor={reason !== undefined} onPress={() => void (reason === undefined ? relogin.press(target) : setKeysNote($, `relogin: ${reason}`))}>
      <Text color={reason === undefined ? BUTTON_COLOR : undefined} dimColor={reason !== undefined}>{RELOGIN_LABEL}</Text>
    </Button>
  )
}

export function keysList($: EngineInterface, e: RenderEvent, v: KeysView, startLogin: () => Promise<unknown>, now: number | null, relogin?: ReloginUi) {
  const { Box, Button, Text } = $.ui.resolve(e)
  const isNormalNow = isNormal(v.mode)
  const isHidden = v.hidden === true
  const guardText = guardNote(relogin?.hasStarter === true)
  const mark = (on: boolean) => (on ? '● ' : '  ')
  const normalButton = (
    <Button key="keys-normal" label={`${mark(isNormalNow)}${NORMAL_ROW}`} onPress={() => void pressNormal($, isNormalNow, startLogin)}>
      <Text color={LOGIN_COLOR}>{`${mark(isNormalNow)}${NORMAL_ROW}`}</Text>
    </Button>
  )
  return (
    <Box flexDirection="column">
      {isHidden && <Text dimColor>{guardText}</Text>}
      {v.folder !== undefined && folderRow($, e, v.folder)}
      {relogin?.isKeyLogin === true ? (
        <Box key="keys-normal-row">
          {reloginButton($, e, relogin, 'normal')}
          <Text>{' '}</Text>
          {normalButton}
        </Box>
      ) : normalButton}
      <Text key="keys-sep-1" dimColor>{KEYS_SEPARATOR}</Text>
      {v.fileNote !== undefined && <Text dimColor>{v.fileNote}</Text>}
      {v.rows.map(r => {
        const isDim = r.isDim || isHidden
        const isOutRow = r.reading?.out !== undefined && !isHidden // an out row is dim to press, its `out until …` stays red
        const reason = isHidden ? undefined : r.isDim && !isOutRow ? r.reason : undefined
        const readingLine = r.isProbing ? 'reading…' : readingParts(r.reading, now).map(p => p.text).join('')
        const head = `${mark(r.isCurrent && !isHidden)}${r.label}${r.account === '' ? '' : ` · ${r.account}`} · `
        const tail = ` · ${r.count}/${r.cap ?? ROOM_PER_KEY}${reason === undefined ? '' : ` (${reason})`}`
        const rowButton = (
          <Button
            key={`keys-${r.label}`}
            label={`${head}${readingLine}${tail}`}
            dimColor={isDim}
            onPress={() => void (isDim ? (isHidden ? isHiddenNow($, guardText) : undefined) : pickKey($, r.label, guardText))}
          >
            <Text dimColor={isDim}>
              {head}
              {r.isProbing ? <Text dimColor>reading…</Text> : coloredReading($, e, r.reading, now, isDim && !isOutRow)}
              {tail}
            </Text>
          </Button>
        )
        return relogin === undefined ? rowButton : (
          <Box key={`keys-row-${r.label}`}>
            {reloginButton($, e, relogin, r.label, r)}
            <Text>{' '}</Text>
            {rowButton}
          </Box>
        )
      })}
      {v.fileNote === undefined && <Text key="keys-sep-2" dimColor>{KEYS_SEPARATOR}</Text>}
      {v.fileNote === undefined && (
        <Button key="keys-auto" label={`${mark(v.mode.auto)}${autoLabel(v.mode.auto)}`} dimColor={isHidden} onPress={() => void toggleAuto($, guardText)}>
          <Text color={isHidden ? undefined : BUTTON_COLOR} dimColor={isHidden}>{`${mark(v.mode.auto)}${autoLabel(v.mode.auto)}`}</Text>
        </Button>
      )}
      {v.fileNote === undefined && relogin !== undefined && (
        <Button key="relogin-all" label={RELOGIN_ALL_LABEL} onPress={() => void relogin.pressAll()}>
          <Text color={BUTTON_COLOR}>{RELOGIN_ALL_LABEL}</Text>
        </Button>
      )}
      {v.note !== undefined && <Text dimColor>{v.note}</Text>}
    </Box>
  )
}
