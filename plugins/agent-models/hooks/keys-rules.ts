// The long-lived keys (1.11.0, research/PLAN_agent_models_1_11_0.md): pure rules, no `$`, no state. The keys file, the limit headers
// of an answer, the choice of a key, a session's liveness and the list's row texts. A token is only ever handled here as an
// argument: nothing in this file stores, prints or returns one except `parseKeys` and the request header it builds.

export const KEYS_DIR = '.config/claude-tokens' // under HOME: the keys file and the vault's code-access key
export const KEYS_FILE = 'keys.json'
export const ROOM_PER_KEY = 3 // the owner (2026-12-01): at most 3 sessions on one key while any key has room
export const MAX_PER_KEY = 6 // … and up to 6 when no usable key has room
export const NORMAL_TARGET = '(normal login)' // 1.16.0: relogin's target for the normal login: never a key label (a label starts with a letter or digit)
export const STALE_MS = 10 * 60_000 // a reading older than this is probed before a choice or when the list opens
export const PROBING_MS = 60_000 // a probe mark keeps other sessions from probing the same key this long
export const READING_EVERY_MS = 60_000 // a reading that moved less than a point is written at most this often
export const OUT_FALLBACK_MS = 60 * 60_000 // an out with no reset header and no retry-after lasts this long
export const MODEL_HOST = 'api.anthropic.com'
export const MODEL_PATH = '/v1/messages'
export const LOW_LEFT = 5 // 1.15.1, the owner: under 5% left a key is switched away from in auto, before it runs out
export const OAUTH_BETA = 'oauth-2025-04-20'

export type Key = { label: string; account: string; token: string }
export type Window = { used: number; resetsAt?: number } // used 0..100; resetsAt epoch ms
export type Out = { reason: 'rate_limit' | 'auth'; until?: number; tokenHash: string; since?: number } // since: when it was written
/** Another window an answer carried (1.11.2: a model window, `7d_fable`), with the time an answer last carried it. */
export type OtherWindow = Window & { at: number }
export type Reading = { at: number; fiveHour?: Window; sevenDay?: Window; other?: Record<string, OtherWindow>; out?: Out }
export const OTHER_KEEP_MS = 7 * 24 * 60 * 60_000 // another window no answer carried for this long is dropped
export type KeyMode = { pick: string | null; auto: boolean }
export type SessionEntry = { pid: number; pidStart: string; key: string; at: number; user?: string; host?: string } // 1.14.0: user and host in the shared folder

export const NORMAL: KeyMode = { pick: null, auto: false }
export const isNormal = (m: KeyMode): boolean => m.pick === null && !m.auto

// --- the keys file ---

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null

/** Every object with a string `label` and `token`, wherever it sits in the JSON (a list, or a list under any field). */
const entriesOf = (x: unknown, out: Record<string, unknown>[] = []): Record<string, unknown>[] => {
  if (Array.isArray(x)) {
    for (const y of x) entriesOf(y, out)
  } else if (isObject(x)) {
    if (typeof x.label === 'string' && typeof x.token === 'string') out.push(x)
    else for (const y of Object.values(x)) entriesOf(y, out)
  }
  return out
}

/** The keys in file order; a token is trimmed (a pasted one may carry spaces). A label seen twice keeps its first entry. */
export const parseKeys = (text: string): { keys: Key[] } | { error: string } => {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return { error: 'the keys file is not JSON' }
  }
  const seen = new Set<string>()
  const keys: Key[] = []
  for (const x of entriesOf(json)) {
    const label = String(x.label).trim()
    const token = String(x.token).trim()
    if (label === '' || token === '' || seen.has(label)) continue
    seen.add(label)
    const account = typeof x.account === 'string' ? x.account.trim() : ''
    keys.push({ label, account: account.toLowerCase() === label.toLowerCase() ? '' : account, token }) // one name when they are the same
  }
  return keys.length === 0 ? { error: 'the keys file holds no key' } : { keys }
}

