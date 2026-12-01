// Where the long-lived keys and their shared state live (1.14.0, todo/PLAN_agent_models_1_14_0.md). The personal folder
// (`~/.config/claude-tokens`, state in this OS user's `$.store`, as in 1.11-1.13) or the shared folder `/home/claude-keys`
// (state in files under `state/`, so several OS users see the same readings and the same sessions on a key). A shared write is one
// `sh` with `umask 007`, a temp file, `chmod 660` and `mv` (`$.fs.write` would make the file its owner's alone). This file holds
// no atom; keys.tsx calls it with the folder of the moment.
import type { EngineInterface } from 'claude-code'

import { KEYS_DIR, KEYS_FILE, isReading, isSessionEntry, procStart } from './keys-rules'
import type { Reading, SessionEntry } from './keys-rules'

export const SHARED_DIR = '/home/claude-keys'
export const STATE_DIR = `${SHARED_DIR}/state`
export const FOLDER_KEY = 'keys/folder'
export const LEASE_MS = 3 * 60_000 // a session of another user or host is live while its `at` is this fresh; also a broken file
const TEMP_MAX_MS = 10 * 60_000 // a temp file older than this is a crashed write: removed
const CHECK_MS = 60_000 // the shared folder's usability is asked again after this
const STORE = { session: 'keys/session/', reading: 'keys/reading/', probing: 'keys/probing/' } as const

/** A label that may stand in a file name. */
export const isFileLabel = (label: string): boolean => /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(label)

export type Folder = { kind: 'shared' | 'personal'; dir: string; sharedReason?: string } // sharedReason: why the shared one is not used

/** The `sh` line of a shared write: the text on stdin, `$1` the target. Never a half file; group members read and replace it. */
export const SHARED_WRITE = 'umask 007; d=$(dirname -- "$1"); b=$(basename -- "$1"); t=$(mktemp "$d/.$b.tmp.XXXXXX") || exit 1; if cat > "$t" && chmod 660 "$t" && mv -f -- "$t" "$1"; then exit 0; fi; rm -f -- "$t"; exit 1'

async function homeOf($: EngineInterface): Promise<string> {
  const home = await $.env.get('HOME')
  if (home === undefined || home === '') throw new Error('HOME is not set')
  return home.replace(/\/$/, '')
}

let usable: { at: number; reason: string | undefined } | undefined

/** Why the shared folder cannot be used now (undefined: it can): `keys.json` must read and `state/` must take a write. */
export async function sharedReason($: EngineInterface): Promise<string | undefined> {
  const now = await $.clock.now()
  if (usable !== undefined && now - usable.at < CHECK_MS) return usable.reason
  let reason: string | undefined
  try {
    await $.fs.read(`${SHARED_DIR}/${KEYS_FILE}`)
    try {
      const probe = `${STATE_DIR}/.check.${(await userOf($))}`
      await writeShared($, probe, String(now))
      await removeShared($, probe).catch(() => undefined) // a leftover check file is never counted (it starts with a dot)
    } catch (error) {
      // only a clear answer (no folder, no right) moves to the personal folder; a slow or failed `sh` (a timeout) keeps the shared
      // one and asks again at the next check: a passing hiccup never sends requests to the other folder
      if (/denied|No such file|Read-only|not a directory|No space|quota/i.test(firstLine(error))) reason = `${STATE_DIR} cannot be written (${firstLine(error)})`
      else {
        usable = { at: now - CHECK_MS + 5000, reason: undefined } // asked again in 5 s
        return undefined
      }
    }
  } catch (error) {
    reason = /ENOENT/.test(String(error)) ? `no ${SHARED_DIR}/${KEYS_FILE}` : `${SHARED_DIR}/${KEYS_FILE} cannot be read (${firstLine(error)})`
  }
  usable = { at: now, reason }
  return reason
}

const firstLine = (error: unknown): string => (error instanceof Error ? error.message : String(error)).split('\n')[0] ?? ''

/** The folder this OS user uses now: the stored choice, else the shared one when it can be used. A chosen shared folder that cannot be used falls back to the personal one, with the reason. */
export async function folderOf($: EngineInterface): Promise<Folder> {
  const personal = `${await homeOf($)}/${KEYS_DIR}`
  const choice = await $.store.get(FOLDER_KEY).catch(() => undefined)
  if (choice === 'personal') return { kind: 'personal', dir: personal }
  const reason = await sharedReason($)
  return reason === undefined ? { kind: 'shared', dir: SHARED_DIR } : { kind: 'personal', dir: personal, sharedReason: reason }
}

/**
 * 1.14.0, `/keys-sync`: the folder its keys file goes to. The shared one when this user did not choose the personal one and the
 * shared `state/` exists (the owner set it up), also before its first `keys.json`: the first sync fills it.
 */
export async function syncFolder($: EngineInterface): Promise<Folder> {
  const f = await folderOf($)
  if (f.kind === 'shared' || (await $.store.get(FOLDER_KEY).catch(() => undefined)) === 'personal') return f
  const isSetUp = await $.fs.exists(STATE_DIR).catch(() => false)
  return isSetUp ? { kind: 'shared', dir: SHARED_DIR } : f
}

