export type AgentRow = {
  id: string
  label: string
  type: string
  status: string
  model: string
}

export type Viewer = {
  isOpen: boolean
  index: number
  isCapped: boolean
  isFailed: boolean
  isLoading: boolean
  /** True when the list came from the session log (the whole history), false when it came from the transcript. */
  isFromLog: boolean
}

/**
 * A suffix that says why the account is unknown; drawn as `account ? (<suffix>)`. `read timed out` (1.4.0): the whole read hit its
 * 30 s ceiling; `timed out` is the status run's own timeout.
 */
export type AccountSuffix =
  | 'claude not on PATH'
  | 'timed out'
  | 'read timed out'
  | 'unreadable status'
  | 'no email reported'
  | `claude exited ${number}`

/** What the band knows of the signed-in account. `readAt`: `$.clock.now()` when that read ENDED. */
export type Account =
  | { kind: 'unread' }
  | { kind: 'unknown'; suffix: AccountSuffix | undefined; readAt: number }
  | { kind: 'signed-out'; readAt: number }
  | { kind: 'signed-in'; email: string; readAt: number }

/**
 * The login button. `attempt` counts the attempts and is never cleared (an attempt's identity); `startedAt` is set while the
 * attempt has not settled and serves only for elapsed time; `reason` is the last refusal.
 */
export type Login = { attempt?: number; startedAt?: number; reason?: string }

/** One note of the tasks list; `id` is unique in the session and never reused: the key of its row's buttons. */
export type Task = { id: number; text: string }

/**
 * What `$.store` keeps for one session's tasks list (1.10.0), under the key `tasks/<session id>`: the notes and the id the next
 * note gets. Kept also when the list is empty, so an id is never reused in the session. Only the person's own press (delete,
 * apply, to prompt) removes a note.
 */
export type StoredTasks = {
  items: Task[]
  nextId: number
  at?: number // when the list's own session changed it last (ms); absent in a list written before 1.20.2
  folder?: string // the name of that session's folder: both only tell the lists of other sessions apart
}

/** One note of another session as the row under the tasks list draws it: `key` is that session's store key, `from` its folder and age. */
export type OtherNote = Task & { key: string; from: string }
/** The notes of other sessions: `key` this session's own list they were read for, `count` all of them, `rows` the page drawn, `shown` the note drawn whole. */
export type OtherNotes = { key: string | null; isOpen: boolean; count: number; page: number; rows: OtherNote[]; shown?: string }

/**
 * The band's copy of the session's tasks list (`$.state`). Since 1.10.0 the notes live in `$.store` (StoredTasks); `items` and
 * `nextId` here are the copy loaded from the store key `key`, written only after the store took a change. `key`: a string,
 * the store key the copy belongs to; null, not loaded (a new atom, or one cleared at a session end); absent, an atom that 1.9.0
 * stored (its notes are moved to the store once). `draft` what the add field draws (the refused text, the text kept when the
 * view closes; '' after an add; typing alone writes nothing, the text typed so far lives in memory); `editing` the note whose
 * row is an edit field and the text that field draws; `note` the one dim line (a refusal), cleared by the next action (typing
 * does not clear it); `isSending` while an Apply's submit has not settled, `sendingId` the note it is sending (only Apply
 * writes either).
 */
export type Tasks = {
  isOpen: boolean
  items: Task[]
  nextId: number
  key?: string | null
  draft: string
  editing?: { id: number; draft: string }
  note?: string
  isSending: boolean
  sendingId?: number
}

/**
 * What the mod keeps of the usage answer: three "% left" numbers (0-100, whole), the server's label, the moment the 5-hour window
 * resets (1.4.0) and the moment the weekly window resets (1.5.0). NOTHING else.
 */
export type Limits = {
  fiveHour: number | null
  week: number | null
  model: { label: string; left: number } | null // the `weekly_scoped` entry named Fable; null when the answer has none
  fiveHourResetsAt: number | null // epoch ms of `five_hour.resets_at` (ISO 8601 with an offset); null when absent or not that. The text is made at draw time
  /** Epoch ms of `seven_day.resets_at`, read like `fiveHourResetsAt`. A value stored by 1.4.0 has none: read it as null (a dash). */
  weekResetsAt: number | null
}

