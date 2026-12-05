// Where the long-lived keys and their shared state live (1.14.0, research/PLAN_agent_models_1_14_0.md). The personal folder
// (`~/.config/claude-tokens`, state in this OS user's `$.store`, as in 1.11-1.13) or the shared folder `/home/claude-keys`
// (state in files under `state/`, so several OS users see the same readings and the same sessions on a key). A shared write is one
// `sh` with `umask 007`, a temp file, `chmod 660` and `mv` (`$.fs.write` would make the file its owner's alone). This file holds
// no atom; keys.tsx calls it with the folder of the moment. 1.15.0, Windows (research/PLAN_agent_models_1_15_0.md): the shared folder is
// %ProgramData%\claude-keys (its ACL checked), a write is one PowerShell call (a temp file, then [IO.File]::Replace), and every
// session is judged by its lease (no process call per entry).
import type { EngineInterface } from 'claude-code'

import { KEYS_DIR, KEYS_FILE, isReading, isSessionEntry } from './keys-rules'
import { homeOf, isWindows, runPowershell, toSlash, userOf } from './platform'
import { processInfo } from './procs'
import type { Reading, SessionEntry } from './keys-rules'

export const SHARED_DIR = '/home/claude-keys'
export const STATE_DIR = `${SHARED_DIR}/state`
export { userOf }

/** 1.15.0: the shared folder on this platform: Linux /home/claude-keys; Windows %ProgramData%\claude-keys. */
export async function sharedDirOf($: EngineInterface): Promise<string> {
  if (!(await isWindows($))) return SHARED_DIR
  return `${toSlash((await $.env.get('ProgramData')) || (await $.env.get('PROGRAMDATA')) || 'C:/ProgramData').replace(/\/$/, '')}/claude-keys`
}

