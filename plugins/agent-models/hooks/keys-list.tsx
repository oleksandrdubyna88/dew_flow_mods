// The login list (1.11.0; its own file since 1.16.0): the rows read from the store, the presses on them, and the drawing of the list, of the
// account row's key text and of the relogin buttons (research/PLAN_agent_models_1_16_0.md). keys.tsx holds the keys, the takes and the
// counts and never imports this file; the restart side hands in what the buttons need (`ReloginUi`).
// Every function that takes `$` is a function declaration.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { KeyReadingView, KeyRowState, KeyRowView, KeysFolderView, KeysView } from '../types'
import { capOf, countOf, isNormal, isOut, isSessionEntry, NORMAL, NORMAL_TARGET, readingText, ROOM_PER_KEY, STALE_MS, tokenHash } from './keys-rules'
import type { Key, KeyMode, Reading } from './keys-rules'
import { deleteSession, getManual, getSession, isFileLabel, setManual } from './keys-store'
import type { Folder } from './keys-store'
import { windowParts } from './limits'
import type { Part } from './limits'
import { BUTTON_COLOR, CLOSE_COLOR, FULL_COLOR, LOGIN_COLOR, reasonLine } from './prompts'
import {
  autoLabel, BAD_LABEL, baseExclude, folderNow, fullText, guardNote, isInUse, KEY_STORE, KEYS_SEPARATOR, liveCounts, LIST_LABEL, loadKeys, modeFor,
  NO_KEYS, NORMAL_ROW, probe, readingOf, readingView, setKeysNote, showCurrent, switchKeysFolder, takeKey, usedFolderFor,
} from './keys'

// the same state as keys.tsx's (an atom is a name: plugin and key); a file writes only the atoms it declares
const keysView = atom({ plugin: 'agent-models', key: 'keys' } as const, NO_KEYS)

/** 1.14.0: the folder row's text: the folder in use, and why the shared one is not used. */
export const folderText = (f: KeysFolderView): string =>
  f.kind === 'shared' ? `keys: shared ${f.dir}` : `keys: personal ~/${f.dir.split('/').slice(-2).join('/')}${f.sharedReason === undefined ? '' : ` (shared: ${f.sharedReason})`}`