/**
 * A question of the `last answer` list (1.9.0), read from the session's transcript file: `id` is the `uuid` of its line (what the screen
 * draws it under, so what a scroll takes), `text` the clean first line of the question, cut to 60 characters.
 */
export type AskedQuestion = { id: string; text: string }

/**
 * The list's questions (1.9.0): the newest three on the live chain of the transcript file, newest first, and `size` the file length the
 * read saw (the tick looks again only when the file is longer).
 */
export type Recent = { questions: readonly AskedQuestion[]; size: number }

/**
 * A question the person submitted that the transcript file does not hold yet (1.9.0): `text` its shown text, `from` the file's length at
 * the submit (the first question line that ends after it is this one's), `turns` the main-loop turn ends since (an entry at 2 is dropped).
 */
export type PendingQuestion = { text: string; from: number; turns: number }

/**
 * The owner's last question (1.5.0, no longer written since 1.9.0: only cleared at a session end), what the `last answer` list's first row scrolls to: `uuid` is the transcript message's id (known
 * before any press, so the press scrolls without waiting); `pending` is the text of a question submitted but not yet found in the
 * transcript (queued behind a running turn, or typed into a running turn), and `previous` is the uuid of the question before it: the
 * press goes there (it is the question being answered now) and the lookup never goes back past it; the lookup takes the newest row
 * with the same text newer than `previous`. null: no question seen yet. Absent in a state stored before 1.5.0: read it as null. A
 * `queued` field that a 1.5.0 candidate stored is ignored.
 *
 * 1.6.0: `text` (a settled question) and `previousText` (the text of `previous`, kept in a pending value) are the clean first line of
 * the question, cut to 60 characters: the first list row shows it. A value stored by 1.5.0 has neither: the row says `last question`.
 */
export type LastQuestion = { uuid: string; text?: string } | { pending: string; previous?: string; previousText?: string } | null

/**
 * A question before the last one (1.8.0), as the list shows it: `uuid` is the question's transcript row (what a scroll takes),
 * `text` the clean first line of the question, cut to 60 characters.
 */
export type EarlierQuestion = { uuid: string; text: string }

/**
 * A pin (1.6.0) on one of Claude's text answers: `id` is the `requestId` of the answer's block (one per block, stable while it
 * streams), what a transcript scroll takes; `text` the block's first content line, cut to 60 characters, what the list shows.
 */
export type Pin = { id: string; text: string }

/**
 * The limits line under the account row. `email`: the account the line was opened for (a line is drawn only while the signed-in
 * email is the same). `fetchedAt`: `$.clock.now()` when the last fetch ENDED (answer or failure). `isOpen` is written by a press
 * on the email (toggle) and by the line's Close button (only to false); neither changes `value` or `fetchedAt`.
 */
export type LimitsView = { isOpen: boolean; email?: string; fetchedAt?: number; value?: Limits; isFailed: boolean }

/**
 * The wake button (1.7.0): `nextAt` is the epoch ms of the next fire (`$.clock.now()`'s milliseconds), `minute` the whole minutes left to `nextAt` (floored) the 2 s tick last wrote: only its change matters,
 * it draws the label again at the moment the label's own minutes turn. null: off. Absent in a
 * state stored before 1.7.0: read it as null.
 */
export type Wake = { nextAt: number; minute: number } | null

/** One wake prompt of the person (1.18.0); `id` is unique in the session and never reused: the key of its row's buttons. */
export type WakePrompt = { id: number; text: string; isPaused: boolean }

/**
 * What `$.store` keeps for one session's wake prompts (1.18.0), under the key `wake/prompts/<session id>`: the person's prompts in
 * the order a wake sends them, the id the next one gets, and whether the fixed default prompt is paused. A missing or broken value
 * is the default: the default active, no prompts.
 */
export type StoredWakePrompts = { items: WakePrompt[]; nextId: number; isDefaultPaused: boolean; global?: Record<string, GlobalState> }