const stateOf = (dir: string): string => `${dir}/state`
const win = (p: string): string => p.replace(/\//g, '\\')
export const FOLDER_KEY = 'keys/folder'
export const LEASE_MS = 3 * 60_000 // a session of another user or host is live while its `at` is this fresh; also a broken file
const TEMP_MAX_MS = 10 * 60_000 // a temp file older than this is a crashed write: removed
const CHECK_MS = 60_000 // the shared folder's usability is asked again after this
const STORE = { session: 'keys/session/', reading: 'keys/reading/', probing: 'keys/probing/', manual: 'keys/manual/' } as const

/** A key label that may stand in a file name and that both starters read (1.16.1: `@` and `+` too, so an email can be a label).
 *  The same rule is written in bin/claude-run.sh and bin/claude-run.ps1. */
export const isFileLabel = (label: string): boolean => /^[A-Za-z0-9][A-Za-z0-9._@+-]{0,63}$/.test(label)

export type Folder = { kind: 'shared' | 'personal'; dir: string; sharedReason?: string } // sharedReason: why the shared one is not used

/** The `sh` line of a shared write: the text on stdin, `$1` the target. Never a half file; group members read and replace it. */
export const SHARED_WRITE = 'umask 007; d=$(dirname -- "$1"); b=$(basename -- "$1"); t=$(mktemp "$d/.$b.tmp.XXXXXX") || exit 1; if cat > "$t" && chmod 660 "$t" && mv -f -- "$t" "$1"; then exit 0; fi; rm -f -- "$t"; exit 1'

let usable: { at: number; reason: string | undefined } | undefined

/** Why the shared folder cannot be used now (undefined: it can): `keys.json` must read and `state/` must take a write. */
export async function sharedReason($: EngineInterface): Promise<string | undefined> {
  const now = await $.clock.now()
  if (usable !== undefined && now - usable.at < CHECK_MS) return usable.reason
  const dir = await sharedDirOf($)
  let reason: string | undefined
  try {
    await $.fs.read(`${dir}/${KEYS_FILE}`)
    const acl = (await isWindows($)) ? await aclProblem($, dir) : undefined
    if (acl !== undefined) {
      usable = { at: now, reason: acl }
      return acl
    }
    try {
      const probe = `${stateOf(dir)}/.check.${(await userOf($))}`
      await writeShared($, probe, String(now))
      await removeShared($, probe).catch(() => undefined) // a leftover check file is never counted (it starts with a dot)
    } catch (error) {
      // only a clear answer (no folder, no right) moves to the personal folder; a slow or failed `sh` (a timeout) keeps the shared
      // one and asks again at the next check: a passing hiccup never sends requests to the other folder
      if (CANNOT_USE.test(firstLine(error))) reason = `${stateOf(dir)} cannot be written (${firstLine(error)})`
      else {
        usable = { at: now - CHECK_MS + 5000, reason: undefined } // asked again in 5 s
        return undefined
      }
    }
  } catch (error) {
    reason = /ENOENT|not find/i.test(String(error)) ? `no ${dir}/${KEYS_FILE}` : `${dir}/${KEYS_FILE} cannot be read (${firstLine(error)})`
  }
  usable = { at: now, reason }
  return reason
}

/** The answers that mean the folder cannot be used (Linux and Windows words); any other failure is passing. */
const CANNOT_USE = /denied|No such file|Read-only|not a directory|No space|quota|Access to the path|Could not find a part of the path|not enough space/i

// 1.15.0, Windows: the folder's owner and any entry for Users, Authenticated Users or Everyone, by SID (names differ by language).
export const WIN_ACL = [
  'try { $id = [Security.Principal.WindowsIdentity]::GetCurrent()',
  "$groups = @($id.Groups | ForEach-Object { $_.Value } | Where-Object { $_ -match '^S-1-5-21-.*-(\\d+)$' -and [int64]$Matches[1] -ge 1000 })",
  "$ok = @('S-1-5-32-544', 'S-1-5-18', 'S-1-3-0', $id.User.Value) + $groups",
  '$out = @(); foreach ($p in @($env:AM_DIR, (Join-Path $env:AM_DIR "state"), (Join-Path $env:AM_DIR "keys.json"))) { if (-not (Test-Path -LiteralPath $p)) { continue }; $acl = Get-Acl -LiteralPath $p -ErrorAction Stop',
  "$bad = @($acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | Where-Object { $_.AccessControlType -eq 'Allow' -and $ok -notcontains $_.IdentityReference.Value } | ForEach-Object { $n = $_.IdentityReference.Value; try { $n = $_.IdentityReference.Translate([Security.Principal.NTAccount]).Value } catch {}; $n })",
  '$out += [pscustomobject]@{ path = $p; isFile = (Test-Path -LiteralPath $p -PathType Leaf); owner = $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value; bad = $bad } }',
  'ConvertTo-Json -Compress -Depth 3 -InputObject @($out) } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }',
].join('; ')

/**
 * 1.15.0, Windows: why the rights would expose the tokens (undefined: the folder, `state` and `keys.json` let in only
 * Administrators, SYSTEM, CREATOR OWNER, this user and this user's own account groups — `S-1-5-21-…` with a number of 1000 or
 * more, never a broad one such as Everyone, Users, Authenticated Users, INTERACTIVE, Domain Users — and Administrators or SYSTEM own
 * the folder and `state`).
 */
async function aclProblem($: EngineInterface, dir: string): Promise<string | undefined> {
  const r = await runPowershell($, WIN_ACL, { AM_DIR: win(dir) }).catch((error: unknown) => ({ exitCode: 1, stdout: '', stderr: firstLine(error) }))
  if (r.exitCode !== 0) return `the rights of ${win(dir)} cannot be read (${r.stderr.trim().split(/\r?\n/)[0] ?? ''})`
  const parsed = JSON.parse(r.stdout.trim()) as unknown
  const items = (Array.isArray(parsed) ? parsed : [parsed]) as { path?: string; isFile?: boolean; owner?: string; bad?: string[] | string | null }[]
  if (items.length === 0) return `the rights of ${win(dir)} cannot be checked (nothing found there)` // never an empty answer taken as safe
  for (const it of items) {
    const bad = Array.isArray(it.bad) ? it.bad : it.bad ? [it.bad] : []
    if (bad.length > 0) return `${it.path ?? win(dir)} lets ${bad.join(', ')} in: only Administrators and the users' group may read the tokens (see the README)`
    // the owner only for the folder and `state` (who made them); keys.json is made by whoever syncs, so only its rights count
    if (it.isFile !== true && it.owner !== 'S-1-5-32-544' && it.owner !== 'S-1-5-18') return `${it.path ?? win(dir)} is not owned by Administrators: another user may have made it (see the README)`
  }
  return undefined
}

const firstLine = (error: unknown): string => (error instanceof Error ? error.message : String(error)).split('\n')[0] ?? ''

/** The folder this OS user uses now: the stored choice, else the shared one when it can be used. A chosen shared folder that cannot be used falls back to the personal one, with the reason. */
export async function folderOf($: EngineInterface): Promise<Folder> {
  const personal = `${await homeOf($)}/${KEYS_DIR}`
  const choice = await $.store.get(FOLDER_KEY).catch(() => undefined)
  if (choice === 'personal') return { kind: 'personal', dir: personal }
  const reason = await sharedReason($)
  return reason === undefined ? { kind: 'shared', dir: await sharedDirOf($) } : { kind: 'personal', dir: personal, sharedReason: reason }
}

/**
 * 1.14.0, `/keys-sync`: the folder its keys file goes to. The shared one when this user did not choose the personal one and the
 * shared `state/` exists (the owner set it up), also before its first `keys.json`: the first sync fills it.
 */
export async function syncFolder($: EngineInterface): Promise<Folder> {
  const f = await folderOf($)
  if (f.kind === 'shared' || (await $.store.get(FOLDER_KEY).catch(() => undefined)) === 'personal') return f
  const dir = await sharedDirOf($)
  const isSetUp = await $.fs.exists(stateOf(dir)).catch(() => false)
  return isSetUp && ((await isWindows($)) ? (await aclProblem($, dir)) === undefined : true) ? { kind: 'shared', dir } : f // never tokens into an open folder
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

/** One shared remove (`rm -f`: `$.fs.remove` is not in every engine). A missing file is no failure. Rejects with what `rm` said. */
export async function removeShared($: EngineInterface, path: string): Promise<void> {
  const r = (await isWindows($)) ? await runPowershell($, WIN_REMOVE, { AM_PATH: win(path) }, undefined, 10_000) : await $.process.run(['rm', '-f', '--', path], { timeoutMs: 5000 })
  if (r.exitCode !== 0) throw new Error(r.stderr.trim().split('\n')[0] || `the remove of ${path} ended ${r.exitCode}`)
}

// 1.15.0, Windows: a temp file in the same folder (it takes the folder's inherited ACL), then one Replace; a missing target: Move.
export const WIN_WRITE = [
  '$t = $env:AM_PATH; $d = [IO.Path]::GetDirectoryName($t)',
  "$tmp = [IO.Path]::Combine($d, '.' + [IO.Path]::GetFileName($t) + '.tmp.' + [Guid]::NewGuid().ToString('N'))",
  '$text = [Console]::In.ReadToEnd()',
  'try { [IO.File]::WriteAllText($tmp, $text, (New-Object Text.UTF8Encoding $false)); if ([IO.File]::Exists($t)) { [IO.File]::Replace($tmp, $t, [NullString]::Value) } else { [IO.File]::Move($tmp, $t) }; exit 0 } catch { if ([IO.File]::Exists($tmp)) { [IO.File]::Delete($tmp) }; [Console]::Error.WriteLine($_.Exception.Message); exit 1 }',
].join('; ')
export const WIN_REMOVE = 'try { [IO.File]::Delete($env:AM_PATH); exit 0 } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }'

/** One shared write (see SHARED_WRITE; Windows WIN_WRITE). Rejects with the first line of what the shell said. */
export async function writeShared($: EngineInterface, path: string, text: string): Promise<void> {
  const r = (await isWindows($)) ? await runPowershell($, WIN_WRITE, { AM_PATH: win(path) }, text, 10_000) : await $.process.run(['sh', '-c', SHARED_WRITE, 'sh', path], { stdin: text, timeoutMs: 5000 })
  if (r.exitCode !== 0) throw new Error(r.stderr.trim().split(/\r?\n/)[0] || `the write of ${path} ended ${r.exitCode}`)
}

async function readJson($: EngineInterface, path: string): Promise<unknown> {
  try {
    return JSON.parse(String(await $.fs.read(path))) as unknown
  } catch {
    return undefined // missing, unreadable or broken: read as none (a session file is judged by its age instead)
  }
}

/**
 * 1.19.1: a label as it stands in a state file name. Each upper-case letter is written as `^` and the letter in lower case, so two
 * labels that differ only in case (`A@x.com`, `a@x.com`) never share a file where the file system ignores case (Windows). `^` is
 * not in a label, so the form is one per label; a label with no upper-case letter keeps its name (the files of 1.19.0 and before).
 */
export const fileLabelOf = (label: string): string => label.replace(/[A-Z]/g, c => `^${c.toLowerCase()}`)

/** A state file's path for a label; never one outside state/ (a label that cannot stand in a file name rejects). */
const labelPath = (f: Folder, kind: 'reading' | 'probing' | 'manual', label: string): string => {
  if (!isFileLabel(label)) throw new Error(`the label ${label} cannot stand in a file name`)
  return `${stateOf(f.dir)}/${kind}.${fileLabelOf(label)}.json`
}
const readingPath = (f: Folder, label: string) => labelPath(f, 'reading', label)
const probingPath = (f: Folder, label: string) => labelPath(f, 'probing', label)
const sessionPath = (f: Folder, user: string, sid: string) => `${stateOf(f.dir)}/session.${user}.${sid}.json`

export async function getReading($: EngineInterface, f: Folder, label: string): Promise<Reading | undefined> {
  const r = f.kind === 'shared' ? (isFileLabel(label) ? await readJson($, readingPath(f, label)) : undefined) : await $.store.get(STORE.reading + label)
  return isReading(r) ? r : undefined
}

export async function putReading($: EngineInterface, f: Folder, label: string, r: Reading): Promise<void> {
  if (f.kind === 'personal') return $.store.set(STORE.reading + label, r)
  if (!isFileLabel(label)) throw new Error(`the label ${label} cannot stand in a file name`)
  return writeShared($, readingPath(f, label), JSON.stringify(r))
}

export async function getProbing($: EngineInterface, f: Folder, label: string): Promise<number | undefined> {
  const v = f.kind === 'shared' ? (isFileLabel(label) ? await readJson($, probingPath(f, label)) : undefined) : await $.store.get(STORE.probing + label)
  return typeof v === 'number' ? v : undefined
}

export async function setProbing($: EngineInterface, f: Folder, label: string, now: number): Promise<void> {
  if (f.kind === 'personal') return $.store.set(STORE.probing + label, now)
  return writeShared($, probingPath(f, label), String(now))
}

export async function clearProbing($: EngineInterface, f: Folder, label: string): Promise<void> {
  if (f.kind === 'personal') return $.store.delete(STORE.probing + label)
  await removeShared($, probingPath(f, label)).catch(() => undefined)
}

/** 1.17.0: whether the key is flagged `manual only` (no automatic choice takes it): the shared file `state/manual.<label>.json` (the label in its file form, `fileLabelOf`), or this OS user's store key. A label unfit for a file name is never flagged. Rejects on a read error and on a value or file of any other shape (a missing one is `false`). */
export async function getManual($: EngineInterface, f: Folder, label: string): Promise<boolean> {
  if (f.kind === 'personal') {
    const v = await $.store.get(STORE.manual + label)
    if (v === undefined) return false
    if (v === true) return true
    throw new Error(`the manual only flag of ${label} is not a flag`) // any other value: unknown, so the key stays out
  }
  if (!isFileLabel(label)) return false
  let text: string
  try {
    text = String(await $.fs.read(labelPath(f, 'manual', label)))
  } catch (error) {
    if (/ENOENT|No such file|not find/i.test(String(error))) return false // no file: not flagged
    throw error // a real read error is not "not flagged": the caller decides (the automatic choice treats it as flagged)
  }
  const v = JSON.parse(text) as unknown // a broken file throws too (a write is atomic, so a broken one is a real fault)
  if (typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).join() === 'manual' && (v as { manual?: unknown }).manual === true) return true
  throw new Error(`the manual only file of ${label} is not {"manual":true}`) // exactly the shape setManual writes; anything else is unknown, so the key stays out
}

export async function setManual($: EngineInterface, f: Folder, label: string, isOn: boolean): Promise<void> {
  if (f.kind === 'personal') return isOn ? $.store.set(STORE.manual + label, true) : $.store.delete(STORE.manual + label)
  if (isOn) return writeShared($, labelPath(f, 'manual', label), JSON.stringify({ manual: true }))
  await removeShared($, labelPath(f, 'manual', label))
}

export async function getSession($: EngineInterface, f: Folder, sid: string): Promise<unknown> {
  return f.kind === 'shared' ? readJson($, sessionPath(f, await userOf($), sid)) : $.store.get(STORE.session + sid)
}

export async function putSession($: EngineInterface, f: Folder, sid: string, e: SessionEntry): Promise<void> {
  if (f.kind === 'personal') return $.store.set(STORE.session + sid, e)
  return writeShared($, sessionPath(f, await userOf($), sid), JSON.stringify(e))
}

export async function deleteSession($: EngineInterface, f: Folder, sid: string): Promise<void> {
  if (f.kind === 'personal') return $.store.delete(STORE.session + sid)
  await removeShared($, sessionPath(f, await userOf($), sid))
}

/** This process: its pid, start time, user and host (the machine id and the pid namespace; WSL distributions share a hostname). */
export type Self = { pid: number; pidStart: string; user: string; host: string | undefined; isWin: boolean }

let selfCache: Self | undefined

export async function selfOf($: EngineInterface): Promise<Self> {
  if (selfCache !== undefined) return selfCache
  const pid = Number((await $.process.hookEnv()).CLAUDE_PID)
  if (!Number.isSafeInteger(pid)) throw new Error('CLAUDE_PID is not set')
  const start = (await processInfo($, pid))?.start // 1.15.0: /proc on Linux, Win32_Process on Windows
  if (start === undefined) throw new Error('no start time of this process')
  const isWin = await isWindows($)
  let host: string | undefined
  if (isWin) host = undefined // Windows: every entry by its lease (no process call per entry)
  else try {
    const machine = String(await $.fs.read('/etc/machine-id')).trim()
    const ns = await $.process.run(['readlink', '/proc/self/ns/pid'], { timeoutMs: 5000 })
    const pidNs = ns.exitCode === 0 ? ns.stdout.trim() : ''
    host = machine !== '' && pidNs !== '' ? `${machine}/${pidNs}` : undefined
  } catch {
    host = undefined // unknown: other sessions are then judged by their `at` only
  }
  selfCache = { pid, pidStart: start, user: await userOf($), host, isWin }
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
  const state = stateOf(f.dir)
  for (const x of await $.fs.list(state)) {
    const path = `${state}/${x.name}`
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
  const isLocal = !me.isWin && (f.kind === 'personal' || (e.user === me.user && me.host !== undefined && e.host === me.host)) // Windows: the lease only
  if (isLocal) {
    try {
      const info = await processInfo($, e.pid)
      return info !== undefined && info.start === e.pidStart ? 'live' : 'gone'
    } catch {
      if (f.kind === 'personal') return 'live' // only a missing /proc entry means gone (1.11)
    }
  }
  return now - e.at < LEASE_MS ? 'live' : 'dead' // another user's or host's: its own lease; removed only when it lapsed long ago
}

/** 1.17.0: whether a session entry is a live place now (its process lives, or its lease is fresh): the one a relogin handed to the starter is, a dead process's is not. */
export async function isLiveEntry($: EngineInterface, f: Folder, entry: SessionEntry): Promise<boolean> {
  const now = await $.clock.now()
  return (await liveness($, f, { id: '', entry, mtimeMs: now, remove: async () => undefined }, await selfOf($), now)) === 'live'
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

// --- 1.16.0: relogin all idle sessions, and the guarded-account mark ---

/** The request of `relogin all idle sessions`: one file in the shared folder's `state/` (every OS user of the folder reads it) or one store key (this OS user only). */
export const RELOGIN_ALL_FILE = 'relogin-all.json'
const RELOGIN_ALL_STORE = 'keys/relogin-all'
const GUARDED_STORE = 'keys/guarded/'
export const RELOGIN_ALL_MS = 10 * 60_000 // a request is acted on this long at most
const RELOGIN_REQUEST_MAX = 1024 // bytes: a real request is about 80; a larger file in a shared folder is never read
export type ReloginRequest = { id: string; at: number; user: string }

/** A request read strictly: exactly `id` (16 hex), `at` (epoch ms) and `user` (a name safe to show); nothing else becomes a path or a label. */
export const isReloginRequest = (x: unknown): x is ReloginRequest => {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return false
  const r = x as Record<string, unknown>
  return Object.keys(r).sort().join(',') === 'at,id,user' && typeof r.id === 'string' && /^[0-9a-f]{16}$/.test(r.id) && typeof r.at === 'number' && Number.isSafeInteger(r.at) && r.at > 0 && typeof r.user === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(r.user)
}

const reloginAllPath = (f: Folder): string => `${stateOf(f.dir)}/${RELOGIN_ALL_FILE}`

/** The request file when it is small (any user of the shared folder can write it); a missing, large or unreadable one is none. */
async function readRequestFile($: EngineInterface, path: string): Promise<unknown> {
  const st = await $.fs.stat(path).catch(() => undefined)
  if (st === undefined || st.size > RELOGIN_REQUEST_MAX) return undefined // the cheap first look
  try {
    const text = String(await $.fs.read(path, { offset: 0, length: RELOGIN_REQUEST_MAX + 1 })) // the bound that holds: a file swapped in after the stat is cut here
    return text.length > RELOGIN_REQUEST_MAX ? undefined : (JSON.parse(text) as unknown)
  } catch {
    return undefined // missing, unreadable or broken: none
  }
}

/** The request in the folder this OS user uses; undefined when there is none, or it is not a well-formed one. */
export async function readReloginRequest($: EngineInterface): Promise<ReloginRequest | undefined> {
  const f = await folderOf($)
  const v = f.kind === 'shared' ? await readRequestFile($, reloginAllPath(f)) : await $.store.get(RELOGIN_ALL_STORE)
  return isReloginRequest(v) ? v : undefined
}

/** Writes the request over the one before it (one file or one key: it never grows). Rejects with the first line of what the shell said. */
export async function writeReloginRequest($: EngineInterface, req: ReloginRequest): Promise<Folder> {
  const f = await folderOf($)
  if (f.kind === 'personal') await $.store.set(RELOGIN_ALL_STORE, req)
  else await writeShared($, reloginAllPath(f), JSON.stringify(req))
  return f
}

/** The mark "this account's requests are hidden by the guard" (a fresh process has no turn yet): per account, in this OS user's store. */
export const guardedKey = (account: string): string => `${GUARDED_STORE}${account}`
export async function markGuarded($: EngineInterface, account: string, at: number): Promise<void> {
  await $.store.set(guardedKey(account), at)
}
export async function clearGuarded($: EngineInterface, account: string): Promise<void> {
  await $.store.delete(guardedKey(account))
}
export async function isGuardMarked($: EngineInterface, account: string): Promise<boolean> {
  return typeof (await $.store.get(guardedKey(account))) === 'number'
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
