// 1.17.0 (todo/PLAN_agent_models_1_17_0.md): the `manual only` flag has one road in. Every automatic choice of a key goes through
// `nextKey` (a take) or `hasKeyWithRoom` (a look), and both filter the flagged keys themselves (`autoKeysOf`). This scan fails, naming
// file:line, when `chooseKey` or `nextKey` is called from any other function, so a new caller cannot bypass the filter.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HOOKS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'agent-models', 'hooks')

/** The functions that may call each name: `chooseKey` only inside the two filtering ones, `nextKey` only from the automatic paths. */
export const ALLOWED = { chooseKey: ['nextKey', 'hasKeyWithRoom'], nextKey: ['keyForRequest', 'moveTarget', 'keysFetch'] }

const FUNCTION = /^(?:export )?(?:async )?function (\w+)|^(?:export )?const (\w+) = /

/** The calls of `chooseKey(` and `nextKey(` outside comments and definitions: `file:line name (in function)`. Text in, findings out. */
export function scan(files) {
  const findings = []
  for (const [file, text] of Object.entries(files)) {
    let inside = ''
    text.split('\n').forEach((line, i) => {
      const def = FUNCTION.exec(line)
      if (def !== null) inside = def[1] ?? def[2] ?? ''
      const code = line.replace(/\/\/.*$/, '').replace(/^\s*\*.*$/, '').replace(/^\s*\/\*.*$/, '')
      for (const name of Object.keys(ALLOWED)) {
        if (!new RegExp(`\\b${name}\\(`).test(code) || new RegExp(`(?:function|const) ${name}\\b`).test(code)) continue
        if (!ALLOWED[name].includes(inside) || file !== 'hooks/keys.tsx') findings.push(`${file}:${i + 1} ${name}( called from ${inside || 'the top level'}`)
      }
    })
  }
  return findings
}

const read = () => Object.fromEntries(fs.readdirSync(HOOKS).filter(f => /\.tsx?$/.test(f)).map(f => [`hooks/${f}`, fs.readFileSync(path.join(HOOKS, f), 'utf8')]))

/** The text of one top-level function of a file, up to the next one. */
const bodyOf = (text, name) => {
  const start = text.search(new RegExp(`^(?:export )?(?:async )?function ${name}\\b`, 'm'))
  const rest = text.slice(start + 1)
  const end = rest.search(/^(?:export )?(?:async )?function |^(?:export )?const \w+ = /m)
  return start < 0 ? '' : text.slice(start, end < 0 ? undefined : start + 1 + end)
}

test('MS1 no code calls chooseKey or nextKey except the allowed functions', () => {
  assert.deepEqual(scan(read()), [])
})

test('MS2 the two roads in filter the flagged keys themselves', () => {
  const keys = read()['hooks/keys.tsx']
  for (const name of ['nextKey', 'hasKeyWithRoom']) assert.match(bodyOf(keys, name), /autoKeysOf\(/, `${name} must call autoKeysOf`)
})

test('MS3 the scan finds a planted call, in another function, another file and the top level', () => {
  const planted = { 'hooks/keys.tsx': 'async function keyForRequest() {\n  return await nextKey()\n}\nasync function sneaky() {\n  await nextKey($, sid, keys)\n  chooseKey(c)\n}\n', 'hooks/auto-restart.tsx': 'async function tick() {\n  await nextKey(1)\n}\nconst x = chooseKey(2)\n' }
  assert.deepEqual(scan(planted), [
    'hooks/keys.tsx:5 nextKey( called from sneaky',
    'hooks/keys.tsx:6 chooseKey( called from sneaky',
    'hooks/auto-restart.tsx:2 nextKey( called from tick',
    'hooks/auto-restart.tsx:4 chooseKey( called from x',
  ])
  assert.deepEqual(scan({ 'hooks/keys.tsx': '// nextKey(1) in a comment\n/** chooseKey(x) */\nasync function nextKey() {\n  chooseKey(c)\n}\nasync function keysFetch() {\n  await nextKey()\n}\n' }), [])
})
