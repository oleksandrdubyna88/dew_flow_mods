// 1.13.2 (research/PLAN_agent_models_1_13_2.md): the mod's version constant (hooks/notes.ts MOD_VERSION, read at the start with no file
// read) equals plugin.json, and the "what is new" table starts with that version's line: a release cannot forget either.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MOD = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'agent-models')

test('MOD_VERSION equals plugin.json, and WHATS_NEW starts with it', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(MOD, '.claude-plugin', 'plugin.json'), 'utf8'))
  const notes = fs.readFileSync(path.join(MOD, 'hooks', 'notes.ts'), 'utf8')
  assert.equal(/export const MOD_VERSION = '([^']+)'/.exec(notes)?.[1], manifest.version)
  const table = notes.slice(notes.indexOf('export const WHATS_NEW'))
  assert.equal(/\['([^']+)'/.exec(table)?.[1], manifest.version)
})
