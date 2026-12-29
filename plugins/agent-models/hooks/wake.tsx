// The wake (1.7.0): a timer that lives in this mod; every hour of quiet it sends the wake prompts to the session (1.18.0: the default text and
// the person's own prompts of the `wake ▾` list, hooks/wake-list.tsx and hooks/wake-prompts.ts, joined into ONE message), so a session that
// stopped on the 5-hour limit goes on by itself once the limit is back. The on/off toggle (`toggleWake`) is the first row of that list. Nothing here asks the model: the 2 s tick
// (register.tsx) compares the clock with the stored due time and calls `$.prompt.submit`, which the engine holds until the session
// is idle. `$.state` keeps the wake (it survives a hot reload; a session end turns it off). Every function that takes `$` is a function
// declaration (an arrow taking `$` is refused across an import), and this file owns the `wake` atom: the engine's scan reads
// `read($, x)` only for an atom written in the same file, so the draw reads it through `currentWake`. Nothing here throws out of a hook.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Wake } from '../types'
import { limitsClock, MINUTE_MS, minutesLeft, resetText } from './limits'
import { LOGIN_COLOR, reasonLine } from './prompts'
import { submitRefusal } from './tasks'
import { note } from './notes'
import { readWakeText } from './wake-global'
import { dropWakeInFlight, forgetSentTexts, markWakeInFlight, settleWakeSent } from './wake-prompts'

export const WAKE_MS = 60 * MINUTE_MS // 1.12.0: every hour, counted from the last activity
export const WAKE_LOST_MS = 2 * WAKE_MS // a wake prompt that has not settled after two intervals counts as lost (the person may have removed it from the queue)
export const WAKE_GUARD_TICKS = 30 // ticks (2 s each: 60 s) that a tick may hold the guard before it counts as lost
const FULL_MINUTES = WAKE_MS / MINUTE_MS // the minutes left right after a press or a claim
const SKIP_TOAST = 'wake: skipped — the last wake still waits for its turn'
// 1.12.0: the owner's new wake text; the 1.7.0 one stays a wake text for older transcripts
export const WAKE_TEXT = 'проверь, что все начатое делается как нужно и продолжай автономно все что можешь'
export const OLD_WAKE_TEXT = 'продолжай автономно'
export const WAKE_TEXTS: readonly string[] = [WAKE_TEXT, OLD_WAKE_TEXT]
export const WAKE_OFF_LABEL = 'wake 1h'
export const WAKE_OFF_COLOR = '#06b6d4' // cyan
export const WAKE_ON_COLOR = LOGIN_COLOR
const ON_TOAST = 'wake: on — every 1 h of quiet, the first at +1h; press again to stop'
export const OFF_MARK = 'wake/off/' // the shared store: this session was turned off by a press (a resume in a new process keeps it off)

const wake = atom({ plugin: 'agent-models', key: 'wake' } as const, null as Wake)
// 1.12.0: the person turned the wake off in this session (it is on by default). Written before the wake goes off; a /clear keeps it.
const wakeOff = atom({ plugin: 'agent-models', key: 'wakeOff' } as const, false)

let activityGen = 0 // counts the person's prompts and the finished turns: a claimed wake that finds it moved is no longer quiet
let isOnTold = false // 1.13.2: the "wake: on" message, once per process
let isInteractive = true // a `-p` run (session.start with isInteractive false) never arms the wake by default
let isBusy = false // a main-loop turn runs: a long turn is not an hour of quiet, so no wake is claimed meanwhile

/** From the main loop's turn.start (true) and turn.complete (false). */
export function setWakeBusy(value: boolean): void {
  isBusy = value
}
let checked: { sid: string; isOff: boolean } | undefined // the store mark, read once per session id

/** From session.start: whether a person is at the prompt (a `-p` run is not). */
export function setWakeInteractive(value: boolean): void {
  isInteractive = value
}

