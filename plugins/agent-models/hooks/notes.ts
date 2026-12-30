// Messages at the top right (1.13.2): `$.ui.toast` boxes over the transcript's top right corner,
// shown for NOTE_MS. This file holds the message call, the version compare, the short "what is new" table and the update message
// told once per OS user (`$.store` notes/seenVersion), in the first interactive session that loads a new version.
import type { EngineInterface } from 'claude-code'

export const NOTE_MS = 15_000
/** This mod's version, equal to plugin.json (tools/tests/additional/mod-version.test.mjs holds them equal): read with no file read at the start. */
export const MOD_VERSION = '1.20.3'
const SEEN_KEY = 'notes/seenVersion'
const MAX_LINES = 4

/** One message for NOTE_MS; false when the surface refused it (then nothing that depends on it being seen is recorded). */
export function note($: EngineInterface, text: string): boolean {
  try {
    $.ui.toast(text, { timeoutMs: NOTE_MS })
    return true
  } catch {
    return false
  }
}

/** `a.b.c` newer than `x.y.z`, by numbers; anything not a version is not newer. */
export const isNewer = (a: string | undefined, b: string | undefined): boolean => {
  const parse = (v: string | undefined) => (v !== undefined && /^\d+(\.\d+)*/.test(v) ? v.match(/^\d+(\.\d+)*/)![0].split('.').map(Number) : undefined)
  const x = parse(a)
  const y = parse(b)
  if (x === undefined || y === undefined) return false
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    const d = (x[i] ?? 0) - (y[i] ?? 0)
    if (d !== 0) return d > 0
  }
  return false
}

/** What each version brought, newest first: one short line each (the first is MOD_VERSION's: tools/tests/additional/mod-version.test.mjs). */
export const WHATS_NEW: readonly (readonly [string, string])[] = [
  ['1.20.3', 'a space between the buttons of each row in the tasks and wake lists'],
  ['1.20.2', 'notes: the open tasks list shows the notes of other sessions (move here, delete); a waiting Apply no longer blocks the notes after /clear; a limit on the normal login says how to go on with a key; Windows: set up also reaches PowerShell 7 when 5.1 forbids scripts, /keys-sync works in a UTF-8 console'],
  ['1.20.1', 'tasks (n) ▾: a second press on the button closes the notes list (▴ while it is open)'],
  ['1.20.0', 'wake ▾: a prompt can be made global (shared by every session of this OS user; `on in all sessions` turns it on everywhere); `make local` brings it back'],
  ['1.19.2', 'messages ▾: from the start and from the end stay visible while one is open (the open one marked ●), so you switch between them; space after a wake prompt\'s pause button'],
  ['1.19.1', 'keys: in the shared folder, two keys whose names differ only in letter case keep their own state files on Windows'],
  ['1.19.0', 'one messages ▾ button: from the start (the viewer) and from the end (the last-answer list); the last answer button is gone'],
  ['1.18.0', 'wake ▾: a list of the wake prompts (the fixed default can be paused; add, edit, move, delete, pause your own); the on/off toggle is its first row'],
  ['1.17.0', 'keys: relogin works on a full key; a per-key `manual only` button keeps a key out of every automatic switch; full keys are grey-blue'],
  ['1.16.2', 'keys: a key-login session shows its key and the limits of that key, never "limits unavailable"'],
  ['1.16.1', 'keys: relogin works on keys named by an email (@ and + in a label)'],
  ['1.16.0', 'keys: relogin — restart this session on a key (or back on the normal login); relogin all idle sessions; a low-limit notice'],
  ['1.15.6', 'keys and restart work on Claude Code 2.1.334'],
  ['1.15.5', 'messages: a slash command with text is shown whole'],
  ['1.15.4', 'Windows: the messages list runs node by its full path'],
  ['1.15.3', 'Windows: the restart on a key at the limit, the key-login moves and claude-run -Key'],
  ['1.15.2', 'keys: a key login moves to the next key at its limit or under 5% left, and goes on'],
  ['1.15.1', 'keys: under 5% left auto switches; at Claude\'s own limit the session restarts on a key and goes on'],
  ['1.15.0', 'Windows: restart (PowerShell starter), auto restart, keys and the shared folder C:\\ProgramData\\claude-keys'],
  ['1.14.0', 'keys: the shared folder /home/claude-keys by default; 3 sessions per key, 6 when none has room'],
  ['1.13.3', 'auto restart: with auto on, a newer Claude or mod is loaded by itself when the session is quiet'],
  ['1.13.2', 'messages here: a mod update, the hourly wake, a key switch, a restored session'],
  ['1.13.1', 'restart ▾ sets up the starter in one press, or copies the line'],
  ['1.13.0', 'restart brings the same session back; restart ↑ marks a newer Claude or mod'],
  ['1.12.0', 'the wake is on by default (after 1 hour of quiet); auto key choice is on with more than one key'],
  ['1.11.0', 'long-lived keys: login ▾ picks a key; auto switches at a limit'],
]

/** The update message: the header, then up to MAX_LINES lines of the versions after `seen` up to `loaded`, newest first; with nothing recorded, the loaded version's line. */
export const updateText = (seen: string | undefined, loaded: string): string => {
  // nothing recorded (the first version that records, or a new user): only the loaded version's own line
  const lines = (seen === undefined ? WHATS_NEW.filter(([v]) => v === loaded) : WHATS_NEW.filter(([v]) => isNewer(v, seen) && !isNewer(v, loaded))).slice(0, MAX_LINES)
  const head = seen === undefined ? `agent-models ${loaded}` : `agent-models updated ${seen} → ${loaded}`
  return [head, ...lines.map(([v, t]) => `${v}: ${t}`)].join('\n')
}

let isTold = false

/** At the session start of an interactive session, once per process: a version newer than the one last shown is told; the store moves only when the message was shown. Never rejects. */
export async function tellUpdate($: EngineInterface, isInteractive: boolean, loaded = MOD_VERSION): Promise<void> {
  if (!isInteractive || isTold) return
  isTold = true
  try {
    const seen = await $.store.get(SEEN_KEY)
    const seenText = typeof seen === 'string' ? seen : undefined
    if (seenText !== undefined && !isNewer(loaded, seenText)) return
    if (note($, updateText(seenText, loaded))) await $.store.set(SEEN_KEY, loaded)
  } catch {
    // a refused store: no message, nothing recorded; the next process tries again
  }
}

