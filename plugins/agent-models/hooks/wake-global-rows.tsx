// The rows of the global wake prompts in the `wake ▾` list (1.20.0): a global row has the pause/play button (this
// session only), the text marked `global · `, and under it the `global ▾` button (it opens a drop-down under the row: `on in all sessions` and
// `make local`), edit, up, down and delete. Drawing only: the presses are handed in (hooks/wake-list.tsx owns the atom and the queue).
import type { EngineInterface } from 'claude-code'

import type { WakeList } from '../types'
import { BUTTON_GAP } from './prompts'
import { isGlobalActive } from './wake-prompts'

export const GAP = '  ' // 1.19.2: the text never touches the pause button's bracket
export const GLOBAL_PREFIX = 'global · '
export const pauseLabel = (isPaused: boolean): string => (isPaused ? '▶' : '⏸')

export type GlobalAction = 'pause' | 'menu' | 'on' | 'local' | 'edit' | 'up' | 'down' | 'delete'
export type GlobalHandlers = {
  press: (action: GlobalAction, id: number) => void
  typing: (id: number, text: string) => void
  save: (id: number, text: string) => void
  cancel: () => void
}

type RenderEvent = Parameters<EngineInterface['ui']['resolve']>[0]

const MOVES = [['edit', 'edit'], ['up', '↑'], ['down', '↓'], ['delete', 'delete']] as const

/** One global prompt's row (an edit field while the prompt is being edited). */
export function globalRow($: EngineInterface, e: RenderEvent, t: WakeList, id: number, hand: GlobalHandlers) {
  const { Box, Button, Input, Text } = $.ui.resolve(e)
  const prompt = t.globals.find(x => x.id === id)
  if (prompt === undefined) return null
  if (t.gediting?.id === id) {
    return (
      <Box key={`wake-grow-${id}`} columnGap={BUTTON_GAP}>
        <Input key="wake-gediting" label="" value={t.gediting.draft} submitLabel="save" onInput={v => hand.typing(id, v)} onSubmit={v => hand.save(id, v)} />
        <Button key="wake-gcancel" label="cancel" onPress={hand.cancel} />
      </Box>
    )
  }
  const isActive = isGlobalActive(prompt, t.globalStates)
  const isMenuOpen = t.menu === id
  return (
    <Box key={`wake-grow-${id}`} flexDirection="column">
      <Box>
        <Button key={`wake-gpause-${id}`} label={pauseLabel(!isActive)} onPress={() => hand.press('pause', id)} />
        <Text>{GAP}</Text>
        <Text dimColor={!isActive} wrap="wrap">{`${GLOBAL_PREFIX}${prompt.text}`}</Text>
      </Box>
      <Box columnGap={BUTTON_GAP}>
        <Button key={`wake-gmenu-${id}`} label={isMenuOpen ? 'global ▴' : 'global ▾'} onPress={() => hand.press('menu', id)} />
        {MOVES.map(([action, label]) => (
          <Button key={`wake-g${action}-${id}`} label={label} onPress={() => hand.press(action, id)} />
        ))}
      </Box>
      {isMenuOpen && (
        <Box key={`wake-gdrop-${id}`} columnGap={BUTTON_GAP}>
          <Button key={`wake-gon-${id}`} label="on in all sessions" onPress={() => hand.press('on', id)} />
          <Button key={`wake-glocal-${id}`} label="make local" onPress={() => hand.press('local', id)} />
        </Box>
      )}
    </Box>
  )
}
