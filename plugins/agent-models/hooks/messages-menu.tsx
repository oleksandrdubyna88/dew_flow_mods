// The `messages ▾` button (1.19.0): one button for the message viewer and the last-answer list. A press opens a small menu under the account row:
// `from the start` (the paged message viewer) and `from the end` (the list of the last questions and the pins; hooks/answer.tsx). While the menu,
// the viewer or the list is open the button reads `messages ▴`, and a press closes whichever of them is open. `from the end` works only where
// the list does (a transcript scroll: not on the terminal's main screen): there it is dim and says why. This file owns the menu's atom (the
// engine's scan reads `read($, x)` only for an atom written in the same file), and every function that takes `$` is a function declaration
// (an arrow taking `$` is refused across an import). Nothing here throws out of a hook.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { closeAnswerList, currentAnswerListOpen } from './answer'
import { BUTTON_COLOR, closeViewer, currentViewer, messagesLabel } from './prompts'

export const MESSAGES_KEY = 'my-messages' // kept from the button this one replaces
export const FROM_START_KEY = 'messages-from-start'
export const FROM_END_KEY = 'messages-from-end'
export const FROM_START_LABEL = 'from the start'
export const FROM_END_LABEL = 'from the end'
export const FROM_END_REASON = 'jumps to an answer need the fullscreen view'
/** 1.19.2: the items stay drawn while the viewer or the list is open; the item whose view is open is marked (and bold). */
export const OPEN_MARK = '● '
export type MessagesItem = 'start' | 'end' | undefined

/** The drawn width of the items row (a terminal Button is `[ label ]`), so the viewer counts the rows it wraps to beside it. */
export const itemsRowCells = (isListShown: boolean, open: MessagesItem): number => {
  const button = (label: string, isOpen: boolean) => `[ ${isOpen ? OPEN_MARK : ''}${label} ]`.length
  return button(FROM_START_LABEL, open === 'start') + 2 + button(FROM_END_LABEL, open === 'end') + (isListShown ? 0 : 2 + FROM_END_REASON.length)
}

const messagesMenuOpen = atom({ plugin: 'agent-models', key: 'messagesMenuOpen' } as const, false)

/** Never rejects: a refused read counts as closed, so the band's draw goes on (it reads this with the other views' flags). */
export async function currentMenuOpen($: EngineInterface): Promise<boolean> {
  try {
    return (await read($, messagesMenuOpen)) === true
  } catch {
    return false
  }
}

/** Another view is opening, or an item was pressed: the menu closes (a write only when it is open). Never rejects. */
export async function closeMessagesMenu($: EngineInterface): Promise<void> {
  try {
    if (await read($, messagesMenuOpen)) await update($, messagesMenuOpen, () => false)
  } catch {
    // the next press of the button repairs it
  }
}

/** At a session end: the menu is closed. Never rejects. */
export async function clearMessagesMenu($: EngineInterface): Promise<void> {
  try {
    await update($, messagesMenuOpen, () => false)
  } catch {
    // a refused write: the menu stays; it holds nothing the session end must keep
  }
}

/**
 * The press. Closed: it closes the other openers (`closeOthers`: the tasks view, the login and restart lists) and opens the menu.
 * Anything of the menu, the viewer and the list open (the list counts only where its button works, `isListShown`): it closes them all,
 * each close apart, so a refused write of one leaves no other open. Never rejects.
 */
export async function pressMessages($: EngineInterface, isListShown: boolean, closeOthers: () => Promise<unknown>): Promise<void> {
  try {
    const [isMenu, view, isList] = await Promise.all([currentMenuOpen($), currentViewer($), currentAnswerListOpen($)])
    const isListOpen = isList && isListShown
    if (isMenu || view.isOpen || isListOpen) {
      await Promise.allSettled([closeMessagesMenu($), view.isOpen ? closeViewer($) : undefined, isList ? closeAnswerList($) : undefined])
      return
    }
    await closeOthers().catch(() => undefined)
    await update($, messagesMenuOpen, () => true)
  } catch {
    // a refused read or write: everything stays as it was; the next press tries again
  }
}

type RenderEvent = Parameters<EngineInterface['ui']['resolve']>[0]

export function messagesButton($: EngineInterface, e: RenderEvent, isOpen: boolean, isListShown: boolean, closeOthers: () => Promise<unknown>) {
  const { Button, Text } = $.ui.resolve(e)
  const label = messagesLabel(isOpen)
  return (
    <Button key={MESSAGES_KEY} label={label} onPress={() => void pressMessages($, isListShown, closeOthers)}>
      <Text color={BUTTON_COLOR}>{label}</Text>
    </Button>
  )
}

/**
 * The items: `from the start`, `from the end` (dim with its reason where the list cannot work; its press does nothing). 1.19.2: drawn
 * while the menu, the viewer or the list is open, so a press switches between the two views; `open` names the item whose view is open.
 */
export function messagesMenu($: EngineInterface, e: RenderEvent, isListShown: boolean, open: MessagesItem, onStart: () => void, onEnd: () => void) {
  const { Box, Button, Text } = $.ui.resolve(e)
  const startLabel = open === 'start' ? `${OPEN_MARK}${FROM_START_LABEL}` : FROM_START_LABEL
  const endLabel = open === 'end' ? `${OPEN_MARK}${FROM_END_LABEL}` : FROM_END_LABEL
  return (
    <Box>
      <Button key={FROM_START_KEY} label={startLabel} onPress={onStart}>
        <Text color={BUTTON_COLOR} bold={open === 'start'}>{startLabel}</Text>
      </Button>
      <Text>{'  '}</Text>
      {isListShown ? (
        <Button key={FROM_END_KEY} label={endLabel} onPress={onEnd}>
          <Text color={BUTTON_COLOR} bold={open === 'end'}>{endLabel}</Text>
        </Button>
      ) : (
        <Button key={FROM_END_KEY} label={FROM_END_LABEL} dimColor onPress={() => undefined}>
          <Text dimColor>{FROM_END_LABEL}</Text>
        </Button>
      )}
      {isListShown ? null : <Text>{'  '}</Text>}
      {isListShown ? null : <Text dimColor>{FROM_END_REASON}</Text>}
    </Box>
  )
}
