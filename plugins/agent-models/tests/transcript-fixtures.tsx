import type { On, ProcessRunResult, SessionMessage } from 'claude-code'

// The helpers of the message viewer's tests: a session id, the engine under the mod (the id, the node run with its argv recorded, the
// transcript), and the failures of the node run. Not a test file.

const u = (text: string): SessionMessage => ({ role: 'user', text, toolUses: [] })
export const SID = '0f0e0d0c-aaaa-4bbb-8ccc-123456789abc'
const ok = (stdout: string): ProcessRunResult => ({ exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false })
export type Answer = ProcessRunResult | { deny: string }

/** The engine under the viewer: `answer` is what the node run gives, the transcript holds three prompts. */
export const logRoad = (on: On, answer: () => Answer) => {
  const seen = { argvs: [] as (readonly string[])[] }
  on('agent.list', () => ({ value: [] }))
  on('session.id', () => ({ value: SID }))
  on('process.run', (_, e) => {
    if (e.argv[0] !== 'node') return { value: ok('{"loggedIn":false}') } // the band's own account read
    seen.argvs.push(e.argv)
    const a = answer()
    return 'deny' in a ? a : { value: a }
  })
  on('session.messages', () => ({ value: [u('first'), u('second'), u('third')] }))
  return seen
}
export const two = () => ok(JSON.stringify(['typed first', 'typed second']))
export const FAILURES: [string, Answer][] = [
  ['node cannot start', { deny: 'spawn node ENOENT' }],
  ['exit 2', { ...ok('["only the start"]'), exitCode: 2 }],
  ['cut output', { ...ok('["only the start"]'), isStdoutTruncated: true }],
  ['not JSON', ok('["a"')],
  ['an empty log beside a transcript with prompts', ok('[]')],
]
