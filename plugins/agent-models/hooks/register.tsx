import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { Account, AgentRow, AskedQuestion, KeysView, LimitsView, Login, PendingQuestion, Pin, Tasks, Viewer, Wake, WakeList, OtherNotes } from '../types'
import {
  accountLabel, ACTIVE, BUTTON_COLOR, capNote, clampIndex, CLOSE_COLOR, closeViewer, currentAccount, currentPrompts, currentViewer,
  isAccountFresh, isAccountReading, isLoginPending, LOG_NOTE, LOGIN_CEILING_MS, LOGIN_COLOR, movePage, nowOrZero, openViewer, readAccount,
  readAccountOnDraw, reasonLine, refusalNote, retryAccount, settledLogin, textRows, toRow, VIEWER_NOTE, viewerFixedRows,
} from './prompts'
import { accountButton, currentLimits, emailOf, isLimitsShown, limitsClock, limitsRow, limitsText, tickLimits, watchLimitsMinute } from './limits'
import { clearTasks, closeTasks, currentTasks, loadTasks, loadTasksOnDraw, settleTasks, taskButtonLabel, tasksButton, tasksView } from './tasks'
import { clearOthers, currentOthers, openedOthers, othersView } from './tasks-others'
import { accountRowCells, answerList, clearAnswerList, closeAnswerList, currentAnswerListOpen, isAnswerShown, tickAnswer, toggleAnswerList } from './answer'
import { clearMessagesMenu, closeMessagesMenu, currentMenuOpen, itemsRowCells, messagesButton, messagesMenu } from './messages-menu'
import { clearAsked, currentPending, currentRecent, noteSubmit, refreshRecent, submitSize } from './asked'
import { clearPins, currentPins, pinnedRow } from './pins'
import { tellUpdate } from './notes'
import { autoRow, autoTick, clearLimitStop, isLimitStopSignal, limitStop, markProcessStart, noteToolUse, scanLimit, isWatchedTool, noteStop, noteToolCall, noteTurnEnd, noteTurnStart, setAutoInteractive } from './auto-restart'
import { reloginUi } from './relogin'
import { forgetSharedCheck, syncFolder } from './keys-store'
import { isWindows, powershellPath, ps51Env } from './platform'
import { closeRestartList, currentRestart, detectStarter, restartButton, restartLabel, restartList, restartRc, restartTick, setRestartBusy, setRestartInteractive, toggleRestartList } from './restart'
import { clearWake, currentWake, noteWakeActivity, setWakeBusy, setWakeInteractive, wakeLabel, wakeTick } from './wake'
import { clearWakeList, closeWakeList, currentWakeList, loadWakeListOnDraw, settleWakeList, tickWakeList, wakeButton, wakeListView } from './wake-list'
import { isModelRequest } from './keys-rules'
import { currentKeys, endKeysSession, GUARD, isGuardedCall, keysFetch, noteKeysTurn, keysTick, sawEngineRequest, setKeysInteractive, startKeysTurn, noteModelAnswer, lastModelAnswer } from './keys'
import { closeKeysList, coloredReading, isKeyClockShown, keyAccountText, keysButton, keysList, readingParts, refreshKeys, shownReading } from './keys-list'

const models = atom({ plugin: 'agent-models', key: 'models' } as const, {} as Record<string, string>)
const rows = atom({ plugin: 'agent-models', key: 'rows' } as const, [] as AgentRow[])
const login = atom({ plugin: 'agent-models', key: 'login' } as const, {} as Login)
const REFRESH_MS = 2000
const MAX_MODELS = 200
const TASKS_END_MARGIN_MS = 500 // of the session end's one short bound, kept for the clears and the end step after the queue wait

// Never rejects: a failure anywhere in the body (the list, a state read, a state write) leaves the rows as they
// were and the next tick tries again. The timer and a spawn both call it without anyone to handle a rejection.
const refresh = async ($: EngineInterface): Promise<void> => {
  try {
    const agents = await $.agent.list()
    const known = await read($, models)
    const next = agents.filter(a => ACTIVE.has(a.status)).map(a => toRow(a, known))
    const before = await read($, rows)
    if (JSON.stringify(before) !== JSON.stringify(next)) {
      await update($, rows, () => next)
    }
  } catch {
    // the session is not bound yet, or a state call was refused; the next tick tries again
  }
}