/** The wake now; null (off) when the read is refused or the state was stored before 1.7.0. */
export async function currentWake($: EngineInterface): Promise<Wake> {
  try {
    return (await read($, wake)) ?? null
  } catch {
    return null
  }
}

/**
 * The button's label at `now` (the draw's one clock read, null when it was refused): `wake 2h` while off; `wake in 1h 52m` while on, `wake in <1m`
 * under a minute and also from the due time until the tick claims the fire (never a dash); `wake on` when the clock was refused.
 */
export const wakeLabel = (w: Wake, now: number | null, isOpen = false): string => {
  const arrow = isOpen ? '▴' : '▾' // 1.18.0: the button opens the list of the wake prompts
  if (w === null) return `${WAKE_OFF_LABEL} ${arrow}`
  if (now === null) return `wake on ${arrow}`
  return `${now >= w.nextAt ? 'wake in <1m' : `wake in ${resetText(minutesLeft(w.nextAt, now))}`} ${arrow}`
}

/** The list's line beside the on/off row: when the next wake is due; undefined while off or when the clock was refused. */
export const nextWakeText = (w: Wake, now: number | null): string | undefined => {
  if (w === null || now === null) return undefined
  return now >= w.nextAt ? 'next wake in <1m' : `next wake in ${resetText(minutesLeft(w.nextAt, now))}`
}

// A toast that is refused is not a failure of the wake.
function say($: EngineInterface, text: string): void {
  note($, text) // 1.13.2: for NOTE_MS, at the top right
}

/** The wake prompt as the message quotes it: its first words. */
export const wakeQuote = (text: string): string => {
  const one = text.replace(/\s+/g, ' ') // 1.18.0: a joined text has blank lines
  return one.length > 40 ? `«${one.slice(0, 40).trimEnd()}…»` : `«${one}»`
}
export const GLOBAL_SKIPPED_NOTE = 'wake: the global prompts could not be read; this wake sent this session\'s own prompts only'
const ON_TAIL = 'open wake ▾ to change the prompts or turn it off'
/** The message of the wake turning itself on: what the session's list sends (undefined: every prompt is paused; null: the list could not be read). */
export const wakeOnNote = (text: string | undefined | null): string =>
  text === null
    ? `wake: on — after 1 hour of quiet it sends the wake prompts; ${ON_TAIL}`
    : text === undefined
      ? `wake: on — all prompts are paused, so a wake sends nothing; ${ON_TAIL}`
      : `wake: on — after 1 hour of quiet it sends ${wakeQuote(text)}; ${ON_TAIL}`
export const wakeSentNote = (text: string): string => `wake: sent ${wakeQuote(text)} — the next after 1 hour of quiet`

// The on/off row of the list (1.18.0; it was the button's press): off arms the next fire at now + 1 h and clears the off mark (a refused delete keeps the wake on and says that a resume will be off again); on turns it off, writing the off mark FIRST (the atom, then the
// store), so a tick in between cannot arm it again; a refused mark write keeps the wake on and says why. A refused clock or state write
// toasts the reason and changes nothing. A press off does not take back a wake prompt the engine already holds.
export async function toggleWake($: EngineInterface): Promise<void> {
  try {
    const now = await $.clock.now()
    if (!Number.isFinite(now)) throw new Error('no clock')
    const sid = await $.session.id()
    if ((await read($, wake)) === null) {
      await update($, wakeOff, () => false)
      checked = { sid, isOff: false }
      const refused = await $.store.delete(OFF_MARK + sid).then(() => undefined, reasonLine)
      await update($, wake, w => w ?? { nextAt: now + WAKE_MS, minute: FULL_MINUTES })
      say($, refused === undefined ? ON_TOAST : `wake: on for this run only — the choice could not be saved: ${refused}`)
      return
    }
    await update($, wakeOff, () => true)
    try {
      await $.store.set(OFF_MARK + sid, true)
    } catch (error) {
      await update($, wakeOff, () => false).catch(() => undefined)
      say($, `wake: stays on — the choice could not be saved: ${reasonLine(error)}`)
      return
    }
    checked = { sid, isOff: true }
    await update($, wake, () => null)
    say($, 'wake: off')
  } catch (error) {
    say($, `wake: ${reasonLine(error)}`)
  }
}