/** The press on the folder row: the other folder for this OS user (the shared one only when it can be used). Returns the folder now in use. */
export async function switchFolder($: EngineInterface): Promise<Folder> {
  const now = await folderOf($)
  if (now.kind === 'shared') await $.store.set(FOLDER_KEY, 'personal')
  else {
    usable = undefined // ask again: the owner may have just made it
    const reason = await sharedReason($)
    if (reason !== undefined) throw new Error(reason)
    await $.store.set(FOLDER_KEY, 'shared')
  }
  return folderOf($)
}

export async function userOf($: EngineInterface): Promise<string> {
  const name = (await $.env.get('USER')) || (await $.env.get('LOGNAME')) || 'user'
  return name.replace(/[^A-Za-z0-9._-]/g, '_')
}

/** One shared remove (`rm -f`: `$.fs.remove` is not in every engine). A missing file is no failure. Rejects with what `rm` said. */
export async function removeShared($: EngineInterface, path: string): Promise<void> {
  const r = await $.process.run(['rm', '-f', '--', path], { timeoutMs: 5000 })
  if (r.exitCode !== 0) throw new Error(r.stderr.trim().split('\n')[0] || `the remove of ${path} ended ${r.exitCode}`)
}

/** One shared write (see SHARED_WRITE). Rejects with the first line of what `sh` said. */
export async function writeShared($: EngineInterface, path: string, text: string): Promise<void> {
  const r = await $.process.run(['sh', '-c', SHARED_WRITE, 'sh', path], { stdin: text, timeoutMs: 5000 })
  if (r.exitCode !== 0) throw new Error(r.stderr.trim().split('\n')[0] || `the write of ${path} ended ${r.exitCode}`)
}

async function readJson($: EngineInterface, path: string): Promise<unknown> {
  try {
    return JSON.parse(String(await $.fs.read(path))) as unknown
  } catch {
    return undefined // missing, unreadable or broken: read as none (a session file is judged by its age instead)
  }
}

/** A state file's path for a label; never one outside state/ (a label that cannot stand in a file name rejects). */
const labelPath = (kind: 'reading' | 'probing', label: string): string => {
  if (!isFileLabel(label)) throw new Error(`the label ${label} cannot stand in a file name`)
  return `${STATE_DIR}/${kind}.${label}.json`
}
const readingPath = (label: string) => labelPath('reading', label)
const probingPath = (label: string) => labelPath('probing', label)
const sessionPath = (user: string, sid: string) => `${STATE_DIR}/session.${user}.${sid}.json`

export async function getReading($: EngineInterface, f: Folder, label: string): Promise<Reading | undefined> {
  const r = f.kind === 'shared' ? (isFileLabel(label) ? await readJson($, readingPath(label)) : undefined) : await $.store.get(STORE.reading + label)
  return isReading(r) ? r : undefined
}

export async function putReading($: EngineInterface, f: Folder, label: string, r: Reading): Promise<void> {
  if (f.kind === 'personal') return $.store.set(STORE.reading + label, r)
  if (!isFileLabel(label)) throw new Error(`the label ${label} cannot stand in a file name`)
  return writeShared($, readingPath(label), JSON.stringify(r))
}

export async function getProbing($: EngineInterface, f: Folder, label: string): Promise<number | undefined> {
  const v = f.kind === 'shared' ? (isFileLabel(label) ? await readJson($, probingPath(label)) : undefined) : await $.store.get(STORE.probing + label)
  return typeof v === 'number' ? v : undefined
}

export async function setProbing($: EngineInterface, f: Folder, label: string, now: number): Promise<void> {
  if (f.kind === 'personal') return $.store.set(STORE.probing + label, now)
  return writeShared($, probingPath(label), String(now))
}

export async function clearProbing($: EngineInterface, f: Folder, label: string): Promise<void> {
  if (f.kind === 'personal') return $.store.delete(STORE.probing + label)
  await removeShared($, probingPath(label)).catch(() => undefined)
}

export async function getSession($: EngineInterface, f: Folder, sid: string): Promise<unknown> {
  return f.kind === 'shared' ? readJson($, sessionPath(await userOf($), sid)) : $.store.get(STORE.session + sid)
}

export async function putSession($: EngineInterface, f: Folder, sid: string, e: SessionEntry): Promise<void> {
  if (f.kind === 'personal') return $.store.set(STORE.session + sid, e)
  return writeShared($, sessionPath(await userOf($), sid), JSON.stringify(e))
}

export async function deleteSession($: EngineInterface, f: Folder, sid: string): Promise<void> {
  if (f.kind === 'personal') return $.store.delete(STORE.session + sid)
  await removeShared($, sessionPath(await userOf($), sid))
}

/** This process: its pid, start time, user and host (the machine id and the pid namespace; WSL distributions share a hostname). */
export type Self = { pid: number; pidStart: string; user: string; host: string | undefined }

let selfCache: Self | undefined