// The 2 s timer's work: the agent rows, the limits line (its minute, a passed reset's fetch), the account retry (an unread or
// stale unknown account is read again without a draw or a turn), the wake (hooks/wake.tsx), the transcript file's look (hooks/asked.ts)
// and the tasks list's session (hooks/tasks.tsx: the store is read only when the session id is not the loaded one). Each never rejects.
const tick = async ($: EngineInterface): Promise<void> => {
  const isKeyClock = await isKeyClockShown($)
  await Promise.all([refresh($), tickLimits($, isKeyClock), retryAccount($), wakeTick($), tickWakeList($), tickAnswer($), loadTasks($), restartTick($).then(check => autoTick($, check)), keysTick($)]) // 1.14.0: the shared key lease // 1.13.3: the auto restart after the minute check
}

// Reads when the last read is 60 s old; also repairs a login left pending past its ceiling.
const refreshAccountIfStale = async ($: EngineInterface): Promise<void> => {
  try {
    const now = await nowOrZero($)
    const stuck = await read($, login)
    if (stuck.startedAt !== undefined && !isLoginPending(stuck, now)) {
      await update($, login, l => settledLogin(l))
    }
    if (!isAccountFresh(await currentAccount($), now)) {
      await readAccount($)
    }
  } catch {
    // the next turn tries again
  }
}

// This module's one live login attempt. A hot reload drops it while `login.startedAt` stays in state: a stale pending.
let live: { id: number; timer?: Timer } | undefined
const endLive = (id: number): void => {
  if (live?.id === id) {
    live.timer?.cancel()
    live = undefined
  }
}

// Ends attempt `id`; one read per settle. An attempt that is not the state's pending one (an older one, or already
// settled) changes no state; a command that RESOLVES late still reads once (the login may have finished), but the
// ceiling and a rejection never read late. Only the attempt's own live record and timer are ended, never a newer one's.
const settleLogin = async ($: EngineInterface, id: number, reason?: string, isCeiling = false): Promise<void> => {
  try {
    endLive(id)
    const current = await read($, login)
    if (current.attempt !== id || current.startedAt === undefined) {
      if (reason === undefined && !isCeiling) {
        await readAccount($)
      }
      return
    }
    await update($, login, l => settledLogin(l, reason))
    await readAccount($)
  } catch {
    // the state is refused; a later turn repairs a stuck login (refreshAccountIfStale)
  }
}

// The press: the built-in /login does everything; its result is discarded unread. Never awaits the login itself.
// `isStarting` (set before the first await) makes two presses that begin together run /login once. Pending in state
// with no live attempt here is a reload's leftover: it is replaced, never waited for.
let isStarting = false
const startLogin = async ($: EngineInterface): Promise<void> => {
  if (isStarting) {
    return
  }
  isStarting = true
  const mine: { id: number; timer?: Timer } = { id: 0 }
  try {
    const now = await $.clock.now()
    const current = await read($, login)
    if (live !== undefined && isLoginPending(current, now)) {
      return
    }
    live?.timer?.cancel() // a previous attempt's timer, if one is left
    mine.id = (current.attempt ?? 0) + 1
    live = mine
    await update($, login, () => ({ attempt: mine.id, startedAt: now })) // also clears the last refusal
    $.command.run({ command: 'login' }).then(
      () => settleLogin($, mine.id),
      (error: unknown) => settleLogin($, mine.id, reasonLine(error)),
    )
    mine.timer = $.clock.after(LOGIN_CEILING_MS, () => void settleLogin($, mine.id, undefined, true))
  } catch (error) {
    endLive(mine.id)
    await update($, login, l => settledLogin(l, reasonLine(error))).catch(() => undefined)
  } finally {
    isStarting = false
  }
}

type RenderEvent = Parameters<EngineInterface['ui']['resolve']>[0]

const agentRows = ($: EngineInterface, list: readonly AgentRow[], e: RenderEvent) => {
  const { Box, Text } = $.ui.resolve(e)
  return list.map(r => (
    <Box key={r.id}>
      <Text dimColor>{r.status === 'running' ? '● ' : '○ '}</Text>
      <Text wrap="truncate-end">{r.label}</Text>
      <Text dimColor> · {r.type} · </Text>
      <Text color="cyan">{r.model}</Text>
    </Box>
  ))
}