/**
 * The default (1.12.0): a wake that is off and was not turned off by a press is armed at now + 1 h, in an interactive session. The
 * off mark is read once per session id; after a /clear (a new id) the kept choice is written for the new id. Anything refused arms
 * nothing. Never rejects.
 */
async function armByDefault($: EngineInterface): Promise<void> {
  if (!isInteractive) return
  try {
    const sid = await $.session.id()
    if (await read($, wakeOff)) {
      if (checked?.sid !== sid) {
        await $.store.set(OFF_MARK + sid, true) // a /clear: the choice follows the session
        checked = { sid, isOff: true }
      }
      return
    }
    if (checked?.sid !== sid) checked = { sid, isOff: (await $.store.get(OFF_MARK + sid)) === true }
    if (checked.isOff) {
      await update($, wakeOff, () => true)
      return
    }
    const now = await limitsClock($) // the clock is asked only when the wake is about to be armed
    if (now === null) return
    let isArmed = false
    await update($, wake, w => {
      isArmed = w === null // a retried update (the state moved in between) decides again
      return w ?? { nextAt: now + WAKE_MS, minute: FULL_MINUTES }
    })
    if (isArmed && !isOnTold) {
      isOnTold = true // once per process: a /clear or a resume arms it again without a new message
      const text = await sendingText($).catch((): null => null)
      say($, wakeOnNote(text)) // 1.13.2: told when it turns itself on; 1.18.0: with what the stored list sends
    }
  } catch {
    // a refused id, store or state call: nothing is armed; the next tick tries again
  }
}

// What a wake of this session sends now (the joined active prompts; undefined: every prompt is paused). Rejects when the list cannot be read.
async function sendingText($: EngineInterface): Promise<string | undefined> {
  return (await readWakeText($, await $.session.id(), WAKE_TEXT)).text
}

/** A prompt of the person or a finished main-loop turn: an armed wake counts its hour from now. Never rejects. */
export async function noteWakeActivity($: EngineInterface): Promise<void> {
  activityGen += 1 // a wake that was claimed and is still reading its prompts sees it and sends nothing
  try {
    if ((await read($, wake)) === null) return
    const now = await limitsClock($)
    if (now === null) return
    await update($, wake, w => (w === null ? null : { nextAt: now + WAKE_MS, minute: FULL_MINUTES }))
  } catch {
    // a refused clock or state call: the wake keeps its due time
  }
}

/** At a session end (a `/clear` and a resume end the session too): the wake is off; the person's choice (`wakeOff`) stays only for a `/clear` (an in-process resume of another session reads that session's own mark). Never rejects. */
export async function clearWake($: EngineInterface, reason = 'clear'): Promise<void> {
  checked = undefined // the next session id is checked again
  forgetSentTexts() // 1.18.0: the sent texts are read again for the next session id
  isBusy = false
  if (reason !== 'clear') await update($, wakeOff, () => false).catch(() => undefined)
  try {
    await update($, wake, () => null)
  } catch {
    // a refused write: the wake stays; the next session's press turns it off
  }
}

let isTicking = false // this scope's one tick at the wake: a second tick that starts while one is claiming does nothing
let blockedTicks = 0 // ticks turned away by the guard since it was taken; WAKE_GUARD_TICKS of them: the holder is lost
let tickId = 0 // the newest tick that took the guard: an older, lost one does not release it
let flight: { since: number; sid?: string; text?: string } | undefined // the last wake prompt has not settled: the engine holds it until its turn starts