/** A short hash of a token (FNV-1a, 8 hex): an `out` belongs to the token it was found on, so a new token clears it. */
export const tokenHash = (token: string): string => {
  let h = 0x811c9dc5
  for (let i = 0; i < token.length; i += 1) {
    h ^= token.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

// --- the request ---

/** Only the engine's own model endpoint gets a key: never another host (an ANTHROPIC_BASE_URL proxy) or path. */
export const isModelRequest = (url: string): boolean => {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && u.host === MODEL_HOST && u.pathname === MODEL_PATH
  } catch {
    return false
  }
}

/** The request's headers with the key's Bearer in place of any Authorization, and the oauth beta present. */
export const withKey = (headers: Readonly<Record<string, string>> | undefined, token: string): Record<string, string> => {
  const out: Record<string, string> = {}
  let beta: string | undefined
  for (const [name, value] of Object.entries(headers ?? {})) {
    const lower = name.toLowerCase()
    if (lower === 'authorization' || lower === 'x-api-key') continue
    if (lower === 'anthropic-beta') {
      beta = value
      continue
    }
    out[name] = value
  }
  const betas = (beta ?? '').split(',').map(x => x.trim()).filter(x => x !== '')
  if (!betas.includes(OAUTH_BETA)) betas.push(OAUTH_BETA)
  out['anthropic-beta'] = betas.join(',')
  out.authorization = `Bearer ${token}`
  return out
}

// --- the answer ---

const header = (headers: Readonly<Record<string, string>> | undefined, name: string): string | undefined => {
  for (const [k, v] of Object.entries(headers ?? {})) if (k.toLowerCase() === name) return v
  return undefined
}
const UNIFIED = 'anthropic-ratelimit-unified-'
const epochMs = (v: string | undefined): number | undefined => {
  const n = v === undefined ? NaN : Number(v)
  return Number.isFinite(n) && n > 0 ? n * 1000 : undefined
}
const windowOf = (headers: Readonly<Record<string, string>> | undefined, tag: '5h' | '7d'): Window | undefined => {
  const u = Number(header(headers, `${UNIFIED}${tag}-utilization`))
  if (header(headers, `${UNIFIED}${tag}-utilization`) === undefined || !Number.isFinite(u)) return undefined
  const resetsAt = epochMs(header(headers, `${UNIFIED}${tag}-reset`))
  return { used: Math.round(u * 1000) / 10, ...(resetsAt === undefined ? {} : { resetsAt }) }
}

/** The windows an answer's headers report (either may be missing). */
const OTHER_TAG = /^anthropic-ratelimit-unified-([^-]+)-utilization$/

/** The windows besides 5h and 7d an answer reports (`7d_fable` …): a number from 0 to 2, stamped `at`. */
export const otherWindowsOf = (headers: Readonly<Record<string, string>> | undefined, at: number): Record<string, OtherWindow> => {
  const out: Record<string, OtherWindow> = {}
  for (const [name, value] of Object.entries(headers ?? {})) {
    const tag = OTHER_TAG.exec(name.toLowerCase())?.[1]
    const u = Number(value)
    if (tag === undefined || tag === '5h' || tag === '7d' || String(value).trim() === '' || !Number.isFinite(u) || u < 0 || u > 2) continue // an empty value is no reading
    const resetsAt = epochMs(header(headers, `${UNIFIED}${tag}-reset`))
    out[tag] = { used: Math.min(100, Math.round(u * 1000) / 10), at, ...(resetsAt === undefined ? {} : { resetsAt }) }
  }
  return out
}

/** The other windows after an answer: the previous ones per tag, the new ones over them; a passed reset or one no answer carried for OTHER_KEEP_MS is dropped. */
export const mergeOther = (prev: Record<string, OtherWindow> | undefined, next: Record<string, OtherWindow>, now: number): Record<string, OtherWindow> | undefined => {
  const all: Record<string, OtherWindow> = { ...(prev ?? {}), ...next }
  const kept = Object.entries(all).filter(([, w]) => (w.resetsAt === undefined || w.resetsAt > now) && now - w.at < OTHER_KEEP_MS)
  return kept.length === 0 ? undefined : Object.fromEntries(kept)
}

/** The name of another window as the limits line names its model window: `7d_fable` Fable, `5h_fable` Fable 5h; another tag as it is. */
export const otherName = (tag: string): string => {
  const m = /^(5h|7d)_(.+)$/.exec(tag)
  if (m === null) return tag
  const model = (m[2] ?? '').charAt(0).toUpperCase() + (m[2] ?? '').slice(1)
  return m[1] === '5h' ? `${model} 5h` : model
}

export const windowsOf = (headers: Readonly<Record<string, string>> | undefined): { fiveHour?: Window; sevenDay?: Window } => {
  const fiveHour = windowOf(headers, '5h')
  const sevenDay = windowOf(headers, '7d')
  return { ...(fiveHour === undefined ? {} : { fiveHour }), ...(sevenDay === undefined ? {} : { sevenDay }) }
}

/**
 * Whether an answer says the key's window is used up: a 429 whose unified status is `rejected`. Any other 429 is a short
 * throttle the engine retries itself. `until` is the reset of the window the answer names (else the unified reset, else
 * `retry-after`, else an hour).
 */
export const limitOf = (status: number, headers: Readonly<Record<string, string>> | undefined, now: number): { isLimit: false } | { isLimit: true; until: number } => {
  if (status !== 429 || header(headers, `${UNIFIED}status`) !== 'rejected') return { isLimit: false }
  const claim = header(headers, `${UNIFIED}representative-claim`)
  const named = claim === 'five_hour' ? `${UNIFIED}5h-reset` : claim === 'seven_day' ? `${UNIFIED}7d-reset` : undefined
  const reset = epochMs(named === undefined ? undefined : header(headers, named)) ?? epochMs(header(headers, `${UNIFIED}reset`))
  if (reset !== undefined) return { isLimit: true, until: reset }
  const after = Number(header(headers, 'retry-after'))
  return { isLimit: true, until: now + (Number.isFinite(after) && after > 0 ? after * 1000 : OUT_FALLBACK_MS) }
}

// --- readings and the choice ---

/** A window's use now: 0 once its reset has passed; undefined with no reading. */
export const usedNow = (w: Window | undefined, now: number): number | undefined => (w === undefined ? undefined : w.resetsAt !== undefined && w.resetsAt <= now ? 0 : w.used)

/** What is left of a key: 100 minus the fuller window; undefined with no reading of either. */
export const leftOf = (r: Reading | undefined, now: number): number | undefined => {
  const a = usedNow(r?.fiveHour, now)
  const b = usedNow(r?.sevenDay, now)
  if (a === undefined && b === undefined) return undefined
  return 100 - Math.max(a ?? 0, b ?? 0)
}

/** 1.17.0: the keys an automatic choice may take: the ones flagged `manual only` are left out (the cap tier is then counted over the rest). */
export const autoKeys = <T extends { label: string }>(keys: readonly T[], manual: ReadonlySet<string>): T[] => keys.filter(k => !manual.has(k.label))

/** An out counts while it belongs to the key's current token and its `until` has not passed. */
export const isOut = (r: Reading | undefined, now: number, hash: string): boolean =>
  r?.out !== undefined && r.out.tokenHash === hash && (r.out.until === undefined || r.out.until > now)

export type Choice = {
  keys: readonly Key[]
  readings: Readonly<Record<string, Reading | undefined>>
  counts: Readonly<Record<string, number>> // live sessions per label; '' the broken entries, counted on every key
  now: number
  exclude: ReadonlySet<string>
}

/** The live sessions on a key as the cap sees them: its own and the broken entries (they may be on it). */
export const countOf = (counts: Readonly<Record<string, number>>, label: string): number => (counts[label] ?? 0) + (counts[''] ?? 0)

/**
 * 1.14.0, the owner's rule: 3 while any usable key (not out, not excluded) has room, else 6. Room counts the real entries only: a
 * broken entry (on no known key) never pushes the cap to 6; the take still counts it on every key (countOf).
 */
export const capOf = (c: Choice): number => tierOf(c).cap

/** 1.15.1: under LOW_LEFT % left (the larger used window). */
export const isLow = (r: Reading | undefined, now: number): boolean => {
  const left = leftOf(r, now)
  return left !== undefined && left < LOW_LEFT
}

/**
 * The keys a choice may take and the cap they are held to. Open: not excluded, not out. 1.15.1, the owner: the keys with LOW_LEFT %
 * or more first (3 each while one has room, else 6); only when none of them can be taken, every open key (the low ones too), by the
 * same 3-then-6 rule. Room counts the real entries only (a broken one never pushes the cap to 6).
 */
const tierOf = (c: Choice): { keys: Key[]; cap: number } => {
  const open = c.keys.filter(k => !c.exclude.has(k.label) && !isOut(c.readings[k.label], c.now, tokenHash(k.token)))
  const capFor = (ks: readonly Key[]) => (ks.some(k => (c.counts[k.label] ?? 0) < ROOM_PER_KEY) ? ROOM_PER_KEY : MAX_PER_KEY)
  const high = open.filter(k => !isLow(c.readings[k.label], c.now))
  const highCap = capFor(high)
  if (high.some(k => countOf(c.counts, k.label) < highCap)) return { keys: high, cap: highCap }
  return { keys: open, cap: capFor(open) }
}

/**
 * The key to move to: usable (not out, under the cap of capOf, not excluded); the keys with no reading first, then the most
 * left; a tie goes to fewer sessions, then to file order. undefined: none is usable.
 */
export const chooseKey = (c: Choice, cap: number = capOf(c)): string | undefined => {
  const usable = tierOf(c).keys.filter(k => countOf(c.counts, k.label) < cap)
  const rank = (k: Key): [number, number, number] => {
    const left = leftOf(c.readings[k.label], c.now)
    return [left === undefined ? 0 : 1, -(left ?? 0), countOf(c.counts, k.label)]
  }
  let best: Key | undefined
  for (const k of usable) {
    if (best === undefined) best = k
    else {
      const [a, b] = [rank(k), rank(best)]
      if (a[0] < b[0] || (a[0] === b[0] && (a[1] < b[1] || (a[1] === b[1] && a[2] < b[2])))) best = k // file order stays on a full tie
    }
  }
  return best?.label
}

/** Whether a new reading is worth a store write: none before, a window moved a point or more, or a minute passed. */
export const isWorthWriting = (prev: Reading | undefined, next: Reading): boolean => {
  if (prev === undefined) return true
  if (next.at - prev.at >= READING_EVERY_MS) return true
  const moved = (a?: Window, b?: Window) => (a === undefined) !== (b === undefined) || (a !== undefined && b !== undefined && Math.abs(a.used - b.used) >= 1)
  const tags = new Set([...Object.keys(prev.other ?? {}), ...Object.keys(next.other ?? {})])
  const otherMoved = [...tags].some(t => moved(prev.other?.[t], next.other?.[t]))
  return moved(prev.fiveHour, next.fiveHour) || moved(prev.sevenDay, next.sevenDay) || otherMoved || (prev.out === undefined) !== (next.out === undefined)
}

// --- sessions ---

/** Field 22 of `/proc/<pid>/stat` (the start time), read after the last `)` because the command name may hold spaces. */
export const procStart = (stat: string): string | undefined => {
  const rest = stat.slice(stat.lastIndexOf(')') + 2).trim().split(/\s+/)
  return rest.length >= 20 ? rest[19] : undefined
}

export const isSessionEntry = (x: unknown): x is SessionEntry =>
  isObject(x) && Number.isSafeInteger(x.pid) && typeof x.pidStart === 'string' && typeof x.key === 'string' && typeof x.at === 'number'

export const modeOf = (x: unknown): KeyMode =>
  isObject(x) && (x.pick === null || typeof x.pick === 'string') && typeof x.auto === 'boolean' ? { pick: x.pick, auto: x.auto } : NORMAL

export const isReading = (x: unknown): x is Reading => isObject(x) && typeof x.at === 'number'

// --- the list ---

const pct = (n: number): string => `${Math.round(n)}%`
const clock = (ms: number): string => {
  const d = new Date(ms)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${d.toLocaleString('en-US', { month: 'short' })} ${d.getDate()} ${two(d.getHours())}:${two(d.getMinutes())}`
}

/** The reading part of a row or the account line: `5h 40% · week 86%`, `out until Dec 1 21:00`, `no reading`. */
export const readingText = (r: Reading | undefined, now: number, hash: string): string => {
  if (isOut(r, now, hash)) return r?.out?.reason === 'auth' ? 'out: the key was refused' : `out until ${clock(r?.out?.until ?? now)}`
  const a = usedNow(r?.fiveHour, now)
  const b = usedNow(r?.sevenDay, now)
  if (a === undefined && b === undefined) return 'no reading'
  return [a === undefined ? undefined : `5h ${pct(a)}`, b === undefined ? undefined : `week ${pct(b)}`].filter(x => x !== undefined).join(' · ')
}

/** How old a reading is: `now`, `3 min ago`, `2 h ago`. */
export const ageText = (r: Reading | undefined, now: number): string => {
  if (r === undefined) return ''
  const min = Math.floor((now - r.at) / 60_000)
  return min < 1 ? 'now' : min < 60 ? `${min} min ago` : `${Math.floor(min / 60)} h ago`
}