// The openers (the message viewer, the tasks view, the answer list, the `login ▾` list, 1.13.1 the `restart ▾` list, 1.18.0 the `wake ▾` list, 1.19.0 the `messages ▾` menu) close
// the others: never open together. Each closer runs ALL its closes, whatever one of them does (a refused write of one view's state must not leave the other
// open); none rejects.
const settled = (closes: readonly Promise<unknown>[]): Promise<void> => Promise.allSettled(closes).then(() => undefined)
async function closeForViewer($: EngineInterface): Promise<void> {
  await settled([closeMessagesMenu($), closeTasks($), closeAnswerList($), closeKeysList($), closeRestartList($), closeWakeList($)])
}
async function closeForTasks($: EngineInterface): Promise<void> {
  await settled([closeMessagesMenu($), closeViewer($), closeAnswerList($), closeKeysList($), closeRestartList($), closeWakeList($)])
}
async function closeForList($: EngineInterface): Promise<void> {
  await settled([closeMessagesMenu($), closeViewer($), closeTasks($), closeKeysList($), closeRestartList($), closeWakeList($)])
}
async function closeForKeys($: EngineInterface): Promise<void> {
  await settled([closeMessagesMenu($), closeViewer($), closeTasks($), closeAnswerList($), closeRestartList($), closeWakeList($)])
}
async function closeForRestart($: EngineInterface): Promise<void> {
  await settled([closeMessagesMenu($), closeViewer($), closeTasks($), closeAnswerList($), closeKeysList($), closeWakeList($)])
}
async function closeForWake($: EngineInterface): Promise<void> {
  await settled([closeMessagesMenu($), closeViewer($), closeTasks($), closeAnswerList($), closeKeysList($), closeRestartList($)])
}
// 1.19.0: the `messages ▾` menu opens: every other view is closed (the viewer and the answer list open only from the menu's items).
async function closeForMenu($: EngineInterface): Promise<void> {
  await settled([closeViewer($), closeTasks($), closeAnswerList($), closeKeysList($), closeRestartList($), closeWakeList($)])
}
// The menu's items: the menu flag clears at once (also when the viewer's read is still running), then the view opens as its own button did;
// the items stay drawn while either view is open (1.19.2), so a press on the other item switches. A press on `from the end` while its
// list is open keeps it (the list's open is a toggle).
async function pressFromStart($: EngineInterface): Promise<void> {
  await closeMessagesMenu($)
  await openViewer($, () => closeForViewer($))
}
async function pressFromEnd($: EngineInterface): Promise<void> {
  const isOpen = await currentAnswerListOpen($).then(v => v, () => undefined) // read first: a refused read leaves the menu and the views as they are
  if (isOpen !== false) return // open: the press keeps it; refused: nothing changes (the list's open is a toggle), the next press tries again
  await closeMessagesMenu($)
  await toggleAnswerList($, () => closeForList($))
}

