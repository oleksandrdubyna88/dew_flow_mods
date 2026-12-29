import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MOD = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../plugins/agent-models')

// Rerun when the version in plugin.json is raised.
test('the update note knows the version of plugin.json: MOD_VERSION and the first line of WHATS_NEW', () => {
  const { version } = JSON.parse(fs.readFileSync(path.join(MOD, '.claude-plugin', 'plugin.json'), 'utf8'))
  const notes = fs.readFileSync(path.join(MOD, 'hooks', 'notes.ts'), 'utf8')
  assert.equal(/export const MOD_VERSION = '([^']+)'/.exec(notes)?.[1], version)
  assert.equal(/export const WHATS_NEW[^\n]*\n\s*\['([^']+)'/.exec(notes)?.[1], version)
})