const folderView = (f: Folder): KeysFolderView => ({ kind: f.kind, dir: f.dir, ...(f.sharedReason === undefined ? {} : { sharedReason: f.sharedReason }) })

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
    const manual = await Promise.all(file.keys.map(k => getManual($, f, k.label).catch(() => true))) // together; a flag that cannot be read keeps the key out of automatic choices: shown as on
    const stale: Key[] = []
    const rows: KeyRowView[] = []
    for (const [i, k] of file.keys.entries()) {
      const r = readingsNow[k.label]
      const hash = tokenHash(k.token)
      const out = isOut(r, now, hash)
      const isBadLabel = f.kind === 'shared' && !isFileLabel(k.label)
      if (isOpening && !out && !isBadLabel && (r === undefined || now - r.at > STALE_MS)) stale.push(k)
      const count = countOf(counts, k.label)
      const isFull = count >= cap && inUse !== k.label
      const state: KeyRowState = isBadLabel ? 'bad' : out ? 'out' : isFull ? 'full' : 'ok' // 1.17.0: out is grey, full grey-blue
      rows.push({
        label: k.label,
        account: k.account,
        text: readingText(r, now, hash),
        reading: readingView(r, now, hash),
        count: count + (inUse === k.label ? 1 : 0),
        isDim: state !== 'ok',
        state,
        isManual: manual[i] === true,
        ...(state === 'bad' ? { reason: BAD_LABEL } : state === 'out' ? { reason: readingText(r, now, hash) } : state === 'full' ? { reason: fullText(cap) } : {}),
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

/** The press on a row's `manual only`: the flag on or off for this key (no automatic choice takes a flagged key), then the list is read again. Never rejects. */
export async function toggleManual($: EngineInterface, label: string): Promise<void> {
  try {
    const f = await folderNow($)
    if (f.kind === 'shared' && !isFileLabel(label)) return await setKeysNote($, `${label}: ${BAD_LABEL}`)
    await setManual($, f, label, !(await getManual($, f, label).catch(() => true))) // an unreadable flag counts as set: the press clears it
    await refreshKeys($)
  } catch (error) {
    await setKeysNote($, `manual only: ${reasonLine(error)}`)
  }
}

async function setMode($: EngineInterface, change: (m: KeyMode) => KeyMode): Promise<void> {
  try {
    const sid = await $.session.id()
    const mode = change(await modeFor($, sid))
    await $.store.set(KEY_STORE.mode + sid, mode)
    if (isNormal(mode)) {
      await deleteSession($, await usedFolderFor($, sid), sid).catch(() => undefined)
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

/** A key row: this session uses that key from its next request (a full key is refused under the count, not only dimmed). */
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

/** Whether a key is in use in place for this session's requests (not the normal mode, requests seen, a key chosen). */
const isInPlace = (v: KeysView): boolean => v.current !== undefined && !isNormal(v.mode) && v.hidden !== true

/**
 * The account line of a session on a key: `<label> · <account>` and its reading, in place of the email. A key in use in place
 * draws that key; else a key login draws `key login · …` (1.16.2: hidden or not, as a key's token cannot read the usage endpoint);
 * else undefined (the normal limits line).
 */
export function keyAccountText(v: KeysView): string | undefined {
  if (isInPlace(v) && v.current !== undefined) return `${v.current.label}${v.current.account === '' ? '' : ` · ${v.current.account}`}`
  if (v.login !== undefined) return `key login · ${v.login.label}${v.login.account === '' ? '' : ` · ${v.login.account}`}`
  return undefined
}

/** The reading the account row draws, by the same rule as keyAccountText. */
export const shownReading = (v: KeysView): KeyReadingView | undefined => (isInPlace(v) ? v.current?.reading : v.login?.reading)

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
export function coloredReading($: EngineInterface, e: RenderEvent, r: KeyReadingView | undefined, now: number | null, isDim = false, tint?: string) {
  const { Text } = $.ui.resolve(e)
  const parts = readingParts(r, now)
  const isEmpty = r?.fiveHour === undefined && r?.week === undefined && r?.out === undefined && (r?.others ?? []).length === 0
  return <Text dimColor={(isDim && tint === undefined) || isEmpty}>{parts.map(p => (p.isValue === undefined ? p.text : <Text color={tint ?? (isDim ? undefined : p.color)}>{p.text}</Text>))}</Text> // 1.17.0: `tint` paints every value (a full key's grey-blue)
}

/** The press on the folder row: the other folder, then the list is read again. Never rejects. */
async function pressFolder($: EngineInterface): Promise<void> {
  try {
    await switchKeysFolder($)
    await refreshKeys($)
  } catch (error) {
    await update($, keysView, v => ({ ...v, note: `shared folder: ${reasonLine(error)}` })).catch(() => undefined)
  }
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

/** What every part of the list needs of the view: the guard's hiding, its note, the draw's clock, and the relogin side (none: no buttons). */
type ListCtx = { isHidden: boolean; guardText: string; now: number | null; relogin?: ReloginUi }

const mark = (on: boolean): string => (on ? '● ' : '  ')

/** The normal login row; in a session whose login is a key its `relogin` button stands before it. */
function normalRow($: EngineInterface, e: RenderEvent, v: KeysView, startLogin: () => Promise<unknown>, relogin?: ReloginUi) {
  const { Box, Button, Text } = $.ui.resolve(e)
  const isNormalNow = isNormal(v.mode)
  const label = `${mark(isNormalNow)}${NORMAL_ROW}`
  const button = (
    <Button key="keys-normal" label={label} onPress={() => void pressNormal($, isNormalNow, startLogin)}>
      <Text color={LOGIN_COLOR}>{label}</Text>
    </Button>
  )
  if (relogin?.isKeyLogin !== true) return button
  return (
    <Box key="keys-normal-row">
      {reloginButton($, e, relogin, NORMAL_TARGET)}
      <Text>{' '}</Text>
      {button}
    </Box>
  )
}

export const MANUAL_LABEL = 'manual only'

/** The `manual only` button on a key row's right: off dim, on coloured with a dot. */
function manualButton($: EngineInterface, e: RenderEvent, r: KeyRowView) {
  const { Button, Text } = $.ui.resolve(e)
  const label = `${r.isManual === true ? '● ' : ''}${MANUAL_LABEL}`
  return (
    <Button key={`manual-${r.label}`} label={label} dimColor={r.isManual !== true} onPress={() => void toggleManual($, r.label)}>
      <Text color={r.isManual === true ? BUTTON_COLOR : undefined} dimColor={r.isManual !== true}>{label}</Text>
    </Button>
  )
}

/** One key's row: its account, reading and count (grey with its reason when out or unusable, grey-blue when full), its `relogin` button before it and its `manual only` button after it. */
function keyRow($: EngineInterface, e: RenderEvent, r: KeyRowView, ctx: ListCtx) {
  const { Box, Button, Text } = $.ui.resolve(e)
  const { isHidden, guardText, now, relogin } = ctx
  const isDim = r.isDim || isHidden
  const isFullRow = r.state === 'full' && !isHidden // 1.17.0: grey-blue, not grey (a hidden row is grey as before)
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
      <Text dimColor={isDim && !isFullRow} color={isFullRow ? FULL_COLOR : undefined}>
        {head}
        {r.isProbing ? <Text dimColor>reading…</Text> : coloredReading($, e, r.reading, now, isDim && !isOutRow, isFullRow ? FULL_COLOR : undefined)}
        {tail}
      </Text>
    </Button>
  )
  return (
    <Box key={`keys-row-${r.label}`}>
      {relogin !== undefined && reloginButton($, e, relogin, r.label, r)}
      {relogin !== undefined && <Text>{' '}</Text>}
      {rowButton}
      <Text>{' '}</Text>
      {manualButton($, e, r)}
    </Box>
  )
}

/** The `auto` row. */
function autoRow($: EngineInterface, e: RenderEvent, v: KeysView, ctx: ListCtx) {
  const { Button, Text } = $.ui.resolve(e)
  const label = `${mark(v.mode.auto)}${autoLabel(v.mode.auto)}`
  return (
    <Button key="keys-auto" label={label} dimColor={ctx.isHidden} onPress={() => void toggleAuto($, ctx.guardText)}>
      <Text color={ctx.isHidden ? undefined : BUTTON_COLOR} dimColor={ctx.isHidden}>{label}</Text>
    </Button>
  )
}

/** The `relogin all idle sessions onto keys` row. */
function reloginAllRow($: EngineInterface, e: RenderEvent, relogin: ReloginUi) {
  const { Button, Text } = $.ui.resolve(e)
  return (
    <Button key="relogin-all" label={RELOGIN_ALL_LABEL} onPress={() => void relogin.pressAll()}>
      <Text color={BUTTON_COLOR}>{RELOGIN_ALL_LABEL}</Text>
    </Button>
  )
}

export function keysList($: EngineInterface, e: RenderEvent, v: KeysView, startLogin: () => Promise<unknown>, now: number | null, relogin?: ReloginUi) {
  const { Box, Text } = $.ui.resolve(e)
  const ctx: ListCtx = { isHidden: v.hidden === true, guardText: guardNote(relogin?.hasStarter === true), now, relogin }
  const isFileOk = v.fileNote === undefined // with a keys file: the separator, auto and relogin all
  return (
    <Box flexDirection="column">
      {ctx.isHidden && <Text dimColor>{ctx.guardText}</Text>}
      {v.folder !== undefined && folderRow($, e, v.folder)}
      {normalRow($, e, v, startLogin, relogin)}
      <Text key="keys-sep-1" dimColor>{KEYS_SEPARATOR}</Text>
      {v.fileNote !== undefined && <Text dimColor>{v.fileNote}</Text>}
      {v.rows.map(r => keyRow($, e, r, ctx))}
      {isFileOk && <Text key="keys-sep-2" dimColor>{KEYS_SEPARATOR}</Text>}
      {isFileOk && autoRow($, e, v, ctx)}
      {isFileOk && relogin !== undefined && reloginAllRow($, e, relogin)}
      {v.note !== undefined && <Text dimColor>{v.note}</Text>}
    </Box>
  )
}
