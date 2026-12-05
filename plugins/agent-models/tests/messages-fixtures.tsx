import { macrotask, spin } from './asked-fixtures'

// 1.19.0: the message viewer and the last-answer list open from the `messages ▾` menu (`from the start`, `from the end`): the steps every
// test that used to press `messages` or `last answer ▾` takes. Not a test file.

type Pressable = {
  press: (target: { key: string }) => Promise<unknown>
  redraw: () => Promise<unknown>
  find: (query: { type: 'Button'; key: string }) => Promise<unknown>
}

const settle = async (): Promise<void> => {
  await spin()
  await macrotask(0)
  await spin()
}

/** A press on the messages button, then time for its work and a new draw. */
export const pressMessages = async (ui: Pressable): Promise<void> => {
  await ui.press({ key: 'my-messages' })
  await settle()
  await ui.redraw()
}

// A band that kept a viewer or a list open from before (the plugin's state outlives a mounted tree) answers the first press by closing it:
// the press is made again until the menu's item is drawn.
const viaMenu = async (ui: Pressable, item: string): Promise<void> => {
  for (let i = 0; i < 2; i += 1) {
    await pressMessages(ui)
    if ((await ui.find({ type: 'Button', key: item })) !== undefined) break
  }
  await ui.press({ key: item })
}

/** The press that opened the viewer before 1.19.0: the button, then `from the start`. */
export const openFromStart = (ui: Pressable): Promise<void> => viaMenu(ui, 'messages-from-start')

/** The press of the `last answer ▾` button: the button, then `from the end`. */
export const openFromEnd = (ui: Pressable): Promise<void> => viaMenu(ui, 'messages-from-end')