export async function selfOf($: EngineInterface): Promise<Self> {
  if (selfCache !== undefined) return selfCache
  const pid = Number((await $.process.hookEnv()).CLAUDE_PID)
  if (!Number.isSafeInteger(pid)) throw new Error('CLAUDE_PID is not set')
  const start = procStart(String(await $.fs.read(`/proc/${pid}/stat`)))
  if (start === undefined) throw new Error('no start time in /proc')
  let host: string | undefined
  try {
    const machine = String(await $.fs.read('/etc/machine-id')).trim()
    const ns = await $.process.run(['readlink', '/proc/self/ns/pid'], { timeoutMs: 5000 })
    const pidNs = ns.exitCode === 0 ? ns.stdout.trim() : ''
    host = machine !== '' && pidNs !== '' ? `${machine}/${pidNs}` : undefined
  } catch {
    host = undefined // unknown: other sessions are then judged by their `at` only
  }
  selfCache = { pid, pidStart: start, user: await userOf($), host }
  return selfCache
}

/** One session on a key, as the count sees it: its id, its entry (undefined: broken), and how to remove it. */
type Seen = { id: string; entry: SessionEntry | undefined; mtimeMs: number; remove: () => Promise<void> }

async function sessionsOf($: EngineInterface, f: Folder, now: number): Promise<Seen[]> {
  if (f.kind === 'personal') {
    const seen: Seen[] = []
    for (const k of await $.store.keys()) {
      if (!k.startsWith(STORE.session)) continue
      const e = await $.store.get(k)
      if (isSessionEntry(e)) seen.push({ id: k.slice(STORE.session.length), entry: e, mtimeMs: now, remove: () => $.store.delete(k) })
    }
    return seen
  }
  const seen: Seen[] = []
  for (const x of await $.fs.list(STATE_DIR)) {
    const path = `${STATE_DIR}/${x.name}`
    if (x.name.startsWith('.')) {
      if (/\.tmp\./.test(x.name) && x.mtimeMs > 0 && now - x.mtimeMs > TEMP_MAX_MS) await removeShared($, path).catch(() => undefined) // a crashed write
      continue // never counted
    }
    const m = /^session\.([^.]+)\.(.+)\.json$/.exec(x.name)
    if (m === null) continue
    const e = await readJson($, path)
    const judged = isSessionEntry(e) ? e.at : undefined
    seen.push({
      id: `${m[1]}.${m[2]}`,
      entry: isSessionEntry(e) ? e : undefined,
      mtimeMs: x.mtimeMs,
      remove: async () => {
        // read again right before: an entry its owner renewed (or a broken file now whole) stays
        const again = await readJson($, path)
        if (isSessionEntry(again) ? again.at === judged : judged === undefined) await removeShared($, path)
      },
    })
  }
  return seen
}

/**
 * Whether a session counts. Personal: by `/proc` (as in 1.11). Shared: this user's session on this host by `/proc`; any other
 * (another user: `hidepid` may hide it; another host) by its `at`, never removed because of this `/proc`; a broken file by its age.
 * `'gone'` may be removed.
 */
async function liveness($: EngineInterface, f: Folder, s: Seen, me: Self, now: number): Promise<'live' | 'dead' | 'gone'> {
  if (s.entry === undefined) return now - s.mtimeMs < LEASE_MS ? 'live' : 'gone'
  const e = s.entry
  const isLocal = f.kind === 'personal' || (e.user === me.user && me.host !== undefined && e.host === me.host)
  if (isLocal) {
    try {
      return procStart(String(await $.fs.read(`/proc/${e.pid}/stat`))) === e.pidStart ? 'live' : 'gone'
    } catch (error) {
      if (/ENOENT/.test(String(error))) return 'gone'
      if (f.kind === 'personal') return 'live' // only a missing /proc entry means gone (1.11)
    }
  }
  return now - e.at < LEASE_MS ? 'live' : 'dead' // another user's or host's: its own lease; removed only when it lapsed long ago
}

/** The live sessions per key, without `mine` (this session's id); dead entries are removed on the way. */
export async function liveCounts($: EngineInterface, f: Folder, sid: string): Promise<Record<string, number>> {
  const now = await $.clock.now()
  const me = await selfOf($)
  const mineId = f.kind === 'shared' ? `${me.user}.${sid}` : sid
  const counts: Record<string, number> = {}
  for (const s of await sessionsOf($, f, now)) {
    if (s.id === mineId) continue
    const state = await liveness($, f, s, me, now)
    if (state === 'live') {
      const key = s.entry?.key
      if (key !== undefined) counts[key] = (counts[key] ?? 0) + 1
      else counts[''] = (counts[''] ?? 0) + 1 // a broken file: counted on no key, yet never lets one more in (see capOf)
    } else if (state === 'gone' || (s.entry !== undefined && now - s.entry.at > 4 * LEASE_MS)) {
      await s.remove().catch(() => undefined)
    }
  }
  return counts
}

/** After a sync wrote the shared keys file: the folder is asked again at once (not a minute later). */
export function forgetSharedCheck(): void {
  usable = undefined
}

/** For the tests: a new process. */
export function resetKeysStore(): void {
  usable = undefined
  selfCache = undefined
}