/** This session's own pause state of a global prompt (1.20.0): `rev` is the prompt's `onRev` when it was set; it counts only while `rev >= onRev` (no clock). */
export type GlobalState = { isPaused: boolean; rev: number }

/**
 * One global wake prompt (1.20.0): shared by every session of this OS user. `onRev` is a revision counter: 0 until `on in all sessions` is pressed,
 * then it goes up by one at each press. A session's own state (`GlobalState.rev`) counts only while `rev >= onRev`.
 */
export type GlobalPrompt = { id: number; text: string; onRev: number }

/** What `$.store` keeps under `wake/global` (1.20.0): the global prompts in the order a wake sends them and the id the next one gets. */
export type StoredGlobalPrompts = { items: GlobalPrompt[]; nextId: number }

/**
 * The band's copy of the session's wake prompts and the open `wake ▾` list (1.18.0). `key`: the store key the copy was loaded from
 * (null or absent: not loaded); `draft` what the add field draws after a refusal; `editing` the prompt whose row is an edit field;
 * `note` the one dim line (a refusal). The copy is written only after the store took a change.
 */
export type WakeList = {
  isOpen: boolean
  items: WakePrompt[]
  nextId: number
  isDefaultPaused: boolean
  key?: string | null
  draft: string
  editing?: { id: number; draft: string }
  note?: string
  /** 1.20.0: the global prompts as last read, this session's own states of them, the global prompt whose drop-down is open, and the one being edited. */
  globals: GlobalPrompt[]
  globalStates: Record<string, GlobalState>
  menu?: number
  gediting?: { id: number; draft: string }
}

/** One row of the `login ▾` list (1.11.0): a key with its reading and live session count; never its token. */
export type KeyWindow = { left: number; resetsAt?: number }
/** A key's reading as numbers (1.11.1), drawn in the limits line's colors: the two windows' `left` and resets, or an out. */
export type KeyReadingView = { fiveHour?: KeyWindow; week?: KeyWindow; others?: { name: string; left: number }[]; out?: { reason: 'rate_limit' | 'auth'; until?: number } }
/** 1.17.0: `out` used up (grey), `full` every place taken (grey-blue), `bad` a label the shared folder cannot hold (grey). */
export type KeyRowState = 'ok' | 'out' | 'full' | 'bad'
export type KeyRowView = { label: string; account: string; text: string; reading?: KeyReadingView; count: number; isDim: boolean; reason?: string; isCurrent: boolean; isProbing: boolean; cap?: number; state?: KeyRowState; isManual?: boolean } // 1.14.0: cap the n of `count/n` (3, or 6 while no key has room); 1.17.0: state the row's one state (`isDim` is `state` other than ok), isManual the `manual only` flag

/** 1.14.0: the keys folder in use (`shared`: /home/claude-keys) and why the shared one is not used. */
export type KeysFolderView = { kind: 'shared' | 'personal'; dir: string; sharedReason?: string }

/**
 * The `login ▾` list and the key line (1.11.0). `mode` is this session's choice (`pick` a key label or null, `auto` on or off;
 * both empty: the normal login); `current` the key this session uses now, with its reading; `fileNote` why there are no key
 * rows (no keys file, or it cannot be read); `note` the last refusal or switch. Written by hooks/keys.tsx only, from the shared
 * store; a draw reads it.
 */
export type KeysView = {
  isOpen: boolean
  rows: KeyRowView[]
  mode: { pick: string | null; auto: boolean }
  current?: { label: string; account: string; text: string; age: string; reading?: KeyReadingView }
  /** 1.11.1: the organization's guard hides the engine's model requests from this mod, so no key can be used in this session. */
  hidden?: boolean
  fileNote?: string
  note?: string
  /** 1.14.0: the folder row; absent before the first read. */
  folder?: KeysFolderView
  /** 1.16.0: a session logged in with a key (by the starter): its key, account and reading, for the account row while the guard hides the requests. */
  login?: { label: string; account: string; reading?: KeyReadingView }
}