// /keys-sync: the vault's keys into ~/.config/claude-tokens/keys.json (bin/claude-keys-sync.sh). Its output names labels only.
const SYNC_TIMEOUT_MS = 30_000
async function runKeysSync($: EngineInterface): Promise<string> {
  try {
    const folder = await syncFolder($) // 1.14.0: the folder in use, or the set-up shared one before its first keys file (group-readable)
    const isWin = await isWindows($) // 1.15.0: Windows runs the PowerShell port (never a `bash.exe`: on PATH it is WSL's)
    const out: Record<string, string> = { CLAUDE_KEYS_OUT: folder.kind === 'shared' ? (isWin ? folder.dir.replace(/\//g, '\\') : folder.dir) : '' } // empty: the personal folder, never one the environment brought
    const env = { ...(await $.process.hookEnv()), ...(isWin ? await ps51Env($) : {}), ...out }
    const r = isWin
      ? await $.process.run([await powershellPath($), '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', `${$.plugin.root}\\bin\\claude-keys-sync.ps1`], { timeoutMs: SYNC_TIMEOUT_MS, env })
      : await $.process.run(['bash', `${$.plugin.root}/bin/claude-keys-sync.sh`], { timeoutMs: SYNC_TIMEOUT_MS, env })
    await refreshKeys($)
    if (r.exitCode === 0) forgetSharedCheck() // 1.14.0: a first shared keys file makes the folder usable now
    return r.exitCode === 0 ? r.stdout.trim() : `keys-sync failed: ${reasonLine(r.stderr)}`
  } catch (error) {
    return `keys-sync failed: ${reasonLine(error)}`
  }
}

// 1.19.0: the one `messages ▾` button; `isOpen`: the menu, the viewer or the answer list is open (then `▴`, and a press closes them).
const openButton = ($: EngineInterface, e: RenderEvent, isOpen: boolean, isListShown: boolean) => messagesButton($, e, isOpen, isListShown, () => closeForMenu($))

// The viewer's line under the agent rows when there is nothing to page through (the `messages ▴` button of the account row closes it).
const statusRow = ($: EngineInterface, e: RenderEvent, view: Viewer) => {
  const { Box, Text } = $.ui.resolve(e)
  return (
    <Box>
      {view.isLoading ? (
        <Text dimColor> Loading messages…</Text>
      ) : view.isFailed ? (
        <Text color="red"> Could not read this session&apos;s messages.</Text>
      ) : (
        <Text dimColor> No messages yet</Text>
      )}
    </Box>
  )
}

// First and Prev are dim on the first message, Next and Last on the last (all four when there is one).
const pageButtons = ($: EngineInterface, e: RenderEvent, index: number, n: number) => {
  const { Box, Button, Text } = $.ui.resolve(e)
  const atStart = index === 0
  const atEnd = index === n - 1
  return (
    <Box>
      <Button key="first" label="⏮ First" dimColor={atStart} onPress={() => void movePage($, () => 0)} />
      <Button key="prev" label="◀ Prev" dimColor={atStart} onPress={() => void movePage($, i => i - 1)} />
      <Button key="next" label="Next ▶" dimColor={atEnd} onPress={() => void movePage($, i => i + 1)} />
      <Button key="last" label="Last ⏭" dimColor={atEnd} onPress={() => void movePage($, (_, n) => n - 1)} />
      <Button key="close" label="Close" role="dismiss" onPress={() => void closeViewer($)}>
        <Text color={CLOSE_COLOR}>Close</Text>
      </Button>
    </Box>
  )
}

type Page = {
  view: Viewer
  texts: readonly string[]
  agentCount: number
  props: { maxRows: number; bodyColumns: number }
  account: Account
  login: Login
  isLoginPending: boolean
  tasks: Tasks
  limits: LimitsView
  limitsNow: number | null // the draw's clock read for the open limits line; null when none was asked or it was refused
  questions: readonly AskedQuestion[] // the last answer list's questions of the transcript file, newest first
  pendingQuestions: readonly PendingQuestion[] // the questions the file does not hold yet: drawn before them
  pins: readonly Pin[] // the rows after them
  isAnswerListOpen: boolean
  isMenuOpen: boolean // 1.19.0: the `messages ▾` menu
  hasAnswerButton: boolean // false on the terminal's main screen, where no transcript scroll works
  wakeLabel: string // the wake button's label of this draw (the viewer counts what is drawn)
  isWakeOn: boolean
  wake: Wake // 1.18.0: the wake list's next-time line
  wakeNow: number | null // the draw's clock read; null: none asked or refused
  wakeList: WakeList // 1.18.0: the `wake ▾` list
  others: OtherNotes // the notes of other sessions, under the open tasks list
  restart: Awaited<ReturnType<typeof currentRestart>> // 1.13.0: the starter's run and the button's mark
  restartRc: string // 1.13.1: the rc file the set-up row names
  keys: KeysView // the `login ▾` list and this session's key (1.11.0)
  keysNow: number | null // the draw's clock read for the key rows' reset times (1.11.1); null when none was asked or it was refused
}

// The prompt is drawn whole; the band scrolls a taller tree itself, so the header only says so.
const pageRows = ($: EngineInterface, e: RenderEvent, page: Page) => {
  const { Box, Text } = $.ui.resolve(e)
  const { view, texts, agentCount, props } = page
  const index = clampIndex(view.index, texts.length)
  const prompt = texts[index] ?? ''
  const note = view.isFromLog ? LOG_NOTE : VIEWER_NOTE
  const { text, isKnown } = accountLabel(page.account)
  const keyText = keyAccountText(page.keys)
  const accountCells = accountRowCells({ account: keyText ?? text, isKnown: keyText === undefined && isKnown, isLoginPending: page.isLoginPending, tasks: taskButtonLabel(page.tasks), wake: page.wakeLabel, restart: restartLabel(page.restart.view, page.restart.run) }) // 1.15.0: auto is a row of the restart ▾ list
  // the key line as drawn (1.11.1: the limits line's parts), so the viewer counts the rows it wraps to
  const limitsLine = keyText === undefined ? limitsText(page.limits, emailOf(page.account), page.limitsNow) : readingParts(shownReading(page.keys), page.keysNow).map(p => p.text).join('')
  const itemsCells = itemsRowCells(page.hasAnswerButton, 'start') // 1.19.2: the items row is drawn above the open viewer, `from the start` marked
  const fixed = viewerFixedRows(props.bodyColumns, view.isCapped, page.login.reason, limitsLine, note, accountCells, itemsCells)
  const used = agentCount + fixed + textRows(prompt, props.bodyColumns)
  const more = used > props.maxRows ? ' (scroll for more)' : ''
  return (
    <Box flexDirection="column">
      <Text bold color={BUTTON_COLOR}>{`Message ${index + 1} / ${texts.length}${more}`}</Text>
      {pageButtons($, e, index, texts.length)}
      <Text dimColor>{note}</Text>
      {view.isCapped && <Text dimColor>{capNote}</Text>}
      <Text wrap="wrap">{prompt}</Text>
    </Box>
  )
}

// The account row: [ messages ▾ ]  <account>  [ login ]  [ tasks (n) ]  [ wake 1h ]  [ restart ▾ ] (`lead` is the messages button: ▴ while its
// menu, the viewer or the answer list is open). 1.19.0: its menu (hooks/messages-menu.tsx) opens under the row with `from the start` (the viewer) and
// `from the end` (hooks/answer.tsx: the last three questions, then the pins, under the row); `from the end` is dim with its reason on the terminal's
// main screen, where no transcript scroll works. The signed-in <account> is a button: a press opens the limits line under the row (its numbers coloured by what is left,
// with a red Close beside it). Then the last login refusal, and the tasks view or the list (never drawn beside the viewer: each
// opener closes the other two).
const accountRow = ($: EngineInterface, e: RenderEvent, page: Page, lead: ReturnType<typeof openButton>) => {
  const { Box, Button, Text } = $.ui.resolve(e)
  const { text, isKnown } = accountLabel(page.account) // the whole email: the band wraps, it never cuts
  const keyText = keyAccountText(page.keys) // a session on a long-lived key shows the key and its account, not the base login's email
  return (
    <Box flexDirection="column">
      <Box>
        {lead}
        <Text>{'  '}</Text>
        {keyText !== undefined ? <Text color={LOGIN_COLOR}>{keyText}</Text> : isKnown ? accountButton($, e, text) : <Text dimColor>{text}</Text>}
        <Text>{'  '}</Text>
        {keysButton($, e, page.isLoginPending, () => closeForKeys($))}
        {page.isLoginPending && <Text dimColor>{' logging in…'}</Text>}
        <Text>{'  '}</Text>
        {tasksButton($, e, page.tasks, () => closeForTasks($), () => openedOthers($))}
        <Text>{'  '}</Text>
        {wakeButton($, e, page.wakeLabel, page.isWakeOn, () => closeForWake($))}
        <Text>{'  '}</Text>
        {restartButton($, e, page.restart.run, page.restart.view, () => closeForRestart($))}
      </Box>
      {keyText === undefined ? limitsRow($, e, page.limits, emailOf(page.account), page.limitsNow) : coloredReading($, e, shownReading(page.keys), page.keysNow)}
      {page.login.reason !== undefined && <Text dimColor>{refusalNote(page.login.reason)}</Text>}
      {itemsRow($, e, page)}
      {page.tasks.isOpen && !page.view.isOpen ? tasksView($, e, page.tasks) : null}
      {page.tasks.isOpen && !page.view.isOpen ? othersView($, e, page.others, page.tasks.key) : null}
      {page.wakeList.isOpen && !page.view.isOpen ? wakeListView($, e, page.wakeList, page.wake, page.wakeNow) : null}
      {page.hasAnswerButton && page.isAnswerListOpen && !page.view.isOpen ? answerList($, e, page.questions, page.pendingQuestions, page.pins) : null}
      {page.keys.isOpen && !page.view.isOpen ? keysList($, e, page.keys, () => startLogin($), page.keysNow, reloginUi($, page.restart.run)) : null}
      {page.restart.view.isOpen === true && !page.view.isOpen ? restartList($, e, page.restartRc, page.restart.run, page.restart.run === null ? null : autoRow($, e, page.restart.view.auto)) : null}
    </Box>
  )
}

// 1.19.2: the items of `messages ▾` while the menu, the viewer or the list is open, the open view's item marked.
const itemsRow = ($: EngineInterface, e: RenderEvent, page: Page) => {
  const isList = page.hasAnswerButton && page.isAnswerListOpen
  if (!page.isMenuOpen && !page.view.isOpen && !isList) return null
  const open = page.view.isOpen ? 'start' : isList ? 'end' : undefined
  return messagesMenu($, e, page.hasAnswerButton, open, () => void pressFromStart($), () => void pressFromEnd($))
}

const viewerRows = ($: EngineInterface, e: RenderEvent, page: Page) => {
  const lead = openButton($, e, page.isMenuOpen || page.view.isOpen || (page.hasAnswerButton && page.isAnswerListOpen), page.hasAnswerButton)
  if (!page.view.isOpen) {
    return accountRow($, e, page, lead)
  }
  const { Box, Text } = $.ui.resolve(e)
  const isStatus = page.view.isLoading || page.view.isFailed || page.texts.length === 0
  return (
    <Box flexDirection="column">
      {accountRow($, e, page, lead)}
      {isStatus ? statusRow($, e, page.view) : pageRows($, e, page)}
      {isStatus && page.view.isFromLog && !page.view.isLoading ? <Text dimColor>{LOG_NOTE}</Text> : null}
    </Box>
  )
}

export const register: Register = on => {
  let ticking: Timer | undefined // the refresh timer the session start made; a reload starts a fresh scope
  // The timer a draw made when no session start had (a resume). Only `$.state.set` is documented as refused while drawing, so a draw's
  // `clock.every` may be refused (a Timer that never fires): the session start then replaces it instead of trusting it.
  let drawTicking: Timer | undefined
  // The newest hook's refresh. The engine refuses a module that assigns `$` itself, and lets it be passed only to
  // a function declared at the top of the file, so the timer holds this thunk, which refreshes with the `$` of the
  // newest hook that ran, never the `$` of the hook that started the timer.
  let refreshNow: (() => Promise<void>) | undefined

  on('session.start', async ($, e, next) => {
    refreshNow = () => tick($)
    setWakeInteractive(e.isInteractive) // 1.12.0: a `-p` run never arms the wake by default
    setKeysInteractive(e.isInteractive) // nor gets the default auto
    setRestartInteractive(e.isInteractive) // 1.13.0: nor a restart button that acts
    setAutoInteractive(e.isInteractive) // 1.13.3: nor an automatic restart
    void $.clock.now().then(markProcessStart, () => undefined) // 1.16.0: a relogin-all request older than this process is never acted on
    void detectStarter($) // 1.13.0: started by claude-run? (the variables leave this process either way)
    void tellUpdate($, e.isInteractive) // 1.13.2: a new version is told once
    const result = await next(e)
    if (ticking === undefined) {
      drawTicking?.cancel()
      drawTicking = undefined
      ticking = $.clock.every(REFRESH_MS, () => {
        void refreshNow?.().catch(() => undefined)
      })
    }
    if (!isAccountReading()) {
      void readAccount($) // not awaited: the session starts as fast as before; a read already running (the draw's) is not queued twice
    }
    void refreshRecent($) // not awaited either: the questions of the transcript file (a resume, a reload)
    void loadTasks($) // the session's notes from the store (hooks/tasks.tsx); never rejects
    void refreshKeys($) // this session's key mode (a resume comes back in it)
    void $.command.register({ name: 'keys-sync', description: 'agent-models: copy the long-lived Claude keys from the vault into ~/.config/claude-tokens/keys.json' }).catch(() => undefined)
    return result
  })

  // 1.11.0: the long-lived keys. A model request of the engine goes out with this session's key (hooks/keys.tsx); a normal session's
  // requests and every other request pass untouched. The failure rule is keysFetch's own: refuse before a keyed send, never after.
  on('http.fetch', ($, e, next) => {
    if (next.origin?.plugin !== 'engine') return next(e)
    if (isModelRequest(e.url)) void sawEngineRequest($) // 1.11.1: this turn saw a model request (the organization's guard did not hide it)
    if (!isModelRequest(e.url)) return keysFetch($, e, next as unknown as (x: unknown) => Promise<unknown>) as ReturnType<typeof next>
    return keysFetch($, e, next as unknown as (x: unknown) => Promise<unknown>).then(r => {
      noteModelAnswer(r) // 1.15.1: a later rate_limit stop knows whether the keys' own 429 caused it
      return r
    }) as ReturnType<typeof next>
  })

  // The model's tools never read the keys folder (the tokens and the vault's key).
  // 1.13.3: while auto is on with the starter, after a Bash or Monitor call the children it left running are noted (a background
  // command holds the auto restart); the call itself is never changed, and with auto off nothing is added.
  on('tool.call', async ($, e, next) => {
    if (isGuardedCall(e.tool, e)) return { deny: GUARD }
    const calledAt = await $.clock.now().catch(() => 0)
    noteToolUse(e.tool, e, calledAt) // 1.15.1: a tool that may leave background work the engine lists only at its next Stop; 1.15.2: the own record
    if (!isWatchedTool(e.tool)) return next(e)
    const startedAt = await $.clock.now().catch(() => undefined)
    const result = await next(e)
    if (startedAt !== undefined) void noteToolCall($, startedAt)
    return result
  })

  // 1.13.3: the engine's own list of the session's background work and crons, for the auto restart (the main loop's Stop only:
  // a finished background job wakes the session, so its turn ends with a new list).
  on('classic.Stop', async ($, e, next) => {
    void noteStop($, e)
    return next(e)
  })
  // 1.15.1 (the owner): Claude's own 5-hour limit of the normal login ends a main turn that sent no model request: restart on a key
  on('classic.StopFailure', async ($, e, next) => {
    if (isLimitStopSignal(e.error, lastModelAnswer(), `${e.error_details ?? ''} ${e.last_assistant_message ?? ''}`)) void limitStop($)
    return next(e)
  })

  on('command.run', { command: 'keys-sync' }, async $ => ({ text: await runKeysSync($) }))

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined) {
      if (e.reason === 'answer') clearLimitStop() // 1.15.1: the API answered: no limit stop waits
      else {
        void limitStop($, true) // 1.15.1: a limit stop that waited for this turn's end goes now (only when one waits)
        void scanLimit($) // 1.15.2: the transcript says whether Claude's usage limit ended it (the guard may skip StopFailure)
      }
      void noteKeysTurn($, e) // 1.11.1: an answered turn with no engine request seen: the organization's guard hides them
      setWakeBusy(false)
      setRestartBusy(false)
      void $.clock.now().then(noteTurnEnd, () => undefined) // 1.13.3: the auto restart's quiet counts from here
      void noteWakeActivity($) // 1.12.0: the wake's hour counts from the last finished turn
      void refreshAccountIfStale($) // a subagent's end never reads
      void refreshRecent($, { isTurnEnd: true }) // a question typed during this turn is in the file now; the pending entries that did not settle count a turn
    }
    return result
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      startKeysTurn(e.turnId) // 1.11.1, before the turn's first request: the guard check counts them
      setWakeBusy(true) // 1.12.0: a running turn is not quiet
      setRestartBusy(true) // 1.13.0: a restart waits for the turn's end
      void noteTurnStart($) // 1.13.3: this turn's background work is known at its Stop
    }
    const result = await next(e)
    if (e.agentId === undefined) {
      void refreshRecent($) // the queued question's own turn begins: its line is in the file now
    }
    return result
  })

  on('session.end', async ($, e, next) => {
    // The tasks copy is cleared first and at once (queued changes keep their own key); the queue is waited for beside the other
    // clears, leaving a margin of the one short exit bound for the end step.
    await clearTasks($, e.sessionId) // the ended id is not loaded again until the engine has moved on
    const wait = Math.min(next.budget.remainingMs, next.budget.ms) - TASKS_END_MARGIN_MS
    await clearWakeList($) // 1.18.0: the wake list's copy goes with the tasks'
    await Promise.all([clearAsked($), clearOthers($, wait), clearPins($), clearAnswerList($), clearMessagesMenu($), clearWake($, e.reason), settleTasks($, wait), settleWakeList($, wait), endKeysSession($, e.sessionId, e.reason), closeKeysList($)]) // before the end step: the exit shares one short bound
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    const at = submitSize($) // the file's length BEFORE the engine stores an idle prompt's line
    const result = await next(e)
    void noteSubmit($, e, result, at) // not awaited: a slow transcript read never delays the prompt; it never rejects
    if (result.drop === undefined && (e.origin.kind === 'composer' || e.origin.kind === 'bridge')) void noteWakeActivity($) // 1.12.0: a prompt of the person
    return result
  })

  on('agent.spawn', async ($, e, next) => {
    refreshNow = () => tick($)
    const result = await next(e)
    if (!result.deny && result.agentId) {
      const id = result.agentId
      const model = result.model
      // Display only: a failure here must never fail the spawn itself.
      await update($, models, old => {
        const kept = Object.entries(old).slice(-(MAX_MODELS - 1))
        return { ...Object.fromEntries(kept), [id]: model }
      })
        .then(() => refresh($))
        .catch(() => undefined)
    }
    return result
  })

  // Claude's text answers: the pin icon under each block (hooks/pins.tsx). The draw only reads the pins.
  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => pinnedRow($, e, await next(e)))

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    refreshNow = () => tick($)
    if (ticking === undefined && drawTicking === undefined) {
      drawTicking = $.clock.every(REFRESH_MS, () => {
        void refreshNow?.().catch(() => undefined)
      }) // a session that draws without a session.start (a resume) still ticks
    }
    if (e.props.hasSurvey) {
      return next(e)
    }
    const below = await next(e) // the rest of the chain draws under our band, never instead of it
    const [list, view, acc, state, taskList, limitsView, questions, pendingQuestions, pinList, isAnswerListOpen, isMenuOpen, wake, keysNow, restart, restartRcName, wakeListNow, others] = await Promise.all([
      read($, rows),
      currentViewer($),
      currentAccount($),
      read($, login),
      currentTasks($),
      currentLimits($),
      currentRecent($),
      currentPending($),
      currentPins($),
      currentAnswerListOpen($),
      currentMenuOpen($),
      currentWake($),
      currentKeys($),
      currentRestart($),
      restartRc($),
      currentWakeList($),
      currentOthers($),
    ])
    const texts = view.isOpen ? await currentPrompts($) : [] // the prompts of a whole session are read only while they are shown
    void readAccountOnDraw($, acc) // not awaited: a draw is never delayed; it reads only an unread or a stale unknown account
    void loadWakeListOnDraw($, wakeListNow) // 1.18.0: an open list that is not read yet (a resume) is read once
    void loadTasksOnDraw($, taskList) // not awaited either: a list not read yet (a resume) is read once, without waiting for a tick
    if (restart.run === null) void detectStarter($) // 1.13.0: a resume may draw before any session start; it runs once (the variables leave)
    // The open limits line draws a time that runs down: it reads `limitsMinute`, so the tick's write of a new minute draws the band
    // again. A closed line does not. One clock read serves every need, a pending login, the shown line and an armed wake; an idle frame asks none.
    const isShown = isLimitsShown(limitsView, emailOf(acc))
    const isKeyLineShown = keysNow.isOpen || keyAccountText(keysNow) !== undefined // 1.11.1: the key rows and the key line count their resets down
    if (isShown || isKeyLineShown) await watchLimitsMinute($)
    const clock = isShown || state.startedAt !== undefined || wake !== null || isKeyLineShown ? await limitsClock($) : null // null: not asked, or refused
    const now = state.startedAt === undefined ? 0 : (clock ?? 0) // the login's check: a refused clock reads 0 (as `nowOrZero`)
    const limitsNow = isShown ? clock : null // the line's own rule: a refused clock is a dash, never a time from 0
    const page = {
      view,
      others,
      texts,
      agentCount: list.length,
      props: e.props,
      account: acc,
      login: state,
      isLoginPending: isLoginPending(state, now),
      tasks: taskList,
      limits: limitsView,
      limitsNow,
      questions,
      pendingQuestions,
      pins: pinList,
      isAnswerListOpen,
      isMenuOpen,
      hasAnswerButton: isAnswerShown(e.viewport),
      wakeLabel: wakeLabel(wake, clock, wakeListNow.isOpen), // the wake's own time runs down through its minute in state, which the tick writes
      isWakeOn: wake !== null,
      wake,
      wakeNow: clock,
      wakeList: wakeListNow,
      restart,
      restartRc: restartRcName,
      keys: keysNow,
      keysNow: isKeyLineShown ? clock : null,
    }
    const { Box } = $.ui.resolve(e)
    return (
      <Box flexDirection="column">
        {agentRows($, list, e)}
        {viewerRows($, e, page)}
        {below ? below : null}
      </Box>
    )
  })
}