// One wake prompt. `$.prompt.submit` settles when its turn starts (the engine runs a plugin's prompt once the session is idle), so
// the marker stays set while a long turn runs, and a due time in that time sends nothing new (it says so in a toast). A prompt the
// person removed from the queue never settles: a marker older than WAKE_LOST_MS counts as lost. A drop or a rejection toasts the
// reason; the wake stays on and the next due time sends again.
function send($: EngineInterface, now: number, sid: string, gen: number): void {
  const mine: { since: number; sid?: string; text?: string } = { since: now }
  flight = mine
  void (async () => {
    let text: string | undefined
    let isAccepted = false
    try {
      const got = await readWakeText($, sid, WAKE_TEXT)
      text = got.text // 1.18.0: every active prompt, ONE message; read from the store at the send (1.20.0: and the global ones)
      if (text === undefined) return // every prompt is paused: a wake sends nothing (the list says so)
      // the read took time: a wake of an ended session, or one turned off meanwhile, sends nothing (the session id captured at the claim)
      if ((await $.session.id()) !== sid || (await read($, wake)) === null || gen !== activityGen) {
        text = undefined
        return
      }
      if (got.isGlobalRefused) say($, GLOBAL_SKIPPED_NOTE) // 1.20.0: the session's own prompts were sent; the global ones could not be read
      mine.sid = sid
      mine.text = text
      markWakeInFlight(sid, text) // the transcript line may be there while the hook waits; stored only once the prompt is accepted
      const refusal = submitRefusal(await $.prompt.submit({ text, asUser: true }))
      isAccepted = refusal === undefined
      say($, refusal === undefined ? wakeSentNote(text) : `wake: ${refusal}`)
    } catch (error) {
      say($, `wake: ${reasonLine(error)}`)
    } finally {
      if (text !== undefined) await settleWakeSent($, sid, text, isAccepted)
      if (flight === mine) flight = undefined
    }
  })()
}

/**
 * The 2 s tick for the wake; never rejects. Off costs one state read. On: writes the minutes left when they changed (the label counts
 * down on time), and at the due time CLAIMS the fire with one `update` that moves `nextAt` to now + 2 h; it sends only when this call made that
 * change, so two overlapping ticks, a press off in between or a reload never send twice, and a sleep over several due times sends once.
 */
export async function wakeTick($: EngineInterface): Promise<void> {
  if (isTicking) {
    blockedTicks += 1
    if (blockedTicks < WAKE_GUARD_TICKS) return
  } // a tick that holds the guard for 30 more ticks is lost (a stuck state call): this one goes on
  isTicking = true // before the first await
  blockedTicks = 0
  tickId += 1
  const mine = tickId
  try {
    const w = (await read($, wake)) ?? null
    if (w === null) {
      await armByDefault($) // 1.12.0: on by default
      return
    }
    const now = await limitsClock($)
    if (now === null) return
    const left = Math.floor((w.nextAt - now) / MINUTE_MS) // the minutes the label says: it turns when this does
    if (now < w.nextAt || isBusy) {
      if (now >= w.nextAt) return // a turn runs: the wake waits for its end (which counts the hour again)
      if (left !== w.minute) await update($, wake, cur => (cur === null ? null : { ...cur, minute: left }))
      return
    }
    const gen = activityGen // the quiet this claim is made in: activity before the submit ends it
    const claim = { isMine: false }
    await update($, wake, cur => {
      claim.isMine = cur !== null && now >= cur.nextAt // set again on a version miss
      return cur !== null && claim.isMine ? { nextAt: now + WAKE_MS, minute: FULL_MINUTES } : cur
    })
    if (!claim.isMine) return
    if (flight !== undefined && now - flight.since < WAKE_LOST_MS) say($, SKIP_TOAST)
    else {
      if (flight?.sid !== undefined && flight.text !== undefined) dropWakeInFlight(flight.sid, flight.text) // declared lost: the engine may never run it
      send($, now, await $.session.id(), gen) // the session the wake was claimed in
    }
  } catch {
    // a refused state call or clock: the next tick tries again
  } finally {
    if (tickId === mine) isTicking = false
  }
}