/** 1.13.0: this Claude was started by the `claude-run` starter (its run id); null: not, or not known. 1.13.3: `prev` the run id of
 * the launch it follows (a restart), kept here so a hot reload keeps it. */
export type RestartRun = { run: string; prev?: string; loginKey?: string; runPid?: string; runStart?: string; asToken?: boolean } | null // 1.15.1: loginKey the key this process is logged in with (a limit restart); 1.16.0: runPid the starter's pid and runStart its start time, read once (a place on a key outlives the exit by them), asToken a login by a token of its own (claude-as)

/** 1.13.0: `needs` the button's label when a newer Claude or mod is installed; `confirmUntil` a second press within it ends running agents; 1.13.1: `isOpen` the set-up list (no starter). */
export type RestartView = { needs?: string; confirmUntil?: number; reloginConfirm?: { until: number; target: string }; isOpen?: boolean; auto?: boolean; autoFailed?: boolean } // 1.13.3: `auto` the auto button as last read from the store; `autoFailed` an exit refused in this process (no more automatic tries)

/**
 * 1.13.3: the engine's last list of background work (`classic.Stop`): its counts and time; `stopAt` the last Stop, `turnAt` the
 * last main turn's start (a turn after the last Stop has no list yet); `isUnknown` a Stop without both lists, or one that could
 * not be recorded. null: no list yet (busy).
 */
export type RestartWork = { tasks: number; crons: number; at: number; stopAt?: number; turnAt?: number; isUnknown?: boolean } | null

declare module 'claude-code' {
  interface PluginState {
    'agent-models': {
      models: Record<string, string>
      rows: AgentRow[]
      viewer: Viewer
      prompts: string[]
      account: Account
      login: Login
      tasks: Tasks
      otherNotes: OtherNotes
      limits: LimitsView
      /** The clock minute (epoch ms / 60000, floored) of the open limits line's tick; null: the clock was refused. Only its change matters: it draws the band again as the times run down. */
      limitsMinute: number | null
      /** 1.5.0-1.8.1, no longer written or read since 1.9.0: only cleared at a session end. */
      lastQuestion: LastQuestion
      /** 1.8.0-1.8.1, no longer written or read since 1.9.0: only cleared at a session end. */
      earlierQuestions: readonly EarlierQuestion[]
      /** The list's questions (1.9.0), read from the transcript file; null: none read yet. Absent in a state stored before 1.9.0: read it as null. */
      recent: Recent | null
      /** The submitted questions the file does not hold yet (1.9.0), oldest first, at most 8. Absent in a state stored before 1.9.0: read it as []. */
      pending: readonly PendingQuestion[]
      /** The pins (1.6.0), oldest first, at most 50. Absent in a state stored before 1.6.0: read it as []. */
      pins: readonly Pin[]
      /** Whether the last-answer list is open (1.6.0; opened from the `messages ▾` menu since 1.19.0). Absent in a state stored before 1.6.0: read it as false. */
      answerListOpen: boolean
      /** Whether the `messages ▾` menu is open (1.19.0). Absent in a state stored before 1.19.0: read it as false. */
      messagesMenuOpen: boolean
      /** The wake (1.7.0): null is off. Absent in a state stored before 1.7.0: read it as null. */
      wake: Wake
      /** 1.18.0: the `wake ▾` list and the band's copy of the session's wake prompts. Absent before 1.18.0: read it as closed and not loaded. */
      wakeList: WakeList
      /** 1.12.0: the person turned the wake off in this session (it is on by default); a /clear keeps it. Absent before 1.12.0: false. */
      wakeOff: boolean
      /** 1.13.0: the starter's run id, kept after the variables are removed. */
      restartRun: RestartRun
      /** 1.13.0: the restart button's mark and its confirm time. */
      restartView: RestartView
      /** 1.13.3: the background work the engine last listed, for the auto restart. */
      restartWork: RestartWork
      /** The long-lived keys (1.11.0): the login list and the key line of a key session. Absent before 1.11.0: read it as closed and normal. */
      keys: KeysView
    }
  }
}
