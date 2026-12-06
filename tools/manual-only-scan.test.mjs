// 1.17.0 (research/PLAN_agent_models_1_17_0.md): the `manual only` flag has one road in. Every automatic choice of a key goes through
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

const DEFINITION = /^(?:export )?(?:async )?function (\w+)|^(?:export )?const (\w+) = /gm

/** The text with comments and string contents blanked (same length, line breaks kept), so offsets and line numbers stay true. */
const blank = text => {
  let out = ''
  let i = 0
  while (i < text.length) {
    const c = text[i]
    const two = text.slice(i, i + 2)
    let end = -1
    if (two === '//') end = text.indexOf('\n', i)
    else if (two === '/*') end = text.indexOf('*/', i) + 2
    else if (c === "'" || c === '"' || c === '`') {
      end = i + 1
      while (end < text.length && text[end] !== c && !(text[end] === '\n' && c !== '`')) end += text[end] === '\\' ? 2 : 1
      end += 1
    }
    if (end < 0) {
      out += c
      i += 1
      continue
    }
    if (end <= i) end = text.length
    out += text.slice(i, end).replace(/[^\n]/g, ' ')
    i = end
  }
  return out
}

/** The calls of `chooseKey(` and `nextKey(` (also split over lines or spaced before the parenthesis) outside comments, strings and definitions: `file:line name( called from function`. Text in, findings out. */
export function scan(files) {
  const findings = []
  for (const [file, raw] of Object.entries(files)) {
    const text = blank(raw)
    const here = []
    const defs = [...text.matchAll(DEFINITION)].map(m => ({ at: m.index, name: m[1] ?? m[2] }))
    for (const name of Object.keys(ALLOWED)) {
      for (const m of text.matchAll(new RegExp(`\\b${name}\\s*\\(`, 'g'))) {
        if (/(?:function|const)\s+$/.test(text.slice(0, m.index))) continue // the definition itself
        const inside = defs.filter(d => d.at <= m.index).pop()?.name ?? ''
        if (!ALLOWED[name].includes(inside) || file !== 'hooks/keys.tsx') here.push({ at: m.index, text: `${file}:${text.slice(0, m.index).split('\n').length} ${name}( called from ${inside || 'the top level'}` })
      }
    }
    findings.push(...here.sort((x, y) => x.at - y.at).map(f => f.text))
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
  // the scan sees the real calls (a blanking that lost its place in the file would find none): with nothing allowed it finds them all
  const saved = { chooseKey: ALLOWED.chooseKey, nextKey: ALLOWED.nextKey }
  ALLOWED.chooseKey = []
  ALLOWED.nextKey = []
  const all = scan(read())
  Object.assign(ALLOWED, saved)
  assert.ok(all.filter(f => f.includes('nextKey(')).length >= 4 && all.some(f => f.includes('chooseKey(')), all.join('\n'))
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

test('MS4 a call split over lines or spaced before the parenthesis is found at the line of its name', () => {
  const planted = { 'hooks/keys.tsx': 'async function sneaky() {\n  await nextKey\n    (a, b)\n  chooseKey (c)\n  await nextKey\t(d)\n}\n' }
  assert.deepEqual(scan(planted), [
    'hooks/keys.tsx:2 nextKey( called from sneaky',
    'hooks/keys.tsx:4 chooseKey( called from sneaky',
    'hooks/keys.tsx:5 nextKey( called from sneaky',
  ])
  assert.deepEqual(scan({ 'hooks/keys.tsx': 'async function keysFetch() {\n  await nextKey\n    (a)\n}\nasync function nextKey (a) {\n  chooseKey\n    (a)\n}\n' }), []) // allowed sites and a spaced definition
})
